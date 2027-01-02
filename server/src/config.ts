import dotenv from "dotenv";
import { z } from "zod";
dotenv.config();
// Accept the console's single credential URL or the three explicit variables.
// A supplied URL takes precedence so stale split credentials cannot override it.
const environment = {...process.env};
if (environment.MEDIA_STORAGE === "cloudinary" && environment.CLOUDINARY_URL?.trim()) {
  try {
    const url = new URL(environment.CLOUDINARY_URL.trim());
    if (url.protocol !== "cloudinary:" || !url.username || !url.password ||
        !/^[a-zA-Z0-9_-]+$/.test(url.hostname) || url.port ||
        (url.pathname && url.pathname !== "/") || url.search || url.hash)
      throw new Error("Invalid URL");
    environment.CLOUDINARY_CLOUD_NAME = url.hostname;
    environment.CLOUDINARY_API_KEY = decodeURIComponent(url.username);
    environment.CLOUDINARY_API_SECRET = decodeURIComponent(url.password);
  } catch {
    throw new Error("Invalid CLOUDINARY_URL. Copy the API environment variable from Cloudinary Console.");
  }
}
export const config = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    MONGODB_URI: z.string().min(1),
    SESSION_SECRET: z
      .string()
      .min(32)
      .refine((v) => !v.startsWith("replace-with")),
    TRUST_PROXY: z.enum(["0", "1"]).default(process.env.RENDER === "true" ? "1" : "0"),
    APP_ORIGIN: z
      .string()
      .trim()
      .transform((v) => v.replace(/\/$/, ""))
      .pipe(z.string().url())
      .refine((v) => {
        const u = new URL(v);
        return ["http:", "https:"].includes(u.protocol) && u.origin === v;
      }, "APP_ORIGIN must be an HTTP(S) origin without a trailing slash")
      .default(process.env.RENDER_EXTERNAL_URL || "http://127.0.0.1:5173"),
    SMTP_URL: z.string().optional(),
    MAIL_FROM: z.string().optional(),
    MEDIA_DIR: z.string().default("./data/media"),
    HLS_ENABLED: z.enum(["0","1"]).default("0"),
    REDIS_REST_URL: z.string().url().optional(),
    REDIS_REST_TOKEN: z.string().min(1).optional(),
    REDIS_CACHE_NAMESPACE: z.string().regex(/^[a-zA-Z0-9:_-]{1,80}$/).default("connectloop"),
    MEDIA_STORAGE: z.enum(["local", "cloudinary"]).default("local"),
    CLOUDINARY_CLOUD_NAME: z.string().regex(/^[a-zA-Z0-9_-]+$/).optional(),
    CLOUDINARY_API_KEY: z.string().min(1).optional(),
    CLOUDINARY_API_SECRET: z.string().min(1).optional(),
    FFMPEG_PATH: z.string().min(1).default("ffmpeg"),
    FFPROBE_PATH: z.string().min(1).default("ffprobe"),
    CALL_STUN_URL: z
      .string()
      .refine(v => v.split(",").every(url => /^stuns?:[^\s,]+$/.test(url.trim())), "Use comma-separated STUN URLs")
      .optional(),
    CALL_TURN_URL: z
      .string()
      .refine(v => v.split(",").every(url => /^turns?:[^\s,]+$/.test(url.trim())), "Use comma-separated TURN URLs")
      .optional(),
    CALL_TURN_SECRET: z.string().min(24).optional(),
    CALL_TURN_USERNAME: z.string().min(1).optional(),
    CALL_TURN_CREDENTIAL: z.string().min(1).optional(),
  })
  .refine(
    (v) => {
      const shared = !!v.CALL_TURN_SECRET;
      const managed = !!v.CALL_TURN_USERNAME && !!v.CALL_TURN_CREDENTIAL;
      return !!v.CALL_TURN_USERNAME === !!v.CALL_TURN_CREDENTIAL && !(shared && managed) && !!v.CALL_TURN_URL === (shared || managed);
    },
    "Set TURN URL with either a coturn shared secret or a managed username and credential",
  )
  .refine(v => v.MEDIA_STORAGE !== "cloudinary" || !!(v.CLOUDINARY_CLOUD_NAME && v.CLOUDINARY_API_KEY && v.CLOUDINARY_API_SECRET), "Cloudinary storage requires all three credentials")
  .refine(v => !!v.REDIS_REST_URL === !!v.REDIS_REST_TOKEN &&
    (!v.REDIS_REST_URL || new URL(v.REDIS_REST_URL).protocol === "https:"), "Set an HTTPS Redis REST URL and token together")
  .parse(environment);
