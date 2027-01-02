import {pushToUser} from "./push.js";
import { Router } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import {
  Conversation,
  Message,
  User,
  Block,
  Media,
  DirectReceipt,
  DirectActivity,
} from "./models.js";
import { auth, me, oid, wrap, HttpError, safeUser, objectId } from "./http.js";
import { directKey, mayMessage } from "./phase3-policy.mjs";
import {
  hasMessage,
  samePayload,
  mayChangeMessage,
  isRead,
  activityFlags,
} from "./phase6-policy.mjs";
import { signal } from "./realtime.js";
import { sendMedia } from "./media-storage.js";
import type { Types } from "mongoose";
export const messageRouter = Router();
messageRouter.use("/conversations", auth);
async function eligible(a: Types.ObjectId, b: Types.ObjectId) {
  const [active, blocked] = await Promise.all([
    User.countDocuments({ _id: { $in: [a, b] }, status: "active" }),
    Block.exists({
      $or: [
        { blockerId: a, blockedId: b },
        { blockerId: b, blockedId: a },
      ],
    }),
  ]);
  return mayMessage({ member: true, active: active === 2, blocked: !!blocked });
}
async function conversation(id: Types.ObjectId, viewer: Types.ObjectId) {
  const c = await Conversation.findOne({ _id: id, members: viewer });
  const other = c?.members.find((m) => String(m) !== String(viewer));
  if (!c || !other || !(await eligible(viewer, other)))
    throw new HttpError(404, "Conversation unavailable.");
  return { c, other };
}
const sessionKey = (sid: string, clientId: string) =>
  createHash("sha256")
    .update(sid + ":" + clientId)
    .digest("hex");
const notifyPair = (a: Types.ObjectId, b: Types.ObjectId) => {
  void signal(String(a));
  void signal(String(b));
};
function messageView(m: any, viewer: Types.ObjectId, readId?: string) {
  const deleted = !!m.deletedAt;
  return {
    id: String(m._id),
    senderId: String(m.senderId),
    text: deleted ? "" : (m.text ?? ""),
    hasImage: !deleted && !!m.imageId,
    createdAt: m.createdAt,
    edited: !deleted && !!m.editedAt,
    deleted,
    read:
      !deleted &&
      String(m.senderId) === String(viewer) &&
      isRead(String(m._id), readId),
  };
}
messageRouter.post(
  "/conversations",
  wrap(async (req, res) => {
    const viewer = me(req),
      other = oid(
        z.object({ userId: objectId }).strict().parse(req.body).userId,
      );
    if (String(viewer) === String(other) || !(await eligible(viewer, other)))
      throw new HttpError(404, "Conversation unavailable.");
    const key = directKey(String(viewer), String(other));
    let c;
    try {
      c = await Conversation.findOneAndUpdate(
        { directKey: key },
        { $setOnInsert: { directKey: key, members: [viewer, other] } },
        { upsert: true, new: true },
      );
    } catch (e: any) {
      if (e.code !== 11000) throw e;
      c = await Conversation.findOne({ directKey: key });
    }
    if (!c) throw new HttpError(503, "Please retry.");
    res.json({ id: String(c._id) });
  }),
);
messageRouter.get(
  "/conversations",
  wrap(async (req, res) => {
    const viewer = me(req),
      rows = await Conversation.find({
        members: viewer,
        ...(req.query.before ? { _id: { $lt: oid(req.query.before) } } : {}),
      })
        .sort({ _id: -1 })
        .limit(51)
        .lean();
    // Batch contact/receipt authorization reads and bound concurrent per-chat lookups.
    const page=rows.slice(0,50);
    const peerIds=page.flatMap(c=>c.members.filter(m=>String(m)!==String(viewer)));
    const [users,blocks,receipts]=await Promise.all([
      User.find({_id:{$in:[viewer,...peerIds]},status:"active"}).lean(),
      Block.find({$or:[{blockerId:viewer,blockedId:{$in:peerIds}},{blockedId:viewer,blockerId:{$in:peerIds}}]}).lean(),
      DirectReceipt.find({conversationId:{$in:page.map(c=>c._id)},userId:viewer}).lean()
    ]);
    const usersById=new Map(users.map(u=>[String(u._id),u]));
    const blocked=new Set(blocks.map(b=>String(String(b.blockerId)===String(viewer)?b.blockedId:b.blockerId)));
    const seenByChat=new Map(receipts.map(r=>[String(r.conversationId),r]));
    const items=[];
    for(let offset=0;offset<page.length;offset+=6){
      const batch=await Promise.all(page.slice(offset,offset+6).map(async c=>{
        const other=c.members.find(m=>String(m)!==String(viewer));
        const u=other?usersById.get(String(other)):undefined;
        if(!other||!u||!mayMessage({member:true,active:usersById.has(String(viewer)),blocked:blocked.has(String(other))}))return null;
        const receipt=seenByChat.get(String(c._id));
        const seen=[receipt?.lastSeenId,receipt?.lastReadId].filter(Boolean).sort((a,b)=>String(a).localeCompare(String(b))).at(-1);
        const [latest,unread]=await Promise.all([
          Message.findOne({conversationId:c._id}).sort({_id:-1}).select("text imageId senderId deletedAt createdAt").lean(),
          Message.countDocuments({conversationId:c._id,senderId:other,deletedAt:{$exists:false},...(seen?{_id:{$gt:seen}}:{})})
        ]);
        return {id:String(c._id),other:safeUser(u),updatedAt:c.updatedAt,unread,
          latest:latest?{text:latest.deletedAt?"Message removed":(latest.text??"").slice(0,160),hasImage:!latest.deletedAt&&!!latest.imageId,mine:String(latest.senderId)===String(viewer),createdAt:latest.createdAt}:null};
      }));
      for(const item of batch)if(item)items.push(item);
    }
    res.json({
      items,
      nextCursor: rows.length > 50 ? String(rows[49]._id) : null,
    });
  }),
);
messageRouter.get("/conversations/:id",wrap(async(req,res)=>{
  const {c,other}=await conversation(oid(req.params.id),me(req));
  const peer=await User.findOne({_id:other,status:"active"});
  if(!peer)throw new HttpError(404,"Conversation unavailable.");
  res.json({id:String(c._id),other:safeUser(peer),updatedAt:c.updatedAt});
}));
messageRouter.get(
  "/conversations/:id/messages",
  wrap(async (req, res) => {
    const viewer = me(req),
      { c, other } = await conversation(oid(req.params.id), viewer);
    const [rows, receipt, ownReceipt] = await Promise.all([
      Message.find({
        conversationId: c._id,
        ...(req.query.before ? { _id: { $lt: oid(req.query.before) } } : {}),
      })
        .sort({ _id: -1 })
        .limit(51)
        .lean(),
      DirectReceipt.findOne({ conversationId: c._id, userId: other }).lean(),
      DirectReceipt.findOne({ conversationId: c._id, userId: viewer }).lean(),
    ]);
    res.json({
      items: rows
        .slice(0, 50)
        .map((m) =>
          messageView(
            m,
            viewer,
            receipt?.lastReadId ? String(receipt.lastReadId) : undefined,
          ),
        ),
      nextCursor: rows.length > 50 ? String(rows[49]._id) : null,
      ownLastReadId: ownReceipt?.lastReadId ? String(ownReceipt.lastReadId) : null,
      ownLastSeenId: [ownReceipt?.lastSeenId,ownReceipt?.lastReadId].filter(Boolean).map(String).sort().at(-1)??null,
    });
  }),
);
const input = z
  .object({
    clientId: z.string().uuid(),
    text: z.string().trim().max(2000).default(""),
    imageId: objectId.optional(),
  })
  .strict()
  .refine((d) => hasMessage(d.text, d.imageId), "Add text or an image.");
messageRouter.post(
  "/conversations/:id/messages",
  wrap(async (req, res) => {
    const viewer = me(req),
      { c, other } = await conversation(oid(req.params.id), viewer),
      data = input.parse(req.body);
    const payload = {
      clientId: data.clientId,
      text: data.text,
      imageId: data.imageId ? oid(data.imageId) : undefined,
    };
    if (
      payload.imageId &&
      !(await Media.exists({ _id: payload.imageId, ownerId: viewer }))
    )
      throw new HttpError(400, "Invalid image.");
    let m,created=false;
    try {
      m = await Message.create({
        ...payload,
        conversationId: c._id,
        senderId: viewer,
      });
      created=true;
    } catch (e: any) {
      if (e.code !== 11000) throw e;
      m = await Message.findOne({
        conversationId: c._id,
        senderId: viewer,
        clientId: data.clientId,
      });
      if (!m || !samePayload(m, payload))
        throw new HttpError(409, "Message identifier already used.");
    }
    await Conversation.updateOne(
      { _id: c._id },
      { $set: { updatedAt: new Date() } },
    );
    notifyPair(viewer, other);
    res.status(201).json(messageView(m, viewer));
    if(created)void pushToUser(String(other),"message","/messages/"+c._id,String(viewer),{chatId:String(c._id),text:payload.text,image:!!payload.imageId});
  }),
);
messageRouter.get(
  "/conversations/:id/messages/:messageId/image",
  wrap(async (req, res) => {
    const { c } = await conversation(oid(req.params.id), me(req));
    const m = await Message.findOne({
      _id: oid(req.params.messageId),
      conversationId: c._id,
      deletedAt: { $exists: false },
    });
    if (
      !m?.imageId ||
      !(await Media.exists({ _id: m.imageId, ownerId: m.senderId }))
    )
      throw new HttpError(404, "Image unavailable.");
    await sendMedia(req,res,"image",String(m.imageId));
  }),
);
messageRouter.patch(
  "/conversations/:id/messages/:messageId",
  wrap(async (req, res) => {
    const viewer = me(req),
      { c, other } = await conversation(oid(req.params.id), viewer),
      messageId = oid(req.params.messageId);
    const { text } = z
      .object({ text: z.string().trim().max(2000) })
      .strict()
      .parse(req.body);
    const m = await Message.findOne({ _id: messageId, conversationId: c._id });
    if (
      !m ||
      !mayChangeMessage({
        viewer: String(viewer),
        sender: String(m.senderId),
        available: true,
        deleted: !!m.deletedAt,
      })
    )
      throw new HttpError(404, "Message unavailable.");
    if (!hasMessage(text, m.imageId ? String(m.imageId) : undefined))
      throw new HttpError(400, "A message cannot be empty.");
    const saved = await Message.findOneAndUpdate(
      {
        _id: messageId,
        conversationId: c._id,
        senderId: viewer,
        deletedAt: { $exists: false },
      },
      { $set: { text, editedAt: new Date() } },
      { new: true, runValidators: true },
    );
    if (!saved) throw new HttpError(404, "Message unavailable.");
    notifyPair(viewer, other);
    res.json(messageView(saved, viewer));
  }),
);
messageRouter.delete(
  "/conversations/:id/messages/:messageId",
  wrap(async (req, res) => {
    const viewer = me(req),
      { c, other } = await conversation(oid(req.params.id), viewer),
      messageId = oid(req.params.messageId);
    const m = await Message.findOne({
      _id: messageId,
      conversationId: c._id,
      senderId: viewer,
    });
    if (!m) throw new HttpError(404, "Message unavailable.");
    if (!m.deletedAt) {
      await Message.updateOne(
        {
          _id: messageId,
          conversationId: c._id,
          senderId: viewer,
          deletedAt: { $exists: false },
        },
        {
          $set: { text: "", deletedAt: new Date() },
          $unset: { imageId: 1, editedAt: 1 },
        },
      );
      notifyPair(viewer, other);
    }
    res.status(204).end();
  }),
);
messageRouter.put("/conversations/:id/seen",wrap(async(req,res)=>{
 const viewer=me(req),{c,other}=await conversation(oid(req.params.id),viewer);
 const messageId=oid(z.object({messageId:objectId}).strict().parse(req.body).messageId);
 if(!await Message.exists({_id:messageId,conversationId:c._id,senderId:other,deletedAt:{$exists:false}}))throw new HttpError(404,"Message unavailable.");
 const filter={conversationId:c._id,userId:viewer};
 let changed=false;
 try{const result=await DirectReceipt.updateOne(filter,{$max:{lastSeenId:messageId},$setOnInsert:filter},{upsert:true});changed=!!(result.modifiedCount||result.upsertedCount);}
 catch(e:any){if(e.code!==11000)throw e;changed=!!(await DirectReceipt.updateOne(filter,{$max:{lastSeenId:messageId}})).modifiedCount;}
 if(changed)void signal(String(viewer));
 res.status(204).end();
}));
messageRouter.put(
  "/conversations/:id/read",
  wrap(async (req, res) => {
    const viewer = me(req),
      { c, other } = await conversation(oid(req.params.id), viewer);
    const messageId = oid(
      z.object({ messageId: objectId }).strict().parse(req.body).messageId,
    );
    if (
      !(await Message.exists({
        _id: messageId,
        conversationId: c._id,
        senderId: other,
        deletedAt: { $exists: false },
      }))
    )
      throw new HttpError(404, "Message unavailable.");
    const filter = { conversationId: c._id, userId: viewer };
    let changed = false;
    try {
      const r = await DirectReceipt.updateOne(
        filter,
        { $max: { lastReadId: messageId, lastSeenId: messageId }, $setOnInsert: filter },
        { upsert: true },
      );
      changed = !!(r.modifiedCount || r.upsertedCount);
    } catch (e: any) {
      if (e.code !== 11000) throw e;
      changed = !!(
        await DirectReceipt.updateOne(filter, {
          $max: { lastReadId: messageId, lastSeenId: messageId },
        })
      ).modifiedCount;
    }
    if (changed) notifyPair(viewer, other);
    res.status(204).end();
  }),
);
messageRouter.get(
  "/conversations/:id/activity",
  wrap(async (req, res) => {
    const { c, other } = await conversation(oid(req.params.id), me(req)),
      now = new Date();
    const [active, typing] = await Promise.all([
      DirectActivity.findOne({
        conversationId: c._id,
        userId: other,
        expiresAt: { $gt: now },
      })
        .select("expiresAt")
        .lean(),
      DirectActivity.findOne({
        conversationId: c._id,
        userId: other,
        expiresAt: { $gt: now },
        typingUntil: { $gt: now },
      })
        .select("expiresAt typingUntil")
        .lean(),
    ]);
    const flags = activityFlags(
      active?.expiresAt?.getTime() ?? 0,
      typing?.typingUntil?.getTime() ?? 0,
      Date.now(),
    );
    res.json(flags);
  }),
);
messageRouter.put(
  "/conversations/:id/activity",
  wrap(async (req, res) => {
    const viewer = me(req),
      { c } = await conversation(oid(req.params.id), viewer);
    const d = z
        .object({ clientId: z.string().uuid(), typing: z.boolean() })
        .strict()
        .parse(req.body),
      now = Date.now();
    const filter = {
      conversationId: c._id,
      userId: viewer,
      sessionKey: sessionKey(req.sessionID, d.clientId),
    };
    const dates = {
      expiresAt: new Date(now + 16000),
      typingUntil: new Date(d.typing ? now + 6000 : now),
    };
    try {
      await DirectActivity.updateOne(
        filter,
        { $set: dates, $setOnInsert: filter },
        { upsert: true },
      );
    } catch (e: any) {
      if (e.code !== 11000) throw e;
      await DirectActivity.updateOne(filter, { $set: dates });
    }
    res.status(204).end();
  }),
);
messageRouter.delete(
  "/conversations/:id/activity",
  wrap(async (req, res) => {
    const viewer = me(req),
      id = oid(req.params.id),
      { clientId } = z
        .object({ clientId: z.string().uuid() })
        .strict()
        .parse(req.body);
    // Clearing your own heartbeat stays possible even after a block or conversation removal.
    await DirectActivity.deleteOne({
      conversationId: id,
      userId: viewer,
      sessionKey: sessionKey(req.sessionID, clientId),
    });
    res.status(204).end();
  }),
);
