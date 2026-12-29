import { v2 as cloudinary } from "cloudinary";
import type { Request, Response } from "express";
import { mkdir, writeFile, copyFile, unlink, stat } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { config } from "./config.js";
import { HttpError } from "./http.js";

type Kind = "image" | "video" | "poster";
const settings = {
  image: { ext: "webp", mime: "image/webp", resource: "image" },
  video: { ext: "mp4", mime: "video/mp4", resource: "video" },
  poster: { ext: "jpg", mime: "image/jpeg", resource: "image" },
} as const;
export const cloudMedia = config.MEDIA_STORAGE === "cloudinary";
if (cloudMedia) cloudinary.config({
  cloud_name: config.CLOUDINARY_CLOUD_NAME,
  api_key: config.CLOUDINARY_API_KEY,
  api_secret: config.CLOUDINARY_API_SECRET,
  secure: true,
});
function checkedId(id: string) {
  if (!/^[a-f0-9]{24}$/.test(id)) throw new Error("Invalid media ID");
  return id;
}
function publicId(kind: Kind, id: string) {
  return "connectloop/" + checkedId(id) + "-" + kind;
}
function localFile(kind: Kind, id: string) {
  return path.resolve(config.MEDIA_DIR, kind === "image" ? "" : "videos",
    checkedId(id) + "." + settings[kind].ext);
}
export async function putMedia(kind: Kind, id: string, data: Buffer | string) {
  if (!cloudMedia) {
    const destination = localFile(kind, id);
    try {
      await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
      if (typeof data === "string") await copyFile(data, destination, constants.COPYFILE_EXCL);
      else await writeFile(destination, data, {flag:"wx", mode:0o600});
    } catch (err) {
      console.error("Local media write failed:", (err as NodeJS.ErrnoException).code);
      throw new HttpError(503, "Media storage is unavailable. Check MEDIA_DIR write permissions.");
    }
    return;
  }
  const s = settings[kind];
  try {
    const result = await cloudinary.uploader.upload(
      typeof data === "string" ? data : "data:" + s.mime + ";base64," + data.toString("base64"),
      { resource_type:s.resource, type:"authenticated", public_id:publicId(kind,id),
        format:s.ext, overwrite:false, timeout:120000 },
    );
    if (result.public_id !== publicId(kind,id) || result.type !== "authenticated" ||
        result.resource_type !== s.resource || result.format !== s.ext)
      throw new Error("Unexpected upload response");
  } catch (err) {
    console.error("Cloudinary media upload failed:", kind, (err as {http_code?:number})?.http_code ?? "unknown");
    throw new HttpError(502, "Cloud media upload failed. Check storage configuration and quota.");
  }
}
export async function removeMedia(kind: Kind, id: string) {
  if (cloudMedia) {
    await cloudinary.uploader.destroy(publicId(kind,id), {
      resource_type:settings[kind].resource,type:"authenticated",invalidate:true
    });
  } else {
    await unlink(localFile(kind,id));
  }
}
async function hasLocal(kind: Kind, id: string) {
  try { return (await stat(localFile(kind,id))).isFile(); }
  catch (err) {
    if (["ENOENT","ENOTDIR","EACCES","EPERM"].includes((err as NodeJS.ErrnoException).code ?? "")) return false;
    throw err;
  }
}
// Only call after existing per-resource authorization. Never return Cloudinary
// signed URLs to browsers; protected media is streamed by our own API.
export async function sendMedia(req: Request, res: Response, kind: Kind, id: string) {
  const s = settings[kind];
  res.type(s.mime).set("Cache-Control","private, no-store");
  if (!cloudMedia || await hasLocal(kind,id)) {
    await new Promise<void>((resolve,reject) => {
      res.sendFile(localFile(kind,id), {acceptRanges:true,cacheControl:false}, err => {
        if (err && !res.headersSent) {
          const status = (err as {statusCode?:number}).statusCode;
          if (status === 416) { res.status(416).end(); resolve(); return; }
          if (status === 404 || (err as NodeJS.ErrnoException).code === "ENOENT") {
            res.status(404).end(); resolve(); return;
          }
          reject(err); return;
        }
        resolve();
      });
    });
    return;
  }
  const controller = new AbortController();
  const close = () => controller.abort();
  res.once("close",close);
  const timer = setTimeout(close,120000);
  try {
    const url = cloudinary.url(publicId(kind,id), {
      resource_type:s.resource,type:"authenticated",sign_url:true,secure:true,format:s.ext
    });
    const range = req.get("range");
    const upstream = await fetch(url, {
      method:req.method === "HEAD" ? "HEAD" : "GET",
      headers: range ? {Range:range} : {},
      signal:controller.signal,redirect:"error"
    });
    if (upstream.status === 404) { await upstream.body?.cancel(); res.status(404).end(); return; }
    if (![200,206,416].includes(upstream.status)) {
      await upstream.body?.cancel();
      console.error("Cloudinary media read failed:",kind,upstream.status);
      throw new HttpError(502,"Cloud media is temporarily unavailable.");
    }
    res.status(upstream.status);
    for (const header of ["content-length","content-range","accept-ranges"]) {
      const value = upstream.headers.get(header);
      if (value && (header !== "content-length" || !upstream.headers.get("content-encoding"))) res.set(header,value);
    }
    if (req.method === "HEAD" || upstream.status === 416 || !upstream.body) {
      await upstream.body?.cancel();
      if(upstream.status === 416) res.removeHeader("content-length");
      res.end(); return;
    }
    await pipeline(Readable.fromWeb(upstream.body as unknown as import("node:stream/web").ReadableStream), res);
  } catch (err) {
    if (res.destroyed || res.headersSent) { if (!res.destroyed) res.destroy(); return; }
    if (err instanceof HttpError) throw err;
    throw new HttpError(502,"Cloud media is temporarily unavailable.");
  } finally {
    clearTimeout(timer);
    res.off("close",close);
  }
}
