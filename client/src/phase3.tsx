import {ChatPushMute} from "./push";
import {AvatarPhoto} from "./phase5";
import { useEffect, useState } from "react";
import { DirectThread } from "./direct-thread";
import {useCachedFirstPage} from "./offline-ui";
import { ArrowLeft, Phone, Video, Bell, Heart, MessageCircle, UserPlus, AtSign, Check, CheckCheck, ChevronRight, Search, Plus } from "lucide-react";
import {
  useQuery,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useParams, useNavigate } from "react-router-dom";
import { io } from "socket.io-client";
import { api, isTransientApiError, currentToken, setToken, type User, type Page } from "./api";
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
      void client.invalidateQueries({ queryKey: ["pushUnread"] });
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
    // Coalesce bursts of generic refresh events; call-specific events stay immediate.
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    socket.on("refresh", () => {
      if (refreshTimer !== undefined) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        const keys = new Set(["conversations", "pushUnread", "messages", "notifications", "calls", "groups", "groupMessages"]);
        void client.invalidateQueries({ predicate: q => keys.has(String(q.queryKey[0])) });
      }, 120);
    });
    return () => {
      if (refreshTimer !== undefined) clearTimeout(refreshTimer);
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
  const mail=useQuery({queryKey:["recoveryAvailability"],queryFn:()=>api<{enabled:boolean}>("/auth/recovery/config")});
  const [confirmPassword,setConfirmPassword]=useState("");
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
      {mode==="forgot"&&mail.data?.enabled===false&&<p role="status" className="small">Password recovery email is not configured by the administrator yet. Google users can still sign in through Google.</p>}
      <form
        className="formstack"
        onSubmit={async (e) => {
          e.preventDefault();
          const data = Object.fromEntries(new FormData(e.currentTarget));
          if(mode==="reset"&&data.password!==confirmPassword){setError("Passwords do not match.");return;}
          setBusy(true);
          setError("");
          try {
            const fresh=await api<{csrf:string}>("/auth/session");setToken(fresh.csrf);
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
        {mode==="reset"&&<label>Confirm new password<input className="field" type="password" minLength={12} maxLength={72} required autoComplete="new-password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)}/></label>}
        <button className="primary" disabled={busy || !!message || (mode==="forgot"&&!mail.data?.enabled)}>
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
type Conversation={id:string;other:User;updatedAt:string;unread?:number;latest?:{text:string;hasImage:boolean;mine:boolean;createdAt:string}|null};
function ChatAvatar({user}:{user?:User}){
 return <span className="cl-chat-avatar" aria-hidden="true">{user?.displayName.trim().charAt(0).toUpperCase()||"?"}{user&&<AvatarPhoto user={user}/>}</span>;
}
function chatDate(value:string){
 const d=new Date(value);return d.toDateString()===new Date().toDateString()?d.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}):d.toLocaleDateString([],{month:"short",day:"numeric"});
}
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
export function Messages({user,connected}:{user:User;connected:boolean}){
 const {id}=useParams();
 const [search,setSearch]=useState("");
 useCachedFirstPage<Page<Conversation>>(user.id,["conversations"],"/conversations");
 const list=useInfiniteQuery({
  queryKey:["conversations"],initialPageParam:"",networkMode:"always",
  queryFn:({pageParam})=>api<Page<Conversation>>("/conversations"+(pageParam?"?before="+encodeURIComponent(pageParam):"")),
  getNextPageParam:p=>p.nextCursor??undefined,refetchInterval:connected?false:15000
 });
 const all=list.isError&&!isTransientApiError(list.error)?[]:list.data?.pages.flatMap(p=>p.items)??[];
 const selected=all.find(c=>c.id===id);
 const detail=useQuery({queryKey:["conversationDetail",id],queryFn:()=>api<Conversation>("/conversations/"+id),enabled:!!id&&!selected,retry:false,networkMode:"always"});
 const peer=selected?.other??detail.data?.other;
 const needle=search.trim().toLowerCase();
 const filtered=all.filter(c=>!needle||[c.other.displayName,c.other.username].some(v=>v.toLowerCase().includes(needle))).sort((a,b)=>new Date(b.updatedAt).getTime()-new Date(a.updatedAt).getTime());
 return <section className={"card contentcard cl-chat-shell cl-chat-modern"+(id?" cl-chat-selected":"")}>
  <div className="cl-chat">
   <aside className="cl-conversations" aria-label="Conversations">
    <div className="cl-inbox-head"><div><h2 className="cl-chat-title">Messages</h2><span className="cl-inbox-connection"><i className={connected?"live":""}/>{connected?"Live updates connected":"Polling for messages"}</span></div><Link className="cl-new-chat" to="/explore" aria-label="Find people" title="Find people"><Plus size={21}/></Link></div>
    <label className="cl-inbox-search"><Search size={17}/><input aria-label="Search conversations" placeholder="Search conversations" value={search} onChange={e=>setSearch(e.target.value)}/></label>
    <div className="cl-inbox-list">
     {filtered.map(c=><Link key={c.id} className={"cl-conversation "+(c.id===id?"selected":"")} to={"/messages/"+c.id} aria-current={c.id===id?"page":undefined}>
      <ChatAvatar user={c.other}/>
      <span className="cl-inbox-person"><span className="cl-inbox-row"><strong>{c.other.displayName}</strong>{c.latest&&<time>{chatDate(c.latest.createdAt)}</time>}</span><span className="cl-inbox-row"><span className="cl-inbox-preview">{c.latest?(c.latest.mine?"You: ":"")+(c.latest.text||(c.latest.hasImage?"Photo":"Message")):"@"+c.other.username}</span>{!!c.unread&&<span className="cl-inbox-unread" aria-label={c.unread+" messages not yet acknowledged"} title="Messages not yet acknowledged">{c.unread>99?"99+":c.unread}</span>}</span></span>
     </Link>)}
     {list.isPending&&<p className="cl-inbox-note">Loading conversations…</p>}
     {list.error&&<p className="error" role="alert">{err(list.error)}</p>}
     {list.isSuccess&&!filtered.length&&<p className="cl-inbox-note">{needle?"No matching loaded conversations.":"No conversations yet. Find people to start chatting."}</p>}
     {list.hasNextPage&&<button className="cl-inbox-more" disabled={list.isFetchingNextPage} onClick={()=>void list.fetchNextPage()}>More conversations</button>}
    </div>
   </aside>
   {id?<div className="cl-chat-pane">
    <header className="cl-chat-top">
     <Link className="cl-chat-back" to="/messages" aria-label="Back to conversations"><ArrowLeft size={21}/></Link>
     <ChatAvatar user={peer}/>
     <div className="cl-chat-peer"><strong>{peer?<Link to={"/profile/"+peer.id}>{peer.displayName}</Link>:"Conversation"}</strong><span className="small">{peer?"@"+peer.username:detail.isError?"Conversation unavailable":"Loading contact…"}</span></div>
     <div className="cl-chat-header-actions">
      <ChatPushMute key={id} userId={user.id} kind="message" id={id}/>
      <Link className="cl-chat-call" aria-label="Start audio call" to={"/calls?conversation="+encodeURIComponent(id)+"&kind=audio"}><Phone size={20}/></Link>
      <Link className="cl-chat-call" aria-label="Start video call" to={"/calls?conversation="+encodeURIComponent(id)+"&kind=video"}><Video size={20}/></Link>
     </div>
    </header>
    <DirectThread key={id} id={id} user={user} connected={connected}/>
   </div>:<div className="cl-chat-welcome"><span><MessageCircle size={35}/></span><h3>Your conversations</h3><p>Select a chat to continue or find someone new.</p><Link className="follow" to="/explore">Find people</Link></div>}
  </div>
 </section>;
}
type Notification = {
  id: string;
  actor: { id: string; displayName: string };
  kind: "like" | "comment" | "follow" | "mention";
  read: boolean;
  createdAt: string;
  postId?: string;
};
export function useNotificationFeed(){
  return useInfiniteQuery({queryKey:["notifications"],initialPageParam:"",queryFn:({pageParam})=>api<Page<Notification>>("/notifications"+(pageParam?"?before="+encodeURIComponent(pageParam):"")),getNextPageParam:p=>p.nextCursor??undefined,refetchInterval:15000});
}
export function Notifications(){
  const qc=useQueryClient(),q=useNotificationFeed();
  const [error,setError]=useState(""),[busy,setBusy]=useState(false),[filter,setFilter]=useState<"all"|"unread">("all");
  const items=q.data?.pages.flatMap(p=>p.items)??[];
  const shown=items.filter(n=>filter==="all"||!n.read),unread=items.filter(n=>!n.read).length;
  async function mark(id?:string){
    setBusy(true);setError("");
    try{await api(id?"/notifications/"+id+"/read":"/notifications/read-all","PATCH");await qc.invalidateQueries({queryKey:["notifications"]});}
    catch(e){setError(err(e));}finally{setBusy(false);}
  }
  const icons={like:Heart,comment:MessageCircle,follow:UserPlus,mention:AtSign};
  const phrases={like:"liked your post",comment:"commented on your post",follow:"followed or requested to follow you",mention:"mentioned you"};
  return <section className="card contentcard cl-activity-hub">
    <div className="cl-activity-heading"><div><span className="eyebrow">YOUR ACTIVITY</span><h2><Bell size={23}/> Notifications</h2><p className="small">{unread?unread+" unread in loaded activity":"You're up to date in loaded activity"}</p></div><button className="follow cl-pill" disabled={busy||!unread&&!q.hasNextPage} onClick={()=>void mark()}><CheckCheck size={17}/> Mark all read</button></div>
    <div className="cl-segment"><button aria-pressed={filter==="all"} onClick={()=>setFilter("all")}>All activity</button><button aria-pressed={filter==="unread"} onClick={()=>setFilter("unread")}>Unread{unread?" ("+unread+")":""}</button></div>
    {q.isPending&&<p>Loading activity…</p>}{q.error&&<p className="error">{err(q.error)}</p>}{error&&<p role="alert" className="error">{error}</p>}
    <div className="cl-activity-list">{shown.map(n=>{const Icon=icons[n.kind];return <article key={n.id} className={"cl-activity-row"+(!n.read?" unread":"")}><Link to={"/profile/"+n.actor.id} className="cl-activity-avatar" aria-label={"Profile of "+n.actor.displayName}><span className="cl-chat-avatar">{n.actor.displayName.charAt(0).toUpperCase()}</span><span className={"cl-activity-type "+n.kind}><Icon size={13}/></span></Link><div className="cl-activity-text"><p><Link to={"/profile/"+n.actor.id}>{n.actor.displayName}</Link> {phrases[n.kind]}</p><small>{new Date(n.createdAt).toLocaleString()}</small>{n.postId&&<Link className="cl-activity-post" to={"/posts/"+n.postId}>View post <ChevronRight size={14}/></Link>}</div>{!n.read?<button className="cl-activity-read" disabled={busy} onClick={()=>void mark(n.id)} aria-label="Mark read" title="Mark as read"><span className="cl-unread-dot"/><Check size={18}/></button>:<span className="cl-read-icon" title="Read"><CheckCheck size={17}/></span>}</article>})}</div>
    {!shown.length&&!q.isPending&&!q.error&&<div className="cl-hub-empty"><Bell size={32}/><strong>{filter==="unread"?"You're all caught up":"No notifications yet"}</strong><p className="small">{filter==="unread"?"No unread notifications in loaded activity.":"Likes, comments and follow activity will appear here."}</p></div>}
    {q.hasNextPage&&<button className="follow cl-pill" disabled={q.isFetchingNextPage} onClick={()=>void q.fetchNextPage()}>Load more activity</button>}
  </section>;
}
