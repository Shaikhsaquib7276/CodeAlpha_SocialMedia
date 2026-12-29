import test from "node:test";
import assert from "node:assert/strict";
import {
  extractTags,
  extractMentions,
  directKey,
  mayMessage,
} from "../src/phase3-policy.mjs";
test("hashtags normalize, deduplicate and ignore embedded words", () =>
  assert.deepEqual(extractTags("#Design #DESIGN abc#bad #web_dev"), [
    "design",
    "web_dev",
  ]));
test("hashtags are bounded to 20 distinct values", () =>
  assert.equal(
    extractTags(Array.from({ length: 30 }, (_, i) => "#tag" + i).join(" "))
      .length,
    20,
  ));
test("oversized hashtag is not truncated into a valid tag", () =>
  assert.deepEqual(extractTags("#" + "a".repeat(41)), []));
test("mentions normalize and ignore email addresses", () =>
  assert.deepEqual(extractMentions("@Maya @maya hello@example.com @arjun_1"), [
    "maya",
    "arjun_1",
  ]));
test("direct conversation identifiers independent of participant order", () =>
  assert.equal(directKey("b", "a"), directKey("a", "b")));
test("cannot create a direct conversation with yourself", () =>
  assert.throws(() => directKey("a", "a")));
test("only active members without a block can message", () => {
  assert.equal(
    mayMessage({ member: true, active: true, blocked: false }),
    true,
  );
  for (const p of [
    { member: false, active: true, blocked: false },
    { member: true, active: false, blocked: false },
    { member: true, active: true, blocked: true },
  ])
    assert.equal(mayMessage(p), false);
});
