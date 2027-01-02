import { Router } from "express";
import { z } from "zod";
import {
  User,
  Post,
  Follow,
  Block,
  Comment,
  Reaction,
  Bookmark,
} from "./models.js";
import { auth, HttpError, me, oid, safeUser, wrap } from "./http.js";
import { Media, VideoAsset } from "./models.js";
import { extractTags, extractMentions } from "./phase3-policy.mjs";
import { notify } from "./notifications.js";
import { canView } from "./policy.mjs";
import { normalizeInterests } from "./phase9-policy.mjs";
import type { Types } from "mongoose";
import { postCounts, invalidatePostCounts } from "./post-count-cache.js";
import { config } from "./config.js";
export const social = Router();
social.use(auth);
const ids = (rows: any[], key: string) => rows.map((r) => r[key]);
export async function graph(viewer: Types.ObjectId) {
  const [follows, blocks] = await Promise.all([
    Follow.find({ followerId: viewer, status: "accepted" })
      .select("followingId")
      .lean(),
    Block.find({ $or: [{ blockerId: viewer }, { blockedId: viewer }] }).lean(),
  ]);
  return {
    following: ids(follows, "followingId"),
    blocked: blocks.map((b) =>
      String(b.blockerId) === String(viewer) ? b.blockedId : b.blockerId,
    ),
  };
}
export async function visiblePost(id: Types.ObjectId, viewer: Types.ObjectId) {
  const post = await Post.findById(id).lean();
  if (!post) throw new HttpError(404, "Post unavailable.");
  // Single-post/media authorization needs only the relationship with this author.
  const [author, following, blocked] = await Promise.all([
    User.findOne({ _id: post.authorId, status: "active" }).select("privateAccount").lean(),
    Follow.exists({followerId:viewer,followingId:post.authorId,status:"accepted"}),
    Block.exists({$or:[{blockerId:viewer,blockedId:post.authorId},{blockerId:post.authorId,blockedId:viewer}]}),
  ]);
  if (
    !author ||
    !canView({
      viewer: String(viewer),
      author: String(post.authorId),
      visibility: post.visibility,
      privateAccount: author.privateAccount,
      following: !!following,
      blocked: !!blocked,
      status: post.status ?? "removed",
    })
  )
    throw new HttpError(404, "Post unavailable.");
  return post;
}
export async function decorate(posts: any[], viewer: Types.ObjectId) {
  if (!posts.length) return [];
  const postIds = posts.map((p) => p._id);
  const videoIds=posts.flatMap(p=>p.videoId?[p.videoId]:[]);
  const [authors, counts, mine, saved, ready] = await Promise.all([
    User.find({
      _id: { $in: posts.map((p) => p.authorId) },
      status: "active",
    }).lean(),
    postCounts(postIds),
    Reaction.find({ userId: viewer, postId: { $in: postIds } }).select("postId").lean(),
    Bookmark.find({ userId: viewer, postId: { $in: postIds } }).select("postId").lean(),
    config.HLS_ENABLED==="1"&&config.MEDIA_STORAGE==="local"&&videoIds.length
      ?VideoAsset.find({_id:{$in:videoIds},hlsReady:true}).select("_id").lean():Promise.resolve([]),
  ]);
  const byAuthor = new Map(authors.map(a=>[String(a._id),a]));
  const liked = new Set(mine.map(m=>String(m.postId)));
  const bookmarked = new Set(saved.map(m=>String(m.postId)));
  const hlsReady=new Set(ready.map(v=>String(v._id)));
  return posts.flatMap((p) => {
    const author = byAuthor.get(String(p.authorId));
    return author
      ? [
          {
            id: String(p._id),
            author: safeUser(author),
            text: p.text,
            mediaIds: (p.mediaIds ?? []).map(String),
            hasVideo: !!p.videoId,
            hasHls: !!p.videoId && config.HLS_ENABLED === "1" &&
              (config.MEDIA_STORAGE==="cloudinary"||hlsReady.has(String(p.videoId))),
            hashtags: p.hashtags ?? [],
            visibility: p.visibility,
            createdAt: p.createdAt,
            likes: counts.get(String(p._id))?.likes ?? 0,
            comments: counts.get(String(p._id))?.comments ?? 0,
            liked: liked.has(String(p._id)),
            saved: bookmarked.has(String(p._id)),
          },
        ]
      : [];
  });
}
const cursor = z.string().max(120).optional();
async function feed(
  viewer: Types.ObjectId,
  mode: string,
  after?: string,
  author?: Types.ObjectId,
  tag?: string,
  search?: string,
) {
  const g = await graph(viewer);
  const blocked = g.blocked;
  const allowedFollowing = g.following.filter(
    (x) => !blocked.some((b) => String(b) === String(x)),
  );
  const [activeFollowing, publicAuthors] = await Promise.all([
    User.find({ _id: { $in: allowedFollowing }, status: "active" })
      .select("_id")
      .lean(),
    mode === "following"
      ? Promise.resolve([])
      : User.find({
          status: "active",
          privateAccount: false,
          _id: { $nin: blocked },
        })
          .select("_id")
          .lean(),
  ]);
  const conditions: any[] = [
    { status: "active" },
    {
      $or: [
        { authorId: viewer },
        {
          authorId: { $in: ids(activeFollowing, "_id") },
          visibility: { $in: ["public", "followers"] },
        },
        { authorId: { $in: ids(publicAuthors, "_id") }, visibility: "public" },
      ],
    },
  ];
  if (mode === "reels") conditions.push({ videoId: { $type: "objectId" } });
  if (mode === "interests") {
    const u = await User.findById(viewer).select("+interests").lean();
    const tags = u?.interests ?? [];
    if (!tags.length) return { items: [], nextCursor: null };
    conditions.push({ hashtags: { $in: tags } });
  }
  if (author) conditions.push({ authorId: author });
  if (tag) conditions.push({ hashtags: tag });
  if (search) conditions.push({ $text: { $search: search } });
  if (mode === "saved") {
    const saved = await Bookmark.find({ userId: viewer })
      .select("postId")
      .lean();
    conditions.push({ _id: { $in: ids(saved, "postId") } });
  }
  if (after) {
    const [date, id] = after.split("|");
    const time = z.string().datetime().parse(date);
    const key = oid(id);
    conditions.push({
      $or: [
        { createdAt: { $lt: new Date(time) } },
        { createdAt: new Date(time), _id: { $lt: key } },
      ],
    });
  }
  const posts = await Post.find({ $and: conditions })
    .sort({ createdAt: -1, _id: -1 })
    .limit(21)
    .lean();
  const page = posts.slice(0, 20);
  const last = page.at(-1);
  return {
    items: await decorate(page, viewer),
    nextCursor:
      posts.length > 20 && last
        ? `${last.createdAt.toISOString()}|${last._id}`
        : null,
  };
}
social.get(
  "/discover/posts",
  wrap(async (req, res) => {
    const q = z.string().trim().min(1).max(80).optional().parse(req.query.q),
      tag = z
        .string()
        .toLowerCase()
        .regex(/^[a-z0-9_]{1,40}$/)
        .optional()
        .parse(req.query.tag);
    if (!q && !tag) throw new HttpError(400, "Enter a search or hashtag.");
    res.json(
      await feed(
        me(req),
        "discover",
        cursor.parse(req.query.cursor),
        undefined,
        tag,
        q,
      ),
    );
  }),
);
social.get(
  "/feed",
  wrap(async (req, res) => {
    const mode = z
      .enum(["discover", "following", "saved", "reels", "interests"])
      .default("discover")
      .parse(req.query.mode);
    res.json(await feed(me(req), mode, cursor.parse(req.query.cursor)));
  }),
);
social.get(
  "/users/:id/posts",
  wrap(async (req, res) =>
    res.json(
      await feed(
        me(req),
        "discover",
        cursor.parse(req.query.cursor),
        oid(req.params.id),
      ),
    ),
  ),
);
social.get(
  "/preferences/interests",
  wrap(async (req, res) => {
    const u = await User.findById(me(req)).select("+interests").lean();
    if (!u) throw new HttpError(401, "Please sign in.");
    res.json({ interests: u.interests ?? [] });
  }),
);
social.put(
  "/preferences/interests",
  wrap(async (req, res) => {
    const d = z
      .object({ interests: z.array(z.string().max(80)).max(20) })
      .strict()
      .parse(req.body);
    const interests = normalizeInterests(d.interests);
    if (!interests)
      throw new HttpError(
        400,
        "Choose up to 10 unique hashtags containing only letters, numbers or underscores.",
      );
    await User.updateOne(
      { _id: me(req), status: "active" },
      { $set: { interests } },
    );
    res.json({ interests });
  }),
);
const postData = z
  .object({
    text: z.string().trim().max(2000),
    visibility: z.enum(["public", "followers", "only-me"]),
    mediaIds: z
      .array(z.string().regex(/^[a-fA-F0-9]{24}$/))
      .max(4)
      .optional(),
    videoId: z
      .string()
      .regex(/^[a-fA-F0-9]{24}$/)
      .optional(),
  })
  .strict();
async function validatedPost(
  body: unknown,
  viewer: Types.ObjectId,
  existing: string[] = [],
  existingVideo?: string,
) {
  const data = postData.parse(body),
    mediaIds = [...new Set(data.mediaIds ?? existing)].map(oid),
    videoId = data.videoId || existingVideo;
  if (!data.text && !mediaIds.length && !videoId)
    throw new HttpError(400, "Add text, an image or a video.");
  if (videoId && mediaIds.length)
    throw new HttpError(400, "Choose either images or one video.");
  if (
    existingVideo &&
    data.videoId &&
    String(oid(data.videoId)) !== existingVideo
  )
    throw new HttpError(400, "Create a new post to replace a video.");
  if (
    (await Media.countDocuments({
      _id: { $in: mediaIds },
      ownerId: viewer,
    })) !== mediaIds.length
  )
    throw new HttpError(400, "Invalid media.");
  if (
    videoId &&
    !(await VideoAsset.exists({ _id: oid(videoId), ownerId: viewer }))
  )
    throw new HttpError(400, "Invalid video.");
  return {
    text: data.text,
    visibility: data.visibility,
    mediaIds,
    ...(videoId ? { videoId: oid(videoId) } : {}),
    hashtags: extractTags(data.text),
  };
}
async function notifyMentions(
  postId: Types.ObjectId,
  actorId: Types.ObjectId,
  text: string,
) {
  try {
    const users = await User.find({
      username: { $in: extractMentions(text) },
      status: "active",
    }).select("_id");
    for (const u of users) {
      try {
        await visiblePost(postId, u._id);
        await notify({
          recipientId: u._id,
          actorId,
          kind: "mention",
          postId,
          key: `mention:${postId}:${u._id}`,
        });
      } catch {
        continue;
      }
    }
  } catch {
    console.error("Mention notification failed");
  }
}
social.get(
  "/posts/:id",
  wrap(async (req, res) => {
    const p = await visiblePost(oid(req.params.id), me(req));
    const data = (await decorate([p], me(req)))[0];
    if (!data) throw new HttpError(404, "Post unavailable.");
    res.json(data);
  }),
);
social.post(
  "/posts",
  wrap(async (req, res) => {
    const p = await Post.create({
      ...(await validatedPost(req.body, me(req))),
      authorId: me(req),
    });
    await notifyMentions(p._id, me(req), p.text);
    res.status(201).json((await decorate([p], me(req)))[0]);
  }),
);
social.patch(
  "/posts/:id",
  wrap(async (req, res) => {
    const old = await Post.findOne({
      _id: oid(req.params.id),
      authorId: me(req),
      status: "active",
    });
    if (!old) throw new HttpError(404, "Post unavailable.");
    const p = await Post.findOneAndUpdate(
      { _id: old._id, authorId: me(req), status: "active" },
      {
        $set: await validatedPost(
          req.body,
          me(req),
          (old.mediaIds ?? []).map(String),
          old.videoId ? String(old.videoId) : undefined,
        ),
      },
      { new: true, runValidators: true },
    );
    if (!p) throw new HttpError(404, "Post unavailable.");
    res.json((await decorate([p], me(req)))[0]);
  }),
);
social.delete(
  "/posts/:id",
  wrap(async (req, res) => {
    const p = await Post.findOneAndUpdate(
      { _id: oid(req.params.id), authorId: me(req), status: "active" },
      { $set: { status: "removed" } },
    );
    if (!p) throw new HttpError(404, "Post unavailable.");
    res.status(204).end();
  }),
);
for (const path of ["likes", "bookmarks"] as const) {
  social.put(
    `/posts/:id/${path}`,
    wrap(async (req, res) => {
      const viewer = me(req),
        postId = oid(req.params.id);
      const post = await visiblePost(postId, viewer);
      try {
        if (path === "likes") {
          const result = await Reaction.updateOne(
            { postId, userId: viewer },
            { $setOnInsert: { postId, userId: viewer } },
            { upsert: true },
          );
          if (result.upsertedCount)
            await notify({
              recipientId: post.authorId,
              actorId: viewer,
              kind: "like",
              postId,
              key: `like:${postId}:${viewer}`,
            });
        } else
          await Bookmark.updateOne(
            { postId, userId: viewer },
            { $setOnInsert: { postId, userId: viewer } },
            { upsert: true },
          );
      } catch (e: any) {
        if (e.code !== 11000) throw e;
      }
      if(path === "likes") await invalidatePostCounts(postId);
      res.status(204).end();
    }),
  );
  social.delete(
    `/posts/:id/${path}`,
    wrap(async (req, res) => {
      const filter = { postId: oid(req.params.id), userId: me(req) };
      if (path === "likes") {
        await Reaction.deleteOne(filter);
        await invalidatePostCounts(filter.postId);
      } else await Bookmark.deleteOne(filter);
      res.status(204).end();
    }),
  );
}
social.get(
  "/posts/:id/comments",
  wrap(async (req, res) => {
    const viewer = me(req),
      postId = oid(req.params.id);
    await visiblePost(postId, viewer);
    const g = await graph(viewer);
    const after = objectCursor(req.query.before);
    const rows = await Comment.find({
      postId,
      authorId: { $nin: g.blocked },
      ...(after ? { _id: { $lt: after } } : {}),
    })
      .sort({ _id: -1 })
      .limit(31)
      .lean();
    const page = rows.slice(0, 30);
    const users = await User.find({
      _id: { $in: page.map((c) => c.authorId) },
      status: "active",
    }).lean();
    res.json({
      items: page.flatMap((c) => {
        const u = users.find((a) => String(a._id) === String(c.authorId));
        return u
          ? [
              {
                id: String(c._id),
                author: safeUser(u),
                text: c.text,
                createdAt: c.createdAt,
              },
            ]
          : [];
      }),
      nextCursor: rows.length > 30 ? String(page.at(-1)?._id) : null,
    });
  }),
);
function objectCursor(value: unknown) {
  return value === undefined ? null : oid(value);
}
social.post(
  "/posts/:id/comments",
  wrap(async (req, res) => {
    const viewer = me(req),
      postId = oid(req.params.id);
    const post = await visiblePost(postId, viewer);
    const { text } = z
      .object({ text: z.string().trim().min(1).max(500) })
      .strict()
      .parse(req.body);
    const c = await Comment.create({ postId, authorId: viewer, text });
    await invalidatePostCounts(postId);
    await notify({
      recipientId: post.authorId,
      actorId: viewer,
      kind: "comment",
      postId,
      key: `comment:${c._id}`,
    });
    res.status(201).json({ id: String(c._id) });
  }),
);
social.delete(
  "/comments/:id",
  wrap(async (req, res) => {
    const c = await Comment.findById(oid(req.params.id));
    if (!c) throw new HttpError(404, "Comment unavailable.");
    const p = await Post.findById(c.postId);
    if (
      String(c.authorId) !== String(me(req)) &&
      String(p?.authorId) !== String(me(req))
    )
      throw new HttpError(404, "Comment unavailable.");
    await c.deleteOne();
    await invalidatePostCounts(c.postId);
    res.status(204).end();
  }),
);
social.get(
  "/users",
  wrap(async (req, res) => {
    const q = z.string().trim().max(60).default("").parse(req.query.q);
    const after=z.string().max(32).optional().parse(req.query.after);
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const g = await graph(me(req));
    const users = await User.find({
      status: "active",
      ...(after?{username:{$gt:after}}:{}),
      _id: { $nin: [me(req), ...g.blocked] },
      ...(q
        ? {
            $or: [
              { username: { $regex: "^" + escaped, $options: "i" } },
              { displayName: { $regex: escaped, $options: "i" } },
            ],
          }
        : {}),
    })
      .sort({ username: 1 })
      .limit(21)
      .lean();
    const follows = await Follow.find({
      followerId: me(req),
      followingId: { $in: users.map((u) => u._id) },
    }).lean();
    res.json({
      nextCursor: users.length>20?users[19].username:null,
      items: users.slice(0,20).map((u) => ({
        ...safeUser(u),
        followStatus:
          follows.find((f) => String(f.followingId) === String(u._id))
            ?.status ?? "none",
      })),
    });
  }),
);
social.get(
  "/users/:id",
  wrap(async (req, res) => {
    const id = oid(req.params.id),
      g = await graph(me(req));
    if (g.blocked.some((x) => String(x) === String(id)))
      throw new HttpError(404, "Profile unavailable.");
    const u = await User.findOne({ _id: id, status: "active" }).lean();
    if (!u) throw new HttpError(404, "Profile unavailable.");
    const [followers, following, f] = await Promise.all([
      Follow.countDocuments({ followingId: id, status: "accepted" }),
      Follow.countDocuments({ followerId: id, status: "accepted" }),
      Follow.findOne({ followerId: me(req), followingId: id }).lean(),
    ]);
    res.json({
      ...safeUser(u),
      followers,
      following,
      followStatus: f?.status ?? "none",
    });
  }),
);
social.put(
  "/users/:id/follow",
  wrap(async (req, res) => {
    const viewer = me(req),
      id = oid(req.params.id);
    if (String(viewer) === String(id))
      throw new HttpError(400, "Cannot follow yourself.");
    const [u, g] = await Promise.all([
      User.findOne({ _id: id, status: "active" }).lean(),
      graph(viewer),
    ]);
    if (!u || g.blocked.some((x) => String(x) === String(id)))
      throw new HttpError(404, "Profile unavailable.");
    try {
      const result = await Follow.updateOne(
        { followerId: viewer, followingId: id },
        { $setOnInsert: { status: u.privateAccount ? "pending" : "accepted" } },
        { upsert: true },
      );
      if (result.upsertedCount)
        await notify({
          recipientId: id,
          actorId: viewer,
          kind: "follow",
          key: `follow:${id}:${viewer}`,
        });
    } catch (e: any) {
      if (e.code !== 11000) throw e;
    }
    res.status(204).end();
  }),
);
social.delete(
  "/users/:id/follow",
  wrap(async (req, res) => {
    await Follow.deleteOne({
      followerId: me(req),
      followingId: oid(req.params.id),
    });
    res.status(204).end();
  }),
);
social.get(
  "/follow-requests",
  wrap(async (req, res) => {
    const g = await graph(me(req));
    const rows = await Follow.find({
      followingId: me(req),
      status: "pending",
      followerId: { $nin: g.blocked },
    })
      .sort({ _id: -1 })
      .limit(50)
      .lean();
    const users = await User.find({
      _id: { $in: rows.map((r) => r.followerId) },
      status: "active",
    }).lean();
    res.json({ items: users.map(safeUser) });
  }),
);
social.patch(
  "/follow-requests/:id",
  wrap(async (req, res) => {
    const { accept } = z
      .object({ accept: z.boolean() })
      .strict()
      .parse(req.body);
    const id = oid(req.params.id),
      g = await graph(me(req));
    if (g.blocked.some((x) => String(x) === String(id)))
      throw new HttpError(404, "Request unavailable.");
    const filter = { followerId: id, followingId: me(req), status: "pending" };
    if (accept)
      await Follow.updateOne(filter, { $set: { status: "accepted" } });
    else await Follow.deleteOne(filter);
    res.status(204).end();
  }),
);
social.put(
  "/users/:id/block",
  wrap(async (req, res) => {
    const viewer = me(req),
      id = oid(req.params.id);
    if (String(viewer) === String(id))
      throw new HttpError(400, "Cannot block yourself.");
    if (!(await User.exists({ _id: id })))
      throw new HttpError(404, "Profile unavailable.");
    try {
      await Block.updateOne(
        { blockerId: viewer, blockedId: id },
        { $setOnInsert: { blockerId: viewer, blockedId: id } },
        { upsert: true },
      );
    } catch (e: any) {
      if (e.code !== 11000) throw e;
    }
    await Follow.deleteMany({
      $or: [
        { followerId: viewer, followingId: id },
        { followerId: id, followingId: viewer },
      ],
    });
    res.status(204).end();
  }),
);
social.get(
  "/blocks",
  wrap(async (req, res) => {
    const rows = await Block.find({ blockerId: me(req) })
      .limit(100)
      .lean();
    const users = await User.find({
      _id: { $in: rows.map((r) => r.blockedId) },
    }).lean();
    res.json({ items: users.map(safeUser) });
  }),
);
social.delete(
  "/users/:id/block",
  wrap(async (req, res) => {
    await Block.deleteOne({
      blockerId: me(req),
      blockedId: oid(req.params.id),
    });
    res.status(204).end();
  }),
);
