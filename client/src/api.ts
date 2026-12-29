export type User = {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  privateAccount: boolean;
  emailVerified?: boolean;
  role?: "user" | "moderator" | "admin";
  hasAvatar?: boolean;
  hasCover?: boolean;
  photoVersion?: string;
  followStatus?: "none" | "pending" | "accepted";
  followers?: number;
  following?: number;
};
export type Post = {
  id: string;
  author: User;
  text: string;
  mediaIds?: string[];
  hasVideo?: boolean;
  hashtags?: string[];
  visibility: "public" | "followers" | "only-me";
  createdAt: string;
  likes: number;
  comments: number;
  liked: boolean;
  saved: boolean;
};
export type Comment = {
  id: string;
  author: User;
  text: string;
  createdAt: string;
};
export type Page<T> = { items: T[]; nextCursor: string | null };
export type Session = { user: User | null; csrf: string };
let token = "";
export function setToken(value: string) {
  token = value;
}
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch("/api/v1" + path, {
    method,
    credentials: "same-origin",
    ...(path === "/auth/session" ? { cache: "no-store" as const } : {}),
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(!["GET", "HEAD"].includes(method) ? { "X-CSRF-Token": token } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(data?.error ?? `Request failed (${response.status}).`);
  return data as T;
}
export function currentToken() {
  return token;
}
export async function uploadImage(file: File, alt = "") {
  const response = await fetch("/api/v1/media", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": file.type,
      "X-CSRF-Token": token,
      "X-Image-Alt": alt,
    },
    body: file,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Upload failed.");
  return data as { id: string };
}
