// Run only against a disposable local test database.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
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
