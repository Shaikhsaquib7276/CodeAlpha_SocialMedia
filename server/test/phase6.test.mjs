import test from "node:test";
import assert from "node:assert/strict";
import {
  hasMessage,
  samePayload,
  mayChangeMessage,
  isRead,
  activityFlags,
} from "../src/phase6-policy.mjs";
const a = "000000000000000000000001",
  b = "000000000000000000000002";
test("text is valid", () =>
  assert.equal(hasMessage(" hello ", undefined), true));
test("image-only message is valid", () =>
  assert.equal(hasMessage("", a), true));
test("empty message invalid", () =>
  assert.equal(hasMessage("  ", undefined), false));
test("identical text and attachment retry", () =>
  assert.equal(
    samePayload({ text: "hello", imageId: a }, { text: "hello", imageId: a }),
    true,
  ));
test("different attachment conflicts", () =>
  assert.equal(
    samePayload({ text: "hello", imageId: a }, { text: "hello", imageId: b }),
    false,
  ));
test("different text conflicts", () =>
  assert.equal(samePayload({ text: "hello" }, { text: "changed" }), false));
test("deleted message cannot be retried as original", () =>
  assert.equal(
    samePayload({ text: "", deletedAt: new Date() }, { text: "" }),
    false,
  ));
test("sender can change available message", () =>
  assert.equal(
    mayChangeMessage({ viewer: a, sender: a, available: true, deleted: false }),
    true,
  ));
test("other participant cannot edit", () =>
  assert.equal(
    mayChangeMessage({ viewer: b, sender: a, available: true, deleted: false }),
    false,
  ));
test("unavailable conversation cannot edit", () =>
  assert.equal(
    mayChangeMessage({
      viewer: a,
      sender: a,
      available: false,
      deleted: false,
    }),
    false,
  ));
test("deleted message cannot be edited", () =>
  assert.equal(
    mayChangeMessage({ viewer: a, sender: a, available: true, deleted: true }),
    false,
  ));
test("latest read marker includes equal message", () =>
  assert.equal(isRead(a, a), true));
test("latest read marker includes older message", () =>
  assert.equal(isRead(a, b), true));
test("older marker excludes newer message", () =>
  assert.equal(isRead(b, a), false));
test("absent marker is unread", () => assert.equal(isRead(a, null), false));
test("unexpired activity and typing", () =>
  assert.deepEqual(activityFlags(110, 105, 100), {
    active: true,
    typing: true,
  }));
test("typing expires before activity", () =>
  assert.deepEqual(activityFlags(110, 100, 100), {
    active: true,
    typing: false,
  }));
test("expired activity hides typing", () =>
  assert.deepEqual(activityFlags(100, 110, 100), {
    active: false,
    typing: false,
  }));
