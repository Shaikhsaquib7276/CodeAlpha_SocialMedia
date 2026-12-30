import { useEffect, useState } from "react";
import { DirectThread } from "./direct-thread";
import { ArrowLeft, Phone, Video } from "lucide-react";
import {
  useQuery,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useParams, useNavigate } from "react-router-dom";
import { io } from "socket.io-client";
import { api, currentToken, type User, type Page } from "./api";
const err = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong.";
export function useRealtime(userId: string) {
  const client = useQueryClient(),
    [connected, setConnected] = useState(false);
  useEffect(() => {
    const socket = io({
      auth: { csrf: currentToken() },
      // Start with HTTP polling and upgrade to WebSocket when supported.
      transports: ["polling", "websocket"],
    });
    socket.on("connect", () => {
      setConnected(true);
      void client.invalidateQueries({ queryKey: ["conversations"] });
      void client.invalidateQueries({ queryKey: ["messages"] });
      void client.invalidateQueries({ queryKey: ["notifications"] });
      void client.invalidateQueries({ queryKey: ["calls", "incoming"] });
      void client.invalidateQueries({ queryKey: ["groups"] });
      void client.invalidateQueries({ queryKey: ["groupMessages"] });
    });
    socket.on("call:changed",(id:string)=>{
      void client.invalidateQueries({queryKey:["calls","incoming"]});
      window.dispatchEvent(new CustomEvent("cl:call-changed",{detail:id}));
    });
    socket.on("disconnect", () => setConnected(false));
    socket.on("connect_error", () => setConnected(false));
    socket.on("refresh", () => {
      for (const key of [
        "conversations",
        "messages",
        "notifications",
        "calls",
        "groups",
        "groupMessages",
      ])
        void client.invalidateQueries({ queryKey: [key] });
    });
    return () => {
      socket.disconnect();
    };
  }, [userId, client]);
  return connected;
}
export function Recovery({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState(() =>
      location.hash.startsWith("#reset=")
        ? "reset"
        : location.hash.startsWith("#verify=")
          ? "verify"
          : "forgot",
    ),
    [token] = useState(() => location.hash.split("=")[1] ?? ""),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (
      location.hash.startsWith("#reset=") ||
      location.hash.startsWith("#verify=")
    )
      history.replaceState(null, "", location.pathname + location.search);
  }, []);
  return (
    <section className="card authcard">
      <h1>
        {mode === "forgot"
          ? "Recover your account"
          : mode === "reset"
            ? "Choose a new password"
            : "Verify your email"}
      </h1>
      <form
        className="formstack"
        onSubmit={async (e) => {
          e.preventDefault();
          const data = Object.fromEntries(new FormData(e.currentTarget));
          setBusy(true);
          setError("");
          try {
            const r = await api<{ message: string }>(
              mode === "forgot"
                ? "/auth/forgot"
                : mode === "reset"
                  ? "/auth/reset"
                  : "/auth/verification/confirm",
              "POST",
              mode === "forgot"
                ? data
                : mode === "reset"
                  ? { ...data, token }
                  : { token },
            );
            setMessage(r.message);
          } catch (e) {
            setError(err(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {mode === "forgot" && (
          <label>
            Email
            <input className="field" type="email" name="email" required />
          </label>
        )}
        {mode === "reset" && (
          <label>
            New password
            <input
              className="field"
              type="password"
              name="password"
              minLength={12}
              maxLength={72}
              required
              autoComplete="new-password"
            />
          </label>
        )}
        <button className="primary" disabled={busy || !!message}>
          {mode === "forgot"
            ? "Send recovery link"
            : mode === "reset"
              ? "Reset password"
              : "Confirm email"}
        </button>
      </form>
      {message && <p role="status">{message}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="link" onClick={onDone}>
        Back to sign in
      </button>
    </section>
  );
}
export function VerifyEmail({ user }: { user: User }) {
  const [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false);
  if (user.emailVerified)
    return (
      <section className="card contentcard">
        <strong>Email verified</strong>
      </section>
    );
  return (
    <section className="card contentcard">
      <h2>Verify your email</h2>
      <p className="small">Confirm your address for account recovery.</p>
      <button
        className="primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            setStatus(
              (
                await api<{ message: string }>(
                  "/auth/verification/request",
                  "POST",
                )
              ).message,
            );
          } catch (e) {
            setStatus(err(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        Send verification email
      </button>
      <p role="status">{status}</p>
    </section>
  );
}
type Conversation = { id: string; other: User; updatedAt: string };
export function StartMessage({ id }: { id: string }) {
  const navigate = useNavigate(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <>
      <button
        className="follow"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            const c = await api<{ id: string }>("/conversations", "POST", {
              userId: id,
            });
            navigate("/messages/" + c.id);
          } catch (e) {
            setError(err(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        Message
      </button>
      {error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}
export function Messages({
  user,
  connected,
}: {
  user: User;
  connected: boolean;
}) {
  const { id } = useParams();
  const list = useInfiniteQuery({
    queryKey: ["conversations"],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<Page<Conversation>>(
        "/conversations" +
          (pageParam ? "?before=" + encodeURIComponent(pageParam) : ""),
      ),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    refetchInterval: connected ? false : 15000,
  });
  const peer=list.data?.pages.flatMap(p=>p.items).find(c=>c.id===id)?.other;
  return (
    <section className={"card contentcard cl-chat-shell"+(id?" cl-chat-selected":"")}>
      <h2 className="cl-chat-title">Messages</h2>
      <p className="small cl-chat-connection">
        {connected
          ? "Live updates connected"
          : "Live updates unavailable — polling instead"}
      </p>
      <div className="cl-chat">
        <div className="cl-conversations">
          <Link className="link" to="/explore">
            Find people
          </Link>
          {list.data?.pages
            .flatMap((p) => p.items)
            .map((c) => (
              <Link
                key={c.id}
                className={"cl-conversation " + (c.id === id ? "selected" : "")}
                to={"/messages/" + c.id}
              >
                <span className="cl-chat-avatar">{c.other.displayName.charAt(0).toUpperCase()}</span><span><strong>{c.other.displayName}</strong><span className="small"> @{c.other.username}</span></span>
              </Link>
            ))}
          {list.hasNextPage && (
            <button
              disabled={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              More conversations
            </button>
          )}
          {list.isPending && <p>Loading…</p>}
          {list.error && (
            <p className="error" role="alert">
              {err(list.error)}
            </p>
          )}
        </div>
        {id ? (
          <div className="cl-chat-pane">
            <div className="cl-chat-top">
              <Link className="cl-chat-back" to="/messages" aria-label="Back to conversations"><ArrowLeft size={22}/></Link>
              <span className="cl-chat-avatar">{peer?.displayName.charAt(0).toUpperCase()??"?"}</span>
              <div className="cl-chat-peer"><strong>{peer?.displayName??"Conversation"}</strong><span className="small">{connected?"Live updates":"Connecting…"}</span></div>
              <Link className="cl-chat-call" aria-label="Start audio call" to={"/calls?conversation="+encodeURIComponent(id)+"&kind=audio"}><Phone size={22}/></Link>
              <Link className="cl-chat-call" aria-label="Start video call" to={"/calls?conversation="+encodeURIComponent(id)+"&kind=video"}><Video size={22}/></Link>
            </div>
            <DirectThread key={id} id={id} user={user} connected={connected} />
          </div>
        ) : (
          <p className="empty">
            Choose a conversation or visit a profile to start one.
          </p>
        )}
      </div>
    </section>
  );
}
type Notification = {
  id: string;
  actor: { id: string; displayName: string };
  kind: "like" | "comment" | "follow" | "mention";
  read: boolean;
  createdAt: string;
  postId?: string;
};
export function Notifications() {
  const qc = useQueryClient(),
    [error, setError] = useState("");
  const q = useInfiniteQuery({
    queryKey: ["notifications"],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<Page<Notification>>(
        "/notifications" + (pageParam ? "?before=" + pageParam : ""),
      ),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    refetchInterval: 15000,
  });
  async function mark(id?: string) {
    try {
      await api(
        id ? `/notifications/${id}/read` : "/notifications/read-all",
        "PATCH",
      );
      await qc.invalidateQueries({ queryKey: ["notifications"] });
    } catch (e) {
      setError(err(e));
    }
  }
  return (
    <section className="card contentcard">
      <div className="sectionhead">
        <h2>Notifications</h2>
        <button className="link" onClick={() => mark()}>
          Mark all read
        </button>
      </div>
      {q.isPending && <p>Loading…</p>}
      {q.error && <p className="error">{err(q.error)}</p>}
      {error && <p className="error">{error}</p>}
      {q.data?.pages
        .flatMap((p) => p.items)
        .map((n) => (
          <div className={"notice " + (!n.read ? "cl-unread" : "")} key={n.id}>
            <div>
              <Link className="link" to={"/profile/" + n.actor.id}>
                {n.actor.displayName}
              </Link>{" "}
              {n.kind === "like"
                ? "liked your post"
                : n.kind === "comment"
                  ? "commented on your post"
                  : n.kind === "mention"
                    ? "mentioned you"
                    : "followed or requested to follow you"}
              {n.postId && (
                <p>
                  <Link className="link" to={"/posts/" + n.postId}>
                    View post
                  </Link>
                </p>
              )}
              <p className="small">{new Date(n.createdAt).toLocaleString()}</p>
            </div>
            {!n.read && <button onClick={() => mark(n.id)}>Mark read</button>}
          </div>
        ))}
      {q.data?.pages.every((p) => !p.items.length) && (
        <p className="empty">No visible notifications.</p>
      )}
      {q.hasNextPage && (
        <button onClick={() => q.fetchNextPage()}>Load more</button>
      )}
    </section>
  );
}
