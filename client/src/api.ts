import {canCachePage,deleteOfflinePage,markSavedContent,offlineEnabled,offlineOwner,purgeOffline,readOfflinePage,saveOfflinePage,setOfflineOwner} from "./offline-store";
import {compressImage} from "./image-compression";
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
  hasHls?: boolean;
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
export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
    this.name = "ApiError";
  }
}
export class NetworkError extends Error {
  constructor(message = "Connection interrupted. Check your internet and try again.") {
    super(message);
    this.name = "NetworkError";
  }
}
export function isTransientApiError(error: unknown): boolean {
  return error instanceof NetworkError ||
    (error instanceof ApiError && [408, 500, 502, 503, 504].includes(error.status));
}
export function retryRead(failureCount: number, error: unknown): boolean {
  return failureCount < 2 && isTransientApiError(error);
}
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
  options?: { signal?: AbortSignal },
): Promise<T> {
  const owner=offlineOwner(),cacheable=method==="GET"&&!!owner&&offlineEnabled(owner)&&canCachePage(path);
  const fromStorage=async()=>{
    if(!cacheable||!owner||options?.signal?.aborted||offlineOwner()!==owner)return undefined;
    const saved=await readOfflinePage<T>(owner,path);
    if(saved!==undefined)markSavedContent(path,true);
    return saved;
  };
  if(cacheable&&!navigator.onLine){
    const saved=await fromStorage();if(saved!==undefined)return saved;
    throw new NetworkError("You are offline and this page is not saved.");
  }
  const controller = new AbortController();
  const cancel = () => controller.abort(options?.signal?.reason);
  if (options?.signal?.aborted) cancel();
  else options?.signal?.addEventListener("abort", cancel, { once: true });
  // Leave session startup and writes unchanged; only bound ordinary reads.
  let timedOut = false;
  const timer = method === "GET" && path !== "/auth/session"
    ? setTimeout(() => { timedOut = true; controller.abort(); }, 45_000)
    : undefined;
  try {
  const response = await fetch("/api/v1" + path, {
    method,
    credentials: "same-origin",
    signal: controller.signal,
    ...(path === "/auth/session" ? { cache: "no-store" as const } : {}),
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(!["GET", "HEAD"].includes(method) ? { "X-CSRF-Token": token } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch((error: unknown) => {
    if (controller.signal.aborted || error instanceof TypeError) throw error;
    return null;
  });
  if (!response.ok)
    throw new ApiError(data?.error ?? `Request failed (${response.status}).`, response.status);
  if(cacheable&&owner&&offlineOwner()===owner){
    markSavedContent(path,false);void saveOfflinePage(owner,path,data);
  }
  return data as T;
  } catch (error) {
    if (options?.signal?.aborted) throw error;
    if(error instanceof ApiError&&[401,403,404].includes(error.status)){
      markSavedContent(path,false);
      if(owner&&offlineOwner()===owner&&error.status===401&&!path.startsWith("/auth/")){
        setOfflineOwner(null);
        void purgeOffline(owner).catch(()=>{});
        if(typeof window!=="undefined")window.dispatchEvent(new Event("cl:session-expired"));
      }else if(cacheable&&owner)void deleteOfflinePage(owner,path).catch(()=>{});
      throw error;
    }
    const failure=timedOut?new NetworkError("The server is taking longer than expected. Please retry."):error instanceof TypeError?new NetworkError():error;
    if(isTransientApiError(failure)){
      const saved=await fromStorage();if(saved!==undefined)return saved;
    }
    throw failure;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    options?.signal?.removeEventListener("abort", cancel);
  }
}
export function currentToken() {
  return token;
}
export async function uploadImage(file: File, alt = "") {
  file=await compressImage(file);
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
