import { Router, raw } from "express";
import type { Request, Response } from "express";
import {
  mkdir,
  mkdtemp,
  writeFile,
  rename,
  rm,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import rateLimit from "express-rate-limit";
import { Types } from "mongoose";
import { VideoAsset } from "./models.js";
import { auth, me, oid, wrap, HttpError } from "./http.js";
import { visiblePost } from "./social.js";
import { config } from "./config.js";
import { MAX_VIDEO_BYTES } from "./video-policy.mjs";
import { transcodeVideo } from "./video-transcode.mjs";

export const videoRouter = Router();
const folder = path.resolve(config.MEDIA_DIR, "videos");
const videoPath = (id: string) => path.join(folder, id + ".mp4");
const posterPath = (id: string) => path.join(folder, id + ".jpg");
const uploadLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.session.userId),
  message: { error: "Video upload limit reached. Try again later." },
});
const parseVideo = raw({
  type: ["video/mp4", "video/webm"],
  limit: MAX_VIDEO_BYTES,
});
let slots = 0;
async function upload(req: Request, res: Response) {
  if (!Buffer.isBuffer(req.body) || !req.body.length)
    throw new HttpError(400, "Choose a non-empty MP4 or WebM video.");
  const ownerId = me(req);
  if ((await VideoAsset.countDocuments({ ownerId })) >= 30)
    throw new HttpError(429, "Development video quota reached.");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const work = await mkdtemp(path.join(folder, "work-"));
  const id = new Types.ObjectId(),
    key = String(id);
  const input = path.join(work, "input.bin"),
    output = path.join(work, "output.mp4"),
    poster = path.join(work, "poster.jpg");
  let stored = false;
  try {
    await writeFile(input, req.body, { flag: "wx", mode: 0o600 });
    req.body = undefined;
    let result;
    try {
      result = await transcodeVideo({
        input,
        output,
        poster,
        ffmpeg: config.FFMPEG_PATH,
        ffprobe: config.FFPROBE_PATH,
      });
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === "ENOENT")
        throw new HttpError(
          503,
          "Video processing is unavailable. Ask the operator to install FFmpeg and FFprobe.",
        );
      throw new HttpError(
        422,
        "Video could not be processed. Use a supported short video up to 60 seconds.",
      );
    }
    if (req.aborted || res.destroyed) return;
    await rename(output, videoPath(key));
    await rename(poster, posterPath(key));
    await VideoAsset.create({
      _id: id,
      ownerId,
      duration: result.duration,
      size: result.size,
      width: result.width,
      height: result.height,
    });
    stored = true;
    res
      .status(201)
      .json({
        id: key,
        duration: result.duration,
        width: result.width,
        height: result.height,
        size: result.size,
      });
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {
      console.error("Video temporary-file cleanup failed");
    });
    if (!stored)
      await Promise.allSettled([
        unlink(videoPath(key)),
        unlink(posterPath(key)),
      ]);
  }
}
videoRouter.post("/videos", auth, uploadLimit, (req, res, next) => {
  // Hold a slot from body parsing until the transcode and cleanup complete.
  if (slots >= 2) {
    next(new HttpError(503, "Video processing is busy. Please retry."));
    return;
  }
  slots++;
  parseVideo(req, res, (err) => {
    if (err) {
      slots--;
      next(err);
      return;
    }
    void upload(req, res)
      .catch(next)
      .finally(() => {
        slots--;
      });
  });
});
async function assetForPost(req: Request) {
  const post = await visiblePost(oid(req.params.id), me(req));
  const asset = post.videoId
    ? await VideoAsset.findOne({ _id: post.videoId, ownerId: post.authorId })
    : null;
  if (!asset) throw new HttpError(404, "Video unavailable.");
  return asset;
}
videoRouter.get(
  "/posts/:id/video",
  auth,
  wrap(async (req, res) => {
    const asset = await assetForPost(req);
    res
      .type("video/mp4")
      .set("Cache-Control", "private, no-store")
      .sendFile(
        videoPath(String(asset._id)),
        { acceptRanges: true, cacheControl: false },
        (err) => {
          if (err && !res.headersSent)
            res
              .status(
                (err as NodeJS.ErrnoException & { statusCode?: number })
                  .statusCode === 416
                  ? 416
                  : 404,
              )
              .end();
        },
      );
  }),
);
videoRouter.get(
  "/posts/:id/video/poster",
  auth,
  wrap(async (req, res) => {
    const asset = await assetForPost(req);
    res
      .type("image/jpeg")
      .set("Cache-Control", "private, no-store")
      .sendFile(
        posterPath(String(asset._id)),
        { cacheControl: false },
        (err) => {
          if (err && !res.headersSent) res.status(404).end();
        },
      );
  }),
);
