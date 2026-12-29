import { extractTags } from "./phase3-policy.mjs";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { config } from "./config.js";
import { User, Post } from "./models.js";
if (config.NODE_ENV === "production" || process.env.ALLOW_DEV_SEED !== "yes")
  throw new Error(
    "Set ALLOW_DEV_SEED=yes for an isolated development database only.",
  );
const password = process.env.DEMO_PASSWORD;
if (
  !password ||
  Buffer.byteLength(password) < 12 ||
  Buffer.byteLength(password) > 72
)
  throw new Error("Set DEMO_PASSWORD to 12–72 bytes.");
await mongoose.connect(config.MONGODB_URI);
try {
  await User.init();
  const data = [
    [
      "maya_creates",
      "Maya Kapoor",
      "Small steps make big creative projects. What are you working on this week?",
    ],
    [
      "arjun_travels",
      "Arjun Mehta",
      "A weekend away from screens is sometimes the best reset.",
    ],
    [
      "zoya_studio",
      "Zoya Khan",
      "Sharing a little progress on my new design project. #Design",
    ],
  ];
  for (const [username, displayName, text] of data) {
    const email = `${username}@example.invalid`;
    const u = await User.findOneAndUpdate(
      { email },
      {
        $setOnInsert: {
          username,
          displayName,
          passwordHash: await bcrypt.hash(password, 12),
        },
      },
      { upsert: true, new: true },
    );
    await Post.updateOne(
      { authorId: u._id, text },
      {
        $setOnInsert: {
          visibility: "public",
          status: "active",
          hashtags: extractTags(text),
        },
      },
      { upsert: true },
    );
  }
  console.log(
    "Development examples inserted. Existing account passwords were not changed.",
  );
} finally {
  await mongoose.disconnect();
}
