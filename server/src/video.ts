import { Router, raw } from "express";
import type { Request, Response } from "express";
import {
  mkdtemp,
  writeFile,
  rm,
} from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { putMedia, removeMedia, sendMedia } from "./media-storage.js";
import rateLimit from "express-rate-limit";
import { Types } from "mongoose";
import { VideoAsset } from "./models.js";
import { auth, me, oid, wrap, HttpError } from "./http.js";
import { visiblePost } from "./social.js";
import { config } from "./config.js";
import { MAX_VIDEO_BYTES } from "./video-policy.mjs";
import { transcodeVideo } from "./video-transcode.mjs";
import { buildLocalHls, sendHls, removeLocalHls } from "./hls.js";

export const videoRouter = Router();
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
  const work = await mkdtemp(path.join(tmpdir(), "connectloop-video-"));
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
    await putMedia("video",key,output);
    await putMedia("poster",key,poster);
    if(config.HLS_ENABLED==="1"&&config.MEDIA_STORAGE==="local"){
      // Optional additional renditions; keep MP4 usable if transcoding fails.
      await buildLocalHls(key,output).catch(()=>console.warn("Optional HLS rendition generation failed"));
    }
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
        removeMedia("video",key),
        removeMedia("poster",key),
        removeLocalHls(key),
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
    await sendMedia(req,res,"video",String(asset._id));
  }),
);
videoRouter.get(
  "/posts/:id/video/poster",
  auth,
  wrap(async (req, res) => {
    const asset = await assetForPost(req);
    await sendMedia(req,res,"poster",String(asset._id));
  }),
);

videoRouter.get("/posts/:id/video/hls",auth,wrap(async(req,res)=>{
  if(config.HLS_ENABLED!=="1")throw new HttpError(404,"Adaptive streaming unavailable.");
  const asset=await assetForPost(req);
  await sendHls(req,res,String(asset._id));
}));
