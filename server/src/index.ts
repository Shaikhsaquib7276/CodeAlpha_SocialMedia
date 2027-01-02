import express from "express";
import { createServer } from "node:http";
import { phase4, initPhase4 } from "./phase4.js";
import { phase5, initPhase5 } from "./phase5.js";
import { attachRealtime } from "./realtime.js";
import { mediaRouter } from "./media.js";
import { videoRouter } from "./video.js";
import { callsRouter, initCalls } from "./calls.js";
import {adminRouter} from "./admin.js";
import { messageRouter } from "./messages.js";
import { notificationRouter } from "./notifications.js";
import {pushRouter,initPush} from "./push.js";
import type { ErrorRequestHandler } from "express";
import helmet from "helmet";
import session from "express-session";
import MongoStore from "connect-mongo";
import rateLimit from "express-rate-limit";
import mongoose from "mongoose";
import { z } from "zod";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { authRouter } from "./auth.js";
import { social } from "./social.js";
import { csrf, HttpError } from "./http.js";
import * as models from "./models.js";
const app = express(),
  production = config.NODE_ENV === "production";
app.disable("x-powered-by");
// Render's managed edge terminates public HTTPS. Its proxy is required even
// if an old local environment template supplied TRUST_PROXY=0.
const trustedProxy = process.env.RENDER === "true" || config.TRUST_PROXY === "1";
if (trustedProxy) app.set("trust proxy", 1);
console.log("Session transport:", { production, trustedProxy, render: process.env.RENDER === "true" });
console.log("Media and calls configuration:", {storage:config.MEDIA_STORAGE,stun:!!config.CALL_STUN_URL,turn:!!config.CALL_TURN_URL});
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        "default-src": ["'self'"],
        "style-src": ["'self'", "'unsafe-inline'"],
        "img-src": ["'self'", "data:"],
        "media-src": ["'self'", "blob:"],
        "script-src": ["'self'", "https://www.gstatic.com/firebasejs/10.13.2/"],
        "worker-src": ["'self'"],
        "connect-src": ["'self'", config.APP_ORIGIN.replace(/^http/, "ws"), "https://firebaseinstallations.googleapis.com", "https://fcmregistrations.googleapis.com"],
        ...(production ? {} : { "upgrade-insecure-requests": null }),
      },
    },
    strictTransportSecurity: production ? undefined : false,
  }),
);
app.get("/api/health", (_req, res) =>
  res
    .status(mongoose.connection.readyState === 1 ? 200 : 503)
    .json({
      status: mongoose.connection.readyState === 1 ? "ok" : "unavailable",
    }),
);
app.use(
  "/api",
  rateLimit({
    windowMs: 60_000,
    limit: 600,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many requests." },
  }),
  express.json({ limit: "32kb" }),
);
const store = MongoStore.create({
  mongoUrl: config.MONGODB_URI,
  ttl: 7 * 86400,
});
const sessionMiddleware = session({
  name: "cl.sid",
  secret: config.SESSION_SECRET,
  store,
  resave: false,
  saveUninitialized: false,
  ...(trustedProxy ? { proxy: true } : {}),
  cookie: {
    httpOnly: true,
    secure: production,
    sameSite: "lax",
    maxAge: 7 * 86400 * 1000,
    path: "/",
  },
});
app.use(
  "/api",
  (req, res, next) => {
    if (production && !req.secure) {
      console.warn("HTTPS session transport unavailable", {
        trustedProxy,
        forwardedHttps: (req.get("x-forwarded-proto") ?? "").split(",")[0].trim() === "https",
      });
      res.set("Cache-Control", "no-store");
      res.status(503).json({error: "HTTPS session transport unavailable. Check the hosting reverse proxy."});
      return;
    }
    next();
  },
  sessionMiddleware,
  (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  },
  csrf,
  rateLimit({windowMs:60000,limit:180,standardHeaders:true,legacyHeaders:false,
    keyGenerator:req=>req.session.userId?"user:"+req.session.userId:"ip:"+(req.ip??"unknown"),
    skip:req=>/^\/v1\/calls(?:\/|$)/.test(req.path),message:{error:"Too many requests. Retry shortly."}}),
  rateLimit({windowMs:60000,limit:180,standardHeaders:true,legacyHeaders:false,
    keyGenerator:req=>req.session.userId?"call:"+req.session.userId:"ip:"+(req.ip??"unknown"),
    skip:req=>!/^\/v1\/calls(?:\/|$)/.test(req.path),message:{error:"Call signaling rate limit reached. Retry shortly."}}),
);
app.use("/api/v1/auth", authRouter);
app.use(
  "/api/v1",
  callsRouter,
  adminRouter,
  videoRouter,
  mediaRouter,
  messageRouter,
  notificationRouter,
  pushRouter,
  phase5,
  phase4,
  social,
);
app.use("/api", (_req, res) =>
  res.status(404).json({ error: "API not found." }),
);
if (production) {
  const root = fileURLToPath(new URL("../../client/dist/", import.meta.url));
  app.use(express.static(root,{setHeaders:(res,file)=>{if(file.endsWith("index.html")||file.endsWith("firebase-messaging-sw.js"))res.setHeader("Cache-Control","no-store");
    else if(path.dirname(file)===path.join(root,"assets")&&/-[a-zA-Z0-9_-]{8,}\.[a-z0-9]+$/.test(path.basename(file)))res.setHeader("Cache-Control","public, max-age=31536000, immutable");}}));
  app.get("*", (_req, res) => res.set("Cache-Control","no-store").sendFile(path.join(root, "index.html")));
}
const errors: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) { next(err); return; }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: err.issues[0]?.message ?? "Invalid input." });
    return;
  }
  if (err.code === 11000) {
    res.status(409).json({ error: "Account or record already exists." });
    return;
  }
  if (err.status === 400 || err.status === 413) {
    res.status(err.status).json({ error: "Invalid request body." });
    return;
  }
  console.error("Request failed:", { method: req.method, route: req.route?.path ?? "unmatched", name: err.name, code: typeof err.code === "number" || typeof err.code === "string" ? err.code : undefined });
  res.status(500).json({ error: "Something went wrong." });
};
app.use(errors);
await mongoose.connect(config.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
await Promise.all(Object.values(models).map((model) => model.init()));
await initPhase4();
await initPhase5();
await initCalls();
await initPush();
const server = createServer(app);
const io = attachRealtime(server, sessionMiddleware, store);
server.listen(config.PORT, () =>
  console.log(`ConnectLoop API listening on ${config.PORT}`),
);
let closing = false;
async function stop() {
  if (closing) return;
  closing = true;
  io.disconnectSockets(true);
  server.close(async () => {
    await Promise.allSettled([mongoose.disconnect(), store.close()]);
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
