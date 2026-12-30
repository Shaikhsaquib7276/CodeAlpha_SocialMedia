import { Router } from "express";
import { Notification, User, Follow } from "./models.js";
import { auth, me, oid, wrap } from "./http.js";
import { graph, visiblePost } from "./social.js";
import { signal } from "./realtime.js";
import {pushToUser} from "./push.js";
import type { Types } from "mongoose";
export async function notify(data: {
  recipientId: Types.ObjectId;
  actorId: Types.ObjectId;
  kind: "like" | "comment" | "follow" | "mention";
  postId?: Types.ObjectId;
  key: string;
}) {
  if (String(data.recipientId) === String(data.actorId)) return;
  try {
    const result = await Notification.updateOne(
      { key: data.key },
      { $setOnInsert: data },
      { upsert: true },
    );
    if (result.upsertedCount) {void signal(String(data.recipientId));void pushToUser(String(data.recipientId),"activity",data.postId?"/posts/"+data.postId:"/notifications",String(data.actorId),{activity:data.kind,eventId:data.key});}
  } catch {
    console.error("Notification creation failed");
  }
}
export const notificationRouter = Router();
notificationRouter.use("/notifications", auth);
notificationRouter.get(
  "/notifications",
  wrap(async (req, res) => {
    const viewer = me(req),
      g = await graph(viewer);
    const rows = await Notification.find({
      recipientId: viewer,
      actorId: { $nin: g.blocked },
      ...(req.query.before ? { _id: { $lt: oid(req.query.before) } } : {}),
    })
      .sort({ _id: -1 })
      .limit(51)
      .lean();
    const actors = await User.find({
      _id: { $in: rows.map((r) => r.actorId) },
      status: "active",
    })
      .select("displayName username")
      .lean();
    const items = [];
    for (const row of rows.slice(0, 50)) {
      const actor = actors.find((a) => String(a._id) === String(row.actorId));
      if (!actor) continue;
      if (row.postId) {
        try {
          await visiblePost(row.postId, viewer);
        } catch {
          continue;
        }
      }
      if (
        row.kind === "follow" &&
        !(await Follow.exists({ followerId: row.actorId, followingId: viewer }))
      )
        continue;
      items.push({
        id: String(row._id),
        actor: {
          id: String(actor._id),
          displayName: actor.displayName,
          username: actor.username,
        },
        kind: row.kind,
        postId: row.postId ? String(row.postId) : undefined,
        read: row.read,
        createdAt: row.createdAt,
      });
    }
    res.json({
      items,
      nextCursor: rows.length > 50 ? String(rows[49]._id) : null,
    });
  }),
);
notificationRouter.patch(
  "/notifications/read-all",
  wrap(async (req, res) => {
    await Notification.updateMany(
      { recipientId: me(req) },
      { $set: { read: true } },
    );
    res.status(204).end();
  }),
);
notificationRouter.patch(
  "/notifications/:id/read",
  wrap(async (req, res) => {
    await Notification.updateOne(
      { _id: oid(req.params.id), recipientId: me(req) },
      { $set: { read: true } },
    );
    res.status(204).end();
  }),
);
