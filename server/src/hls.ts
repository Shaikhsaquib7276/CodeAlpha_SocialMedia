import type {Request,Response} from "express";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {mkdir,mkdtemp,rename,rm,writeFile} from "node:fs/promises";
import path from "node:path";
import {createHash,createCipheriv,createDecipheriv,randomBytes} from "node:crypto";
import {Readable} from "node:stream";
import {pipeline} from "node:stream/promises";
import {v2 as cloudinary} from "cloudinary";
import {config} from "./config.js";
import {HttpError} from "./http.js";
import {VideoAsset} from "./models.js";
const exec=promisify(execFile);
const directory=(id:string)=>{
  if(!/^[a-f0-9]{24}$/.test(id))throw Error("Invalid video id");
  return path.resolve(config.MEDIA_DIR,"hls",id);
};
export async function removeLocalHls(id:string){
  if(config.MEDIA_STORAGE==="local")await rm(directory(id),{recursive:true,force:true});
}
export async function buildLocalHls(id:string,input:string){
  const target=directory(id),parent=path.dirname(target);
  await mkdir(parent,{recursive:true,mode:0o700});
  const work=await mkdtemp(path.join(parent,".build-"));
  try{
    for(const [name,width,height,rate,maxrate,buf] of [
      ["low","360","640","320k","400k","800k"],["high","720","1280","1100k","1400k","2800k"]
    ]){
      await exec(config.FFMPEG_PATH,[
        "-hide_banner","-loglevel","error","-nostdin","-y","-max_alloc","134217728","-protocol_whitelist","file,pipe",
        "-threads","2","-i",input,"-map","0:v:0","-map","0:a:0?","-map_metadata","-1","-sn","-dn","-t","60",
        "-filter_threads","1","-vf",`scale='min(${width},iw)':'min(${height},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,fps=30`,
        "-c:v","libx264","-preset","veryfast","-pix_fmt","yuv420p","-b:v",rate,"-maxrate",maxrate,"-bufsize",buf,
        "-threads","2","-g","120","-keyint_min","120","-sc_threshold","0","-c:a","aac","-b:a","64k",
        "-hls_time","4","-hls_playlist_type","vod","-hls_flags","independent_segments",
        "-hls_segment_filename",path.join(work,name+"-%03d.ts"),path.join(work,name+".m3u8")
      ],{timeout:65000,maxBuffer:512*1024,windowsHide:true,killSignal:"SIGKILL"});
    }
    // Relative query references point to the same authorized endpoint.
    await writeFile(path.join(work,"master.m3u8"),"#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=500000\n?part=low.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1550000\n?part=high.m3u8\n");
    await rename(work,target);
  }finally{await rm(work,{recursive:true,force:true});}
}
// Do not hold the upload request open for two additional transcodes.
// Single bounded worker; original MP4 remains available even if it fails.
const jobs:string[]=[];
let working=false;
export function scheduleLocalHls(id:string){
  if(config.HLS_ENABLED!=="1"||config.MEDIA_STORAGE!=="local"||jobs.length>=10||jobs.includes(id))return;
  jobs.push(id);
  if(!working){working=true;setImmediate(()=>void drain());}
}
async function drain(){
  try{
    while(jobs.length){
      const id=jobs.shift()!;
      try{
        await buildLocalHls(id,path.resolve(config.MEDIA_DIR,"videos",id+".mp4"));
        await VideoAsset.updateOne({_id:id},{$set:{hlsReady:true}});
      }catch{console.warn("Optional HLS rendition generation failed");}
    }
  }finally{working=false;}
}
const permittedCloudUrl=(raw:string,base?:string)=>{
  const u=new URL(raw,base);
  if(u.protocol!=="https:"||u.hostname!=="res.cloudinary.com"||u.port||u.username||u.password||u.hash||
     !u.pathname.startsWith("/"+config.CLOUDINARY_CLOUD_NAME+"/video/authenticated/"))
    throw new HttpError(502,"Adaptive media unavailable.");
  return u.href;
};
// Opaque authenticated encryption, not a readable signed provider URL.
const tokenKey=createHash("sha256").update("connectloop-hls-v1\0"+config.SESSION_SECRET).digest();
function seal(scope:string,url:string){
  const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",tokenKey,iv);
  cipher.setAAD(Buffer.from(scope));
  const encrypted=Buffer.concat([cipher.update(JSON.stringify({url,expires:Date.now()+10*60_000}),"utf8"),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString("base64url");
}
function unseal(scope:string,token:string){
  if(token.length>4096||!/^[-\w]+$/.test(token))throw new HttpError(404,"Adaptive media unavailable.");
  try{
    const raw=Buffer.from(token,"base64url");if(raw.length<=28)throw Error("Invalid token");
    const decipher=createDecipheriv("aes-256-gcm",tokenKey,raw.subarray(0,12));
    decipher.setAAD(Buffer.from(scope));decipher.setAuthTag(raw.subarray(12,28));
    const decoded=JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)),decipher.final()]).toString("utf8"));
    if(typeof decoded.url!=="string"||!Number.isFinite(decoded.expires)||decoded.expires<Date.now())throw Error("Expired");
    return permittedCloudUrl(decoded.url);
  }catch{throw new HttpError(404,"Adaptive media unavailable.");}
}
async function readManifest(response:globalThis.Response){
  const reader=response.body?.getReader();
  if(!reader)throw new HttpError(502,"Adaptive media unavailable.");
  let size=0;const chunks:Uint8Array[]=[];
  try{
    for(;;){
      const r=await reader.read();if(r.done)break;
      size+=r.value.byteLength;if(size>512*1024)throw new HttpError(502,"Adaptive manifest too large.");
      chunks.push(r.value);
    }
  }finally{await reader.cancel().catch(()=>{});}
  return Buffer.concat(chunks).toString("utf8");
}
export async function sendHls(req:Request,res:Response,id:string){
  const part=req.query.part;
  if(part!==undefined&&typeof part!=="string")throw new HttpError(400,"Invalid HLS part.");
  res.set("Cache-Control","private, no-store");
  if(config.MEDIA_STORAGE==="local"){
    const name=part??"master.m3u8";
    if(!/^(master\.m3u8|(?:low|high)\.m3u8|(?:low|high)-\d{3}\.ts)$/.test(name))throw new HttpError(404,"Adaptive media unavailable.");
    const file=path.join(directory(id),name);
    if(name.endsWith(".m3u8")){
      const {readFile}=await import("node:fs/promises");
      let raw:string;try{raw=await readFile(file,"utf8");}catch{throw new HttpError(404,"Adaptive media unavailable.");}
      if(!raw.startsWith("#EXTM3U"))throw new HttpError(502,"Invalid adaptive manifest.");
      const manifest=raw.split(/\r?\n/).map(line=>/^(?:low|high)-\d{3}\.ts$/.test(line)?"?part="+line:line).join("\n");
      res.type("application/vnd.apple.mpegurl").send(manifest);
      return;
    }
    res.type("video/mp2t");
    await new Promise<void>((resolve,reject)=>res.sendFile(file,{cacheControl:false},err=>err?reject(new HttpError(404,"Adaptive media unavailable.")):resolve()));
    return;
  }
  // All Cloudinary URLs stay server-side; entitlement is rechecked by the route on every part.
  const scope=req.params.id+":"+id;
  const url=part?unseal(scope,part):permittedCloudUrl(cloudinary.url("connectloop/"+id+"-video",{
    resource_type:"video",type:"authenticated",sign_url:true,secure:true,format:"m3u8",streaming_profile:"auto"
  }));
  const controller=new AbortController(),close=()=>controller.abort(),timer=setTimeout(close,20_000);
  res.once("close",close);
  try{
    const upstream=await fetch(url,{signal:controller.signal,redirect:"error",headers:req.get("range")?{Range:req.get("range")!}:{}});
    if(![200,206].includes(upstream.status)){await upstream.body?.cancel();throw new HttpError(502,"Adaptive stream not ready.");}
    const mime=(upstream.headers.get("content-type")??"").split(";")[0].toLowerCase();
    if(new URL(url).pathname.endsWith(".m3u8")||mime.includes("mpegurl")){
      const manifest=await readManifest(upstream);
      if(!manifest.startsWith("#EXTM3U"))throw new HttpError(502,"Invalid adaptive manifest.");
      const rewrite=(value:string)=>"/api/v1/posts/"+req.params.id+"/video/hls?part="+seal(scope,permittedCloudUrl(value,url));
      const rewritten=manifest.split(/\r?\n/).map(line=>{
        if(!line.trim())return line;
        if(!line.startsWith("#"))return rewrite(line.trim());
        return line.replace(/URI="([^"]+)"/g,(_match,value:string)=>'URI="'+rewrite(value)+'"');
      }).join("\n");
      res.type("application/vnd.apple.mpegurl").send(rewritten);return;
    }
    if(!upstream.body||!["video/mp2t","video/mp4","audio/mp4","audio/aac","application/octet-stream","video/iso.segment"].includes(mime)){
      await upstream.body?.cancel();throw new HttpError(502,"Invalid adaptive media.");
    }
    res.status(upstream.status).type(mime);
    for(const h of ["content-range","accept-ranges"]){const value=upstream.headers.get(h);if(value)res.set(h,value);}
    await pipeline(Readable.fromWeb(upstream.body as unknown as import("node:stream/web").ReadableStream),res);
  }catch(e){
    if(res.headersSent||res.destroyed){if(!res.destroyed)res.destroy();return;}
    if(e instanceof HttpError)throw e;
    throw new HttpError(502,"Adaptive media temporarily unavailable.");
  }finally{clearTimeout(timer);res.off("close",close);}
}
