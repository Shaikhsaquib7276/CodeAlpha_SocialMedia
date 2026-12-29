import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeInterests,
  mayManageGroup,
  mayRemoveMember,
  mayTransferOwner,
  mayLeaveGroup,
} from "../src/phase9-policy.mjs";
const own = { owner: "a", viewer: "a", members: ["a", "b", "c"] };
test("normalizes tags", () =>
  assert.deepEqual(normalizeInterests(["#Tech", "books", "TECH"]), [
    "tech",
    "books",
  ]));
test("empty interests clear preference", () =>
  assert.deepEqual(normalizeInterests([]), []));
test("rejects invalid hashtag", () =>
  assert.equal(normalizeInterests(["a b"]), null));
test("rejects operator input", () =>
  assert.equal(normalizeInterests(["$ne"]), null));
test("rejects nonstring", () => assert.equal(normalizeInterests([5]), null));
test("rejects more than ten tags", () =>
  assert.equal(
    normalizeInterests(Array.from({ length: 11 }, (_, i) => "a" + i)),
    null,
  ));
test("rejects overlong tag", () =>
  assert.equal(normalizeInterests(["a".repeat(41)]), null));
test("owner manages", () => assert.equal(mayManageGroup(own), true));
test("nonowner denied", () =>
  assert.equal(mayManageGroup({ ...own, viewer: "b" }), false));
test("former owner denied", () =>
  assert.equal(mayManageGroup({ ...own, members: ["b", "c"] }), false));
test("owner removes member", () =>
  assert.equal(mayRemoveMember({ ...own, target: "b" }), true));
test("owner cannot remove self", () =>
  assert.equal(mayRemoveMember({ ...own, target: "a" }), false));
test("cannot remove outsider", () =>
  assert.equal(mayRemoveMember({ ...own, target: "d" }), false));
test("eligible transfer allowed", () =>
  assert.equal(
    mayTransferOwner({ ...own, target: "b", eligible: true }),
    true,
  ));
test("ineligible transfer denied", () =>
  assert.equal(
    mayTransferOwner({ ...own, target: "b", eligible: false }),
    false,
  ));
test("owner must transfer before leaving", () =>
  assert.equal(mayLeaveGroup(own), false));
test("regular member can leave", () =>
  assert.equal(mayLeaveGroup({ ...own, viewer: "b" }), true));
test("sole owner can leave", () =>
  assert.equal(mayLeaveGroup({ ...own, members: ["a"] }), true));
test("outsider cannot leave", () =>
  assert.equal(mayLeaveGroup({ ...own, viewer: "d" }), false));
