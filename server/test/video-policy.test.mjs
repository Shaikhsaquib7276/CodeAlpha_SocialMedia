import test from "node:test";
import assert from "node:assert/strict";
import {
  frameRate,
  inspectVideo,
  inspectOutput,
  MAX_VIDEO_BYTES,
} from "../src/video-policy.mjs";
const v = {
  codec_type: "video",
  codec_name: "h264",
  width: 360,
  height: 640,
  avg_frame_rate: "30/1",
  disposition: { attached_pic: 0 },
};
const make = (duration = 10, stream = v) => ({
  format: { duration: String(duration) },
  streams: [stream],
});
test("fractional fps", () =>
  assert.equal(frameRate("30000/1001"), 30000 / 1001));
test("bad frame rate", () => assert.equal(frameRate("1/0"), 0));
test("valid short video", () =>
  assert.equal(inspectVideo(make()).duration, 10));
test("too long", () => assert.equal(inspectVideo(make(60.01)), null));
test("too short", () => assert.equal(inspectVideo(make(0.1)), null));
test("missing duration", () =>
  assert.equal(inspectVideo({ streams: [v] }), null));
test("audio only", () =>
  assert.equal(inspectVideo(make(10, { codec_type: "audio" })), null));
test("attached picture", () =>
  assert.equal(
    inspectVideo(make(10, { ...v, disposition: { attached_pic: 1 } })),
    null,
  ));
test("multiple video streams", () =>
  assert.equal(inspectVideo({ ...make(), streams: [v, v] }), null));
test("excessive pixel count", () =>
  assert.equal(
    inspectVideo(make(10, { ...v, width: 4096, height: 4096 })),
    null,
  ));
test("excessive frame rate", () =>
  assert.equal(
    inspectVideo(make(10, { ...v, avg_frame_rate: "121/1" })),
    null,
  ));
test("valid processed video", () =>
  assert.equal(inspectOutput(make(), 10, 1000).width, 360));
test("output oversize", () =>
  assert.equal(inspectOutput(make(), 10, MAX_VIDEO_BYTES + 1), null));
test("output unexpected codec", () =>
  assert.equal(
    inspectOutput(make(10, { ...v, codec_name: "vp9" }), 10, 1000),
    null,
  ));
test("output duration mismatch", () =>
  assert.equal(inspectOutput(make(2), 10, 1000), null));
test("output too wide", () =>
  assert.equal(inspectOutput(make(10, { ...v, width: 721 }), 10, 1000), null));
test("output too tall", () =>
  assert.equal(
    inspectOutput(make(10, { ...v, height: 1281 }), 10, 1000),
    null,
  ));
test("output fps limited", () =>
  assert.equal(
    inspectOutput(make(10, { ...v, avg_frame_rate: "31/1" }), 10, 1000),
    null,
  ));
test("small muxer duration rounding allowed", () =>
  assert.ok(inspectOutput(make(60.03), 60, 1000)));
