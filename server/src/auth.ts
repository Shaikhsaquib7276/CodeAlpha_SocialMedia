import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { User } from "./models.js";
import {
  auth,
  csrfToken,
  HttpError,
  me,
  rotate,
  safeUser,
  wrap,
} from "./http.js";
import { recoveryRouter } from "./recovery.js";
import {googleRouter} from "./google-auth.js";
import {unlinkPushSession} from "./push.js";
import rateLimit from "express-rate-limit";
export const authRouter = Router();
authRouter.use(recoveryRouter,googleRouter);
const email = z
  .string()
  .trim()
  .email()
  .max(254)
  .transform((v) => v.toLowerCase());
const password = z
  .string()
  .min(12)
  .max(72)
  .refine(
    (v) => Buffer.byteLength(v, "utf8") <= 72,
    "Password must be at most 72 bytes",
  );
const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts. Try again later." },
});
const dummyHash = bcrypt.hashSync("connectloop-dummy-not-a-user", 12);
authRouter.get(
  "/session",
  wrap(async (req, res) => {
    const user = req.session.userId
      ? await User.findOne({
          _id: req.session.userId,
          status: "active",
          $or: [
            { sessionVersion: req.session.sessionVersion ?? 0 },
            ...((req.session.sessionVersion ?? 0) === 0
              ? [{ sessionVersion: { $exists: false } }]
              : []),
          ],
        })
      : null;
    const csrf = csrfToken(req);
    await new Promise<void>((resolve, reject) =>
      req.session.save((err) => (err ? reject(err) : resolve())),
    );
    res.json({
      user: user
        ? {
            ...safeUser(user),
            emailVerified: !!user.emailVerified,
            role: user.role,
          }
        : null,
      csrf,
    });
  }),
);
authRouter.post(
  "/register",
  loginLimit,
  wrap(async (req, res) => {
    const data = z
      .object({
        email,
        username: z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^[a-z0-9_]{3,24}$/),
        displayName: z.string().trim().min(1).max(60),
        password,
      })
      .strict()
      .parse(req.body);
    const { password: secret, ...fields } = data;
    const user = await User.create({
      ...fields,
      passwordHash: await bcrypt.hash(secret, 12),
    });
    await rotate(req, String(user._id), user.sessionVersion ?? 0);
    res.status(201).json({
      user: {
        ...safeUser(user),
        emailVerified: !!user.emailVerified,
        role: user.role,
      },
      csrf: csrfToken(req),
    });
  }),
);
authRouter.post(
  "/login",
  loginLimit,
  wrap(async (req, res) => {
    const data = z
      .object({
        email,
        password: z
          .string()
          .min(1)
          .max(72)
          .refine((v) => Buffer.byteLength(v) <= 72),
      })
      .strict()
      .parse(req.body);
    const user = await User.findOne({
      email: data.email,
      status: "active",
    }).select("+passwordHash");
    const ok = await bcrypt.compare(
      data.password,
      user?.passwordHash ?? dummyHash,
    );
    if (!user || !ok) throw new HttpError(401, "Invalid email or password.");
    await rotate(req, String(user._id), user.sessionVersion ?? 0);
    res.json({
      user: {
        ...safeUser(user),
        emailVerified: !!user.emailVerified,
        role: user.role,
      },
      csrf: csrfToken(req),
    });
  }),
);
authRouter.post(
  "/logout",
  wrap(async (req, res) => {
    await unlinkPushSession(req.sessionID);
    await new Promise<void>((resolve, reject) =>
      req.session.destroy((e) => (e ? reject(e) : resolve())),
    );
    res.clearCookie("cl.sid", { path: "/" });
    res.status(204).end();
  }),
);
authRouter.patch(
  "/profile",
  auth,
  wrap(async (req, res) => {
    const data = z
      .object({
        displayName: z.string().trim().min(1).max(60),
        bio: z.string().trim().max(300),
        privateAccount: z.boolean(),
      })
      .strict()
      .parse(req.body);
    const user = await User.findByIdAndUpdate(
      me(req),
      { $set: data },
      { new: true, runValidators: true },
    );
    res.json({
      user: {
        ...safeUser(user),
        emailVerified: !!user?.emailVerified,
        role: user?.role,
      },
    });
  }),
);
