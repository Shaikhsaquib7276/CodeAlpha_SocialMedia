import { Router } from "express";
import mongoose, { Schema } from "mongoose";
import { z } from "zod";
import path from "node:path";
import rateLimit from "express-rate-limit";
import { User, Post, Media, Comment, Reaction } from "./models.js";
import { auth, wrap, me, oid, objectId, HttpError, safeUser } from "./http.js";
import { graph, visiblePost } from "./social.js";
import { config } from "./config.js";
import {
  roleAllows,
  publicReview,
  profileMediaAllowed,
  suspensionAllowed,
} from "./phase5-policy.mjs";
const ref = { type: Schema.Types.ObjectId, required: true };
const reasons = [
  "spam",
  "harassment",
  "impersonation",
  "hate",
  "threat",
  "sexual-content",
  "fraud",
  "copyright",
  "other",
] as const;
const actions = ["dismiss", "remove-post", "suspend-user"] as const;
const reportSchema = new Schema(
  {
    reporterId: ref,
    targetId: ref,
    targetType: { type: String, enum: ["user", "post"], required: true },
    reason: { type: String, enum: reasons, required: true },
    details: { type: String, maxlength: 500, default: "" },
    status: {
      type: String,
      enum: ["pending", "processing", "resolved", "failed"],
      default: "pending",
    },
    actorId: Schema.Types.ObjectId,
    action: { type: String, enum: actions },
    note: { type: String, maxlength: 500 },
    resolvedAt: Date,
    failure: String,
  },
  { timestamps: true },
);
reportSchema.index(
  { reporterId: 1, targetType: 1, targetId: 1 },
  { unique: true },
);
reportSchema.index({ status: 1, _id: -1 });
const Report = mongoose.model("Report", reportSchema);
export const initPhase5 = () => Report.init();
export const phase5 = Router();
const slotSchema = z.enum(["avatar", "cover"]);
const fieldFor = (slot: "avatar" | "cover") =>
  slot === "avatar" ? "avatarMediaId" : "coverMediaId";
phase5.put(
  "/profile-media",
  auth,
  wrap(async (req, res) => {
    const { slot, mediaId } = z
      .object({ slot: slotSchema, mediaId: objectId.nullable() })
      .strict()
      .parse(req.body);
    const viewer = me(req),
      field = fieldFor(slot);
    if (
      mediaId &&
      !(await Media.exists({ _id: oid(mediaId), ownerId: viewer }))
    )
      throw new HttpError(400, "Invalid image.");
    const user = await User.findOneAndUpdate(
      { _id: viewer, status: "active" },
      mediaId
        ? { $set: { [field]: oid(mediaId) } }
        : { $unset: { [field]: 1 } },
      { new: true, runValidators: true },
    );
    if (!user) throw new HttpError(401, "Please sign in.");
    res.json({
      user: {
        ...safeUser(user),
        role: user.role,
        emailVerified: !!user.emailVerified,
      },
    });
  }),
);
phase5.get(
  "/users/:id/profile-media/:slot",
  auth,
  wrap(async (req, res) => {
    const viewer = me(req),
      id = oid(req.params.id),
      slot = slotSchema.parse(req.params.slot);
    const [user, g] = await Promise.all([User.findById(id), graph(viewer)]);
    if (
      !user ||
      !profileMediaAllowed({
        viewer: String(viewer),
        owner: String(id),
        privateAccount: user.privateAccount,
        following: g.following.some((x) => String(x) === String(id)),
        blocked: g.blocked.some((x) => String(x) === String(id)),
        active: user.status === "active",
      })
    )
      throw new HttpError(404, "Image unavailable.");
    const assetId = user[fieldFor(slot)];
    if (!assetId || !(await Media.exists({ _id: assetId, ownerId: id })))
      throw new HttpError(404, "Image unavailable.");
    res
      .type("webp")
      .set("Cache-Control", "private, no-store")
      .sendFile(
        path.resolve(config.MEDIA_DIR, String(assetId) + ".webp"),
        (e) => {
          if (e && !res.headersSent) res.status(404).end();
        },
      );
  }),
);
const reportLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.session.userId),
  message: { error: "Report limit reached. Try again later." },
});
phase5.post(
  "/reports",
  auth,
  reportLimit,
  wrap(async (req, res) => {
    const data = z
      .object({
        targetType: z.enum(["user", "post"]),
        targetId: objectId,
        reason: z.enum(reasons),
        details: z.string().trim().max(500).default(""),
      })
      .strict()
      .parse(req.body);
    const reporterId = me(req),
      targetId = oid(data.targetId);
    if (data.targetType === "post") {
      const post = await visiblePost(targetId, reporterId);
      if (String(post.authorId) === String(reporterId))
        throw new HttpError(400, "Cannot report your own post.");
    } else {
      if (String(targetId) === String(reporterId))
        throw new HttpError(400, "Cannot report your own account.");
      if (!(await User.exists({ _id: targetId, status: "active" })))
        throw new HttpError(404, "Account unavailable.");
    }
    try {
      await Report.create({ ...data, reporterId, targetId });
    } catch (e: any) {
      if (e.code !== 11000) throw e;
      res.status(409).json({ error: "You already reported this item." });
      return;
    }
    res.status(201).json({ submitted: true });
  }),
);
async function staff(id: ReturnType<typeof me>) {
  const u = await User.findOne({
    _id: id,
    status: "active",
    role: { $in: ["admin", "moderator"] },
  }).select("role");
  if (!u) throw new HttpError(403, "Staff access required.");
  return u;
}
phase5.get(
  "/moderation/summary",
  auth,
  wrap(async (req, res) => {
    await staff(me(req));
    const [
      users,
      posts,
      comments,
      reactions,
      pending,
      resolved,
      processing,
      failed,
      suspended,
    ] = await Promise.all([
      User.countDocuments(),
      Post.countDocuments({ status: "active" }),
      Comment.countDocuments(),
      Reaction.countDocuments(),
      Report.countDocuments({ status: "pending" }),
      Report.countDocuments({ status: "resolved" }),
      Report.countDocuments({ status: "processing" }),
      Report.countDocuments({ status: "failed" }),
      User.countDocuments({ status: "suspended" }),
    ]);
    res.json({
      users,
      posts,
      comments,
      reactions,
      pending,
      resolved,
      processing,
      failed,
      suspended,
    });
  }),
);
phase5.get(
  "/moderation/reports",
  auth,
  wrap(async (req, res) => {
    await staff(me(req));
    const status = z
      .enum(["pending", "processing", "resolved", "failed"])
      .default("pending")
      .parse(req.query.status);
    const rows = await Report.find({
      status,
      ...(req.query.before ? { _id: { $lt: oid(req.query.before) } } : {}),
    })
      .sort({ _id: -1 })
      .limit(31)
      .lean();
    const items = await Promise.all(
      rows.slice(0, 30).map(async (r) => {
        let preview: string | null = null,
          canRemove = false,
          targetLabel: string | null = null,
          canSuspend = false;
        if (r.targetType === "post") {
          const p = await Post.findById(r.targetId)
            .select("authorId text visibility status")
            .lean();
          const a = p
            ? await User.findById(p.authorId)
                .select("privateAccount status")
                .lean()
            : null;
          if (publicReview(p, a)) {
            preview = p?.text ?? "";
            canRemove = true;
          }
        } else {
          const u = await User.findById(r.targetId)
            .select("username displayName role status")
            .lean();
          if (u) {
            targetLabel = "@" + u.username + " · " + u.displayName;
            canSuspend = u.role === "user" && u.status === "active";
          }
        }
        return {
          id: String(r._id),
          targetType: r.targetType,
          targetId: String(r.targetId),
          reason: r.reason,
          details: r.details,
          status: r.status,
          action: r.action,
          note: r.note,
          actorId: r.actorId ? String(r.actorId) : null,
          createdAt: r.createdAt,
          resolvedAt: r.resolvedAt,
          preview,
          targetLabel,
          canRemove,
          canSuspend,
          failure: r.failure,
        };
      }),
    );
    res.json({
      items,
      nextCursor: rows.length > 30 ? String(rows[29]._id) : null,
    });
  }),
);
phase5.patch(
  "/moderation/reports/:id",
  auth,
  wrap(async (req, res) => {
    const actor = await staff(me(req)),
      id = oid(req.params.id);
    const data = z
      .object({
        action: z.enum(actions),
        note: z.string().trim().min(3).max(500),
      })
      .strict()
      .parse(req.body);
    const existing = await Report.findById(id);
    if (!existing) throw new HttpError(404, "Report unavailable.");
    if (!roleAllows(actor.role ?? "", data.action, existing.targetType))
      throw new HttpError(403, "Action not permitted.");
    if (existing.status === "resolved") {
      if (
        String(existing.actorId) === String(actor._id) &&
        existing.action === data.action
      ) {
        res.json({ resolved: true });
        return;
      }
      throw new HttpError(409, "Report already resolved.");
    }
    const claim = await Report.findOneAndUpdate(
      {
        _id: id,
        $or: [
          { status: "pending" },
          ...(data.action === "dismiss" ? [{ status: "failed" }] : []),
          { status: "processing", actorId: actor._id, action: data.action },
        ],
      },
      {
        $set: {
          status: "processing",
          actorId: actor._id,
          action: data.action,
          note: data.note,
        },
        $unset: { failure: 1 },
      },
      { new: true },
    );
    if (!claim) throw new HttpError(409, "Report is already being handled.");
    try {
      if (data.action === "remove-post") {
        const post = await Post.findById(claim.targetId);
        const author = post ? await User.findById(post.authorId) : null;
        if (!post) throw new HttpError(409, "Post is no longer available.");
        if (post.status !== "removed") {
          if (!publicReview(post, author))
            throw new HttpError(
              409,
              "Only currently public posts can be removed through this queue.",
            );
          const result = await Post.updateOne(
            { _id: post._id, status: "active", visibility: "public" },
            { $set: { status: "removed" } },
          );
          if (
            !result.matchedCount &&
            !(await Post.exists({ _id: post._id, status: "removed" }))
          )
            throw new HttpError(409, "Post changed during review.");
        }
      } else if (data.action === "suspend-user") {
        const target = await User.findById(claim.targetId).select(
          "role status",
        );
        if (
          !target ||
          target.role !== "user" ||
          String(target._id) === String(actor._id)
        )
          throw new HttpError(409, "Account cannot be suspended.");
        if (target.status !== "suspended") {
          if (
            !suspensionAllowed(
              { id: String(actor._id), role: actor.role },
              {
                id: String(target._id),
                role: target.role,
                status: target.status,
              },
            )
          )
            throw new HttpError(403, "Account cannot be suspended.");
          const result = await User.updateOne(
            { _id: target._id, role: "user", status: "active" },
            { $set: { status: "suspended" }, $inc: { sessionVersion: 1 } },
          );
          if (
            !result.matchedCount &&
            !(await User.exists({
              _id: target._id,
              role: "user",
              status: "suspended",
            }))
          )
            throw new HttpError(409, "Account changed during review.");
        }
      }
      await Report.updateOne(
        {
          _id: id,
          status: "processing",
          actorId: actor._id,
          action: data.action,
        },
        { $set: { status: "resolved", resolvedAt: new Date() } },
      );
      res.json({ resolved: true });
    } catch (e) {
      if (e instanceof HttpError)
        await Report.updateOne(
          {
            _id: id,
            status: "processing",
            actorId: actor._id,
            action: data.action,
          },
          { $set: { status: "failed", failure: e.message } },
        );
      throw e;
    }
  }),
);
