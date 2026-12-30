import { Router } from "express";
import { createHash, randomBytes } from "node:crypto";
import nodemailer from "nodemailer";
import bcrypt from "bcryptjs";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { User } from "./models.js";
import { auth, me, wrap, HttpError } from "./http.js";
import { config } from "./config.js";
export const recoveryRouter = Router();
const limit = rateLimit({
  windowMs: 15 * 60_000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Please try again later." },
});
const digest = (v: string) => createHash("sha256").update(v).digest("hex");
const tokenSchema = z.string().regex(/^[a-f0-9]{64}$/);
const transport =
  config.SMTP_URL && config.MAIL_FROM
    ? nodemailer.createTransport(config.SMTP_URL)
    : null;
recoveryRouter.get("/recovery/config",(_req,res)=>res.json({enabled:!!transport}));
function requireMail() {
  if (!transport) throw new HttpError(503, "Email service is not configured.");
  return transport;
}
async function send(to: string, kind: "reset" | "verify", token: string) {
  const url = new URL("/", config.APP_ORIGIN);
  url.hash = `${kind}=${token}`;
  await requireMail().sendMail({
    from: config.MAIL_FROM,
    to,
    subject:
      kind === "reset"
        ? "Reset your ConnectLoop password"
        : "Verify your ConnectLoop email",
    text: `Open this link to ${kind === "reset" ? "reset your password" : "verify your email"}: ${url.toString()}\nIf you did not request this, ignore this email.`,
  });
}
recoveryRouter.post(
  "/forgot",
  limit,
  wrap(async (req, res) => {
    requireMail();
    const { email } = z
      .object({ email: z.string().trim().email().max(254).toLowerCase() })
      .strict()
      .parse(req.body);
    const token = randomBytes(32).toString("hex");
    const user = await User.findOneAndUpdate(
      { email, status: "active" },
      {
        $set: {
          resetDigest: digest(token),
          resetExpires: new Date(Date.now() + 30 * 60_000),
        },
      },
      { new: true },
    ).select("+email");
    if (user) {
      try {
        await send(user.email, "reset", token);
      } catch {
        console.error("Password recovery email delivery failed");
      }
    }
    res.json({
      message:
        "If an eligible account exists, recovery instructions will be sent.",
    });
  }),
);
recoveryRouter.post(
  "/reset",
  limit,
  wrap(async (req, res) => {
    const { token, password } = z
      .object({
        token: tokenSchema,
        password: z
          .string()
          .min(12)
          .max(72)
          .refine((s) => Buffer.byteLength(s) <= 72),
      })
      .strict()
      .parse(req.body);
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await User.findOneAndUpdate(
      {
        resetDigest: digest(token),
        resetExpires: { $gt: new Date() },
        status: "active",
      },
      {
        $set: { passwordHash },
        $inc: { sessionVersion: 1 },
        $unset: { resetDigest: 1, resetExpires: 1 },
      },
    );
    if (!user) throw new HttpError(400, "Invalid or expired recovery link.");
    res.json({ message: "Password updated. Sign in again." });
  }),
);
recoveryRouter.post(
  "/verification/request",
  auth,
  limit,
  wrap(async (req, res) => {
    requireMail();
    const token = randomBytes(32).toString("hex");
    const user = await User.findOneAndUpdate(
      { _id: me(req), emailVerified: { $ne: true } },
      {
        $set: {
          verifyDigest: digest(token),
          verifyExpires: new Date(Date.now() + 24 * 3600_000),
        },
      },
      { new: true },
    ).select("+email");
    if (user) {
      try {
        await send(user.email, "verify", token);
      } catch {
        throw new HttpError(503, "Email could not be sent. Try again later.");
      }
    }
    res.json({
      message: user ? "Verification email sent." : "Email already verified.",
    });
  }),
);
recoveryRouter.post(
  "/verification/confirm",
  limit,
  wrap(async (req, res) => {
    const { token } = z.object({ token: tokenSchema }).strict().parse(req.body);
    const user = await User.findOneAndUpdate(
      {
        verifyDigest: digest(token),
        verifyExpires: { $gt: new Date() },
        status: "active",
      },
      {
        $set: { emailVerified: true },
        $unset: { verifyDigest: 1, verifyExpires: 1 },
      },
    );
    if (!user)
      throw new HttpError(400, "Invalid or expired verification link.");
    res.json({ message: "Email verified. You can sign in." });
  }),
);
