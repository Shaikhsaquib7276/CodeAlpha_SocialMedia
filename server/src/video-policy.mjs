export const MAX_VIDEO_BYTES = 30 * 1024 * 1024;
export const MAX_DURATION = 60;
export const VIDEO_FORMATS = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm";
/** @param {unknown} value */
export function frameRate(value) {
  if (typeof value !== "string" || !/^\d+\/\d+$/.test(value)) return 0;
  const [n, d] = value.split("/").map(Number);
  return d > 0 ? n / d : 0;
}
/** @param {any} probe */
export function inspectVideo(probe) {
  const duration = Number(probe?.format?.duration),
    streams = probe?.streams;
  if (
    !Number.isFinite(duration) ||
    duration < 0.25 ||
    duration > MAX_DURATION ||
    !Array.isArray(streams) ||
    streams.length > 8
  )
    return null;
  const videos = streams.filter((s) => s.codec_type === "video");
  if (videos.length !== 1 || videos[0].disposition?.attached_pic) return null;
  const v = videos[0],
    width = Number(v.width),
    height = Number(v.height),
    fps = frameRate(v.avg_frame_rate);
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 2 ||
    height < 2 ||
    width > 4096 ||
    height > 4096 ||
    width * height > 8294400 ||
    !Number.isFinite(fps) ||
    fps <= 0 ||
    fps > 120
  )
    return null;
  return { duration, width, height, fps, codec: String(v.codec_name ?? "") };
}
/** @param {any} probe @param {number} inputDuration @param {number} size */
export function inspectOutput(probe, inputDuration, size) {
  const v = inspectVideo({
    ...probe,
    format: {
      ...probe?.format,
      duration: Math.min(Number(probe?.format?.duration), 60),
    },
  });
  const duration = Number(probe?.format?.duration);
  if (
    !v ||
    !Number.isFinite(inputDuration) ||
    !Number.isFinite(duration) ||
    duration > 60.15 ||
    Math.abs(duration - inputDuration) > 1 ||
    v.codec !== "h264" ||
    v.width > 720 ||
    v.height > 1280 ||
    v.fps > 30 ||
    !Number.isInteger(size) ||
    size < 1 ||
    size > MAX_VIDEO_BYTES
  )
    return null;
  return { ...v, duration };
}
