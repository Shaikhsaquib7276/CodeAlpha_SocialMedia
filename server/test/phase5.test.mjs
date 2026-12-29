import test from "node:test";
import assert from "node:assert/strict";
import {
  roleAllows,
  publicReview,
  profileMediaAllowed,
  suspensionAllowed,
} from "../src/phase5-policy.mjs";
const pub = { visibility: "public", status: "active" },
  author = { privateAccount: false, status: "active" };
const media = {
  viewer: "a",
  owner: "b",
  privateAccount: true,
  following: false,
  blocked: false,
  active: true,
};
const admin = { id: "a", role: "admin" },
  user = { id: "b", role: "user", status: "active" };
test("regular user cannot dismiss", () =>
  assert.equal(roleAllows("user", "dismiss", "post"), false));
test("moderator can dismiss", () =>
  assert.equal(roleAllows("moderator", "dismiss", "post"), true));
test("moderator can remove post", () =>
  assert.equal(roleAllows("moderator", "remove-post", "post"), true));
test("moderator cannot suspend", () =>
  assert.equal(roleAllows("moderator", "suspend-user", "user"), false));
test("admin cannot remove user as post", () =>
  assert.equal(roleAllows("admin", "remove-post", "user"), false));
test("admin can suspend user", () =>
  assert.equal(roleAllows("admin", "suspend-user", "user"), true));
test("public content available to review", () =>
  assert.equal(publicReview(pub, author), true));
test("private account content not reviewed", () =>
  assert.equal(publicReview(pub, { ...author, privateAccount: true }), false));
test("followers-only content not reviewed", () =>
  assert.equal(
    publicReview({ ...pub, visibility: "followers" }, author),
    false,
  ));
test("removed content not reviewed", () =>
  assert.equal(publicReview({ ...pub, status: "removed" }, author), false));
test("private avatar denied to outsider", () =>
  assert.equal(profileMediaAllowed(media), false));
test("private avatar allowed to follower", () =>
  assert.equal(profileMediaAllowed({ ...media, following: true }), true));
test("block overrides follow", () =>
  assert.equal(
    profileMediaAllowed({ ...media, following: true, blocked: true }),
    false,
  ));
test("suspended account media denied", () =>
  assert.equal(profileMediaAllowed({ ...media, active: false }), false));
test("owner can see own private media", () =>
  assert.equal(profileMediaAllowed({ ...media, owner: "a" }), true));
test("admin cannot suspend staff", () =>
  assert.equal(
    suspensionAllowed(admin, { ...user, role: "moderator" }),
    false,
  ));
test("admin cannot suspend self", () =>
  assert.equal(suspensionAllowed(admin, { ...user, id: "a" }), false));
test("admin may suspend regular active account", () =>
  assert.equal(suspensionAllowed(admin, user), true));
