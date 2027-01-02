import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { api, isTransientApiError, uploadImage, type User, type Page } from "./api";
import {enqueueText,offlineEnabled,removeOutbox,updateOutbox} from "./offline-store";
import {useCachedFirstPage,useQueuedMessages} from "./offline-ui";
import {WindowedItem,useWindowing} from "./windowed-item";
import "./phase6.css";
import { MediaGallery, LinkedText } from "./media-ui";
import { Paperclip, Send, Check, CheckCheck, Pencil, Trash2, ShieldCheck, ArrowDown, Image, X } from "lucide-react";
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
type MessagePage = Page<Message> & { ownLastReadId: string | null; ownLastSeenId?: string | null };
type Activity = { active: boolean; typing: boolean };
const Bubble = memo(function Bubble({ m, user, id }: { m: Message; user: User; id: string }) {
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
      <div className="cl-msg-meta"><small>
        {new Date(m.createdAt).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })}
        {m.edited ? " · Edited" : ""}
      </small>{mine&&!m.deleted&&<span className={"cl-msg-receipt"+(m.read?" read":"")} aria-label={m.read?"Read":"Sent"} title={m.read?"Read":"Sent"}>{m.read?<CheckCheck size={15}/>:<Check size={15}/>}</span>}</div>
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
            <Pencil size={14}/> <span>Edit</span>
          </button>
          <button type="button" disabled={busy} onClick={() => void remove()}>
            <Trash2 size={14}/> <span>Remove</span>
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
});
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
    [activityError, setActivityError] = useState(""),
    [atBottom,setAtBottom]=useState(true),
    [sending,setSending]=useState<{text:string;hasImage:boolean}|null>(null);
  const composerRef=useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(()=>{const el=composerRef.current;if(el){el.style.height="0px";el.style.height=Math.min(112,Math.max(42,el.scrollHeight))+"px";}},[text]);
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
  const windowing=useWindowing(),queued=useQueuedMessages(user.id,id);
  useCachedFirstPage<MessagePage>(user.id,["messages",id],"/conversations/"+id+"/messages");
  const q = useInfiniteQuery({
    queryKey: ["messages", id],
    networkMode:"always",
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      api<MessagePage>(
        "/conversations/" +
          id +
          "/messages" +
          (pageParam ? "?before=" + encodeURIComponent(pageParam) : ""),
        "GET", undefined, { signal },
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
  const ordered = useMemo(() => q.data?.pages.flatMap(p=>p.items).reverse() ?? [], [q.data]);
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
  },[newestId,oldestId,sending,queued.length]);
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
  // Private seen marker is independent of the explicitly shared receipt.
  const lastSeen=q.data?.pages[0]?.ownLastSeenId;
  const seenInFlight=useRef("");
  useEffect(()=>{
    if(!latest||q.isError||!atBottom||lastSeen&&latest.id<=lastSeen)return;
    const messageId=latest.id;
    function acknowledge(){
      if(document.visibilityState!=="visible"||!document.hasFocus()||!pinnedBottom.current||seenInFlight.current===messageId)return;
      seenInFlight.current=messageId;
      void api("/conversations/"+id+"/seen","PUT",{messageId}).then(async()=>{
        qc.setQueryData<import("@tanstack/react-query").InfiniteData<MessagePage>>(["messages",id],old=>old?{...old,pages:old.pages.map((p,i)=>i===0?{...p,ownLastSeenId:!p.ownLastSeenId||messageId>p.ownLastSeenId?messageId:p.ownLastSeenId}:p)}:old);
        await Promise.all([qc.invalidateQueries({queryKey:["conversations"]}),qc.invalidateQueries({queryKey:["pushUnread"]})]);
        if("serviceWorker" in navigator){const worker=await navigator.serviceWorker.getRegistration();if(worker){const notifications=await worker.getNotifications();for(const n of notifications)if(n.data?.path==="/messages/"+id||n.data?.FCM_MSG?.data?.path==="/messages/"+id)n.close();}}
      }).catch(()=>{}).finally(()=>{if(seenInFlight.current===messageId)seenInFlight.current="";});
    }
    acknowledge();window.addEventListener("focus",acknowledge);document.addEventListener("visibilitychange",acknowledge);
    return()=>{window.removeEventListener("focus",acknowledge);document.removeEventListener("visibilitychange",acknowledge);};
  },[id,latest?.id,lastSeen,atBottom,q.isError,qc]);
  async function markRead() {
    if (!latest) return;
    setError("");
    try {
      await api("/conversations/" + id + "/read", "PUT", {
        messageId: latest.id,
      });
      await Promise.all([qc.invalidateQueries({ queryKey: ["messages", id] }),qc.invalidateQueries({queryKey:["conversations"]}),qc.invalidateQueries({queryKey:["pushUnread"]})]);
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
    pinnedBottom.current=true;
    setAtBottom(true);
    setSending({text:normalized,hasImage:!!file});
    try {
      if(!file&&offlineEnabled(user.id)&&(!navigator.onLine||queued.some(item=>!item.failure))){
        await enqueueText(user.id,id,draft.clientId,draft.text);
        pending.current=null;setText("");setSending(null);lastTyped.current=0;return;
      }
      if (file && !draft.imageId) draft.imageId = (await uploadImage(file)).id;
      // Online sends must not wait for the offline worker. If the outcome is
      // uncertain, enqueue the SAME client UUID so retries stay idempotent.
      const sent = await api<Message>("/conversations/" + id + "/messages", "POST", {
        clientId: draft.clientId,
        text: draft.text,
        ...(draft.imageId ? { imageId: draft.imageId } : {}),
      },file?undefined:{signal:AbortSignal.timeout(15000)});
      // Use the authoritative POST response immediately instead of waiting on a second GET.
      await qc.cancelQueries({queryKey:["messages",id], exact:true});
      qc.setQueryData<InfiniteData<MessagePage>>(["messages",id], old => {
        if (!old || !sent?.id || old.pages.some(page=>page.items.some(m=>m.id===sent.id))) return old;
        return {...old,pages:old.pages.map((page,i)=>i===0?{...page,items:[sent,...page.items]}:page)};
      });
      pending.current = null;
      setSending(null);
      pinnedBottom.current=true;
      setAtBottom(true);
      setText("");
      setFile(null);
      lastTyped.current = 0;
      if (inputRef.current) inputRef.current.value = "";
      // Release the composer as soon as the POST has succeeded; background
      // reconciliation must not block the next message.
      void Promise.all([
        qc.invalidateQueries({ queryKey: ["messages", id] }),
        qc.invalidateQueries({ queryKey: ["conversations"] }),
      ]).catch(()=>{});
    } catch (e) {
      const uncertain=isTransientApiError(e)||(e instanceof DOMException&&["AbortError","TimeoutError"].includes(e.name));
      if(!file&&offlineEnabled(user.id)&&uncertain){
        try{
          await enqueueText(user.id,id,draft.clientId,draft.text);
          pending.current=null;setText("");lastTyped.current=0;
        }catch(storageError){setError(err(storageError));}
      }else setError(err(e));
    } finally {
      setSending(null);
      setBusy(false);
    }
  }
  return (
    <div className="cl-messages">
      <div className="cl6-activity">
        <span className="cl-chat-activity-status" role="status"><i className={activity.data?.active?"live":""}/>
          {activity.isSuccess
            ? activity.data.typing
              ? "Typing…"
              : activity.data.active
                ? "Active in this chat"
                : "Activity private or inactive"
            : "Activity unavailable"}
        </span>
        <label className="cl-chat-activity-toggle" title="Opt in to sharing your activity and typing status">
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
          <span>Share activity</span>
        </label>
      </div>
      <div className="cl-chat-scroll-wrap"><div ref={threadRef} className="cl-thread" aria-live="polite" onScroll={e=>{
        const el=e.currentTarget;
        pinnedBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<80;setAtBottom(pinnedBottom.current);
      }}>
        <div ref={threadContent} className="cl-thread-content">
          {activityError&&<p className="error" role="alert">{activityError}</p>}
          {q.hasNextPage&&<button className="cl-older-messages" disabled={q.isFetchingNextPage} onClick={()=>void q.fetchNextPage()}>Older messages</button>}
          {q.isPending&&<p>Loading…</p>}
          {q.isSuccess&&!ordered.length&&<div className="cl-chat-start"><ShieldCheck size={28}/><strong>Start a conversation</strong><span>Activity and read receipts are shared only when you choose.</span></div>}
          {q.isError&&q.data&&isTransientApiError(q.error)&&<p role="status" className="small">Connection interrupted. Showing loaded messages.</p>}
          {q.isError&&(!q.data||!isTransientApiError(q.error))?<p className="error" role="alert">{err(q.error)}</p>:ordered.map((m,i)=>{const date=new Date(m.createdAt);const day=date.toDateString();const previous=i?new Date(ordered[i-1].createdAt).toDateString():"";return <WindowedItem key={m.id} chat root={threadRef} enabled={windowing&&ordered.length>80}>{day!==previous&&<div className="cl-chat-day">{day===new Date().toDateString()?"Today":date.toLocaleDateString([],{day:"numeric",month:"short",year:"numeric"})}</div>}<Bubble m={m} user={user} id={id}/></WindowedItem>;})}
          {queued.map(item=><div key={item.clientId} className="cl-bubble cl6-bubble mine" role="status"><p><LinkedText text={item.text}/></p><div className="cl-msg-meta"><small>{item.failure?"Not sent: "+item.failure:"Queued · waiting to send"}</small></div>
            {item.failure&&<button className="link" onClick={()=>void updateOutbox(user.id,{...item,failure:undefined,nextAt:0,attempts:0}).catch(e=>setError(err(e)))}>Retry</button>}
            <button className="link" onClick={()=>{if(confirm("Remove the queued copy? If already submitted, it may still be delivered."))void removeOutbox(user.id,item.clientId).catch(e=>setError(err(e)));}}>Remove queued copy</button></div>)}
          {sending&&<div className="cl-bubble cl6-bubble mine" role="status">{sending.hasImage&&<p className="small">Sending image…</p>}{sending.text&&<p><LinkedText text={sending.text}/></p>}<div className="cl-msg-meta"><small>Sending…</small></div></div>}
        </div>
      </div>{!atBottom&&<button type="button" className="cl-chat-jump" title="Jump to latest message" aria-label="Jump to latest message" onClick={()=>{const el=threadRef.current;if(el){pinnedBottom.current=true;el.scrollTop=el.scrollHeight;setAtBottom(true);}}}><ArrowDown size={19}/></button>}</div>
      <div className="cl-chat-bottom">
      <div className="cl-chat-receipt-row"><span><ShieldCheck size={13}/> Read receipts are opt-in</span><button
        className="follow cl6-read"
        disabled={!canRead || q.isError}
        onClick={() => void markRead()}
      >
        <CheckCheck size={15}/> {canRead?"Share read receipt":"Read receipt"}
      </button></div>
      <form
        className="cl-chat-compose"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          className="field"
          ref={composerRef}
          rows={1}
          aria-label="Message"
          placeholder="Write a message"
          maxLength={2000}
          value={text}
          disabled={busy}
          onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing&&window.matchMedia("(pointer:fine)").matches){e.preventDefault();void send();}}}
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
          <div className="actionrow cl-chat-file">
            <Image size={18}/><span className="small">{file.name}</span>
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => {
                setFile(null);
                if (inputRef.current) inputRef.current.value = "";
              }}
            >
              <X size={16}/><span className="cl-sr">Remove attachment</span>
            </button>
          </div>
        )}
        <button
          className="primary"
          disabled={busy || (q.isError&&(!isTransientApiError(q.error)||!offlineEnabled(user.id)||!!file)) || (!text.trim() && !file)}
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
