import test from "node:test";
import assert from "node:assert/strict";
import { canView } from "../src/policy.mjs";
const base = {
  viewer: "a",
  author: "b",
  visibility: "public",
  privateAccount: false,
  following: false,
  blocked: false,
};
test("public content visible", () => assert.equal(canView(base), true));
test("private account requires approved follow", () => {
  assert.equal(canView({ ...base, privateAccount: true }), false);
  assert.equal(
    canView({ ...base, privateAccount: true, following: true }),
    true,
  );
});
test("followers-only content restricted", () =>
  assert.equal(canView({ ...base, visibility: "followers" }), false));
test("only me content restricted", () => {
  assert.equal(
    canView({ ...base, visibility: "only-me", following: true }),
    false,
  );
  assert.equal(canView({ ...base, viewer: "b", visibility: "only-me" }), true);
});
test("blocks override follow", () =>
  assert.equal(canView({ ...base, following: true, blocked: true }), false));
test("removed content inaccessible", () =>
  assert.equal(canView({ ...base, status: "removed", viewer: "b" }), false));
