import { Router } from "express";
import mongoose, { Schema, Types } from "mongoose";
import { createHash, createHmac } from "node:crypto";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { auth, wrap, me, oid, objectId, HttpError, safeUser } from "./http.js";
import { Conversation, User, Follow, Block } from "./models.js";
import { config } from "./config.js";
import { signal } from "./realtime.js";
import {pushToUser} from "./push.js";
import {
  RING_MS,
  LEASE_MS,
  HISTORY_MS,
  expired,
  side,
  ownsDevice,
  canTransition,
  canSignal,
} from "./call-policy.mjs";
const ref = { type: Schema.Types.ObjectId, required: true };
const schema = new Schema(
  {
    conversationId: ref,
    callerId: ref,
    calleeId: ref,
    kind: { type: String, enum: ["audio", "video"], required: true },
    status: {
      type: String,
      enum: [
        "ringing",
        "accepted",
        "declined",
        "canceled",
        "missed",
        "ended",
        "expired",
      ],
      required: true,
    },
    live: { type: Boolean, default: true },
    epoch: { type: Number, default: 0 },
    callerKey: String,
    calleeKey: String,
    ringUntil: Date,
    callerUntil: Date,
    calleeUntil: Date,
    acceptedAt: Date,
    endedAt: Date,
    offer: String,
    answer: String,
    callerCandidates: { type: [String], default: [] },
    calleeCandidates: { type: [String], default: [] },
    purgeAt: { type: Date, required: true },
  },
  { timestamps: true },
);
schema.index(
  { conversationId: 1, live: 1 },
  { unique: true, partialFilterExpression: { live: true } },
);
schema.index({ calleeId: 1, live: 1, _id: -1 });
schema.index({ live: 1, status: 1, ringUntil: 1 });
schema.index({ live: 1, status: 1, callerUntil: 1 });
schema.index({ live: 1, status: 1, calleeUntil: 1 });
schema.index({ callerId: 1, _id: -1 });
schema.index({ calleeId: 1, _id: -1 });
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
const Call = mongoose.model("Call", schema);
export async function initCalls() {
  await Call.init();
  await sweep({});
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await sweep({});
    } catch {
      console.error("Call expiry cleanup failed");
    } finally {
      running = false;
    }
  }, 15000);
  timer.unref();
}
export const callsRouter = Router();
callsRouter.use("/calls", auth);
const inviteLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.session.userId),
  message: { error: "Call invitation limit reached." },
});
const client = z.string().uuid();
const device = (sid: string, id: string) =>
  createHash("sha256")
    .update(sid + ":" + id)
    .digest("hex");
const pair = (id: Types.ObjectId) => ({
  $or: [{ callerId: id }, { calleeId: id }],
});
const liveFilter = (now: Date) => ({
  live: true,
  $or: [
    { status: "ringing", ringUntil: { $gt: now } },
    {
      status: "accepted",
      callerUntil: { $gt: now },
      calleeUntil: { $gt: now },
    },
  ],
});
const clear = {
  $unset: {
    offer: 1,
    answer: 1,
    callerCandidates: 1,
    calleeCandidates: 1,
    callerKey: 1,
    calleeKey: 1,
    callerUntil: 1,
    calleeUntil: 1,
  },
};
const finish = (status: string, now: Date) => ({
  $set: { status, live: false, endedAt: now },
  ...clear,
});
async function sweep(filter: Record<string, unknown>) {
  const now = new Date();
  const ringingFilter={$and:[filter,{live:true,status:"ringing",ringUntil:{$lte:now}}]};
  const expiredCalls=await Call.find(ringingFilter).sort({ringUntil:1}).limit(100).select("callerId calleeId kind ringUntil").lean();
  for(const call of expiredCalls){
    const changed=await Call.updateOne({_id:call._id,live:true,status:"ringing",ringUntil:{$lte:now}},finish("missed",now));
    // Atomic transition: concurrent sweeps cannot notify the same missed call twice.
    // Suppress stale alerts when a sleeping deployment wakes much later.
    if(changed.modifiedCount&&call.ringUntil&&now.getTime()-call.ringUntil.getTime()<300000){
      void signal(String(call.calleeId),String(call._id));
      void pushToUser(String(call.calleeId),"missed","/calls",String(call.callerId),{eventId:String(call._id),callKind:call.kind as "audio"|"video"});
    }
  }
  await Call.updateMany(
    {
      $and: [
        filter,
        {
          live: true,
          status: "accepted",
          $or: [{ callerUntil: { $lte: now } }, { calleeUntil: { $lte: now } }],
        },
      ],
    },
    finish("expired", now),
  );
}
async function permitted(a: Types.ObjectId, b: Types.ObjectId) {
  if (String(a) === String(b)) return false;
  const [active, block, follows] = await Promise.all([
    User.countDocuments({ _id: { $in: [a, b] }, status: "active" }),
    Block.exists({
      $or: [
        { blockerId: a, blockedId: b },
        { blockerId: b, blockedId: a },
      ],
    }),
    Follow.countDocuments({
      status: "accepted",
      $or: [
        { followerId: a, followingId: b },
        { followerId: b, followingId: a },
      ],
    }),
  ]);
  return active === 2 && !block && follows === 2;
}
async function load(id: Types.ObjectId, viewer: Types.ObjectId, check = true) {
  await sweep({ _id: id });
  const call = await Call.findOne({ _id: id, ...pair(viewer) });
  if (!call) throw new HttpError(404, "Call unavailable.");
  if (
    check &&
    call.live &&
    (!(await permitted(call.callerId, call.calleeId)) ||
      !(await Conversation.exists({
        _id: call.conversationId,
        members: { $all: [call.callerId, call.calleeId] },
      })))
  )
    throw new HttpError(404, "Call unavailable.");
  return call;
}
function view(c: any, viewer: Types.ObjectId) {
  return {
    id: String(c._id),
    conversationId: String(c.conversationId),
    kind: c.kind,
    status: c.status,
    epoch: c.epoch ?? 0,
    direction: String(c.callerId) === String(viewer) ? "outgoing" : "incoming",
    createdAt: c.createdAt,
    acceptedAt: c.acceptedAt,
    endedAt: c.endedAt,
  };
}
const epochFilter = (epoch:number) => epoch===0 ? {$or:[{epoch:0},{epoch:{$exists:false}}]} : {epoch};
function iceServers(userId: string) {
  const servers: Array<{
    urls: string | string[];
    username?: string;
    credential?: string;
  }> = [];
  const urls = (value: string) => {
    const list = [...new Set(value.split(",").map(url => url.trim()))];
    return list.length === 1 ? list[0] : list;
  };
  if (config.CALL_STUN_URL) servers.push({ urls: urls(config.CALL_STUN_URL) });
  if (config.CALL_TURN_URL && config.CALL_TURN_SECRET) {
    const username =
      String(Math.floor(Date.now() / 1000) + 7200) + ":" + userId;
    servers.push({
      urls: urls(config.CALL_TURN_URL),
      username,
      credential: createHmac("sha1", config.CALL_TURN_SECRET)
        .update(username)
        .digest("base64"),
    });
  }
  if (config.CALL_TURN_URL && config.CALL_TURN_USERNAME && config.CALL_TURN_CREDENTIAL) {
    servers.push({ urls:urls(config.CALL_TURN_URL), username:config.CALL_TURN_USERNAME, credential:config.CALL_TURN_CREDENTIAL });
  }
  return servers;
}
callsRouter.post(
  "/calls",
  inviteLimit,
  wrap(async (req, res) => {
    const d = z
        .object({
          conversationId: objectId,
          kind: z.enum(["audio", "video"]),
          clientId: client,
        })
        .strict()
        .parse(req.body),
      viewer = me(req);
    const conversation = await Conversation.findOne({
      _id: oid(d.conversationId),
      members: viewer,
    });
    const other = conversation?.members.find(
      (id) => String(id) !== String(viewer),
    );
    if (
      !conversation ||
      !other ||
      conversation.members.length !== 2 ||
      !(await permitted(viewer, other))
    )
      throw new HttpError(
        403,
        "Calls require mutual follows, active accounts and no blocks.",
      );
    await sweep({ conversationId: conversation._id });
    const now = Date.now(),
      key = device(req.sessionID, d.clientId);
    const existing = await Call.findOne({
      conversationId: conversation._id,
      live: true,
    });
    if (existing) {
      if (
        String(existing.callerId) === String(viewer) &&
        existing.callerKey === key &&
        existing.kind === d.kind
      ) {
        res.json(view(existing, viewer));
        return;
      }
      throw new HttpError(
        409,
        "There is already a call for this conversation.",
      );
    }
    try {
      const c = await Call.create({
        conversationId: conversation._id,
        callerId: viewer,
        calleeId: other,
        kind: d.kind,
        status: "ringing",
        live: true,
        callerKey: key,
        ringUntil: new Date(now + RING_MS),
        purgeAt: new Date(now + HISTORY_MS),
      });
      res.status(201).json(view(c, viewer));
      void signal(String(other), String(c._id));
      void pushToUser(String(other),d.kind,"/calls",String(viewer),{eventId:String(c._id)});
    } catch (e: any) {
      if (e.code === 11000)
        throw new HttpError(
          409,
          "There is already a call for this conversation.",
        );
      throw e;
    }
  }),
);
callsRouter.get(
  "/calls/incoming",
  wrap(async (req, res) => {
    const viewer = me(req);
    await sweep({ calleeId: viewer });
    const rows = await Call.find({
      calleeId: viewer,
      status: "ringing",
      live: true,
      ringUntil: { $gt: new Date() },
    })
      .sort({ _id: -1 })
      .limit(20);
    const items = [];
    for (const c of rows) {
      if (!(await permitted(c.callerId, c.calleeId))) continue;
      const u = await User.findOne({ _id: c.callerId, status: "active" });
      if (u) items.push({ ...view(c, viewer), caller: safeUser(u) });
    }
    res.json({ items });
  }),
);
callsRouter.get(
  "/calls/history",
  wrap(async (req, res) => {
    const viewer = me(req);
    await sweep(pair(viewer));
    const rows = await Call.find({
      ...pair(viewer),
      live: false,
      ...(req.query.before ? { _id: { $lt: oid(req.query.before) } } : {}),
    })
      .sort({ _id: -1 })
      .limit(31);
    res.json({
      items: rows.slice(0, 30).map((c) => view(c, viewer)),
      nextCursor: rows.length > 30 ? String(rows[29]._id) : null,
    });
  }),
);
callsRouter.put(
  "/calls/:id/accept",
  wrap(async (req, res) => {
    const viewer = me(req),
      { clientId } = z.object({ clientId: client }).strict().parse(req.body),
      c = await load(oid(req.params.id), viewer),
      key = device(req.sessionID, clientId);
    if (
      c.status === "accepted" &&
      String(c.calleeId) === String(viewer) &&
      c.calleeKey === key
    ) {
      res.json(view(c, viewer));
      return;
    }
    if (!canTransition(c, String(viewer), "accept", Date.now()))
      throw new HttpError(409, "Call is no longer available.");
    const now = new Date(),
      until = new Date(now.getTime() + LEASE_MS);
    const updated = await Call.findOneAndUpdate(
      {
        _id: c._id,
        calleeId: viewer,
        live: true,
        status: "ringing",
        ringUntil: { $gt: now },
      },
      {
        $set: {
          status: "accepted",
          calleeKey: key,
          acceptedAt: now,
          callerUntil: until,
          calleeUntil: until,
        },
      },
      { new: true },
    );
    if (!updated) throw new HttpError(409, "Call already answered or expired.");
    res.json(view(updated, viewer));
    void signal(String(c.callerId),String(c._id));
  }),
);
callsRouter.put(
  "/calls/:id/decline",
  wrap(async (req, res) => {
    const viewer = me(req),
      c = await load(oid(req.params.id), viewer, false);
    if (!canTransition(c, String(viewer), "decline", Date.now()))
      throw new HttpError(409, "Call is no longer available.");
    const now = new Date();
    const result = await Call.updateOne(
      {
        _id: c._id,
        calleeId: viewer,
        live: true,
        status: "ringing",
        ringUntil: { $gt: now },
      },
      finish("declined", now),
    );
    if (!result.modifiedCount)
      throw new HttpError(409, "Call already answered or expired.");
    res.status(204).end();
    void signal(String(c.callerId),String(c._id));
  }),
);
callsRouter.put(
  "/calls/:id/end",
  wrap(async (req, res) => {
    const viewer = me(req),
      { clientId } = z.object({ clientId: client }).strict().parse(req.body),
      c = await load(oid(req.params.id), viewer, false);
    if (!c.live) {
      res.status(204).end();
      return;
    }
    if (
      !ownsDevice(c, String(viewer), device(req.sessionID, clientId)) ||
      !canTransition(c, String(viewer), "end", Date.now())
    )
      throw new HttpError(409, "Call cannot be ended from this device.");
    const now = new Date();
    const result = await Call.updateOne(
      { _id: c._id, status: c.status, ...liveFilter(now) },
      finish(c.status === "ringing" ? "canceled" : "ended", now),
    );
    if (!result.modifiedCount) throw new HttpError(409, "Call state changed.");
    res.status(204).end();
    void signal(String(String(c.callerId)===String(viewer)?c.calleeId:c.callerId),String(c._id));
  }),
);
callsRouter.put(
  "/calls/:id/state",
  wrap(async (req, res) => {
    const viewer = me(req),
      { clientId } = z.object({ clientId: client }).strict().parse(req.body),
      c = await load(oid(req.params.id), viewer);
    if (!c.live) {
      res.json(view(c, viewer));
      return;
    }
    const who = side(c, String(viewer)),
      key = device(req.sessionID, clientId);
    if (!who || !ownsDevice(c, String(viewer), key))
      throw new HttpError(403, "Call is assigned to another device.");
    if (c.status === "ringing") {
      res.json(view(c, viewer));
      return;
    }
    const now = new Date();
    const current = await Call.findOneAndUpdate(
      {
        _id: c._id,
        status: "accepted",
        [who + "Key"]: key,
        ...liveFilter(now),
      },
      { $set: { [who + "Until"]: new Date(now.getTime() + LEASE_MS) } },
      { new: true },
    );
    if (!current) throw new HttpError(409, "Call expired.");
    res.json({
      ...view(current, viewer),
      offer: current.offer ?? null,
      answer: current.answer ?? null,
      iceServers: iceServers(String(viewer)),
      candidates: (who === "caller" ? current.calleeCandidates : current.callerCandidates).map(value => JSON.parse(value)),
    });
  }),
);
callsRouter.put(
  "/calls/:id/signal",
  wrap(async (req, res) => {
    const d = z
      .object({
        clientId: client,
        epoch: z.number().int().min(0).default(0),
        type: z.enum(["offer", "answer"]),
        sdp: z
          .string()
          .min(10)
          .max(24000)
          .refine(
            (v) =>
              Buffer.byteLength(v, "utf8") <= 24000 &&
              v.startsWith("v=0") &&
              !v.includes("\u0000"),
          ),
      })
      .strict()
      .parse(req.body);
    const viewer = me(req),
      c = await load(oid(req.params.id), viewer),
      who = side(c, String(viewer)),
      key = device(req.sessionID, d.clientId);
    if (!who || !ownsDevice(c, String(viewer), key))
      throw new HttpError(403, "Call is assigned to another device.");
    if((c.epoch??0)!==d.epoch)throw new HttpError(409,"Call negotiation changed.");
    if (
      c.status === "accepted" &&
      c[d.type] === d.sdp &&
      !expired(c, Date.now())
    ) {
      res.status(204).end();
      return;
    }
    if (!canSignal(c, String(viewer), d.type, Date.now()))
      throw new HttpError(409, "Signal not permitted in this call state.");
    const now = new Date();
    const result = await Call.updateOne(
      {
        _id: c._id,
        status: "accepted",
        [who + "Key"]: key,
        [d.type]: { $exists: false },
        ...(d.type === "answer" ? { offer: { $exists: true } } : {}),
        ...liveFilter(now),
        $and:[epochFilter(d.epoch)],
      },
      { $set: { [d.type]: d.sdp } },
    );
    if (!result.modifiedCount)
      throw new HttpError(409, "Call negotiation changed.");
    res.status(204).end();
    void signal(String(who==="caller"?c.calleeId:c.callerId),String(c._id));
  }),
);

const candidateSchema = z.object({
  candidate:z.string().min(1).max(1400).refine(v=>v.startsWith("candidate:")&&!/[\r\n\u0000]/.test(v)),
  sdpMid:z.string().max(64).nullable().optional(),
  sdpMLineIndex:z.number().int().min(0).max(64).nullable().optional(),
  usernameFragment:z.string().max(256).nullable().optional()
}).strict().refine(v=>v.sdpMid!=null||v.sdpMLineIndex!=null,"Candidate requires a media identifier");
callsRouter.put("/calls/:id/candidates",wrap(async(req,res)=>{
  const d=z.object({clientId:client,epoch:z.number().int().min(0).default(0),candidates:z.array(candidateSchema).min(1).max(12)}).strict().parse(req.body);
  const viewer=me(req), c=await load(oid(req.params.id),viewer), who=side(c,String(viewer));
  const key=device(req.sessionID,d.clientId);
  if(!who||!ownsDevice(c,String(viewer),key))throw new HttpError(403,"Call is assigned to another device.");
  if((c.epoch??0)!==d.epoch)throw new HttpError(409,"Call negotiation changed.");
  if(c.status!=="accepted"||expired(c,Date.now()))throw new HttpError(409,"Call is not active.");
  const field=who+"Candidates";
  const values=[...new Set(d.candidates.map(v=>JSON.stringify(v)))];
  const result=await Call.updateOne({_id:c._id,status:"accepted",[who+"Key"]:key,...liveFilter(new Date()),$and:[epochFilter(d.epoch)],
    $expr:{$lte:[{$size:{$setUnion:[{$ifNull:["$"+field,[]]},values]}},128]}},
    {$addToSet:{[field]:{$each:values}}});
  if(!result.matchedCount)throw new HttpError(409,"Call negotiation changed or candidate limit reached.");
  res.status(204).end();
  if(result.modifiedCount)void signal(String(who==="caller"?c.calleeId:c.callerId),String(c._id));
}));

const resumeLimit=rateLimit({windowMs:60000,limit:6,standardHeaders:true,legacyHeaders:false,keyGenerator:req=>String(req.session.userId),message:{error:"Too many call reconnections. Try again shortly."}});
callsRouter.put("/calls/:id/resume",resumeLimit,wrap(async(req,res)=>{
  const {clientId,epoch}=z.object({clientId:client,epoch:z.number().int().min(0).optional()}).strict().parse(req.body);
  const viewer=me(req), c=await load(oid(req.params.id),viewer);
  const who=side(c,String(viewer)),key=device(req.sessionID,clientId);
  if(!c.live)throw new HttpError(409,"This call has already ended.");
  if(!who||!ownsDevice(c,String(viewer),key))throw new HttpError(403,"Call is assigned to another device.");
  const peer=await User.findOne({_id:who==="caller"?c.calleeId:c.callerId,status:"active"});
  if(c.status==="ringing"||(epoch!==undefined&&epoch!==(c.epoch??0))){res.json({...view(c,viewer),peer:peer?safeUser(peer):undefined});return;}
  const now=new Date();
  const updated=await Call.findOneAndUpdate({_id:c._id,status:"accepted",[who+"Key"]:key,...liveFilter(now),$and:[epochFilter(c.epoch??0)]},
    {$inc:{epoch:1},$unset:{offer:1,answer:1},$set:{callerCandidates:[],calleeCandidates:[],[who+"Until"]:new Date(now.getTime()+LEASE_MS)}},{new:true});
  const current=updated??await load(c._id,viewer);
  if(!current.live)throw new HttpError(409,"This call has already ended.");
  res.json({...view(current,viewer),peer:peer?safeUser(peer):undefined});
  if(updated)void signal(String(who==="caller"?c.calleeId:c.callerId),String(c._id));
}));
