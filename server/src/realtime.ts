import { Server } from "socket.io";
import type { Server as HttpServer } from "node:http";
import type { Store } from "express-session";
import { User } from "./models.js";
import { config } from "./config.js";
import { timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
let io: Server | undefined;
let sessionStore: Store;
function same(a: unknown, b: unknown) {
  return (
    typeof a === "string" &&
    typeof b === "string" &&
    /^[a-f0-9]{64}$/.test(a) &&
    /^[a-f0-9]{64}$/.test(b) &&
    timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"))
  );
}
export function attachRealtime(
  server: HttpServer,
  middleware: RequestHandler,
  store: Store,
) {
  sessionStore = store;
  io = new Server(server, {
    maxHttpBufferSize: 4096,
    allowRequest: (req, cb) =>
      cb(
        null,
        req.headers.origin === config.APP_ORIGIN ||
          (!req.headers.origin &&
            req.headers.host === new URL(config.APP_ORIGIN).host),
      ),
  });
  io.engine.use(middleware as any);
  io.use(async (socket, next) => {
    try {
      const req = socket.request as any,
        s = req.session;
      if (!s?.userId || !same(socket.handshake.auth.csrf, s.csrf))
        return next(new Error("Unauthorized"));
      const u = await User.findOne({ _id: s.userId, status: "active" })
        .select("sessionVersion")
        .lean();
      if (!u || (u.sessionVersion ?? 0) !== (s.sessionVersion ?? 0))
        return next(new Error("Unauthorized"));
      socket.data.userId = s.userId;
      socket.data.sid = req.sessionID;
      next();
    } catch {
      next(new Error("Unauthorized"));
    }
  });
  io.on("connection", (socket) => {
    void socket.join(`user:${socket.data.userId}`);
  });
  return io;
}
export async function signal(userId: string, callId?: string) {
  if (!io) return;
  try {
    const sockets = await io.in(`user:${userId}`).fetchSockets();
    const u = await User.findOne({ _id: userId, status: "active" })
      .select("sessionVersion")
      .lean();
    for (const s of sockets) {
      const session = await new Promise<any>((resolve, reject) =>
        sessionStore.get(s.data.sid, (e, v) => (e ? reject(e) : resolve(v))),
      );
      if (
        !u ||
        !session ||
        session.userId !== userId ||
        (session.sessionVersion ?? 0) !== (u.sessionVersion ?? 0)
      ) {
        s.disconnect(true);
        continue;
      }
      if (callId) s.emit("call:changed", callId);
      else s.emit("refresh");
    }
  } catch {
    console.error("Realtime refresh failed");
  }
}
