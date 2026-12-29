import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { stat } from "node:fs/promises";
import { inspectVideo, inspectOutput, VIDEO_FORMATS } from "./video-policy.mjs";
const exec = promisify(execFile);
const guard = [
  "-max_alloc",
  "134217728",
  "-protocol_whitelist",
  "file,pipe",
  "-format_whitelist",
  VIDEO_FORMATS,
];
/** @param {string} executable @param {string[]} args @param {number} timeout */
async function run(executable, args, timeout) {
  return exec(executable, args, {
    timeout,
    maxBuffer: 512 * 1024,
    windowsHide: true,
    killSignal: "SIGKILL",
  });
}
/** @param {string} executable @param {string} file */
async function probe(executable, file) {
  const { stdout } = await run(
    executable,
    [
      "-v",
      "error",
      ...guard,
      "-show_entries",
      "format=duration,format_name:stream=codec_type,codec_name,width,height,avg_frame_rate:stream_disposition=attached_pic",
      "-of",
      "json",
      file,
    ],
    15000,
  );
  return JSON.parse(stdout);
}
/** @param {{input:string,output:string,poster:string,ffmpeg:string,ffprobe:string}} options */
export async function transcodeVideo({
  input,
  output,
  poster,
  ffmpeg,
  ffprobe,
}) {
  const before = inspectVideo(await probe(ffprobe, input));
  if (!before)
    throw new Error(
      "Unsupported video duration, dimensions, streams or frame rate.",
    );
  await run(
    ffmpeg,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-y",
      ...guard,
      "-threads",
      "2",
      "-i",
      input,
      "-map",
      "0:v:0",
      "-map",
      "0:a:0?",
      "-map_metadata",
      "-1",
      "-map_chapters",
      "-1",
      "-sn",
      "-dn",
      "-t",
      "60",
      "-filter_threads",
      "1",
      "-vf",
      "scale='min(720,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,fps=30",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "25",
      "-maxrate",
      "1600k",
      "-bufsize",
      "3200k",
      "-pix_fmt",
      "yuv420p",
      "-threads",
      "2",
      "-c:a",
      "aac",
      "-b:a",
      "96k",
      "-ac",
      "2",
      "-movflags",
      "+faststart",
      output,
    ],
    120000,
  );
  const size = (await stat(output)).size,
    after = inspectOutput(await probe(ffprobe, output), before.duration, size);
  if (!after) throw new Error("Processed video failed validation.");
  await run(
    ffmpeg,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      "-y",
      ...guard,
      "-threads",
      "2",
      "-i",
      output,
      "-map",
      "0:v:0",
      "-frames:v",
      "1",
      "-q:v",
      "3",
      "-update",
      "1",
      poster,
    ],
    15000,
  );
  if (!(await stat(poster)).size) throw new Error("Poster generation failed.");
  return { ...after, size };
}
