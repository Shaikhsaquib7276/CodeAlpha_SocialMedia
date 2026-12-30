import {pushToUser} from "./push.js";
import { Router } from "express";
import mongoose, { Schema, Types } from "mongoose";
import { z } from "zod";
import { auth, me, oid, wrap, HttpError, safeUser, objectId } from "./http.js";
import { User, Media, Block, Follow } from "./models.js";
import { graph } from "./social.js";
import { sendMedia } from "./media-storage.js";
import { signal } from "./realtime.js";
import { canViewStory, canUseGroup } from "./phase4-policy.mjs";
import {
  mayManageGroup,
  mayRemoveMember,
  mayTransferOwner,
  mayLeaveGroup,
} from "./phase9-policy.mjs";
const ref = { type: Schema.Types.ObjectId, required: true };
const storySchema = new Schema(
  {
    authorId: ref,
    text: { type: String, default: "" },
    mediaId: Schema.Types.ObjectId,
    visibility: {
      type: String,
      enum: ["public", "followers", "only-me"],
      required: true,
    },
    expiresAt: { type: Date, required: true },
    highlight: { type: Boolean, default: false },
  },
  { timestamps: true },
);
storySchema.index({ authorId: 1, createdAt: -1 });
storySchema.index({ expiresAt: 1, highlight: 1 });
const viewSchema = new Schema(
  { storyId: ref, viewerId: ref },
  { timestamps: true },
);
viewSchema.index({ storyId: 1, viewerId: 1 }, { unique: true });
const groupSchema = new Schema(
  {
    name: { type: String, required: true },
    ownerId: ref,
    members: { type: [Schema.Types.ObjectId], required: true },
  },
  { timestamps: true },
);
groupSchema.index({ members: 1, _id: -1 });
const messageSchema = new Schema(
  {
    groupId: ref,
    senderId: ref,
    clientId: { type: String, required: true },
    text: { type: String, required: true },
  },
  { timestamps: true },
);
messageSchema.index({ groupId: 1, _id: -1 });
messageSchema.index({ groupId: 1, senderId: 1, clientId: 1 }, { unique: true });
const receiptSchema = new Schema(
  { groupId: ref, userId: ref, lastReadId: ref },
  { timestamps: true },
);
receiptSchema.index({ groupId: 1, userId: 1 }, { unique: true });
const Story = mongoose.model("Story", storySchema),
  StoryView = mongoose.model("StoryView", viewSchema),
  Group = mongoose.model("Group", groupSchema),
  GroupMessage = mongoose.model("GroupMessage", messageSchema),
  GroupReceipt = mongoose.model("GroupReceipt", receiptSchema);
export const initPhase4 = () =>
  Promise.all([
    Story.init(),
    StoryView.init(),
    Group.init(),
    GroupMessage.init(),
    GroupReceipt.init(),
  ]);
export const phase4 = Router();
const same = (a: unknown, b: unknown) => String(a) === String(b);
async function storyAccess(story: any, viewer: Types.ObjectId) {
  const [author, g] = await Promise.all([
    User.findOne({ _id: story.authorId, status: "active" }).lean(),
    graph(viewer),
  ]);
  return author &&
    canViewStory({
      viewer: String(viewer),
      author: String(story.authorId),
      visibility: story.visibility,
      privateAccount: author.privateAccount,
      following: g.following.some((x) => same(x, story.authorId)),
      blocked: g.blocked.some((x) => same(x, story.authorId)),
      expiresAt: story.expiresAt,
      highlight: story.highlight,
    })
    ? author
    : null;
}
async function getStory(id: Types.ObjectId, viewer: Types.ObjectId) {
  const s = await Story.findById(id);
  if (!s || !(await storyAccess(s, viewer)))
    throw new HttpError(404, "Story unavailable.");
  return s;
}
phase4.get(
  "/stories",
  auth,
  wrap(async (req, res) => {
    const viewer = me(req),
      g = await graph(viewer),
      authors = await User.find({
        status: "active",
        _id: { $nin: g.blocked },
        $or: [
          { _id: viewer },
          { _id: { $in: g.following } },
          { privateAccount: false },
        ],
      })
        .select("_id")
        .lean();
    const rows = await Story.find({
      authorId: { $in: authors.map((a) => a._id) },
      $and: [
        { $or: [{ expiresAt: { $gt: new Date() } }, { highlight: true }] },
        {
          $or: [
            { authorId: viewer },
            { visibility: "public" },
            { visibility: "followers", authorId: { $in: g.following } },
          ],
        },
      ],
      ...(req.query.before ? { _id: { $lt: oid(req.query.before) } } : {}),
    })
      .sort({ _id: -1 })
      .limit(31);
    const items = [];
    for (const s of rows.slice(0, 30)) {
      const a = await storyAccess(s, viewer);
      if (a)
        items.push({
          id: String(s._id),
          author: safeUser(a),
          text: s.text,
          hasMedia: !!s.mediaId,
          highlight: s.highlight,
          expiresAt: s.expiresAt,
          visibility: s.visibility,
        });
    }
    res.json({
      items,
      nextCursor: rows.length > 30 ? String(rows[29]._id) : null,
    });
  }),
);
phase4.post(
  "/stories",
  auth,
  wrap(async (req, res) => {
    const data = z
      .object({
        text: z.string().trim().max(500).default(""),
        mediaId: objectId.optional(),
        visibility: z
          .enum(["public", "followers", "only-me"])
          .default("followers"),
      })
      .strict()
      .parse(req.body);
    if (!data.text && !data.mediaId)
      throw new HttpError(400, "Add text or an image.");
    if (
      data.mediaId &&
      !(await Media.exists({ _id: oid(data.mediaId), ownerId: me(req) }))
    )
      throw new HttpError(400, "Invalid media.");
    if ((await Story.countDocuments({ authorId: me(req) })) >= 500)
      throw new HttpError(429, "Story quota reached. Delete old stories.");
    const s = await Story.create({
      ...data,
      authorId: me(req),
      expiresAt: new Date(Date.now() + 86400000),
    });
    res.status(201).json({ id: String(s._id) });
  }),
);
phase4.get(
  "/stories/:id/media",
  auth,
  wrap(async (req, res) => {
    const s = await getStory(oid(req.params.id), me(req));
    if (
      !s.mediaId ||
      !(await Media.exists({ _id: s.mediaId, ownerId: s.authorId }))
    )
      throw new HttpError(404, "Media unavailable.");
    await sendMedia(req,res,"image",String(s.mediaId));
  }),
);
phase4.put(
  "/stories/:id/view",
  auth,
  wrap(async (req, res) => {
    const s = await getStory(oid(req.params.id), me(req));
    if (!same(s.authorId, me(req)))
      try {
        await StoryView.updateOne(
          { storyId: s._id, viewerId: me(req) },
          { $setOnInsert: { storyId: s._id, viewerId: me(req) } },
          { upsert: true },
        );
      } catch (e: any) {
        if (e.code !== 11000) throw e;
      }
    res.status(204).end();
  }),
);
phase4.get(
  "/stories/:id/viewers",
  auth,
  wrap(async (req, res) => {
    const viewer = me(req),
      s = await Story.findOne({ _id: oid(req.params.id), authorId: viewer });
    if (!s) throw new HttpError(404, "Story unavailable.");
    const g = await graph(viewer),
      rows = await StoryView.find({
        storyId: s._id,
        viewerId: { $nin: g.blocked },
        ...(req.query.before ? { _id: { $lt: oid(req.query.before) } } : {}),
      })
        .sort({ _id: -1 })
        .limit(51);
    const users = await User.find({
      _id: { $in: rows.slice(0, 50).map((r) => r.viewerId) },
      status: "active",
    });
    res.json({
      items: users.map(safeUser),
      nextCursor: rows.length > 50 ? String(rows[49]._id) : null,
    });
  }),
);
phase4.patch(
  "/stories/:id",
  auth,
  wrap(async (req, res) => {
    const { highlight } = z
      .object({ highlight: z.boolean() })
      .strict()
      .parse(req.body);
    const s = await Story.findOneAndUpdate(
      {
        _id: oid(req.params.id),
        authorId: me(req),
        ...(highlight
          ? { $or: [{ expiresAt: { $gt: new Date() } }, { highlight: true }] }
          : {}),
      },
      { $set: { highlight } },
      { new: true },
    );
    if (!s) throw new HttpError(404, "Story unavailable or expired.");
    res.json({ highlight: s.highlight });
  }),
);
phase4.delete(
  "/stories/:id",
  auth,
  wrap(async (req, res) => {
    const s = await Story.findOneAndDelete({
      _id: oid(req.params.id),
      authorId: me(req),
    });
    if (!s) throw new HttpError(404, "Story unavailable.");
    await StoryView.deleteMany({ storyId: s._id });
    res.status(204).end();
  }),
);
async function groupAllowed(members: Types.ObjectId[], viewer: Types.ObjectId) {
  const [active, blocks] = await Promise.all([
    User.find({ _id: { $in: members }, status: "active" }).select("_id"),
    Block.find({ blockerId: { $in: members }, blockedId: { $in: members } }),
  ]);
  return canUseGroup({
    viewer: String(viewer),
    members: members.map(String),
    active: active.map((u) => String(u._id)),
    blockedPairs: blocks.map((b) => [String(b.blockerId), String(b.blockedId)]),
  });
}
async function getGroup(id: Types.ObjectId, viewer: Types.ObjectId) {
  const g = await Group.findOne({ _id: id, members: viewer });
  if (!g || !(await groupAllowed(g.members, viewer)))
    throw new HttpError(404, "Group unavailable.");
  return g;
}
// Only eligible mutual contacts are offered in the group picker.
phase4.get("/groups/eligible",auth,wrap(async(req,res)=>{
  const viewer=me(req), q=z.string().trim().max(60).default("").parse(req.query.q);
  const g=await graph(viewer);
  const incoming=await Follow.find({followingId:viewer,status:"accepted",followerId:{$in:g.following}}).select("followerId").lean();
  const blocked=new Set(g.blocked.map(String));
  const eligible=incoming.map(f=>f.followerId).filter(id=>String(id)!==String(viewer)&&!blocked.has(String(id)));
  const escaped=q.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  const people=await User.find({status:"active",_id:{$in:eligible},...(q?{$or:[{username:{$regex:escaped,$options:"i"}},{displayName:{$regex:escaped,$options:"i"}}]}:{})}).sort({username:1}).limit(50).lean();
  res.json({items:people.map(safeUser)});
}));
phase4.post(
  "/groups",
  auth,
  wrap(async (req, res) => {
    const d = z
      .object({
        name: z.string().trim().min(1).max(60),
        members: z.array(objectId).min(1).max(11),
      })
      .strict()
      .parse(req.body);
    const viewer = me(req),
      members = [
        ...new Set([String(viewer), ...d.members.map((x) => String(oid(x)))]),
      ].map(oid);
    if (members.length < 2 || !(await groupAllowed(members, viewer)))
      throw new HttpError(
        400,
        "Select at least one eligible contact other than yourself.",
      );
    const others = members.filter((id) => !same(id, viewer));
    const mutual = await Follow.countDocuments({
      status: "accepted",
      $or: [
        { followerId: viewer, followingId: { $in: others } },
        { followingId: viewer, followerId: { $in: others } },
      ],
    });
    if (mutual !== others.length * 2)
      throw new HttpError(403, "Group members must mutually follow you.");
    if ((await Group.countDocuments({ ownerId: viewer })) >= 50)
      throw new HttpError(429, "Group quota reached.");
    const g = await Group.create({ name: d.name, ownerId: viewer, members });
    for (const id of members) void signal(String(id));
    res.status(201).json({ id: String(g._id) });
  }),
);
phase4.get(
  "/groups",
  auth,
  wrap(async (req, res) => {
    const viewer = me(req),
      rows = await Group.find({
        members: viewer,
        ...(req.query.before ? { _id: { $lt: oid(req.query.before) } } : {}),
      })
        .sort({ _id: -1 })
        .limit(31);
    const items = [];
    for (const g of rows.slice(0, 30)) {
      const available = await groupAllowed(g.members, viewer);
      items.push({
        id: String(g._id),
        name: available ? g.name : "Unavailable group",
        members: available ? g.members.map(String) : [],
        isOwner: same(g.ownerId, viewer),
        available,
      });
    }
    res.json({
      items,
      nextCursor: rows.length > 30 ? String(rows[29]._id) : null,
    });
  }),
);
phase4.get(
  "/groups/:id/messages",
  auth,
  wrap(async (req, res) => {
    const viewer = me(req),
      g = await getGroup(oid(req.params.id), viewer),
      rows = await GroupMessage.find({
        groupId: g._id,
        ...(req.query.before ? { _id: { $lt: oid(req.query.before) } } : {}),
      })
        .sort({ _id: -1 })
        .limit(51);
    const [users, receipts] = await Promise.all([
      User.find({ _id: { $in: g.members }, status: "active" }),
      GroupReceipt.find({ groupId: g._id, userId: { $in: g.members } }),
    ]);
    res.json({
      items: rows
        .slice(0, 50)
        .map((m) => ({
          id: String(m._id),
          senderId: String(m.senderId),
          sender:
            users.find((u) => same(u._id, m.senderId))?.displayName ?? "Member",
          text: m.text,
          createdAt: m.createdAt,
          readBy: receipts.filter(
            (r) =>
              !same(r.userId, m.senderId) &&
              String(r.lastReadId) >= String(m._id),
          ).length,
        })),
      nextCursor: rows.length > 50 ? String(rows[49]._id) : null,
    });
  }),
);
phase4.post(
  "/groups/:id/messages",
  auth,
  wrap(async (req, res) => {
    const viewer = me(req),
      g = await getGroup(oid(req.params.id), viewer),
      d = z
        .object({
          clientId: z.string().uuid(),
          text: z.string().trim().min(1).max(2000),
        })
        .strict()
        .parse(req.body);
    let m,created=false;
    try {
      m = await GroupMessage.create({ ...d, groupId: g._id, senderId: viewer });
      created=true;
    } catch (e: any) {
      if (e.code !== 11000) throw e;
      m = await GroupMessage.findOne({
        groupId: g._id,
        senderId: viewer,
        clientId: d.clientId,
      });
      if (!m || m.text !== d.text)
        throw new HttpError(409, "Message identifier already used.");
    }
    for (const id of g.members) void signal(String(id));
    res.status(201).json({ id: String(m._id) });
    if(created)for(const member of g.members)if(!same(member,viewer))void pushToUser(String(member),"group","/groups?chat="+g._id,String(viewer),{chatId:String(g._id),groupName:g.name,text:d.text});
  }),
);
phase4.put(
  "/groups/:id/read",
  auth,
  wrap(async (req, res) => {
    const viewer = me(req),
      g = await getGroup(oid(req.params.id), viewer),
      id = oid(
        z.object({ messageId: objectId }).strict().parse(req.body).messageId,
      );
    if (!(await GroupMessage.exists({ _id: id, groupId: g._id })))
      throw new HttpError(404, "Message unavailable.");
    const filter = { groupId: g._id, userId: viewer };
    let changed = false;
    try {
      const result = await GroupReceipt.updateOne(
        filter,
        { $max: { lastReadId: id }, $setOnInsert: filter },
        { upsert: true },
      );
      changed = !!(result.modifiedCount || result.upsertedCount);
    } catch (e: any) {
      if (e.code !== 11000) throw e;
      changed = !!(
        await GroupReceipt.updateOne(filter, { $max: { lastReadId: id } })
      ).modifiedCount;
    }
    if (changed)
      for (const member of g.members)
        if (!same(member, viewer)) void signal(String(member));
    res.status(204).end();
  }),
);

function ownerInput(
  g: { ownerId: Types.ObjectId; members: Types.ObjectId[] },
  viewer: Types.ObjectId,
) {
  return {
    owner: String(g.ownerId),
    viewer: String(viewer),
    members: g.members.map(String),
  };
}
async function managedGroup(id: Types.ObjectId, viewer: Types.ObjectId) {
  const g = await Group.findOne({ _id: id, members: viewer });
  if (!g || !mayManageGroup(ownerInput(g, viewer)))
    throw new HttpError(404, "Group management unavailable.");
  return g;
}
phase4.get(
  "/groups/:id/management",
  auth,
  wrap(async (req, res) => {
    const viewer = me(req),
      g = await managedGroup(oid(req.params.id), viewer),
      graphData = await graph(viewer);
    const visibleIds = g.members.filter(
      (id) => !graphData.blocked.some((b) => same(b, id)),
    );
    const people = await User.find({
      _id: { $in: visibleIds },
      status: "active",
    }).select("displayName username");
    res.json({
      id: String(g._id),
      name: g.name,
      members: g.members.map((id) => {
        const u = people.find((p) => same(p._id, id));
        return {
          id: String(id),
          displayName: u?.displayName ?? "Unavailable member",
          username: u?.username ?? null,
          canTransfer: !!u && !same(id, viewer),
        };
      }),
    });
  }),
);
phase4.patch(
  "/groups/:id/management",
  auth,
  wrap(async (req, res) => {
    const viewer = me(req),
      g = await managedGroup(oid(req.params.id), viewer);
    const d = z
      .discriminatedUnion("action", [
        z
          .object({
            action: z.literal("rename"),
            name: z.string().trim().min(1).max(60),
          })
          .strict(),
        z.object({ action: z.literal("remove"), userId: objectId }).strict(),
        z.object({ action: z.literal("transfer"), userId: objectId }).strict(),
      ])
      .parse(req.body);
    const filter = { _id: g._id, ownerId: viewer, members: g.members };
    let result;
    if (d.action === "rename")
      result = await Group.updateOne(filter, { $set: { name: d.name } });
    else {
      const target = oid(d.userId),
        input = { ...ownerInput(g, viewer), target: String(target) };
      if (d.action === "remove") {
        if (!mayRemoveMember(input))
          throw new HttpError(400, "Choose another current group member.");
        result = await Group.updateOne(filter, { $pull: { members: target } });
      } else {
        const [active, blocked] = await Promise.all([
          User.exists({ _id: target, status: "active" }),
          Block.exists({
            $or: [
              { blockerId: viewer, blockedId: target },
              { blockerId: target, blockedId: viewer },
            ],
          }),
        ]);
        if (!mayTransferOwner({ ...input, eligible: !!active && !blocked }))
          throw new HttpError(
            400,
            "Choose an active, unblocked current member.",
          );
        result = await Group.updateOne(filter, { $set: { ownerId: target } });
      }
    }
    if (!result.matchedCount)
      throw new HttpError(
        409,
        "Group membership changed. Refresh and try again.",
      );
    for (const member of g.members) void signal(String(member));
    res.status(204).end();
  }),
);
phase4.delete(
  "/groups/:id/membership",
  auth,
  wrap(async (req, res) => {
    const viewer = me(req),
      g = await Group.findOne({ _id: oid(req.params.id), members: viewer });
    if (!g) throw new HttpError(404, "Group unavailable.");
    if (!mayLeaveGroup(ownerInput(g, viewer)))
      throw new HttpError(
        409,
        "Transfer ownership to another member before leaving.",
      );
    const result = await Group.updateOne(
      { _id: g._id, ownerId: g.ownerId, members: g.members },
      { $pull: { members: viewer } },
    );
    if (!result.matchedCount)
      throw new HttpError(
        409,
        "Group membership changed. Refresh and try again.",
      );
    for (const member of g.members) void signal(String(member));
    res.status(204).end();
  }),
);
