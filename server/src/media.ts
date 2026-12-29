import { Router, raw } from "express";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { Types } from "mongoose";
import { z } from "zod";
import { Media } from "./models.js";
import { auth, me, oid, wrap, HttpError } from "./http.js";
import { visiblePost } from "./social.js";
import { config } from "./config.js";
export const mediaRouter = Router();
const folder = path.resolve(config.MEDIA_DIR);
const file = (id: string) => path.join(folder, `${id}.webp`);
mediaRouter.post(
  "/media",
  auth,
  raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "8mb" }),
  wrap(async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length)
      throw new HttpError(400, "Select a JPEG, PNG or WebP image.");
    const alt = z
      .string()
      .trim()
      .max(200)
      .default("")
      .parse(req.get("x-image-alt"));
    if ((await Media.countDocuments({ ownerId: me(req) })) >= 500)
      throw new HttpError(429, "Development media quota reached.");
    let output: Buffer;
    try {
      const image = sharp(req.body, {
        limitInputPixels: 20_000_000,
        failOn: "error",
      });
      const metadata = await image.metadata();
      if (!["jpeg", "png", "webp"].includes(metadata.format ?? ""))
        throw new Error("invalid image");
      output = await image
        .rotate()
        .resize({
          width: 1600,
          height: 1600,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({ quality: 82 })
        .toBuffer();
    } catch {
      throw new HttpError(400, "Unsupported or damaged image.");
    }
    const id = new Types.ObjectId();
    await mkdir(folder, { recursive: true });
    await writeFile(file(String(id)), output, { flag: "wx" });
    try {
      await Media.create({
        _id: id,
        ownerId: me(req),
        alt,
        size: output.length,
      });
    } catch (e) {
      await unlink(file(String(id))).catch(() => {});
      throw e;
    }
    res.status(201).json({ id: String(id) });
  }),
);
mediaRouter.get(
  "/posts/:postId/media/:mediaId",
  auth,
  wrap(async (req, res) => {
    const post = await visiblePost(oid(req.params.postId), me(req)),
      id = oid(req.params.mediaId);
    if (!(post.mediaIds ?? []).some((x) => String(x) === String(id)))
      throw new HttpError(404, "Image unavailable.");
    const asset = await Media.findOne({ _id: id, ownerId: post.authorId });
    if (!asset) throw new HttpError(404, "Image unavailable.");
    res
      .type("webp")
      .set("Cache-Control", "private, no-store")
      .sendFile(file(String(id)), (e) => {
        if (e && !res.headersSent) res.status(404).end();
      });
  }),
);
