import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api, uploadImage, type User, type Page } from "./api";
import "./phase6.css";
import { MediaGallery, LinkedText } from "./media-ui";
import { Paperclip, Send } from "lucide-react";
const err = (e: unknown) =>
  e instanceof Error ? e.message : "Request failed.";
type Message = {
  id: string;
  senderId: string;
  text: string;
  hasImage: boolean;
  createdAt: string;
  edited: boolean;
  deleted: boolean;
  read: boolean;
};
type MessagePage = Page<Message> & { ownLastReadId: string | null };
type Activity = { active: boolean; typing: boolean };
function Bubble({ m, user, id }: { m: Message; user: User; id: string }) {
  const qc = useQueryClient(),
    [editing, setEditing] = useState(false),
    [draft, setDraft] = useState(m.text),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const mine = m.senderId === user.id;
  const refresh = () => qc.invalidateQueries({ queryKey: ["messages", id] });
  async function save() {
    setBusy(true);
    setError("");
    try {
      await api("/conversations/" + id + "/messages/" + m.id, "PATCH", {
        text: draft,
      });
      setEditing(false);
      await refresh();
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!confirm("Remove this message for everyone in the conversation?"))
      return;
    setBusy(true);
    setError("");
    try {
      await api("/conversations/" + id + "/messages/" + m.id, "DELETE");
      setEditing(false);
      await refresh();
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={"cl-bubble cl6-bubble " + (mine ? "mine" : "")}>
      {m.deleted ? (
        <p className="small">Message removed</p>
      ) : (
        <>
          {m.hasImage && (
            <MediaGallery items={[{src:"/api/v1/conversations/"+id+"/messages/"+m.id+"/image",alt:"Chat image"}]}/>
          )}
          {editing ? (
            <form
              className="formstack"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <textarea
                className="field"
                aria-label="Edit message"
                value={draft}
                maxLength={2000}
                onChange={(e) => setDraft(e.target.value)}
              />
              <div className="actionrow">
                <button
                  className="follow"
                  disabled={busy || (!draft.trim() && !m.hasImage)}
                >
                  Save
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setEditing(false)}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            m.text && <p><LinkedText text={m.text}/></p>
          )}
        </>
      )}
      <small>
        {new Date(m.createdAt).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })}
        {m.edited ? " · Edited" : ""}
        {mine && !m.deleted ? (m.read ? " · Read" : " · Sent") : ""}
      </small>
      {mine && !m.deleted && !editing && (
        <div className="cl6-message-tools">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setDraft(m.text);
              setEditing(true);
            }}
          >
            Edit
          </button>
          <button type="button" disabled={busy} onClick={() => void remove()}>
            Remove
          </button>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
export function DirectThread({
  user,
  id,
  connected,
}: {
  user: User;
  id: string;
  connected: boolean;
}) {
  const qc = useQueryClient(),
    [text, setText] = useState(""),
    [file, setFile] = useState<File | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [share, setShare] = useState(false),
    [activityError, setActivityError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null),
    lastTyped = useRef(0),
    threadRef = useRef<HTMLDivElement>(null),
    threadContent = useRef<HTMLDivElement>(null),
    pinnedBottom = useRef(true),
    scrollSnapshot = useRef<{newest:string;oldest:string;height:number}|null>(null),
    activityClient = useRef<string | null>(null),
    pending = useRef<{
      clientId: string;
      text: string;
      file: File | null;
      imageId?: string;
    } | null>(null);
  const q = useInfiniteQuery({
    queryKey: ["messages", id],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<MessagePage>(
        "/conversations/" +
          id +
          "/messages" +
          (pageParam ? "?before=" + encodeURIComponent(pageParam) : ""),
      ),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    refetchInterval: connected ? false : 10000,
  });
  const activity = useQuery({
    queryKey: ["directActivity", id],
    queryFn: () => api<Activity>("/conversations/" + id + "/activity"),
    refetchInterval: 5000,
    enabled: !q.isError,
    retry: false,
    staleTime: 0,
  });
  useEffect(() => {
    if (!share || q.isError) return;
    const clientId = (activityClient.current ??= crypto.randomUUID());
    let stopped = false;
    async function ping() {
      if (document.visibilityState !== "visible") return;
      try {
        await api("/conversations/" + id + "/activity", "PUT", {
          clientId,
          typing: Date.now() - lastTyped.current < 4500,
        });
        if (!stopped) setActivityError("");
      } catch (e) {
        if (!stopped) setActivityError(err(e));
      }
    }
    void ping();
    const timer = window.setInterval(() => void ping(), 4000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      void api("/conversations/" + id + "/activity", "DELETE", {
        clientId,
      }).catch(() => {});
    };
  }, [id, share, q.isError]);
  const ordered = q.data?.pages.flatMap(p=>p.items).reverse() ?? [];
  const newestId = ordered.at(-1)?.id ?? "";
  const oldestId = ordered[0]?.id ?? "";
  // Only scroll the message viewport, never the surrounding page. When
  // fetching older messages, keep the reader's position instead of jumping.
  useLayoutEffect(()=>{
    const el=threadRef.current;
    if(!el)return;
    const prev=scrollSnapshot.current;
    if(!prev || pinnedBottom.current)el.scrollTop=el.scrollHeight;
    else if(oldestId!==prev.oldest && newestId===prev.newest)
      el.scrollTop+=Math.max(0,el.scrollHeight-prev.height);
    scrollSnapshot.current={newest:newestId,oldest:oldestId,height:el.scrollHeight};
  },[newestId,oldestId]);
  useEffect(()=>{
    const el=threadRef.current, content=threadContent.current;
    if(!el||!content||typeof ResizeObserver==="undefined")return;
    const observer=new ResizeObserver(()=>{
      if(pinnedBottom.current)el.scrollTop=el.scrollHeight;
      if(scrollSnapshot.current)scrollSnapshot.current.height=el.scrollHeight;
    });
    observer.observe(content);
    observer.observe(el);
    return ()=>observer.disconnect();
  },[]);
  const latest = q.data?.pages
    .flatMap((p) => p.items)
    .find((m) => m.senderId !== user.id && !m.deleted);
  const ownMarker = q.data?.pages[0]?.ownLastReadId;
  const canRead = !!latest && (!ownMarker || latest.id > ownMarker);
  async function markRead() {
    if (!latest) return;
    setError("");
    try {
      await api("/conversations/" + id + "/read", "PUT", {
        messageId: latest.id,
      });
      await qc.invalidateQueries({ queryKey: ["messages", id] });
    } catch (e) {
      setError(err(e));
    }
  }
  async function send() {
    if (busy || (!text.trim() && !file)) return;
    setBusy(true);
    setError("");
    const normalized = text.trim();
    const draft =
      pending.current?.text === normalized && pending.current?.file === file
        ? pending.current
        : { clientId: crypto.randomUUID(), text: normalized, file };
    pending.current = draft;
    try {
      if (file && !draft.imageId) draft.imageId = (await uploadImage(file)).id;
      await api("/conversations/" + id + "/messages", "POST", {
        clientId: draft.clientId,
        text: draft.text,
        ...(draft.imageId ? { imageId: draft.imageId } : {}),
      });
      pending.current = null;
      pinnedBottom.current=true;
      setText("");
      setFile(null);
      lastTyped.current = 0;
      if (inputRef.current) inputRef.current.value = "";
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["messages", id] }),
        qc.invalidateQueries({ queryKey: ["conversations"] }),
      ]);
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="cl-messages">
      <div className="cl6-activity">
        <span className="small" role="status">
          {activity.isSuccess
            ? activity.data.typing
              ? "Typing…"
              : activity.data.active
                ? "Active in this chat"
                : "Activity not shared or inactive"
            : "Activity unavailable"}
        </span>
        <label className="small">
          <input
            type="checkbox"
            checked={share}
            onChange={(e) => {
              lastTyped.current = 0;
              setShare(e.target.checked);
              setActivityError("");
            }}
            disabled={q.isError}
          />{" "}
          Share my activity in this chat
        </label>
      </div>
      <div ref={threadRef} className="cl-thread" aria-live="polite" onScroll={e=>{
        const el=e.currentTarget;
        pinnedBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<80;
      }}>
        <div ref={threadContent} className="cl-thread-content">
          {activityError&&<p className="error" role="alert">{activityError}</p>}
          {q.hasNextPage&&<button className="cl-older-messages" disabled={q.isFetchingNextPage} onClick={()=>void q.fetchNextPage()}>Older messages</button>}
          {q.isPending&&<p>Loading…</p>}
          {q.isError?<p className="error" role="alert">{err(q.error)}</p>:ordered.map(m=><Bubble key={m.id} m={m} user={user} id={id}/>)}
        </div>
      </div>
      <div className="cl-chat-bottom">
      <button
        className="follow cl6-read"
        disabled={!canRead || q.isError}
        onClick={() => void markRead()}
      >
        Share read receipt through latest message
      </button>
      <form
        className="cl-chat-compose"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          className="field"
          aria-label="Message"
          placeholder="Write a message"
          maxLength={2000}
          value={text}
          disabled={busy}
          onChange={(e) => {
            setText(e.target.value);
            lastTyped.current = e.target.value.trim() ? Date.now() : 0;
          }}
        />
        <label className="cl-chat-attach" title="Attach image"><Paperclip size={22}/><span className="cl-sr">Attach an image (JPEG, PNG or WebP, up to 8 MB)</span>
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              setError("");
              if (
                f &&
                (!["image/jpeg", "image/png", "image/webp"].includes(f.type) ||
                  f.size > 8 * 1024 * 1024)
              ) {
                setFile(null);
                e.target.value = "";
                setError("Choose a supported image up to 8 MB.");
                return;
              }
              setFile(f ?? null);
            }}
          />
        </label>
        {file && (
          <div className="actionrow">
            <span className="small">{file.name}</span>
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => {
                setFile(null);
                if (inputRef.current) inputRef.current.value = "";
              }}
            >
              Remove attachment
            </button>
          </div>
        )}
        <button
          className="primary"
          disabled={busy || q.isError || (!text.trim() && !file)}
        >
          <Send size={20}/><span className="cl-sr">{busy ? "Sending…" : "Send message"}</span>
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      </div>
    </div>
  );
}
