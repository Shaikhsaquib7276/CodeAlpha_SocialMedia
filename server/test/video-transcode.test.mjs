import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { transcodeVideo } from "../src/video-transcode.mjs";
const enabled = process.env.RUN_VIDEO_TESTS === "1";
const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg",
  ffprobe = process.env.FFPROBE_PATH || "ffprobe";
test(
  "synthetic video transcodes to H264 with poster",
  { skip: !enabled },
  async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "cl-video-"));
    try {
      const input = path.join(dir, "in.mp4"),
        output = path.join(dir, "out.mp4"),
        poster = path.join(dir, "poster.jpg");
      execFileSync(
        ffmpeg,
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-y",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=size=360x640:rate=24",
          "-f",
          "lavfi",
          "-i",
          "sine=frequency=440:sample_rate=44100",
          "-t",
          "2",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          input,
        ],
        { timeout: 20000 },
      );
      const result = await transcodeVideo({
        input,
        output,
        poster,
        ffmpeg,
        ffprobe,
      });
      assert.equal(result.codec, "h264");
      assert.equal(result.width, 360);
      assert.equal(result.height, 640);
      assert.equal(result.fps, 30);
      assert.ok(result.size > 0);
      assert.ok((await stat(poster)).size > 0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
test("malformed video is rejected", { skip: !enabled }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "cl-video-"));
  try {
    const input = path.join(dir, "in.mp4");
    await writeFile(input, "not a video");
    await assert.rejects(
      transcodeVideo({
        input,
        output: path.join(dir, "out.mp4"),
        poster: path.join(dir, "poster.jpg"),
        ffmpeg,
        ffprobe,
      }),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
