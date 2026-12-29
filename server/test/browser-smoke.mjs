// Browser-only regression on disposable local infrastructure; never real users.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import { once } from "node:events";
import { chromium } from "playwright";
if (process.env.RUN_DISPOSABLE_API_SMOKE !== "1" ||
    process.env.NODE_ENV !== "test" ||
    process.env.MONGODB_URI !== "mongodb://127.0.0.1:27017/connectloop_ci")
  throw Error("Browser test requires the disposable CI database.");
const work = await mkdtemp(path.join(tmpdir(),"cl-browser-"));
const origin = "https://localhost:4443", upstreamPort=4002;
let server, proxy, browser;
try {
  const key = path.join(work,"key.pem"), cert=path.join(work,"cert.pem");
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",key,"-out",cert,"-days","1","-subj","/CN=localhost"],{stdio:"ignore"});
  server=spawn(process.execPath,["server/dist/index.js"],{
    env:{...process.env,NODE_ENV:"production",PORT:String(upstreamPort),TRUST_PROXY:"1",
      APP_ORIGIN:origin,MEDIA_STORAGE:"local",MEDIA_DIR:path.join(work,"media")},
    stdio:"inherit"
  });
  let ready=false;
  for(let i=0;i<60;i++){
    if(server.exitCode!==null)throw Error("Backend exited");
    try{if((await fetch("http://127.0.0.1:"+upstreamPort+"/api/health",{signal:AbortSignal.timeout(1000)})).ok){ready=true;break;}}catch{}
    await new Promise(r=>setTimeout(r,500));
  }
  assert.ok(ready,"Backend started");
  proxy=https.createServer({key:await readFile(key),cert:await readFile(cert)},(req,res)=>{
    const target=http.request({host:"127.0.0.1",port:upstreamPort,path:req.url,method:req.method,
      headers:{...req.headers,"x-forwarded-proto":"https"}},r=>{
      res.writeHead(r.statusCode??502,r.headers);r.pipe(res);
    });
    target.on("error",()=>{if(!res.headersSent)res.writeHead(502);res.end();});
    res.on("close",()=>{if(!res.writableEnded)target.destroy();});
    req.pipe(target);
  });
  // Socket.IO falls back to polling; calls use authenticated HTTP signaling.
  proxy.on("upgrade",(_req,socket)=>socket.destroy());
  proxy.listen(4443);
  await once(proxy,"listening");
  browser=await chromium.launch({channel:"chrome",headless:true,args:[
    "--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream",
    "--autoplay-policy=no-user-gesture-required","--disable-features=WebRtcHideLocalIpsWithMdns"
  ]});
  const prefix="br"+randomBytes(5).toString("hex");
  async function account(suffix){
    const ctx=await browser.newContext({ignoreHTTPSErrors:true,permissions:["camera","microphone"]});
    const session=await ctx.request.get(origin+"/api/v1/auth/session");
    assert.equal(session.status(),200);
    const s=await session.json();
    const registered=await ctx.request.post(origin+"/api/v1/auth/register",{
      headers:{"X-CSRF-Token":s.csrf},data:{username:prefix+suffix,email:prefix+suffix+"@example.com",
        displayName:"Browser "+suffix,password:"CI-only-password!123"}
    });
    assert.equal(registered.status(),201,await registered.text());
    const auth=await registered.json();
    async function api(method,route,data,status=200,headers={}){
      const response=await ctx.request.fetch(origin+"/api/v1"+route,{method,headers:{"X-CSRF-Token":auth.csrf,...headers},...(data===undefined?{}:{data})});
      assert.equal(response.status(),status,method+" "+route+" "+await response.text());
      return status===204?null:response.json();
    }
    return {ctx,api,user:auth.user};
  }
  const a=await account("a"), b=await account("b");
  const clip=execFileSync("ffmpeg",["-hide_banner","-loglevel","error","-f","lavfi","-i","color=c=blue:s=128x96:r=15","-t","4","-c:v","libx264","-pix_fmt","yuv420p","-movflags","frag_keyframe+empty_moov","-f","mp4","pipe:1"],{maxBuffer:2*1024*1024,timeout:15000});
  const asset=await a.api("POST","/videos",clip,201,{"Content-Type":"video/mp4"});
  const post=await a.api("POST","/posts",{text:"Browser video",visibility:"only-me",videoId:asset.id},201);
  const p=await a.ctx.newPage();
  await p.goto(origin+"/posts/"+post.id);
  const player=p.locator("video[aria-label^='Short video by']");
  await player.waitFor();
  await player.scrollIntoViewIfNeeded();
  await player.evaluate(async v=>{v.muted=true;await v.play();});
  await p.waitForFunction(()=>document.querySelector("video[aria-label^='Short video by']")?.currentTime>0.2,{},{timeout:30000});
  await player.evaluate(v=>{v.pause();v.currentTime=2;});
  await p.waitForFunction(()=>{const v=document.querySelector("video[aria-label^='Short video by']");return v&&!v.seeking&&v.currentTime>=1.9&&v.readyState>=2;},{},{timeout:20000});
  console.log("Browser video decode, play and seek passed.");
  await a.api("PUT","/users/"+b.user.id+"/follow",undefined,204);
  await b.api("PUT","/users/"+a.user.id+"/follow",undefined,204);
  const conversation=await a.api("POST","/conversations",{userId:b.user.id});
  const q=await b.ctx.newPage();
  for (const kind of ["audio","video"]){
    await Promise.all([p.goto(origin+"/calls?conversation="+conversation.id),q.goto(origin+"/calls")]);
    await p.getByRole("button",{name:kind==="audio"?"Audio call":"Video call",exact:true}).click();
    await q.getByRole("button",{name:"Accept",exact:true}).click({timeout:35000});
    for(const page of [p,q]){
      await page.getByRole("button",{name:"Mute",exact:true}).waitFor({timeout:90000});
      await page.waitForFunction(kind=>{
        const v=document.querySelector("video[aria-label='Remote call media']");
        const stream=v?.srcObject;
        return stream instanceof MediaStream && stream.getAudioTracks().some(t=>t.readyState==="live") &&
          (kind==="audio" || (stream.getVideoTracks().some(t=>t.readyState==="live") && v.videoWidth>0)) &&
          v.currentTime>0.2;
      },kind,{timeout:90000});
      assert.ok(await page.getByRole("button",{name:"Mute",exact:true}).isEnabled());
    }
    await p.getByRole("button",{name:"Mute",exact:true}).click();
    await p.getByRole("button",{name:"Unmute",exact:true}).click();
    if(kind==="video"){
      await p.getByRole("button",{name:"Camera off",exact:true}).click();
      await p.getByRole("button",{name:"Camera on",exact:true}).click();
    }
    await p.getByRole("button",{name:"End call",exact:true}).click();
    await q.getByRole("button",{name:"Back to calls",exact:true}).waitFor({timeout:30000});
    await p.getByRole("button",{name:"Back to calls",exact:true}).click();
    await q.getByRole("button",{name:"Back to calls",exact:true}).click();
    console.log("Browser "+kind+" call media and controls passed (same host, fake devices).");
  }
} finally {
  await browser?.close().catch(()=>{});
  proxy?.closeAllConnections();
  proxy?.close();
  if(server&&server.exitCode===null){
    const exited=once(server,"exit");server.kill("SIGTERM");
    const timer=setTimeout(()=>server.kill("SIGKILL"),12000);
    try{await exited;}finally{clearTimeout(timer);}
  }
  await rm(work,{recursive:true,force:true});
}
