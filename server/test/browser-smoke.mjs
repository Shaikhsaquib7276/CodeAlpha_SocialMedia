// Browser-only regression on disposable local infrastructure; never real users.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir, networkInterfaces } from "node:os";
import { createConnection } from "node:net";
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
let server, proxy, browser, turn;
try {
  const key = path.join(work,"key.pem"), cert=path.join(work,"cert.pem");
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",key,"-out",cert,"-days","1","-subj","/CN=localhost"],{stdio:"ignore"});
  // An isolated, authenticated TURN relay on the disposable CI runner.
  const address=Object.values(networkInterfaces()).flat().find(x=>x?.family==="IPv4"&&!x.internal)?.address;
  assert.ok(address,"CI runner needs an IPv4 interface");
  const turnPort=34789, turnUser="ci-"+randomBytes(8).toString("hex"), turnPassword=randomBytes(24).toString("hex");
  turn=spawn("turnserver",["-n","--listening-ip="+address,"--relay-ip="+address,
    "--listening-port="+turnPort,"--min-port=49160","--max-port=49200",
    "--lt-cred-mech","--user="+turnUser+":"+turnPassword,"--realm=connectloop-ci",
    "--no-cli","--no-tls","--no-dtls","--no-multicast-peers","--fingerprint",
    "--relay-threads=1","--userdb="+path.join(work,"turn.sqlite"),"--pidfile="+path.join(work,"turn.pid"),
    "--log-file=stdout","--simple-log"],{stdio:"ignore"});
  let relayReady=false;
  for(let i=0;i<40;i++){
    if(turn.exitCode!==null)throw Error("CI TURN relay exited");
    relayReady=await new Promise(resolve=>{
      const socket=createConnection({host:address,port:turnPort});
      const finish=ok=>{socket.destroy();resolve(ok);};
      socket.setTimeout(500);
      socket.once("connect",()=>finish(true));
      socket.once("timeout",()=>finish(false));
      socket.once("error",()=>finish(false));
    });
    if(relayReady)break;
    await new Promise(r=>setTimeout(r,250));
  }
  assert.ok(relayReady,"CI TURN relay started");
  server=spawn(process.execPath,["server/dist/index.js"],{
    env:{...process.env,NODE_ENV:"production",PORT:String(upstreamPort),TRUST_PROXY:"1",
      APP_ORIGIN:origin,MEDIA_STORAGE:"local",MEDIA_DIR:path.join(work,"media"),HLS_ENABLED:"1",
      CALL_TURN_URL:"turn:"+address+":"+turnPort+"?transport=udp",CALL_TURN_USERNAME:turnUser,CALL_TURN_CREDENTIAL:turnPassword},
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
    "--autoplay-policy=no-user-gesture-required","--disable-features=WebRtcHideLocalIpsWithMdns",
    "--disable-background-timer-throttling","--disable-renderer-backgrounding","--disable-backgrounding-occluded-windows"
  ]});
  const prefix="br"+randomBytes(5).toString("hex");
  async function account(suffix){
    const ctx=await browser.newContext({ignoreHTTPSErrors:true,permissions:["camera","microphone"]});
    // In CI only, require relay connectivity and observe real browser stats.
    await ctx.addInitScript(()=>{
      window.__ciPeers=[];
      window.__ciCallChanges=0;
      window.addEventListener("cl:call-changed",()=>window.__ciCallChanges++);
      const Native=window.RTCPeerConnection;
      window.RTCPeerConnection=new Proxy(Native,{
        construct(target,args){
          const pc=Reflect.construct(target,[{...(args[0]??{}),iceTransportPolicy:"relay"},...args.slice(1)]);
          window.__ciPeers.push(pc);
          return pc;
        }
      });
    });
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
  const a=await account("a"), b=await account("b"), c=await account("c");
  const clip=execFileSync("ffmpeg",["-hide_banner","-loglevel","error","-f","lavfi","-i","color=c=blue:s=128x96:r=15","-t","4","-c:v","libx264","-pix_fmt","yuv420p","-movflags","frag_keyframe+empty_moov","-f","mp4","pipe:1"],{maxBuffer:2*1024*1024,timeout:15000});
  const asset=await a.api("POST","/videos",clip,201,{"Content-Type":"video/mp4"});
  const post=await a.api("POST","/posts",{text:"Browser video",visibility:"only-me",videoId:asset.id},201);
  const hlsUrl=origin+"/api/v1/posts/"+post.id+"/video/hls";
  let master;
  for(let i=0;i<60;i++){
    master=await a.ctx.request.get(hlsUrl);
    if(master.status()===200)break;
    await master.dispose();await new Promise(r=>setTimeout(r,500));
  }
  assert.equal(master?.status(),200,"Background HLS should finish for the tiny CI fixture.");
  const masterText=await master.text();assert.ok(masterText.includes("BANDWIDTH=500000")&&masterText.includes("BANDWIDTH=1550000"));
  const variant=await a.ctx.request.get(hlsUrl+"?part=low.m3u8");assert.equal(variant.status(),200);
  assert.match(await variant.text(),/\?part=low-000\.ts/);
  const segment=await a.ctx.request.get(hlsUrl+"?part=low-000.ts");assert.equal(segment.status(),200);assert.ok((await segment.body()).length>0);
  assert.equal((await b.ctx.request.get(hlsUrl)).status(),404);
  assert.equal((await a.ctx.request.get(hlsUrl+"?part=..%2Fsecret")).status(),404);
  console.log("Two local adaptive renditions, segment delivery and access checks passed.");
  const p=await a.ctx.newPage();
  const navigationStart=performance.now();
  await p.goto(origin+"/posts/"+post.id);
  const player=p.locator("video[aria-label^='Short video by']");
  await player.waitFor();
  console.log("PERF browser",JSON.stringify(await p.evaluate(elapsed=>({
    firstVideoVisibleMs:Math.round(elapsed),
    navigationMs:Math.round(performance.getEntriesByType("navigation")[0]?.duration??0),
    resourceCount:performance.getEntriesByType("resource").length,
    transferBytes:performance.getEntriesByType("resource").reduce((sum,r)=>sum+(r.transferSize??0),0),
    domNodes:document.querySelectorAll("*").length
  }),performance.now()-navigationStart)));
  await player.scrollIntoViewIfNeeded();
  await p.waitForFunction(()=>{const v=document.querySelector("video[aria-label^='Short video by']");return v&&v.readyState>=1;},{},{timeout:30000});
  await player.evaluate(async v=>{v.muted=true;await v.play();});
  await p.waitForFunction(()=>document.querySelector("video[aria-label^='Short video by']")?.currentTime>0.2,{},{timeout:30000});
  await player.evaluate(v=>{v.pause();v.currentTime=2;});
  await p.waitForFunction(()=>{const v=document.querySelector("video[aria-label^='Short video by']");return v&&!v.seeking&&v.currentTime>=1.9&&v.readyState>=2;},{},{timeout:20000});
  const [videoDownload]=await Promise.all([p.waitForEvent("download"),p.getByRole("link",{name:"Download video",exact:true}).click()]);
  assert.match(videoDownload.suggestedFilename(),/\.mp4$/);
  assert.equal(await videoDownload.failure(),null);
  console.log("Browser video decode, play, seek and download passed.");
  const {default:sharp}=await import("sharp");
  const png=await sharp({create:{width:80,height:80,channels:3,background:"#123456"}}).png().toBuffer();
  const picture=await a.api("POST","/media",png,201,{"Content-Type":"image/png"});
  const photoPost=await a.api("POST","/posts",{text:"Share this post",visibility:"public",mediaIds:[picture.id]},201);
  await p.setViewportSize({width:390,height:844});
  await p.goto(origin+"/posts/"+photoPost.id);
  await p.getByRole("button",{name:"Preview Post image 1"}).click();
  await p.locator("dialog[open]").waitFor();
  const [imageDownload]=await Promise.all([p.waitForEvent("download"),p.locator("dialog[open]").getByRole("link",{name:"Download",exact:true}).click()]);
  assert.match(imageDownload.suggestedFilename(),/\.webp$/);
  assert.equal(await imageDownload.failure(),null);
  await p.getByRole("button",{name:"Close preview"}).click();
  console.log("Mobile post preview and authenticated image download passed.");
  await a.api("PUT","/users/"+b.user.id+"/follow",undefined,204);
  await b.api("PUT","/users/"+a.user.id+"/follow",undefined,204);
  await a.api("PUT","/users/"+c.user.id+"/follow",undefined,204);
  await c.api("PUT","/users/"+a.user.id+"/follow",undefined,204);
  await p.goto(origin+"/groups");
  await p.getByRole("button",{name:"New group",exact:true}).click();
  await p.getByRole("button",{name:"Add Browser b",exact:true}).click();
  await p.getByRole("button",{name:"Next",exact:true}).click();
  await p.getByLabel("Group name",{exact:true}).fill("Browser group");
  await p.getByRole("button",{name:"Create group",exact:true}).click();
  await p.getByRole("button",{name:"Browser group · 2",exact:true}).waitFor();
  await p.getByRole("textbox",{name:"Group message"}).fill("Hello group");
  await p.getByRole("button",{name:"Send",exact:true}).click();
  await p.getByText("Hello group",{exact:true}).waitFor();
  console.log("Mobile group creation and message passed with just one selected contact.");
  await p.goto(origin+"/profile/"+a.user.id);
  await p.locator(".cl-theme-option").filter({hasText:"Ocean"}).click();
  await p.waitForFunction(()=>document.body.dataset.theme==="ocean");
  await p.reload();
  await p.waitForFunction(()=>document.body.dataset.theme==="ocean");
  await p.goto(origin+"/reels");
  await p.locator("[data-reel]").first().waitFor();
  await p.waitForFunction(()=>Array.from(document.querySelectorAll(".cl-reel-item video")).some(v=>v.currentTime>0.1),{},{timeout:30000});
  assert.equal(await p.getByRole("link",{name:"Download reel"}).first().count(),1);
  console.log("Theme persists after reload; vertical reels playback passed.");
  const conversation=await a.api("POST","/conversations",{userId:b.user.id});
  const shared=origin+"/posts/"+photoPost.id;
  await a.api("POST","/conversations/"+conversation.id+"/messages",{clientId:crypto.randomUUID(),text:shared,imageId:picture.id},201);
  // Exercise durable text outbox in a real browser with a disconnected network.
  await p.goto(origin+"/settings");
  await p.getByLabel("Keep recent pages and queued text messages on this device").click();
  await p.waitForFunction(id=>localStorage.getItem("cl-offline-v1:"+id)==="1",a.user.id);
  await p.goto(origin+"/messages/"+conversation.id);
  await p.getByRole("textbox",{name:"Message",exact:true}).waitFor();
  await p.getByText(shared,{exact:true}).waitFor();
  await a.ctx.setOffline(true);
  await p.getByRole("textbox",{name:"Message",exact:true}).fill("Queued browser test");
  await p.getByRole("button",{name:"Send message",exact:true}).click();
  await p.getByText("Queued · waiting to send",{exact:true}).waitFor();
  await a.ctx.setOffline(false);
  await p.waitForFunction(()=>!document.body.textContent.includes("Queued · waiting to send"),{},{timeout:45000});
  await p.locator(".cl-thread").getByText("Queued browser test",{exact:true}).waitFor({timeout:30000});
  const synced=await a.api("GET","/conversations/"+conversation.id+"/messages");
  assert.equal(synced.items.filter(m=>m.text==="Queued browser test").length,1);
  // With offline storage enabled, an ONLINE message uses the direct POST.
  await p.getByRole("textbox",{name:"Message",exact:true}).fill("Online fast path");
  const onlineStarted=performance.now();
  const [onlineResponse]=await Promise.all([
    p.waitForResponse(r=>r.url().endsWith("/conversations/"+conversation.id+"/messages")&&r.request().method()==="POST"&&r.ok()),
    p.getByRole("button",{name:"Send message",exact:true}).click()
  ]);
  assert.equal(onlineResponse.status(),201);
  await p.locator(".cl-thread").getByText("Online fast path",{exact:true}).waitFor();
  assert.equal((await a.api("GET","/conversations/"+conversation.id+"/messages")).items.filter(m=>m.text==="Online fast path").length,1);
  console.log("Online direct send with offline storage enabled (local CI ms):",Math.round(performance.now()-onlineStarted));
  await p.goto(origin+"/messages/"+conversation.id);
  await p.getByRole("button",{name:"Preview Chat image"}).click();
  await p.locator("dialog[open]").waitFor();
  await p.getByRole("button",{name:"Close preview"}).click();
  // A received image/message must grow only the internal scrolling list.
  async function chatBounds(){
    return p.evaluate(()=>{
      const head=document.querySelector(".cl-chat-top").getBoundingClientRect();
      const compose=document.querySelector(".cl-chat-compose").getBoundingClientRect();
      const thread=document.querySelector(".cl-thread");
      const bounds=thread.getBoundingClientRect();
      return {header:head.top,composer:compose.top,composerBottom:compose.bottom,threadTop:bounds.top,threadHeight:bounds.height,scrollY:window.scrollY,
        innerScrollable:thread.scrollHeight>thread.clientHeight,atBottom:thread.scrollHeight-thread.clientHeight-thread.scrollTop<8};
    });
  }
  function stableBounds(before,after){
    for(const key of ["header","composer","composerBottom","threadTop","threadHeight","scrollY"])
      assert.ok(Math.abs(before[key]-after[key])<2,key+" shifted: "+JSON.stringify({before,after}));
  }
  const incomingImage=await b.api("POST","/media",png,201,{"Content-Type":"image/png"});
  await p.locator(".cl-thread").evaluate(el=>{el.scrollTop=el.scrollHeight});
  const before=await chatBounds();
  for(let i=0;i<8;i++)await b.api("POST","/conversations/"+conversation.id+"/messages",{clientId:crypto.randomUUID(),text:"Incoming layout test "+i+" ".repeat(1)+"Long text in a message. ".repeat(6)},201);
  await b.api("POST","/conversations/"+conversation.id+"/messages",{clientId:crypto.randomUUID(),text:"Incoming layout photo",imageId:incomingImage.id},201);
  await p.locator(".cl-thread").getByText("Incoming layout photo",{exact:true}).waitFor({timeout:30000});
  await p.locator(".cl-bubble").filter({hasText:"Incoming layout photo"}).locator("img").waitFor();
  await p.waitForFunction(()=>{const el=document.querySelector(".cl-thread");return el.scrollHeight-el.clientHeight-el.scrollTop<8;});
  const after=await chatBounds();
  assert.ok(after.innerScrollable,"Message list must scroll internally");
  assert.ok(after.atBottom,"Newest message visible");
  stableBounds(before,after);
  await p.locator(".cl-thread").evaluate(el=>{el.scrollTop=0;});
  await b.api("POST","/conversations/"+conversation.id+"/messages",{clientId:crypto.randomUUID(),text:"While reading old messages"},201);
  await p.locator(".cl-thread").getByText("While reading old messages",{exact:true}).waitFor({state:"attached",timeout:30000});
  assert.ok(await p.locator(".cl-thread").evaluate(el=>el.scrollTop<10),"Reading older messages must not jump to bottom");
  stableBounds(after,await chatBounds());
  console.log("Mobile incoming text/image layout, pinned composer and scroll retention passed.");
  await p.getByRole("button",{name:"Jump to latest message"}).click();
  await p.waitForFunction(()=>{const el=document.querySelector(".cl-thread");return el.scrollHeight-el.clientHeight-el.scrollTop<8;});
  await p.getByRole("button",{name:"Share read receipt",exact:true}).click();
  await p.getByRole("button",{name:"Read receipt",exact:true}).waitFor();
  assert.equal(await p.getByRole("button",{name:"Read receipt",exact:true}).isDisabled(),true);
  console.log("Jump to latest and explicit read receipt controls passed.");

  assert.equal(await p.getByRole("link",{name:shared,exact:true}).getAttribute("href"),"/posts/"+photoPost.id);
  await p.getByRole("link",{name:shared,exact:true}).click();
  await p.getByText("Share this post",{exact:true}).waitFor();
  console.log("Mobile chat preview and clickable shared post link passed.");
  await p.goto(origin+"/messages");
  const searchInbox=p.getByRole("textbox",{name:"Search conversations"});
  await searchInbox.waitFor();
  await searchInbox.fill("no-such-conversation");
  await p.getByText("No matching loaded conversations.",{exact:true}).waitFor();
  await searchInbox.fill("Browser b");
  await p.locator(".cl-inbox-list .cl-conversation").filter({hasText:"Browser b"}).waitFor();
  assert.equal(await p.locator(".cl-inbox-list .cl-conversation").count(),1);
  await p.locator(".cl-inbox-list .cl-conversation").first().click();
  await p.getByRole("textbox",{name:"Message",exact:true}).waitFor();
  const composerHeight=await p.getByRole("textbox",{name:"Message",exact:true}).evaluate(e=>e.clientHeight);
  await p.getByRole("textbox",{name:"Message",exact:true}).fill("One line\nSecond line\nThird line");
  assert.ok(await p.getByRole("textbox",{name:"Message",exact:true}).evaluate(e=>e.clientHeight)>composerHeight,"Composer should grow with multiline text");
  await p.getByRole("textbox",{name:"Message",exact:true}).fill("");
  console.log("Mobile inbox search and auto-growing composer passed.");

  await p.goto(origin+"/notifications");
  await p.locator(".cl-activity-row.unread").first().waitFor();
  const unreadBefore=await p.locator(".cl-activity-row.unread").count();
  await p.getByRole("button",{name:"Mark read",exact:true}).first().click();
  await p.waitForFunction(n=>document.querySelectorAll(".cl-activity-row.unread").length<n,unreadBefore);
  await p.getByRole("button",{name:"Mark all read",exact:true}).click();
  await p.waitForFunction(()=>document.querySelectorAll(".cl-activity-row.unread").length===0);
  await p.getByRole("button",{name:/^Unread/}).click();
  await p.getByText("You're all caught up",{exact:true}).waitFor();
  console.log("Mobile notification cards, individual read and mark all read passed.");
  await p.goto(origin+"/calls");
  await p.getByRole("textbox",{name:"Search contacts",exact:true}).fill("Browser b");
  await p.getByRole("button",{name:"Audio call with Browser b",exact:true}).waitFor();
  assert.equal(await p.locator(".cl-call-contacts .cl-call-person").count(),1);
  await p.getByRole("button",{name:"Clear search",exact:true}).click();
  await p.getByRole("button",{name:"Missed",exact:true}).click();
  assert.equal(await p.getByRole("button",{name:"Missed",exact:true}).getAttribute("aria-pressed"),"true");
  console.log("Mobile searchable call contacts and recent call filter passed.");
  await p.goto(origin+"/settings");
  await p.getByRole("heading",{name:"Background notifications"}).waitFor();
  await p.getByText("Background notifications are not configured by the administrator yet.",{exact:true}).waitFor();
  const privatePreview=p.getByRole("checkbox",{name:"Show private message preview"});
  await privatePreview.waitFor();
  assert.equal(await privatePreview.isChecked(),false);
  await Promise.all([p.waitForResponse(res=>res.url().endsWith("/api/v1/push/preferences")&&res.request().method()==="PATCH"&&res.ok()),privatePreview.click()]);
  await p.reload();
  await p.getByRole("checkbox",{name:"Show private message preview"}).waitFor();
  assert.equal(await p.getByRole("checkbox",{name:"Show private message preview"}).isChecked(),true);
  await Promise.all([p.waitForResponse(res=>res.url().endsWith("/api/v1/push/preferences")&&res.request().method()==="PATCH"&&res.ok()),p.getByRole("checkbox",{name:"Show private message preview"}).click()]);
  console.log("Notification preferences render, persist and keep previews off by default.");
  console.log("Optional background notification settings render without Firebase credentials.");
  const q=await b.ctx.newPage();
  for (const kind of ["audio","video"]){
    await Promise.all([p.goto(origin+"/calls?conversation="+conversation.id),q.goto(origin+"/calls")]);
    await p.getByRole("button",{name:kind==="audio"?"Audio call":"Video call",exact:true}).click();
    await q.getByRole("button",{name:"Accept",exact:true}).click({timeout:35000});
    const acceptedAt=Date.now();
    try {
      await Promise.all([p,q].map(async page=>{
        // Playwright waitForFunction sees a pending Promise as truthy in some
        // browser versions. Explicitly await getStats on each polling attempt.
        const deadline=Date.now()+90000;
        let connected=false;
        while(Date.now()<deadline){
          const received=await page.evaluate(async kind=>{
          const pc=window.__ciPeers?.at(-1);
          const element=document.querySelector("[aria-label='Remote call media']");
          const stream=element?.srcObject;
          if(!pc || pc.connectionState!=="connected" || !(stream instanceof MediaStream))return false;
          const stats=[...(await pc.getStats()).values()];
          const received=stats.filter(s=>s.type==="inbound-rtp" && s.bytesReceived>0 && s.packetsReceived>0);
          const transport=stats.find(s=>s.type==="transport"&&s.selectedCandidatePairId);
          const pair=stats.find(s=>s.id===transport?.selectedCandidatePairId);
          const relay=stats.find(s=>s.id===pair?.localCandidateId);
          return relay?.candidateType==="relay" &&
            received.some(s=>s.kind==="audio") && stream.getAudioTracks().some(t=>t.readyState==="live"&&!t.muted) &&
            (kind==="audio" || (received.some(s=>s.kind==="video" && s.framesDecoded>0) &&
              stream.getVideoTracks().some(t=>t.readyState==="live"&&!t.muted) && element.videoWidth>0)) &&
            !element.paused && element.currentTime>0.2;
          },kind);

          if(received && await page.getByRole("button",{name:"Mute",exact:true}).isEnabled()){
            connected=true;break;
          }
          await new Promise(resolve=>setTimeout(resolve,500));
        }
        assert.ok(connected,"Expected connected call with received "+kind+" media through TURN");
        assert.ok(await page.getByRole("button",{name:"Mute",exact:true}).isEnabled());
      }));
    } catch(err) {
      for(const [index,page] of [p,q].entries()){
        const state=await page.evaluate(async()=>{
          const pc=window.__ciPeers?.at(-1);
          const element=document.querySelector("[aria-label='Remote call media']");
          const stats=pc?[...(await pc.getStats()).values()]:[];
          return {
            status:document.querySelector(".cl8-call [role='status']")?.textContent,
            error:document.querySelector(".cl8-call [role='alert']")?.textContent,
            peer:pc?{connection:pc.connectionState,ice:pc.iceConnectionState,gathering:pc.iceGatheringState,signaling:pc.signalingState}:null,
            candidates:stats.filter(s=>s.type==="local-candidate"||s.type==="remote-candidate").map(s=>({type:s.type,candidateType:s.candidateType,protocol:s.protocol})),
            inbound:stats.filter(s=>s.type==="inbound-rtp").map(s=>({kind:s.kind,bytes:s.bytesReceived,packets:s.packetsReceived,frames:s.framesDecoded})),
            media:element?{paused:element.paused,time:element.currentTime,readyState:element.readyState,tracks:element.srcObject?.getTracks().map(t=>({kind:t.kind,muted:t.muted,state:t.readyState}))}:null
          };
        }).catch(()=>null);
        console.error("CI "+kind+" call peer "+index+" diagnostic",JSON.stringify(state));
      }
      throw err;
    }
    assert.ok(await p.evaluate(()=>window.__ciCallChanges>0),"Socket.IO call change event received");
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
    console.log("Browser "+kind+" call media and controls passed (local TURN relay, fake devices); including controls: "+(Date.now()-acceptedAt)+"ms.");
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
  if(turn&&turn.exitCode===null){
    const exited=once(turn,"exit");turn.kill("SIGTERM");
    const timer=setTimeout(()=>turn.kill("SIGKILL"),5000);
    try{await exited;}finally{clearTimeout(timer);}
  }
  await rm(work,{recursive:true,force:true});
}
