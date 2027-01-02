import mongoose, { Schema } from "mongoose";
const ref = { type: Schema.Types.ObjectId, required: true };
const userSchema = new Schema(
  {
    username: { type: String, required: true, unique: true },
    email: { type: String, required: true, unique: true, select: false },
    passwordHash: { type: String, required: true, select: false },
    googleSub: { type: String, select: false, unique: true, sparse: true },
    displayName: { type: String, required: true },
    bio: { type: String, default: "" },
    interests: { type: [String], default: [], select: false },
    avatarMediaId: Schema.Types.ObjectId,
    coverMediaId: Schema.Types.ObjectId,
    emailVerified: { type: Boolean, default: false },
    sessionVersion: { type: Number, default: 0 },
    resetDigest: { type: String, select: false },
    resetExpires: Date,
    verifyDigest: { type: String, select: false },
    verifyExpires: Date,
    privateAccount: { type: Boolean, default: false },
    role: {
      type: String,
      enum: ["user", "moderator", "admin"],
      default: "user",
    },
    status: { type: String, enum: ["active", "suspended"], default: "active" },
    accountActions: {type:[{actorId:Schema.Types.ObjectId,action:String,note:String,at:Date}],default:[],select:false},
  },
  { timestamps: true },
);
const postSchema = new Schema(
  {
    authorId: ref,
    text: { type: String, default: "", maxlength: 2000 },
    mediaIds: { type: [Schema.Types.ObjectId], default: [] },
    videoId: Schema.Types.ObjectId,
    hashtags: { type: [String], default: [] },
    visibility: {
      type: String,
      enum: ["public", "followers", "only-me"],
      default: "public",
    },
    status: { type: String, enum: ["active", "removed"], default: "active" },
  },
  { timestamps: true },
);
postSchema.index({ authorId: 1, createdAt: -1, _id: -1 });
postSchema.index({ createdAt: -1, _id: -1 });
postSchema.index({ status: 1, createdAt: -1, _id: -1 });
postSchema.index({ authorId: 1, status: 1, createdAt: -1, _id: -1 });
postSchema.index({ text: "text" });
postSchema.index({ videoId: 1, createdAt: -1, _id: -1 }, { sparse: true });
const followSchema = new Schema(
  {
    followerId: ref,
    followingId: ref,
    status: { type: String, enum: ["pending", "accepted"], required: true },
  },
  { timestamps: true },
);
followSchema.index({ followerId: 1, followingId: 1 }, { unique: true });
followSchema.index({ followingId: 1, status: 1 });
followSchema.index({ followerId: 1, status: 1, followingId: 1 });
const blockSchema = new Schema(
  { blockerId: ref, blockedId: ref },
  { timestamps: true },
);
blockSchema.index({ blockerId: 1, blockedId: 1 }, { unique: true });
blockSchema.index({ blockedId: 1 });
const commentSchema = new Schema(
  {
    postId: ref,
    authorId: ref,
    text: { type: String, required: true, maxlength: 500 },
  },
  { timestamps: true },
);
commentSchema.index({ postId: 1, createdAt: -1, _id: -1 });
commentSchema.index({ postId: 1, _id: -1 });
const reactionSchema = new Schema(
  { postId: ref, userId: ref },
  { timestamps: true },
);
reactionSchema.index({ postId: 1, userId: 1 }, { unique: true });
reactionSchema.index({ userId: 1 });
reactionSchema.index({ userId: 1, postId: 1 });
const bookmarkSchema = new Schema(
  { postId: ref, userId: ref },
  { timestamps: true },
);
bookmarkSchema.index({ userId: 1, postId: 1 }, { unique: true });
userSchema.index({ status: 1, privateAccount: 1, _id: 1 });
userSchema.index({ resetDigest: 1 }, { sparse: true });
userSchema.index({ verifyDigest: 1 }, { sparse: true });
postSchema.index({ hashtags: 1, createdAt: -1, _id: -1 });
export const User = mongoose.model("User", userSchema),
  Post = mongoose.model("Post", postSchema),
  Follow = mongoose.model("Follow", followSchema),
  Block = mongoose.model("Block", blockSchema),
  Comment = mongoose.model("Comment", commentSchema),
  Reaction = mongoose.model("Reaction", reactionSchema),
  Bookmark = mongoose.model("Bookmark", bookmarkSchema);

const mediaSchema = new Schema(
  {
    ownerId: ref,
    alt: { type: String, default: "" },
    size: { type: Number, required: true },
  },
  { timestamps: true },
);
mediaSchema.index({ ownerId: 1 });
const conversationSchema = new Schema(
  {
    members: { type: [Schema.Types.ObjectId], required: true },
    directKey: { type: String, required: true, unique: true },
  },
  { timestamps: true },
);
conversationSchema.index({ members: 1, _id: -1 });
const messageSchema = new Schema(
  {
    conversationId: ref,
    senderId: ref,
    clientId: { type: String, required: true },
    text: { type: String, default: "", maxlength: 2000 },
    imageId: Schema.Types.ObjectId,
    editedAt: Date,
    deletedAt: Date,
  },
  { timestamps: true },
);
messageSchema.index({ conversationId: 1, _id: -1 });
messageSchema.index({ conversationId: 1, senderId: 1, _id: -1 });
messageSchema.index(
  { conversationId: 1, senderId: 1, clientId: 1 },
  { unique: true },
);
const notificationSchema = new Schema(
  {
    recipientId: ref,
    actorId: ref,
    kind: {
      type: String,
      enum: ["like", "comment", "follow", "mention"],
      required: true,
    },
    postId: Schema.Types.ObjectId,
    key: { type: String, required: true, unique: true },
    read: { type: Boolean, default: false },
  },
  { timestamps: true },
);
notificationSchema.index({ recipientId: 1, _id: -1 });
notificationSchema.index({ recipientId: 1, read: 1 });
export const Media = mongoose.model("Media", mediaSchema),
  Conversation = mongoose.model("Conversation", conversationSchema),
  Message = mongoose.model("Message", messageSchema),
  Notification = mongoose.model("Notification", notificationSchema);

const directReceiptSchema = new Schema(
  { conversationId: ref, userId: ref, lastReadId: Schema.Types.ObjectId, lastSeenId: Schema.Types.ObjectId },
  { timestamps: true },
);
directReceiptSchema.index({ conversationId: 1, userId: 1 }, { unique: true });
const directActivitySchema = new Schema(
  {
    conversationId: ref,
    userId: ref,
    sessionKey: { type: String, required: true, select: false },
    expiresAt: { type: Date, required: true },
    typingUntil: { type: Date, required: true },
  },
  { timestamps: true },
);
directActivitySchema.index(
  { conversationId: 1, userId: 1, sessionKey: 1 },
  { unique: true },
);
directActivitySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
directActivitySchema.index({ conversationId: 1, userId: 1, expiresAt: 1 });
export const DirectReceipt = mongoose.model(
    "DirectReceipt",
    directReceiptSchema,
  ),
  DirectActivity = mongoose.model("DirectActivity", directActivitySchema);

const videoAssetSchema = new Schema(
  {
    ownerId: ref,
    duration: { type: Number, required: true },
    size: { type: Number, required: true },
    width: { type: Number, required: true },
    height: { type: Number, required: true },
    hlsReady: {type:Boolean,default:false},
  },
  { timestamps: true },
);
videoAssetSchema.index({ ownerId: 1 });
export const VideoAsset = mongoose.model("VideoAsset", videoAssetSchema);
