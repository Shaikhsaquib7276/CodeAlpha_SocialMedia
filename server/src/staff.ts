import mongoose from "mongoose";
import { User } from "./models.js";
import { config } from "./config.js";
const [username, role] = process.argv.slice(2);
if (
  process.env.ALLOW_STAFF_CHANGE !== "yes" ||
  !username ||
  !["admin", "moderator", "user"].includes(role ?? "")
)
  throw new Error(
    "Set ALLOW_STAFF_CHANGE=yes and run npm run staff -- USERNAME admin|moderator|user in an authorized environment.",
  );
await mongoose.connect(config.MONGODB_URI);
try {
  const result = await User.updateOne(
    { username: username.toLowerCase(), status: "active" },
    { $set: { role }, $inc: { sessionVersion: 1 } },
  );
  if (!result.matchedCount) throw new Error("Active account not found.");
  console.log("Role updated. The account must sign in again.");
} finally {
  await mongoose.disconnect();
}
