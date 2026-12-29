import test from "node:test";
import assert from "node:assert/strict";
import {
  expired,
  side,
  ownsDevice,
  canTransition,
  canSignal,
} from "../src/call-policy.mjs";
const ring = {
  callerId: "a",
  calleeId: "b",
  callerKey: "ka",
  status: "ringing",
  ringUntil: 150,
};
const accepted = {
  ...ring,
  status: "accepted",
  calleeKey: "kb",
  callerUntil: 150,
  calleeUntil: 150,
};
const tests = [
  ["ring expires at deadline", () => expired(ring, 150), true],
  ["ring before deadline", () => expired(ring, 149), false],
  [
    "either participant lease expires",
    () => expired({ ...accepted, calleeUntil: 99 }, 100),
    true,
  ],
  ["active lease valid", () => expired(accepted, 100), false],
  [
    "terminal never expires by lease",
    () => expired({ ...accepted, status: "ended" }, 200),
    false,
  ],
  ["outsider not participant", () => side(ring, "c"), null],
  ["caller device matches", () => ownsDevice(ring, "a", "ka"), true],
  ["wrong device denied", () => ownsDevice(accepted, "b", "other"), false],
  ["outsider cannot use key", () => ownsDevice(accepted, "c", "ka"), false],
  ["callee can accept", () => canTransition(ring, "b", "accept", 100), true],
  [
    "caller cannot accept own invite",
    () => canTransition(ring, "a", "accept", 100),
    false,
  ],
  ["callee can decline", () => canTransition(ring, "b", "decline", 100), true],
  ["caller can cancel", () => canTransition(ring, "a", "end", 100), true],
  [
    "expired ring cannot accept",
    () => canTransition(ring, "b", "accept", 150),
    false,
  ],
  [
    "accepted participant may end",
    () => canTransition(accepted, "b", "end", 100),
    true,
  ],
  [
    "outsider cannot end",
    () => canTransition(accepted, "c", "end", 100),
    false,
  ],
  [
    "ringing call cannot signal",
    () => canSignal(ring, "a", "offer", 100),
    false,
  ],
  [
    "caller offers after acceptance",
    () => canSignal(accepted, "a", "offer", 100),
    true,
  ],
  ["callee cannot offer", () => canSignal(accepted, "b", "offer", 100), false],
  [
    "callee answer requires offer",
    () => canSignal(accepted, "b", "answer", 100),
    false,
  ],
  [
    "callee answers offer",
    () => canSignal({ ...accepted, offer: "sdp" }, "b", "answer", 100),
    true,
  ],
  [
    "cannot overwrite offer",
    () => canSignal({ ...accepted, offer: "sdp" }, "a", "offer", 100),
    false,
  ],
  [
    "cannot overwrite answer",
    () =>
      canSignal(
        { ...accepted, offer: "sdp", answer: "sdp" },
        "b",
        "answer",
        100,
      ),
    false,
  ],
  [
    "expired call cannot signal",
    () => canSignal(accepted, "a", "offer", 150),
    false,
  ],
];
for (const [name, fn, want] of tests)
  test(name, () => assert.equal(fn(), want));
