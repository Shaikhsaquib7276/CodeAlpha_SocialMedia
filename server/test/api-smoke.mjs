// Run only against a disposable local test database.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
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
for (const x of [b, c]) {
  await a.call("PUT", "/users/" + x.user.id + "/follow", undefined, 204);
  await x.call("PUT", "/users/" + a.user.id + "/follow", undefined, 204);
}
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
console.log(
  "API smoke passed: registration, follow, group management, interest feed privacy.",
);

// Production cookie regression: simulate the trusted HTTPS edge over HTTP
// without relaxing Secure/HttpOnly cookies or contacting a real deployment.
const productionPort = 4001;
const productionBase = "http://127.0.0.1:" + productionPort + "/api/v1";
const productionServer = spawn(process.execPath, ["server/dist/index.js"], {
  cwd: new URL("../../", import.meta.url),
  env: {...process.env, NODE_ENV: "production", PORT: String(productionPort),
    RENDER: "true", RENDER_EXTERNAL_URL: "https://connectloop-ci.onrender.com",
    TRUST_PROXY: "0", APP_ORIGIN: "https://connectloop-ci.onrender.com"},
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
  console.log("Production HTTPS registration, text post, Discover feed, image upload and image post checks passed.");
} finally {
  if(productionServer.exitCode===null){
    const exited=once(productionServer,"exit");
    productionServer.kill("SIGTERM");
    const force=setTimeout(()=>productionServer.kill("SIGKILL"),12000);
    try{await exited}finally{clearTimeout(force)}
  }
}
