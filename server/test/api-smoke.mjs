// Run only against a disposable local test database.
import assert from "node:assert/strict";
import { randomBytes, randomUUID, generateKeyPairSync, createECDH } from "node:crypto";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
if (
  process.env.RUN_DISPOSABLE_API_SMOKE !== "1" ||
  process.env.NODE_ENV !== "test" ||
  process.env.MONGODB_URI !== "mongodb://127.0.0.1:27017/connectloop_ci"
)
  throw new Error(
    "Smoke test requires an explicitly enabled disposable connectloop_ci database.",
  );
const base = "http://127.0.0.1:4000/api/v1";
const prefix = "ci" + randomBytes(5).toString("hex");
const firstSession = await fetch(base + "/auth/session");
assert.equal(firstSession.status, 200);
const initial = await firstSession.json();
assert.match(initial.csrf, /^[a-f0-9]{64}$/);
const initialCookie = firstSession.headers.get("set-cookie");
assert.ok(initialCookie?.startsWith("cl.sid="), "Initial session must issue a cookie");
const cookieHeader = initialCookie.split(";")[0];
const nextSession = await fetch(base + "/auth/session", {headers: {Cookie: cookieHeader}});
assert.equal(nextSession.status, 200);
assert.equal((await nextSession.json()).csrf, initial.csrf, "CSRF token must persist with cookie");
for (const headers of [
  {"Content-Type": "application/json", "X-CSRF-Token": initial.csrf},
  {"Content-Type": "application/json", Cookie: cookieHeader},
  {"Content-Type": "application/json", Cookie: cookieHeader, "X-CSRF-Token": "0".repeat(64)}
]) {
  const denied = await fetch(base + "/auth/register", {method: "POST", headers, body: "{}"});
  assert.equal(denied.status, 403, "Missing or invalid CSRF/session must still be rejected");
}
console.log("Session persistence and CSRF rejection checks passed.");

function client() {
  let cookie = "",
    csrf = "";
  return async (method, route, body, status = 200) => {
    const r = await fetch(base + route, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(csrf ? { "X-CSRF-Token": csrf } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const set = r.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const data = r.status === 204 ? null : await r.json();
    assert.equal(
      r.status,
      status,
      method + " " + route + " " + JSON.stringify(data),
    );
    if (data?.csrf) csrf = data.csrf;
    return data;
  };
}
async function account(suffix) {
  const call = client();
  await call("GET", "/auth/session");
  const { user } = await call(
    "POST",
    "/auth/register",
    {
      email: prefix + suffix + "@example.com",
      username: prefix + suffix,
      displayName: "CI " + suffix,
      password: "Test-only-password!123",
    },
    201,
  );
  return { call, user };
}
const a = await account("a"),
  b = await account("b"),
  c = await account("c");
assert.deepEqual(await a.call("GET","/push/config"),{enabled:false});
await a.call("PUT","/push/device",{token:"x".repeat(80)},503);
await a.call("POST","/push/test",{token:"x".repeat(80)},503);
await a.call("DELETE","/push/session",undefined,204);
const publicPush=await fetch(base+"/push/config.js");
assert.equal(publicPush.status,200);
assert.equal(await publicPush.text(),"self.CL_FIREBASE_CONFIG=null;");
assert.equal((await fetch(base+"/push/config")).status,401);
console.log("Optional push configuration is safely disabled; public config contains no credentials.");
for (const x of [b, c]) {
  await a.call("PUT", "/users/" + x.user.id + "/follow", undefined, 204);
  await x.call("PUT", "/users/" + a.user.id + "/follow", undefined, 204);
}
const eligible=await a.call("GET","/groups/eligible");
assert.ok(eligible.items.some(u=>u.id===b.user.id));
assert.ok(eligible.items.some(u=>u.id===c.user.id));
assert.ok(!eligible.items.some(u=>u.id===a.user.id));
const smallGroup=await a.call("POST","/groups",{name:"One selected contact",members:[b.user.id]},201);
await b.call("GET","/groups/"+smallGroup.id+"/messages");
await c.call("GET","/groups/"+smallGroup.id+"/messages",undefined,404);
await a.call("GET","/admin/overview",undefined,403);
const group = await a.call(
  "POST",
  "/groups",
  { name: "CI group", members: [b.user.id, c.user.id] },
  201,
);
await b.call(
  "PATCH",
  "/groups/" + group.id + "/management",
  { action: "rename", name: "Forbidden" },
  404,
);
await a.call(
  "PATCH",
  "/groups/" + group.id + "/management",
  { action: "rename", name: "Renamed" },
  204,
);
assert.equal(
  (await a.call("GET", "/groups/" + group.id + "/management")).name,
  "Renamed",
);
await a.call("DELETE", "/groups/" + group.id + "/membership", undefined, 409);
await a.call(
  "PATCH",
  "/groups/" + group.id + "/management",
  { action: "transfer", userId: b.user.id },
  204,
);
await a.call("GET", "/groups/" + group.id + "/management", undefined, 404);
await b.call(
  "PATCH",
  "/groups/" + group.id + "/management",
  { action: "remove", userId: c.user.id },
  204,
);
await c.call("GET", "/groups/" + group.id + "/messages", undefined, 404);
const tag = prefix + "topic";
await a.call("PUT", "/preferences/interests", {
  interests: ["#" + tag.toUpperCase(), tag],
});
assert.deepEqual((await a.call("GET", "/preferences/interests")).interests, [
  tag,
]);
const pub = await b.call(
  "POST",
  "/posts",
  { text: "#" + tag, visibility: "public" },
  201,
);
const hidden = await b.call(
  "POST",
  "/posts",
  { text: "#" + tag, visibility: "only-me" },
  201,
);
const feed = await a.call("GET", "/feed?mode=interests");
assert.ok(feed.items.some((p) => p.id === pub.id));
assert.ok(!feed.items.some((p) => p.id === hidden.id));
await a.call("PUT", "/preferences/interests", { interests: [] });
assert.deepEqual((await a.call("GET", "/feed?mode=interests")).items, []);
// Provision an administrator only inside this explicitly disposable database.
const staffAccount=await account("staff"), target=await account("target");
const {default:mongoose}=await import("mongoose");
await mongoose.connect(process.env.MONGODB_URI);
try{
  await mongoose.connection.collection("users").updateOne({_id:new mongoose.Types.ObjectId(staffAccount.user.id)},{$set:{role:"admin"}});
}finally{await mongoose.disconnect();}
await target.call("GET","/admin/users",undefined,403);
const overview=await staffAccount.call("GET","/admin/overview");
assert.ok(overview.users>=5);
const listed=await staffAccount.call("GET","/admin/users?q="+encodeURIComponent(target.user.username));
assert.equal(listed.items[0].id,target.user.id);
assert.ok(!("passwordHash" in listed.items[0])&&!("email" in listed.items[0]));
const accountPath="/admin/users/"+target.user.id;
assert.deepEqual((await staffAccount.call("GET",accountPath)).activity,{posts:0,comments:0,reactions:0});
await staffAccount.call("PATCH",accountPath,{action:"suspend",note:"Disposable test suspension"});
await target.call("GET","/admin/overview",undefined,401);
assert.equal((await staffAccount.call("GET",accountPath)).status,"suspended");
await staffAccount.call("PATCH",accountPath,{action:"reactivate",note:"Disposable test reactivation"});
assert.equal((await staffAccount.call("GET",accountPath)).status,"active");
assert.equal((await staffAccount.call("GET",accountPath)).actions.length,2);
await staffAccount.call("PATCH","/admin/users/"+staffAccount.user.id,{action:"suspend",note:"Protected staff"},403);
console.log("Admin authorization, account suspension/reactivation and audit records passed.");
console.log(
  "API smoke passed: registration, follow, group management, interest feed privacy.",
);

// Production cookie regression: simulate the trusted HTTPS edge over HTTP
// without relaxing Secure/HttpOnly cookies or contacting a real deployment.
const productionPort = 4001;
const productionBase = "http://127.0.0.1:" + productionPort + "/api/v1";
const pushWork=await mkdtemp(path.join(tmpdir(),"cl-push-ci-"));
const pushLog=path.join(pushWork,"events.jsonl");
const {privateKey}=generateKeyPairSync("rsa",{modulusLength:2048,privateKeyEncoding:{format:"pem",type:"pkcs8"},publicKeyEncoding:{format:"pem",type:"spki"}});
const ecdh=createECDH("prime256v1");ecdh.generateKeys();
const publicWeb={apiKey:"ci-public-key-only",projectId:"connectloop-ci",messagingSenderId:"1234567890",appId:"1:1234567890:web:abcdef"};
// Exercise configuration diagnostics without connecting to external services.
function checkPushConfig(overrides,expected){
  const env={...process.env,FCM_WEB_CONFIG:JSON.stringify(publicWeb),FCM_VAPID_PUBLIC_KEY:ecdh.getPublicKey().toString("base64url"),
    FCM_SERVICE_ACCOUNT_JSON:JSON.stringify({project_id:"connectloop-ci",client_email:"ci@example.com",private_key:privateKey}),...overrides};
  const output=execFileSync(process.execPath,["--input-type=module","-e","console.warn=(...v)=>console.log(...v); await import('./server/dist/push.js')"],{env,encoding:"utf8"});
  assert.ok(output.includes(expected),"Expected safe FCM diagnostic");
  assert.ok(!output.includes("PRIVATE KEY")&&!output.includes("ci@example.com")&&!output.includes("ci-public-key-only"),"Configuration diagnostics must not reveal credentials");
}
checkPushConfig({FCM_WEB_CONFIG:""},"FCM_WEB_CONFIG is missing or empty");
checkPushConfig({FCM_WEB_CONFIG:"const firebaseConfig = {}"},"FCM_WEB_CONFIG is not valid JSON");
checkPushConfig({FCM_WEB_CONFIG:"{}"},"FCM_WEB_CONFIG has missing or invalid fields");
checkPushConfig({FCM_VAPID_PUBLIC_KEY:"invalid"},"FCM_VAPID_PUBLIC_KEY must be the complete");
checkPushConfig({FCM_WEB_CONFIG:JSON.stringify({...publicWeb,projectId:"different-project"})},"projectId does not match");
checkPushConfig({FCM_SERVICE_ACCOUNT_JSON:JSON.stringify({project_id:"connectloop-ci",client_email:"ci@example.com",private_key:"invalid"})},"private_key cannot be parsed");
checkPushConfig({FCM_VAPID_PUBLIC_KEY:" "+ecdh.getPublicKey().toString("base64url")+"= "},"Web push configuration validated");
console.log("FCM configuration diagnostics and public key normalization passed.");
const productionServer = spawn(process.execPath, ["--import","./server/test/push-provider-mock.mjs","server/dist/index.js"], {
  cwd: new URL("../../", import.meta.url),
  env: {...process.env, NODE_ENV: "production", PORT: String(productionPort),
    RENDER: "true", RENDER_EXTERNAL_URL: "https://connectloop-ci.onrender.com",
    TRUST_PROXY: "0", APP_ORIGIN: "https://connectloop-ci.onrender.com",
    GOOGLE_CLIENT_ID:"ci-google-client",GOOGLE_CLIENT_SECRET:"ci-google-secret",CI_GOOGLE_EXISTING_EMAIL:prefix+"prod@example.com",CI_PUSH_LOG:pushLog,FCM_WEB_CONFIG:JSON.stringify(publicWeb),FCM_VAPID_PUBLIC_KEY:ecdh.getPublicKey().toString("base64url"),
    FCM_SERVICE_ACCOUNT_JSON:JSON.stringify({project_id:"connectloop-ci",client_email:"ci@example.com",private_key:privateKey}),
    MEDIA_STORAGE:"local", CALL_STUN_URL:"stun:stun.example.invalid:3478",
    CALL_TURN_URL:"turn:turn.example.invalid:3478,turns:turn.example.invalid:443?transport=tcp", CALL_TURN_USERNAME:"ci-user", CALL_TURN_CREDENTIAL:"ci-only-credential"},
  stdio: "inherit",
});
try {
  let ready = false;
  for(let i=0;i<60;i++){
    if(productionServer.exitCode !== null)throw new Error("Production test server stopped");
    try{
      const health = await fetch("http://127.0.0.1:"+productionPort+"/api/health", {signal:AbortSignal.timeout(1000)});
      if(health.ok){ready=true;break;}
    }catch{}
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  assert.ok(ready,"Production test server started");
  const insecure = await fetch(productionBase+"/auth/session");
  assert.equal(insecure.status,503,"Production must not establish sessions over untrusted HTTP");
  const proxyHeaders = {"X-Forwarded-Proto":"https"};
  const first = await fetch(productionBase+"/auth/session",{headers:proxyHeaders});
  assert.equal(first.status,200);
  const initial = await first.json();
  const cookie = first.headers.get("set-cookie");
  assert.ok(cookie?.startsWith("cl.sid="),"Render HTTPS proxy must issue session cookie even with stale TRUST_PROXY=0");
  assert.match(cookie,/; Secure(?:;|$)/i);
  assert.match(cookie,/; HttpOnly(?:;|$)/i);
  assert.match(cookie,/; SameSite=Lax(?:;|$)/i);
  const headers = {...proxyHeaders,Cookie:cookie.split(";")[0]};
  const second = await fetch(productionBase+"/auth/session",{headers});
  assert.equal(second.status,200);
  assert.equal((await second.json()).csrf,initial.csrf,"Production session token must persist");
  const registered = await fetch(productionBase+"/auth/register",{
    method:"POST",headers:{...headers,"Content-Type":"application/json","X-CSRF-Token":initial.csrf},
    body:JSON.stringify({email:prefix+"prod@example.com",username:prefix+"prod",displayName:"CI Production",password:"Test-only-password!123"})
  });
  assert.equal(registered.status,201,"Valid production CSRF registration must succeed");
  assert.match(registered.headers.get("set-cookie")??"",/; Secure(?:;|$)/i);
  const account = await registered.json();
  const signedCookie = registered.headers.get("set-cookie").split(";")[0];
  const signedHeaders = {...proxyHeaders, Cookie:signedCookie, "X-CSRF-Token":account.csrf};
  assert.equal((await (await fetch(productionBase+"/auth/google/config",{headers:proxyHeaders})).json()).enabled,true);
  async function googleStart(){
    const init=await fetch(productionBase+"/auth/session",{headers:proxyHeaders});
    const session=await init.json();
    const headers={...proxyHeaders,Cookie:init.headers.get("set-cookie").split(";")[0],"X-CSRF-Token":session.csrf};
    const response=await fetch(productionBase+"/auth/google/start",{method:"POST",headers});
    assert.equal(response.status,200);
    const url=new URL((await response.json()).url);
    assert.equal(url.origin,"https://accounts.google.com");assert.equal(url.searchParams.get("code_challenge_method"),"S256");
    assert.equal(url.searchParams.get("scope"),"openid email profile");
    const state=url.searchParams.get("state");assert.equal(state.length,43);
    return {headers,state};
  }
  const callbackGoogle=(flow,code,state=flow.state)=>fetch(productionBase+"/auth/google/callback?"+new URLSearchParams({code,state}),{headers:flow.headers,redirect:"manual"});
  const forged=await googleStart();
  assert.match((await callbackGoogle(forged,"ci-google-new","bad-state")).headers.get("location"),/#google=invalid$/);
  assert.match((await callbackGoogle(forged,"ci-google-new")).headers.get("location"),/#google=invalid$/);
  const collision=await googleStart();
  assert.match((await callbackGoogle(collision,"ci-google-existing")).headers.get("location"),/#google=existing$/);
  const unverified=await googleStart();
  assert.match((await callbackGoogle(unverified,"ci-google-unverified")).headers.get("location"),/#google=unverified$/);
  async function googleLogin(){
    const result=await callbackGoogle(await googleStart(),"ci-google-new");
    assert.equal(result.status,303);assert.equal(result.headers.get("location"),"https://connectloop-ci.onrender.com/");
    const session=await fetch(productionBase+"/auth/session",{headers:{...proxyHeaders,Cookie:result.headers.get("set-cookie").split(";")[0]}});
    return (await session.json()).user;
  }
  const googleUser=await googleLogin();
  assert.ok(googleUser.id&&googleUser.emailVerified);
  assert.equal((await googleLogin()).id,googleUser.id,"Google sign-in must reuse the same subject");
  console.log("Google OAuth mock: state, replay, verified identity, collision protection and returning login passed.");

  const publish = async (text, mediaIds = []) => {
    const response = await fetch(productionBase+"/posts", {
      method:"POST",headers:{...signedHeaders,"Content-Type":"application/json"},
      body:JSON.stringify({text,visibility:"public",mediaIds})
    });
    const data = await response.json();
    assert.equal(response.status,201,JSON.stringify(data));
    assert.ok(data.id);
    return data;
  };
  const post = await publish("Production text post");
  const feed = await fetch(productionBase+"/feed?mode=discover&cursor=", {headers:signedHeaders});
  assert.equal(feed.status,200);
  assert.ok((await feed.json()).items.some(p=>p.id===post.id));
  const {default:sharp} = await import("sharp");
  const png = await sharp({create:{width:8,height:8,channels:3,background:"#123456"}}).png().toBuffer();
  const upload = await fetch(productionBase+"/media", {method:"POST",headers:{...signedHeaders,"Content-Type":"image/png"},body:png});
  const asset = await upload.json();
  assert.equal(upload.status,201,JSON.stringify(asset));
  const picture = await publish("",[asset.id]);
  assert.deepEqual(picture.mediaIds,[asset.id]);
  const image = await fetch(productionBase+"/posts/"+picture.id+"/media/"+asset.id,{headers:signedHeaders});
  assert.equal(image.status,200);
  assert.match(image.headers.get("content-type")??"",/image\/webp/);

  await image.arrayBuffer();
  const imageDownload=await fetch(productionBase+"/posts/"+picture.id+"/media/"+asset.id+"?download=1",{headers:signedHeaders});
  assert.match(imageDownload.headers.get("content-disposition")??"",/^attachment;/i);
  await imageDownload.arrayBuffer();
  const prodJson = async (method, route, body, status=200) => {
    const response = await fetch(productionBase+route,{method,headers:{...signedHeaders,...(body!==undefined?{"Content-Type":"application/json"}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
    const data = response.status===204?null:await response.json();
    assert.equal(response.status,status,method+" "+route+" "+JSON.stringify(data));
    return data;
  };
  const checkMedia = async (route, mime) => {
    const response = await fetch(productionBase+route,{headers:signedHeaders});
    assert.equal(response.status,200,route);
    assert.ok(response.headers.get("content-type")?.startsWith(mime));
    assert.ok((await response.arrayBuffer()).byteLength>0);
    const unauthorized = await fetch(productionBase+route,{headers:proxyHeaders});
    assert.equal(unauthorized.status,401,route+" requires login");
    const download=await fetch(productionBase+route+"?download=1",{headers:signedHeaders});
    assert.equal(download.status,200);
    assert.match(download.headers.get("content-disposition")??"",/^attachment;/i);
    assert.ok((await download.arrayBuffer()).byteLength>0);
    const denied=await fetch(productionBase+route+"?download=1",{headers:proxyHeaders});
    assert.equal(denied.status,401,"Download must retain authorization");
  };
  await prodJson("PUT","/profile-media",{slot:"avatar",mediaId:asset.id});
  await prodJson("PUT","/profile-media",{slot:"cover",mediaId:asset.id});
  await checkMedia("/users/"+account.user.id+"/profile-media/avatar","image/webp");
  await checkMedia("/users/"+account.user.id+"/profile-media/cover","image/webp");
  const story = await prodJson("POST","/stories",{text:"",mediaId:asset.id,visibility:"only-me"},201);
  await checkMedia("/stories/"+story.id+"/media","image/webp");
  const clip = execFileSync("ffmpeg",["-hide_banner","-loglevel","error","-f","lavfi","-i","color=c=blue:s=64x64:r=15","-t","1","-c:v","libx264","-pix_fmt","yuv420p","-movflags","frag_keyframe+empty_moov","-f","mp4","pipe:1"],{timeout:15000,maxBuffer:2*1024*1024});
  const videoUpload = await fetch(productionBase+"/videos",{method:"POST",headers:{...signedHeaders,"Content-Type":"video/mp4"},body:clip});
  const videoAsset = await videoUpload.json();
  assert.equal(videoUpload.status,201,JSON.stringify(videoAsset));
  const reel = await prodJson("POST","/posts",{text:"CI reel",visibility:"only-me",videoId:videoAsset.id},201);
  await checkMedia("/posts/"+reel.id+"/video/poster","image/jpeg");
  await checkMedia("/posts/"+reel.id+"/video","video/mp4");
  const range = await fetch(productionBase+"/posts/"+reel.id+"/video",{headers:{...signedHeaders,Range:"bytes=0-31"}});
  assert.equal(range.status,206);
  assert.equal((await range.arrayBuffer()).byteLength,32);
  assert.match(range.headers.get("content-range")??"",/^bytes 0-31\//);
  await a.call("PUT","/users/"+account.user.id+"/follow",undefined,204);
  await prodJson("PUT","/users/"+a.user.id+"/follow",undefined,204);
  const conversation = await prodJson("POST","/conversations",{userId:a.user.id});
  const message = await prodJson("POST","/conversations/"+conversation.id+"/messages",{clientId:randomUUID(),text:"CI image",imageId:asset.id},201);
  await checkMedia("/conversations/"+conversation.id+"/messages/"+message.id+"/image","image/webp");
  for (const kind of ["audio","video"]) {
    const callerId=randomUUID(), calleeId=randomUUID();
    const call = await prodJson("POST","/calls",{conversationId:conversation.id,kind,clientId:callerId},201);
    assert.ok((await a.call("GET","/calls/incoming")).items.some(x=>x.id===call.id));
    await c.call("PUT","/calls/"+call.id+"/state",{clientId:randomUUID()},404);
    await a.call("PUT","/calls/"+call.id+"/accept",{clientId:calleeId});
    const state=await prodJson("PUT","/calls/"+call.id+"/state",{clientId:callerId});
    assert.equal(state.status,"accepted");
    assert.deepEqual(state.iceServers,[{urls:"stun:stun.example.invalid:3478"},{urls:["turn:turn.example.invalid:3478","turns:turn.example.invalid:443?transport=tcp"],username:"ci-user",credential:"ci-only-credential"}]);
    const offer="v=0\r\ns=CI offer\r\n",answer="v=0\r\ns=CI answer\r\n";
    const candidate={candidate:"candidate:1 1 udp 2122260223 192.0.2.10 5000 typ host",sdpMid:"0",sdpMLineIndex:0};
    const path="/calls/"+call.id+"/candidates";
    await c.call("PUT",path,{clientId:randomUUID(),candidates:[candidate]},404);
    await a.call("PUT",path,{clientId:randomUUID(),candidates:[candidate]},403);
    await prodJson("PUT",path,{clientId:callerId,candidates:[candidate]},204);
    await prodJson("PUT",path,{clientId:callerId,candidates:[candidate]},204);
    assert.deepEqual((await a.call("PUT","/calls/"+call.id+"/state",{clientId:calleeId})).candidates,[candidate]);
    assert.deepEqual((await prodJson("PUT","/calls/"+call.id+"/state",{clientId:callerId})).candidates,[]);
    await prodJson("PUT","/calls/"+call.id+"/signal",{clientId:callerId,type:"offer",sdp:offer},204);
    assert.equal((await a.call("PUT","/calls/"+call.id+"/state",{clientId:calleeId})).offer,offer);
    await a.call("PUT","/calls/"+call.id+"/signal",{clientId:calleeId,type:"answer",sdp:answer},204);
    assert.equal((await prodJson("PUT","/calls/"+call.id+"/state",{clientId:callerId})).answer,answer);
    const resume="/calls/"+call.id+"/resume";
    await c.call("PUT",resume,{clientId:randomUUID()},404);
    await a.call("PUT",resume,{clientId:randomUUID()},403);
    const restored=await prodJson("PUT",resume,{clientId:callerId});
    assert.equal(restored.id,call.id);
    assert.equal(restored.epoch,1);
    const reset=await a.call("PUT","/calls/"+call.id+"/state",{clientId:calleeId});
    assert.equal(reset.epoch,1);assert.equal(reset.offer,null);assert.equal(reset.answer,null);assert.deepEqual(reset.candidates,[]);
    await prodJson("PUT",path,{clientId:callerId,epoch:0,candidates:[candidate]},409);
    await prodJson("PUT","/calls/"+call.id+"/signal",{clientId:callerId,epoch:1,type:"offer",sdp:offer},204);
    await a.call("PUT","/calls/"+call.id+"/signal",{clientId:calleeId,epoch:1,type:"answer",sdp:answer},204);
    await prodJson("PUT","/calls/"+call.id+"/end",{clientId:callerId},204);
    await prodJson("PUT",resume,{clientId:callerId},409);
  }
  const pushCfg=await prodJson("GET","/push/config");
  assert.equal(pushCfg.enabled,true);assert.deepEqual(pushCfg.web,publicWeb);
  assert.ok(!JSON.stringify(pushCfg).includes("private_key"));
  const pushToken="ci-token-"+"a".repeat(80);
  await prodJson("POST","/push/test",{token:pushToken},404);
  await prodJson("PUT","/push/device",{token:pushToken});
  await a.call("POST","/push/test",{token:pushToken},503); // other process has no FCM config
  assert.deepEqual(await prodJson("POST","/push/test",{token:pushToken}),{accepted:true});
  // New follower notification is generated by a second authenticated HTTPS session.
  const secondSession=await fetch(productionBase+"/auth/session",{headers:proxyHeaders});
  const secondInit=await secondSession.json();
  const secondRegistration=await fetch(productionBase+"/auth/register",{method:"POST",headers:{...proxyHeaders,Cookie:secondSession.headers.get("set-cookie").split(";")[0],"Content-Type":"application/json","X-CSRF-Token":secondInit.csrf},body:JSON.stringify({username:prefix+"push",email:prefix+"push@example.com",displayName:"CI Push",password:"Test-only-password!123"})});
  assert.equal(secondRegistration.status,201);
  const secondAccount=await secondRegistration.json();
  const secondHeaders={...proxyHeaders,Cookie:secondRegistration.headers.get("set-cookie").split(";")[0],"X-CSRF-Token":secondAccount.csrf};
  const follow=await fetch(productionBase+"/users/"+account.user.id+"/follow",{method:"PUT",headers:secondHeaders});
  assert.equal(follow.status,204);
  let gotActivity=false;
  for(let i=0;i<40;i++){if((await readFile(pushLog,"utf8")).includes('"kind":"activity"')){gotActivity=true;break;}await new Promise(resolve=>setTimeout(resolve,100));}
  assert.ok(gotActivity,"Social activity event must send a push");
  async function otherJson(method,route,body,status=200){
    const response=await fetch(productionBase+route,{method,headers:{...secondHeaders,...(body!==undefined?{"Content-Type":"application/json"}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
    const data=response.status===204?null:await response.json();
    assert.equal(response.status,status,method+" "+route+" "+JSON.stringify(data));return data;
  }
  await otherJson("POST","/push/test",{token:pushToken},404);
  await prodJson("PUT","/users/"+secondAccount.user.id+"/follow",undefined,204);
  const pushConversation=await otherJson("POST","/conversations",{userId:account.user.id});
  const secretText="Private CI text must not appear in a notification";
  const payload={clientId:randomUUID(),text:secretText};
  const inboxMessage=await otherJson("POST","/conversations/"+pushConversation.id+"/messages",payload,201);
  await otherJson("POST","/conversations/"+pushConversation.id+"/messages",payload,201);
  const inboxItem=async()=>(await prodJson("GET","/conversations")).items.find(c=>c.id===pushConversation.id);
  const beforeRead=await inboxItem();
  assert.equal(beforeRead.unread,1);assert.equal(beforeRead.latest.text,secretText);assert.equal(beforeRead.latest.mine,false);
  assert.equal((await prodJson("GET","/conversations/"+pushConversation.id)).other.id,secondAccount.user.id);
  await prodJson("GET","/conversations/000000000000000000000000",undefined,404);
  await prodJson("GET","/conversations/"+pushConversation.id+"/messages");
  assert.equal((await inboxItem()).unread,1,"Opening a thread must not share a read receipt");
  await prodJson("PUT","/conversations/"+pushConversation.id+"/seen",{messageId:inboxMessage.id},204);
  assert.equal((await inboxItem()).unread,0,"Private seen must clear the inbox");
  const senderThread=await otherJson("GET","/conversations/"+pushConversation.id+"/messages");
  assert.equal(senderThread.items.find(m=>m.id===inboxMessage.id).read,false,"Private seen must not disclose a receipt");

  await prodJson("PUT","/conversations/"+pushConversation.id+"/read",{messageId:inboxMessage.id},204);
  assert.equal((await inboxItem()).unread,0);
  const senderInbox=(await otherJson("GET","/conversations")).items.find(c=>c.id===pushConversation.id);
  assert.equal(senderInbox.latest.mine,true);assert.equal(senderInbox.unread,0);
  console.log("Authorized chat previews, deep links, and opt-in unread counters passed.");
  const pushGroup=await otherJson("POST","/groups",{name:"CI Push group",members:[account.user.id]},201);
  await otherJson("POST","/groups/"+pushGroup.id+"/messages",{clientId:randomUUID(),text:secretText},201);
  const callDevice=randomUUID();
  const incomingCall=await otherJson("POST","/calls",{conversationId:pushConversation.id,kind:"audio",clientId:callDevice},201);
  let observed=[];
  for(let i=0;i<60;i++){
    observed=(await readFile(pushLog,"utf8")).trim().split("\n").map(JSON.parse);
    if(["message","group","audio"].every(k=>observed.some(e=>e.kind===k)))break;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  for(const kind of ["message","group","audio"])assert.ok(observed.some(e=>e.kind===kind),"Missing "+kind+" push");
  assert.equal(observed.filter(e=>e.kind==="message").length,1,"Retry must not duplicate a message push");
  assert.ok(!JSON.stringify(observed).includes(secretText));
  assert.equal(observed.find(e=>e.kind==="audio").ttl,"30");
  await otherJson("PUT","/calls/"+incomingCall.id+"/end",{clientId:callDevice},204);
  const prefs=await prodJson("GET","/push/preferences");
  assert.equal(prefs.values.showName,false);assert.equal(prefs.values.showPreview,false);assert.equal(prefs.values.message,true);
  assert.ok(observed.every(e=>e.title==="ConnectLoop"),"Default titles must not reveal sender names");
  assert.equal(observed.find(e=>e.kind==="group").link,"https://connectloop-ci.onrender.com/groups?chat="+pushGroup.id);
  await prodJson("PATCH","/push/preferences",{showName:true,showPreview:true,sound:false});
  assert.equal((await otherJson("GET","/push/preferences")).values.showName,false,"Preferences must be account-scoped");
  await prodJson("PATCH","/push/preferences",{bogus:true},400);
  const directRoute="/conversations/"+pushConversation.id+"/messages";
  async function readPushEvents(){return (await readFile(pushLog,"utf8")).trim().split("\n").map(JSON.parse);}
  async function waitPush(predicate){for(let i=0;i<60;i++){const events=await readPushEvents();if(events.some(predicate))return events.find(predicate);await new Promise(r=>setTimeout(r,100));}assert.fail("Expected synthetic FCM event missing");}
  // Clear the previous explicit receipt before checking deterministic grouping.
  const unreadThread=await prodJson("GET",directRoute);
  await prodJson("PUT","/conversations/"+pushConversation.id+"/read",{messageId:unreadThread.items[0].id},204);
  const cleared=await prodJson("GET","/push/unread");
  assert.equal((await otherJson("GET","/push/unread")).directChats,0);
  const badgeResponse=await fetch(productionBase+"/push/badge.png",{headers:proxyHeaders});
  assert.equal(badgeResponse.status,200);
  assert.match(badgeResponse.headers.get("content-type"),/^image\/png/);
  assert.equal(Buffer.from(await badgeResponse.arrayBuffer()).subarray(0,8).toString("hex"),"89504e470d0a1a0a");
  const richText="CI explicitly enabled preview";
  await otherJson("POST",directRoute,{clientId:randomUUID(),text:richText},201);
  const rich=await waitPush(e=>e.body===richText);
  assert.equal(rich.title,"CI Push");assert.equal(rich.silent,true);
  assert.equal(rich.tag,observed.find(e=>e.kind==="message").tag,"Conversation alerts replace their own tag");
  assert.equal(rich.unread,1);
  const secondRich=await otherJson("POST",directRoute,{clientId:randomUUID(),text:"CI grouped preview"},201);
  const grouped=await waitPush(e=>e.body==="2 new messages\nCI grouped preview");
  assert.equal(grouped.unread,2);assert.equal(grouped.tag,rich.tag);
  assert.equal((await prodJson("GET","/push/unread")).directChats,cleared.directChats+1);
  await prodJson("PUT","/conversations/"+pushConversation.id+"/read",{messageId:secondRich.id},204);
  assert.equal((await prodJson("GET","/push/unread")).directChats,cleared.directChats);
  console.log("Grouped unread notification summaries, badge asset and explicit-receipt navigation count passed.");

  await prodJson("PUT","/push/mute",{kind:"message",id:pushConversation.id,muted:true});
  await prodJson("PUT","/push/mute",{kind:"group",id:"000000000000000000000000",muted:true},404);
  await otherJson("POST",directRoute,{clientId:randomUUID(),text:"CI muted direct"},201);
  await otherJson("POST","/groups/"+pushGroup.id+"/messages",{clientId:randomUUID(),text:"CI group sentinel"},201);
  const groupRich=await waitPush(e=>e.body==="2 new messages\nCI Push: CI group sentinel");
  assert.equal(groupRich.title,"CI Push group");assert.equal(groupRich.unread,2);
  await prodJson("PUT","/push/mute",{kind:"message",id:pushConversation.id,muted:false});
  await prodJson("PATCH","/push/preferences",{message:false});
  await otherJson("POST",directRoute,{clientId:randomUUID(),text:"CI disabled category"},201);
  // Let the best-effort event finish reading its preference before changing it.
  await new Promise(r=>setTimeout(r,400));
  await prodJson("PATCH","/push/preferences",{message:true,quiet:true});
  await otherJson("POST",directRoute,{clientId:randomUUID(),text:"CI quiet mode"},201);
  await new Promise(r=>setTimeout(r,500));
  await prodJson("PATCH","/push/preferences",{quiet:false});
  await otherJson("POST",directRoute,{clientId:randomUUID(),text:"CI resumed"},201);
  await waitPush(e=>e.body.endsWith("CI resumed"));
  assert.ok(!(await readPushEvents()).some(e=>/CI muted direct|CI disabled category|CI quiet mode/.test(e.body)),"Muted, disabled and quiet alerts must be suppressed");
  await prodJson("PATCH","/push/preferences",{showName:false,showPreview:false,sound:true});
  // Force only the disposable synthetic call to expire; two concurrent history
  // sweeps must produce exactly one missed-call event.
  const missedCall=await otherJson("POST","/calls",{conversationId:pushConversation.id,kind:"video",clientId:randomUUID()},201);
  await waitPush(e=>e.kind==="video");
  const {default:missedMongoose}=await import("mongoose");
  await missedMongoose.connect(process.env.MONGODB_URI);
  try{await missedMongoose.connection.collection("calls").updateOne({_id:new missedMongoose.Types.ObjectId(missedCall.id)},{$set:{ringUntil:new Date(Date.now()-1000)}});}finally{await missedMongoose.disconnect();}
  await Promise.all([prodJson("GET","/calls/history"),otherJson("GET","/calls/history")]);
  const missed=await waitPush(e=>e.kind==="missed");
  assert.equal(missed.title,"ConnectLoop");assert.equal(missed.body,"You have a missed call.");
  assert.equal((await readPushEvents()).filter(e=>e.kind==="missed").length,1);
  console.log("Notification preferences, privacy, per-chat mute, deep links, rich previews and missed-call deduplication passed (mock provider).");

  await prodJson("DELETE","/push/session",undefined,204);
  await prodJson("POST","/push/test",{token:pushToken},404);
  await prodJson("PUT","/push/device",{token:pushToken});
  await prodJson("POST","/auth/logout",undefined,204);
  const {default:pushMongoose}=await import("mongoose");
  await pushMongoose.connect(process.env.MONGODB_URI);
  try{assert.equal(await pushMongoose.connection.collection("pushdevices").countDocuments({userId:new pushMongoose.Types.ObjectId(account.user.id)}),0,"Logout must unlink push devices");}finally{await pushMongoose.disconnect();}
  const events=(await readFile(pushLog,"utf8")).trim().split("\n").map(JSON.parse);
  assert.equal(events[0].kind,"test");
  assert.ok(events.some(e=>e.kind==="activity"&&e.body==="You have new activity."));
  console.log("Configured FCM HTTP v1 OAuth signature, test delivery, public config and session unlink passed (mock provider only).");
  console.log("Production registration, posts, images, profile photos, stories, video processing/range, chat images and authenticated audio/video call signaling passed (local media; no external ICE network).");

} finally {
  if(productionServer.exitCode===null){
    const exited=once(productionServer,"exit");
    productionServer.kill("SIGTERM");
    const force=setTimeout(()=>productionServer.kill("SIGKILL"),12000);
    try{await exited}finally{clearTimeout(force)}
  }
  await rm(pushWork,{recursive:true,force:true});
}
