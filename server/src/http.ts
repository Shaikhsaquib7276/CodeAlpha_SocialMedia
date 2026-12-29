import type { Request, Response, NextFunction, RequestHandler } from "express";
import { Types } from "mongoose";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { User } from "./models.js";
import { z } from "zod";
declare module "express-session" {
  interface SessionData {
    userId?: string;
    csrf?: string;
    sessionVersion?: number;
  }
}
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export const wrap =
  (
    fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
  ): RequestHandler =>
  (req, res, next) => {
    void fn(req, res, next).catch(next);
  };
export const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/);
export const oid = (value: unknown) =>
  new Types.ObjectId(objectId.parse(value));
export function csrfToken(req: Request) {
  return (req.session.csrf ??= randomBytes(32).toString("hex"));
}
export const csrf: RequestHandler = (req, _res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const actual = req.get("x-csrf-token"),
    expected = req.session.csrf;
  if (
    !actual ||
    !expected ||
    !/^[a-f0-9]{64}$/.test(actual) ||
    actual.length !== expected.length ||
    !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
  ) {
    console.warn("CSRF rejected", {
      reason: !actual ? "missing-header" : !expected ? "missing-session-token" : "token-mismatch",
      secure: req.secure,
      sessionCookiePresent: /(?:^|;\s*)cl\.sid=/.test(req.get("cookie") ?? ""),
    });
    return next(
      new HttpError(403, "Invalid request token. Refresh and try again."),
    );
  }
  next();
};
export const auth = wrap(async (req, _res, next) => {
  if (
    !req.session.userId ||
    !(await User.exists({
      _id: req.session.userId,
      status: "active",
      $or: [
        { sessionVersion: req.session.sessionVersion ?? 0 },
        ...((req.session.sessionVersion ?? 0) === 0
          ? [{ sessionVersion: { $exists: false } }]
          : []),
      ],
    }))
  )
    throw new HttpError(401, "Please sign in.");
  next();
});
export const me = (req: Request) => oid(req.session.userId);
export const safeUser = (u: any) => ({
  id: String(u._id),
  username: u.username,
  displayName: u.displayName,
  bio: u.bio,
  privateAccount: u.privateAccount,
  hasAvatar: !!u.avatarMediaId,
  hasCover: !!u.coverMediaId,
  photoVersion: u.updatedAt ? new Date(u.updatedAt).toISOString() : undefined,
});
export function rotate(req: Request, userId: string, version = 0) {
  return new Promise<void>((resolve, reject) =>
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = userId;
      req.session.sessionVersion = version;
      csrfToken(req);
      req.session.save((e) => (e ? reject(e) : resolve()));
    }),
  );
}
