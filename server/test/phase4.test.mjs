import test from "node:test";
import assert from "node:assert/strict";
import { canViewStory, canUseGroup } from "../src/phase4-policy.mjs";
const story = {
  viewer: "b",
  author: "a",
  visibility: "public",
  privateAccount: false,
  following: false,
  blocked: false,
  expiresAt: new Date(1000),
  highlight: false,
  now: 500,
};
test("active story visible", () => assert.equal(canViewStory(story), true));
test("expired story hidden", () =>
  assert.equal(canViewStory({ ...story, now: 1000 }), false));
test("highlight persists", () =>
  assert.equal(canViewStory({ ...story, now: 1001, highlight: true }), true));
test("highlight obeys private account", () =>
  assert.equal(
    canViewStory({ ...story, highlight: true, privateAccount: true }),
    false,
  ));
test("blocked viewer denied", () =>
  assert.equal(canViewStory({ ...story, blocked: true }), false));
const group = {
  viewer: "a",
  members: ["a", "b", "c"],
  active: ["a", "b", "c"],
  blockedPairs: [],
};
test("group member allowed", () => assert.equal(canUseGroup(group), true));
test("outsider denied", () =>
  assert.equal(canUseGroup({ ...group, viewer: "d" }), false));
test("suspended member disables group", () =>
  assert.equal(canUseGroup({ ...group, active: ["a", "b"] }), false));
test("blocked members disable group", () =>
  assert.equal(canUseGroup({ ...group, blockedPairs: [["b", "c"]] }), false));
