import React, {
  useEffect,
  useState,
  lazy,
  Suspense,
  type FormEvent,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  NavLink,
  Routes,
  Route,
  Link,
  useNavigate,
  useParams,
  useLocation,
  Navigate,
} from "react-router-dom";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Home,
  Compass,
  Bookmark,
  UserRound,
  Settings,
  Link2,
  Plus,
  Sun,
  Moon,
  Heart,
  MessageCircle,
  LogOut,
  Users,
  Search,
  Shield,
  Trash2,
  Pencil,
} from "lucide-react";
import {
  Messages,
  Notifications,
  Recovery,
  StartMessage,
  VerifyEmail,
  useRealtime,
  useNotificationFeed,
} from "./phase3";
import { Stories, Groups } from "./phase4";
import {
  AvatarPhoto,
  ProfileCover,
  ProfilePhotos,
  ReportButton,
  Moderation,
} from "./phase5";
import { VideoPlayer, SharePost, ReelComposer } from "./phase7";
import { MediaGallery, LinkedText } from "./media-ui";
import { Film, Phone, ImagePlus, Play, ChevronRight } from "lucide-react";
import { CallsPage, IncomingCallBanner, ResumeCallBanner } from "./calls";
const AdminDashboard = lazy(() => import("./admin").then(m => ({ default: m.AdminDashboard })));
import {ThemePicker,readTheme,type Theme} from "./themes";
const ReelsPage = lazy(() => import("./reels").then(m => ({ default: m.ReelsPage })));
import {PushSettings,usePushRefresh} from "./push";
import { InterestSettings } from "./phase9";
import { Bell, Mail } from "lucide-react";
import {
  api,
  setToken,
  retryRead,
  isTransientApiError,
  uploadImage,
  type User,
  type Post,
  type Comment,
  type Page,
  type Session,
} from "./api";
import {offlineOwner,setOfflineOwner,purgeOffline} from "./offline-store";
import {OfflineSettings,OfflineIndicator,useCachedFirstPage,useOfflineSync} from "./offline-ui";
import {WindowedItem,WindowingSettings,useWindowing} from "./windowed-item";
import "./styles.css";
const qc = new QueryClient({
  defaultOptions: { queries: { retry: retryRead, retryDelay: attempt => Math.min(500 * 2 ** attempt, 4000), staleTime: 15_000, gcTime: 5 * 60_000 } },
});
const errorText = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong.";
function Avatar({ user, big = false }: { user: User; big?: boolean }) {
  return (
    <span
      className={"avatar cl5-avatar" + (big ? " big" : "")}
      aria-hidden="true"
    >
      {user.displayName
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((x) => x[0]?.toUpperCase())
        .join("")}
      <AvatarPhoto user={user} />
    </span>
  );
}
function Brand() {
  return (
    <div className="brand">
      <span className="logo">
        <Link2 />
      </span>
      <span className="brandname">ConnectLoop.</span>
    </div>
  );
}
function ErrorLine({ error }: { error: unknown }) {
  return Boolean(error) ? (
    <p className="error" role="alert">
      {errorText(error)}
    </p>
  ) : null;
}
function Busy({ children = "Loading…" }: { children?: ReactNode }) {
  return (
    <div className="card empty" role="status">
      {children}
    </div>
  );
}
const googleErrors:Record<string,string>={existing:"This email already has an account. Sign in with your password, then connect Google in Settings.",invalid:"Google sign-in expired or was invalid. Please try again.",canceled:"Google sign-in was canceled.",provider:"Google sign-in is temporarily unavailable.",unverified:"Use a verified Gmail or Google Workspace account, or sign up with email.",unavailable:"Account unavailable.",link:"Could not connect Google. Use the Google account matching your registered email.",linked:"Google account connected."};
function useGoogleResult(){
 const [notice,setNotice]=useState(()=>{const code=new URLSearchParams(location.hash.slice(1)).get("google");return code?googleErrors[code]??"Google sign-in could not be completed.":"";});
 useEffect(()=>{if(location.hash.startsWith("#google="))history.replaceState(null,"",location.pathname+location.search);},[]);
 return [notice,setNotice] as const;
}
function GoogleMark(){return <span className="cl-google-mark" aria-hidden="true">G</span>;}
function GoogleConnection({user}:{user:User}){
 const q=useQuery({queryKey:["googleConfig",user.id],queryFn:()=>api<{enabled:boolean;linked:boolean}>("/auth/google/config")});
 const [notice,setNotice]=useGoogleResult(),[busy,setBusy]=useState(false);
 return <section className="card contentcard"><h2>Connected sign-in</h2>{q.isPending?<p>Checking Google connection…</p>:q.error?<p className="error">Could not check Google connection.</p>:q.data?.linked?<p role="status">Google account connected.</p>:q.data?.enabled?<form className="formstack" onSubmit={async e=>{e.preventDefault();const password=String(new FormData(e.currentTarget).get("password")??"");setBusy(true);setNotice("");try{const result=await api<{url:string}>("/auth/google/link","POST",{password});window.location.assign(result.url);}catch(e){setNotice(errorText(e));setBusy(false);}}}><p className="small">Connect the Google account matching your registered email. Confirm your ConnectLoop password first.</p><label>Current password<input className="field" name="password" type="password" required autoComplete="current-password" maxLength={72}/></label><button className="cl-google-button" disabled={busy}><GoogleMark/> Connect Google</button></form>:<p className="small">Google sign-in is not configured yet.</p>}{notice&&<p role="status">{notice}</p>}</section>;
}
function Auth({ onAuth }: { onAuth: (s: Session) => void }) {
  const [register, setRegister] = useState(false),
    [recover, setRecover] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(null);
  const [googleNotice,setGoogleNotice]=useGoogleResult();
  const [showPassword,setShowPassword]=useState(false);
  const google=useQuery({queryKey:["publicGoogleConfig"],queryFn:()=>api<{enabled:boolean}>("/auth/google/config")});
  async function googleSignIn(){setBusy(true);setGoogleNotice("");setError(null);try{const fresh=await api<Session>("/auth/session");if(fresh.user){onAuth(fresh);return;}setToken(fresh.csrf);const result=await api<{url:string}>("/auth/google/start","POST");window.location.assign(result.url);}catch(e){setError(e);setBusy(false);}}
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError(null);
    try {
      // Refresh the token from the current browser session, not a stale tab.
      const fresh = await api<Session>("/auth/session");
      if (fresh.user) { onAuth(fresh); return; }
      const confirmed = await api<Session>("/auth/session");
      if (confirmed.user) { onAuth(confirmed); return; }
      if (!fresh.csrf || fresh.csrf !== confirmed.csrf) {
        throw new Error("Session cookie could not be retained. Check that cookies are allowed and the server HTTPS proxy is configured correctly.");
      }
      setToken(confirmed.csrf);
      onAuth(
        await api<Session>(
          "/auth/" + (register ? "register" : "login"),
          "POST",
          data,
        ),
      );
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  if (recover)
    return (
      <main className="authwrap">
        <Recovery onDone={() => setRecover(false)} />
      </main>
    );
  return (
    <main className="authwrap">
      <section className="card authcard">
        <Brand />
        <p className="small">A little closer, every day.</p>
        <h1>{register ? "Create your account" : "Welcome back"}</h1>
        <p className="small">Connect, share and belong.</p>
        <form onSubmit={submit}>
          {register && (
            <>
              <label>
                Display name
                <input
                  className="field"
                  name="displayName"
                  required
                  maxLength={60}
                  autoComplete="name"
                />
              </label>
              <label>
                Username
                <input
                  className="field"
                  name="username"
                  required
                  pattern="[a-zA-Z0-9_]{3,24}"
                  autoComplete="username"
                />
              </label>
            </>
          )}
          <label>
            Email
            <input
              className="field"
              name="email"
              type="email"
              autoComplete="email"
              required
            />
          </label>
          <label>
            Password
            <input
              className="field"
              name="password"
              type={showPassword?"text":"password"}
              autoComplete={register ? "new-password" : "current-password"}
              minLength={register ? 12 : 1}
              maxLength={72}
              required
            />
          </label>
          <label className="cl-auth-show"><input type="checkbox" checked={showPassword} onChange={e=>setShowPassword(e.target.checked)}/> Show password</label>
          {register && (
            <small className="small">Use at least 12 characters.</small>
          )}
          <ErrorLine error={error} />
          <button className="primary" disabled={busy}>
            {busy ? "Please wait…" : register ? "Create account" : "Sign in"}
          </button>
        </form>
        {googleNotice&&<p role="status" className="small">{googleNotice}</p>}
        {google.data?.enabled&&<><div className="cl-auth-or"><span>OR</span></div><button type="button" className="cl-google-button" disabled={busy} onClick={()=>void googleSignIn()}><GoogleMark/>{register?"Sign up with Google":"Continue with Google"}</button></>}
        {!register && (
          <button className="link" onClick={() => setRecover(true)}>
            Forgot password?
          </button>
        )}
        <p>
          {register ? "Already a member?" : "New to ConnectLoop?"}{" "}
          <button
            className="link"
            onClick={() => {
              setRegister(!register);
              setError(null);
            }}
          >
            {register ? "Sign in" : "Create account"}
          </button>
        </p>
      </section>
    </main>
  );
}
function useAction() {
  const client = useQueryClient(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(null);
  return {
    busy,
    error,
    run: async (fn: () => Promise<unknown>, keys?: readonly (readonly unknown[])[]) => {
      setBusy(true);
      setError(null);
      try {
        await fn();
        if(keys)await Promise.all(keys.map(queryKey=>client.invalidateQueries({queryKey})));
        else await client.invalidateQueries();
        return true;
      } catch (e) {
        setError(e);
        return false;
      } finally {
        setBusy(false);
      }
    },
  };
}
function Composer({ onPublished }: { onPublished: (post: Post) => void }) {
  const [published, setPublished] = useState<Post | null>(null);
  const [text, setText] = useState(""),
    [visibility, setVisibility] = useState<Post["visibility"]>("public"),
    [files, setFiles] = useState<File[]>([]),
    [uploaded, setUploaded] = useState<string[]>([]),
    action = useAction();
  return (
    <form
      id="composer"
      className="card composer formstack"
      onSubmit={async (e) => {
        e.preventDefault();
        setPublished(null);
        if (
          await action.run(async () => {
            const ids = [...uploaded];
            for (const f of files.slice(ids.length)) {
              ids.push((await uploadImage(f)).id);
              setUploaded([...ids]);
            }
            const post = await api<Post>("/posts", "POST", { text, visibility, mediaIds: ids });
            if (!post?.id) throw new Error("The server did not confirm the new post. Check your profile before retrying.");
            setPublished(post);
            onPublished(post);
          })
        ) {
          setText("");
          setFiles([]);
          setUploaded([]);
          const input = document.getElementById(
            "cl-images",
          ) as HTMLInputElement | null;
          if (input) input.value = "";
        }
      }}
    >
      <label>
        Share something with your circle
        <textarea
          className="field composearea"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="What's on your mind?"
          maxLength={2000}
        />
      </label>
      <label className="cl-compose-attachment">
        <ImagePlus size={22}/><span><strong>Add photos</strong><small>Up to 4 images · 8 MB each</small></span><span className="cl-pill follow">Choose images</span>
        <input
          id="cl-images"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          disabled={action.busy}
          onChange={(e) => {
            const chosen = Array.from(e.target.files ?? []);
            if (
              chosen.length > 4 ||
              chosen.some((f) => f.size > 8 * 1024 * 1024)
            ) {
              e.target.value = "";
              setFiles([]);
              setUploaded([]);
              alert("Choose up to four images, each no larger than 8 MB.");
              return;
            }
            setFiles(chosen);
            setUploaded([]);
          }}
        />
      </label>
      {files.length > 0 && (
        <p className="small">
          {files.length} selected · {uploaded.length} uploaded
        </p>
      )}
      <div className="composeactions">
        <label className="small">
          Visibility{" "}
          <select
            className="field"
            value={visibility}
            onChange={(e) =>
              setVisibility(e.target.value as Post["visibility"])
            }
          >
            <option value="public">Public</option>
            <option value="followers">Followers</option>
            <option value="only-me">Only me</option>
          </select>
        </label>
        <button
          className="primary"
          disabled={action.busy || (!text.trim() && !files.length)}
        >
          <Plus size={17} /> {action.busy?"Publishing…":"Publish post"}
        </button>
      </div>
      <ErrorLine error={action.error} />
      {published && <p role="status" className="small">Post published. <Link className="link" to={"/posts/" + published.id}>View post</Link></p>}
    </form>
  );
}
function PostCard({ post, user }: { post: Post; user: User }) {
  const action = useAction(),
    [open, setOpen] = useState(false),
    [comment, setComment] = useState(""),
    [editing, setEditing] = useState(false),
    [draft, setDraft] = useState(post.text),
    [visibility, setVisibility] = useState(post.visibility),
    [optimisticLike,setOptimisticLike]=useState<boolean|null>(null),
    [optimisticSave,setOptimisticSave]=useState<boolean|null>(null),
    [pendingComment,setPendingComment]=useState("");
  const liked=optimisticLike??post.liked, saved=optimisticSave??post.saved;
  const likes=Math.max(0,post.likes+(liked===post.liked?0:liked?1:-1));
  const postKeys=[["feed"],["post",post.id]] as const;
  const comments = useInfiniteQuery({
    queryKey: ["comments", post.id],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<Page<Comment>>(
        `/posts/${post.id}/comments${pageParam ? "?before=" + encodeURIComponent(pageParam) : ""}`,
      ),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    enabled: open,
  });
  return (
    <article className="card post">
      <header className="posthead">
        <Avatar user={post.author} />
        <div className="who">
          <Link className="link" to={"/profile/" + post.author.id}>
            {post.author.displayName}
          </Link>
          <span className="small"> @{post.author.username}</span>
          <div className="meta">
            {new Date(post.createdAt).toLocaleString()} · {post.visibility}
          </div>
        </div>
        {post.author.id === user.id && (
          <>
            <button
              className="iconbtn"
              aria-label="Edit post"
              onClick={() => {
                setDraft(post.text);
                setVisibility(post.visibility);
                setEditing(!editing);
              }}
            >
              <Pencil size={16} />
            </button>
            <button
              className="iconbtn"
              disabled={action.busy}
              aria-label="Delete post"
              onClick={() => {
                if (confirm("Delete this post?"))
                  void action.run(() => api(`/posts/${post.id}`, "DELETE"));
              }}
            >
              <Trash2 size={16} />
            </button>
          </>
        )}
      </header>
      <div className="posttext">
        {editing ? (
          <form
            className="formstack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await action.run(() =>
                  api(`/posts/${post.id}`, "PATCH", {
                    text: draft,
                    visibility,
                  }),
                )
              )
                setEditing(false);
            }}
          >
            <textarea
              aria-label="Edit post text"
              className="field"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={2000}
            />
            <select
              aria-label="Post visibility"
              className="field"
              value={visibility}
              onChange={(e) =>
                setVisibility(e.target.value as Post["visibility"])
              }
            >
              <option value="public">Public</option>
              <option value="followers">Followers</option>
              <option value="only-me">Only me</option>
            </select>
            <div className="actionrow">
              <button className="primary" disabled={action.busy}>
                Save changes
              </button>
              <button type="button" onClick={() => setEditing(false)}>
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <p><LinkedText text={post.text}/></p>
        )}
        {!!post.hashtags?.length && (
          <div className="cl-tags">
            {post.hashtags.map((tag) => (
              <Link key={tag} to={"/discover/tag/" + tag}>
                #{tag}
              </Link>
            ))}
          </div>
        )}
        <ErrorLine error={action.error} />
      </div>
      {!!post.mediaIds?.length && (
        <div className="cl-media"><MediaGallery items={post.mediaIds.map((id,i)=>({src:`/api/v1/posts/${post.id}/media/${id}`,alt:`Post image ${i+1}`}))}/></div>
      )}
      {post.hasVideo && <VideoPlayer post={post} />}
      <div className="stats">
        <span>{likes} likes</span>
        <span>{post.comments+(pendingComment?1:0)} comments</span>
      </div>
      <div className="actions">
        <button
          className={liked ? "selected" : ""}
          aria-pressed={liked}
          disabled={action.busy}
          onClick={async()=>{
            if(action.busy)return;
            setOptimisticLike(!liked);
            try{await action.run(()=>api(`/posts/${post.id}/likes`,liked?"DELETE":"PUT"),postKeys);}
            finally{setOptimisticLike(null);}
          }}
        >
          <Heart size={19} fill={liked ? "currentColor" : "none"} /> Like
        </button>
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          <MessageCircle size={19} /> Comment
        </button>
        <button
          className={saved ? "saved" : ""}
          aria-pressed={saved}
          disabled={action.busy}
          onClick={async()=>{
            if(action.busy)return;
            setOptimisticSave(!saved);
            try{await action.run(()=>api(`/posts/${post.id}/bookmarks`,saved?"DELETE":"PUT"),postKeys);}
            finally{setOptimisticSave(null);}
          }}
        >
          <Bookmark size={19} fill={saved ? "currentColor" : "none"} />{" "}
          Save
        </button>
      </div>
      <div className="cl-postlinks"><Link className="link" to={"/posts/"+post.id}>View post</Link><SharePost id={post.id}/></div>
      {post.author.id !== user.id && (
        <ReportButton targetType="post" targetId={post.id} />
      )}{" "}
      {open && (
        <section className="commentbox" aria-label="Comments">
          {comments.isPending && <p>Loading comments…</p>}
          <ErrorLine error={comments.error} />
          {comments.data?.pages
            .flatMap((p) => p.items)
            .map((c) => (
              <div key={c.id} className="notice">
                <Avatar user={c.author} />
                <div style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
                  <strong>{c.author.displayName}</strong>
                  <p>{c.text}</p>
                </div>
                {(c.author.id === user.id || post.author.id === user.id) && (
                  <button
                    aria-label="Delete comment"
                    disabled={action.busy}
                    onClick={() => {
                      if (confirm("Delete this comment?"))
                        void action.run(() =>
                          api(`/comments/${c.id}`, "DELETE"),
                        );
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            ))}
          {pendingComment&&<div className="notice" role="status"><Avatar user={user}/><div><strong>{user.displayName}</strong><p>{pendingComment}</p><small>Sending…</small></div></div>}
          {comments.hasNextPage && (
            <button
              className="link"
              disabled={comments.isFetchingNextPage}
              onClick={() => comments.fetchNextPage()}
            >
              Older comments
            </button>
          )}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if(action.busy||!comment.trim())return;
              const value=comment.trim();setPendingComment(value);
              try{
                if(await action.run(()=>api(`/posts/${post.id}/comments`,"POST",{text:value}),[...postKeys,["comments",post.id]]))setComment("");
              }finally{setPendingComment("");}
            }}
          >
            <input
              className="field"
              aria-label="Write a comment"
              placeholder="Write a comment…"
              value={comment}
              disabled={action.busy}
              maxLength={500}
              required
              onChange={(e) => setComment(e.target.value)}
            />
            <button
              className="primary"
              disabled={action.busy || !comment.trim()}
            >
              Send
            </button>
          </form>
        </section>
      )}
    </article>
  );
}
function Feed({
  user,
  mode = "discover",
  author,
  search,
  tag,
}: {
  user: User;
  mode?: string;
  author?: string;
  search?: string;
  tag?: string;
}) {
  const key=["feed",mode,author,search,tag] as const;
  const windowing=useWindowing();
  useCachedFirstPage<Page<Post>>(user.id,key,search||tag||author?"":"/feed?mode="+mode+"&cursor=");
  const feed = useInfiniteQuery({
    queryKey: key,
    networkMode:"always",
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      api<Page<Post>>(
        (search
          ? `/discover/posts?q=${encodeURIComponent(search)}&`
          : tag
            ? `/discover/posts?tag=${encodeURIComponent(tag)}&`
            : author
              ? `/users/${author}/posts?`
              : `/feed?mode=${mode}&`) +
          "cursor=" +
          encodeURIComponent(pageParam),
        "GET", undefined, { signal },
      ),
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  if (feed.isPending) return <Busy />;
  if (feed.isError && (!feed.data || !isTransientApiError(feed.error)))
    return (
      <div className="card contentcard">
        <ErrorLine error={feed.error} />
        <button className="link" onClick={() => feed.refetch()}>
          Try again
        </button>
      </div>
    );
  const posts = feed.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      {feed.isError && <p role="status" className="small">Connection interrupted. Showing previously loaded posts. <button className="link" onClick={() => void feed.refetch()}>Retry</button></p>}
      {posts.length ? (
        posts.map((p) => <WindowedItem key={p.id} enabled={windowing&&posts.length>40}><PostCard post={p} user={user}/></WindowedItem>)
      ) : (
        <Busy>
          Nothing to show yet.{" "}
          {mode === "following"
            ? "Follow people to fill your feed."
            : mode === "saved"
              ? "Save posts to revisit them."
              : mode === "interests"
                ? "Choose interests in Settings or try Discover."
                : "Be the first to share something."}
        </Busy>
      )}
      {feed.hasNextPage && (
        <button
          className="primary"
          disabled={feed.isFetchingNextPage}
          onClick={() => feed.fetchNextPage()}
        >
          {feed.isFetchingNextPage ? "Loading…" : "Load more"}
        </button>
      )}
    </>
  );
}
function People({
  query = "",
  compact = false,
}: {
  query?: string;
  compact?: boolean;
}) {
  const people = useInfiniteQuery({
    queryKey: ["people", query], initialPageParam:"",
    queryFn: ({pageParam}) => api<Page<User>>("/users?q="+encodeURIComponent(query)+(pageParam?"&after="+encodeURIComponent(pageParam):"")),
    getNextPageParam:p=>p.nextCursor??undefined,
  });
  const action = useAction();
  return (
    <>
      {people.isPending && <p className="small">Loading people…</p>}
      <ErrorLine error={people.error} />
      <ErrorLine error={action.error} />
      {people.data?.pages.flatMap(p=>p.items).slice(0, compact ? 4 : undefined).map((p) => (
        <div key={p.id} className="person">
          <Avatar user={p} />
          <div>
            <Link className="link" to={"/profile/" + p.id}>
              {p.displayName}
            </Link>
            <div className="small">@{p.username}</div>
          </div>
          <button
            className="follow"
            disabled={action.busy}
            onClick={() =>
              action.run(() =>
                api(
                  `/users/${p.id}/follow`,
                  p.followStatus === "none" ? "PUT" : "DELETE",
                ),
              )
            }
          >
            {p.followStatus === "accepted"
              ? "Following"
              : p.followStatus === "pending"
                ? "Requested"
                : "Follow"}
          </button>
        </div>
      ))}
      {!compact&&people.hasNextPage&&<button type="button" className="follow" disabled={people.isFetchingNextPage} onClick={()=>void people.fetchNextPage()}>View more people</button>}
      {people.data?.pages.every(p=>!p.items.length) && (
        <p className="small">No people found.</p>
      )}
    </>
  );
}
function Explore() {
  const [query, setQuery] = useState(""),
    [submitted, setSubmitted] = useState("");
  return (
    <section className="card contentcard">
      <h2>Discover people</h2>
      <form
        className="actionrow"
        style={{ marginBottom: 20 }}
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(query);
        }}
      >
        <input
          className="field"
          aria-label="Search users"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Name or username"
          maxLength={60}
        />
        <button className="primary">
          <Search size={17} /> Search
        </button>
      </form>
      <People query={submitted} />
    </section>
  );
}
function PostSearch({ user }: { user: User }) {
  const [q, setQ] = useState(""),
    [submitted, setSubmitted] = useState("");
  return (
    <>
      <section className="card contentcard">
        <h2>Search posts</h2>
        <form
          className="actionrow"
          onSubmit={(e) => {
            e.preventDefault();
            setSubmitted(q.trim());
          }}
        >
          <input
            className="field"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={80}
            required
            aria-label="Search post content"
          />
          <button className="primary">Search</button>
        </form>
      </section>
      {submitted && <Feed user={user} search={submitted} />}
    </>
  );
}
function SinglePost({ user }: { user: User }) {
  const { id } = useParams();
  const q = useQuery({
    queryKey: ["post", id],
    queryFn: () => api<Post>("/posts/" + id),
  });
  if (q.isPending) return <Busy />;
  if (q.error || !q.data)
    return <ErrorLine error={q.error ?? new Error("Post unavailable.")} />;
  return <PostCard post={q.data} user={user} />;
}
function TagPage({ user }: { user: User }) {
  const { tag } = useParams();
  return (
    <>
      <h2>#{tag}</h2>
      <Feed user={user} tag={tag} />
    </>
  );
}
function Profile({ user,theme,onTheme }: { user: User;theme:Theme;onTheme:(t:Theme)=>void }) {
  const { id } = useParams(),
    profile = useQuery({
      queryKey: ["profile", id],
      queryFn: () => api<User>("/users/" + id),
    }),
    action = useAction(),
    navigate = useNavigate();
  if (profile.isPending) return <Busy />;
  if (!profile.data)
    return (
      <div className="card contentcard">
        <ErrorLine error={profile.error} />
      </div>
    );
  const p = profile.data;
  return (
    <>
      <section className="card contentcard">
        <ProfileCover user={p} />
        <div className="profiletop">
          <Avatar user={p} big />
          {p.id === user.id ? (
            <Link className="follow" to="/settings">
              Edit profile
            </Link>
          ) : (
            <div className="actionrow">
              <button
                className="follow"
                disabled={action.busy}
                onClick={() =>
                  action.run(() =>
                    api(
                      `/users/${p.id}/follow`,
                      p.followStatus === "none" ? "PUT" : "DELETE",
                    ),
                  )
                }
              >
                {p.followStatus === "accepted"
                  ? "Following"
                  : p.followStatus === "pending"
                    ? "Requested"
                    : "Follow"}
              </button>
              <button
                className="follow"
                disabled={action.busy}
                onClick={async () => {
                  if (
                    confirm("Block this account?") &&
                    (await action.run(() => api(`/users/${p.id}/block`, "PUT")))
                  )
                    navigate("/");
                }}
              >
                Block
              </button>
              <StartMessage id={p.id} />
            </div>
          )}
        </div>
        <div className="profilebio">
          <h2>{p.displayName}</h2>
          <div className="small">
            @{p.username} · {p.privateAccount ? "Private" : "Public"} account
          </div>
          <p>{p.bio || "No bio yet."}</p>
          {p.id !== user.id && (
            <ReportButton targetType="user" targetId={p.id} />
          )}
          <div className="numbers">
            <span>
              <strong>{p.followers}</strong> Followers
            </span>
            <span>
              <strong>{p.following}</strong> Following
            </span>
          </div>
          <ErrorLine error={action.error} />
        </div>
      </section>
      {p.id===user.id&&<ThemePicker theme={theme} onChange={onTheme}/>}
      <Feed user={user} author={p.id} />
    </>
  );
}
function SettingsPage({
  user,
  onUser,
}: {
  user: User;
  onUser: (u: User) => void;
}) {
  const [displayName, setName] = useState(user.displayName),
    [bio, setBio] = useState(user.bio),
    [privateAccount, setPrivate] = useState(user.privateAccount),
    [notice, setNotice] = useState(""),
    action = useAction();
  const requests = useQuery({
    queryKey: ["requests"],
    queryFn: () => api<{ items: User[] }>("/follow-requests"),
  });
  const blocks = useQuery({
    queryKey: ["blocks"],
    queryFn: () => api<{ items: User[] }>("/blocks"),
  });
  return (
    <>
      <section className="card contentcard">
        <h2>Account & privacy</h2>
        <form
          className="formstack"
          onSubmit={async (e) => {
            e.preventDefault();
            setNotice("");
            if (
              await action.run(async () => {
                const result = await api<{ user: User }>(
                  "/auth/profile",
                  "PATCH",
                  { displayName, bio, privateAccount },
                );
                onUser(result.user);
              })
            )
              setNotice("Profile updated.");
          }}
        >
          <label>
            Display name
            <input
              className="field"
              value={displayName}
              maxLength={60}
              required
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            Bio
            <textarea
              className="field"
              value={bio}
              maxLength={300}
              onChange={(e) => setBio(e.target.value)}
            />
          </label>
          <label className="setting" style={{ display: "flex" }}>
            Private account
            <input
              type="checkbox"
              checked={privateAccount}
              onChange={(e) => setPrivate(e.target.checked)}
            />
          </label>
          <button className="primary" disabled={action.busy}>
            Save settings
          </button>
          <p role="status">{notice}</p>
          <ErrorLine error={action.error} />
        </form>
      </section>
      <section className="card contentcard">
        <h2>Follow requests</h2>
        <ErrorLine error={requests.error} />
        {requests.isPending && <p>Loading…</p>}
        {requests.data?.items.length === 0 && (
          <p className="small">No pending requests.</p>
        )}
        {requests.data?.items.map((p) => (
          <div key={p.id} className="notice">
            <Avatar user={p} />
            <strong>{p.displayName}</strong>
            <div className="actionrow">
              <button
                className="follow"
                disabled={action.busy}
                onClick={() =>
                  action.run(() =>
                    api(`/follow-requests/${p.id}`, "PATCH", { accept: true }),
                  )
                }
              >
                Accept
              </button>
              <button
                disabled={action.busy}
                onClick={() =>
                  action.run(() =>
                    api(`/follow-requests/${p.id}`, "PATCH", { accept: false }),
                  )
                }
              >
                Reject
              </button>
            </div>
          </div>
        ))}
      </section>
      <section className="card contentcard">
        <h2>Blocked accounts</h2>
        <ErrorLine error={blocks.error} />
        {blocks.isPending && <p>Loading…</p>}
        {blocks.data?.items.length === 0 && (
          <p className="small">No blocked accounts.</p>
        )}
        {blocks.data?.items.map((p) => (
          <div key={p.id} className="notice">
            <Avatar user={p} />
            <strong>{p.displayName}</strong>
            <button
              className="follow"
              disabled={action.busy}
              onClick={() =>
                action.run(() => api(`/users/${p.id}/block`, "DELETE"))
              }
            >
              Unblock
            </button>
          </div>
        ))}
      </section>
    </>
  );
}
function HomePage({ user }: { user: User }) {
  const [mode, setMode] = useState("discover");
  return (
    <>
      <Composer onPublished={() => setMode("discover")} />
      <div className="cl7-actions">
        <Link className="follow" to="/reels/new">
          <Film size={18}/> Create reel
        </Link>
        <Link className="follow cl-reel-watch" to="/reels">
          <Play size={18}/> Watch reels
        </Link>
      </div>
      <div className="feedtabs cl9-feedtabs">
        <button
          className={mode === "interests" ? "active" : ""}
          onClick={() => setMode("interests")}
        >
          For you
        </button>
        <button
          className={mode === "discover" ? "active" : ""}
          onClick={() => setMode("discover")}
        >
          Discover
        </button>
        <button
          className={mode === "following" ? "active" : ""}
          onClick={() => setMode("following")}
        >
          Following
        </button>
      </div>
      {mode === "interests" && (
        <div className="card cl9-interest-note">
          <p className="small">
            Posts matching your chosen hashtags, newest first.
          </p>
          <Link className="link" to="/settings">
            Edit interests
          </Link>
        </div>
      )}
      <Feed user={user} mode={mode} />
    </>
  );
}
function Shell({
  user,
  onUser,
  onLogout,
}: {
  user: User;
  onUser: (u: User) => void;
  onLogout: () => Promise<void>;
}) {
  const [theme,setTheme]=useState<Theme>(()=>readTheme(user.id)),
    [systemDark,setSystemDark]=useState(()=>window.matchMedia("(prefers-color-scheme: dark)").matches),
    [error, setError] = useState<unknown>(null),
    navigate = useNavigate(),
    connected = useRealtime(user.id);
  usePushRefresh(user.id);
  useOfflineSync(user.id);
  const location=useLocation();
  const notices=useNotificationFeed();
  const activityUnread=notices.data?.pages.reduce((total,p)=>total+p.items.filter(n=>!n.read).length,0)??0;
  const hasUnread=activityUnread>0;
  const unread=useQuery({queryKey:["pushUnread",user.id],queryFn:()=>api<{directChats:number}>("/push/unread"),refetchInterval:connected?false:15000});
  const directUnread=unread.data?.directChats??0;
  const countLabel=(n:number)=>n>99?"99+":String(n);
  const messageBadge=directUnread>0?<span className="cl-nav-count" aria-label={directUnread+" conversations with unacknowledged messages"}>{countLabel(directUnread)}</span>:null;
  const activityBadge=hasUnread?<span className="cl-nav-count" aria-label="Unread notifications">{countLabel(activityUnread)}{notices.hasNextPage&&activityUnread<=99?"+":""}</span>:null;
  const [moreOpen,setMoreOpen]=useState(false);
  useEffect(()=>{setMoreOpen(false);window.scrollTo(0,0);},[location.pathname]);
  const messagePage=location.pathname==="/messages"||location.pathname.startsWith("/messages/");
  const conversationPage=/^\/messages\/[^/]+$/.test(location.pathname), callPage=location.pathname==="/calls";
  const dark=theme==="dark"||(theme==="system"&&systemDark);
  useEffect(()=>{const media=window.matchMedia("(prefers-color-scheme: dark)");const change=()=>setSystemDark(media.matches);media.addEventListener("change",change);return()=>media.removeEventListener("change",change);},[]);
  useEffect(()=>{document.body.classList.toggle("dark",dark);document.body.dataset.theme=theme==="system"?(dark?"dark":"light"):theme;try{localStorage.setItem("cl-theme:"+user.id,theme);}catch{}},[theme,dark,user.id]);
  const links = [
    { to: "/", label: "Home", Icon: Home },
    { to: "/explore", label: "Explore", Icon: Compass },
    { to: "/stories", label: "Stories", Icon: Plus },
    { to: "/reels", label: "Reels", Icon: Film },
    { to: "/groups", label: "Groups", Icon: Users },
    { to: "/messages", label: "Messages", Icon: Mail },
    { to: "/calls", label: "Calls", Icon: Phone },
    { to: "/notifications", label: "Activity", Icon: Bell },
    { to: "/bookmarks", label: "Saved", Icon: Bookmark },
    { to: "/profile/" + user.id, label: "Profile", Icon: UserRound },
    { to: "/settings", label: "Settings", Icon: Settings },
    ...(user.role==="admin"?[{to:"/admin",label:"Admin",Icon:Shield}]:[]),
    ...(user.role === "admin" || user.role === "moderator"
      ? [{ to: "/moderation", label: "Moderation", Icon: Shield }]
      : []),
  ];
  const nav = links.map(({ to, label, Icon }) => (
    <NavLink key={to} to={to} end={to === "/"} aria-label={label}>
      <Icon size={21} />
      <span>{label}</span>{label==="Activity"&&activityBadge}{label==="Messages"&&messageBadge}
    </NavLink>
  ));
  const toggle = (
    <button
      className="iconbtn"
      aria-label="Toggle theme"
      onClick={() => setTheme(dark?"light":"dark")}
    >
      {dark ? <Sun size={20} /> : <Moon size={20} />}
    </button>
  );
  async function logout() {
    try {
      try{sessionStorage.removeItem("cl-call:"+user.id);}catch{}
      await onLogout();
    } catch (e) {
      setError(e);
    }
  }
  return (
    <div className={"layout"+(messagePage?" cl-messages-layout":"")+(conversationPage?" cl-thread-page":"")+(callPage?" cl-call-page":"")+(location.pathname==="/reels"?" cl-reels-layout":"")+(location.pathname==="/admin"?" cl-admin-layout":"")}>
      <aside className="side">
        <Brand />
        <div className="tagline">A little closer, every day.</div>
        <div className="navlabel">DISCOVER</div>
        <nav className="nav">{nav}</nav>
        <button
          className="primary create"
          onClick={() => {
            navigate("/");
            setTimeout(
              () =>
                document
                  .querySelector<HTMLTextAreaElement>("#composer textarea")
                  ?.focus(),
              100,
            );
          }}
        >
          <Plus size={20} />
          <span>Create post</span>
        </button>
        <div className="account">
          <Avatar user={user} />
          <Link className="identity cl-account-link" to={"/profile/"+user.id}><strong>{user.displayName}</strong><span className="small">@{user.username}</span></Link>
          <button aria-label="Sign out" onClick={logout}>
            <LogOut size={18} />
          </button>
        </div>
      </aside>
      <main className="main">
        <div className="mobilebrand">
          <Brand />
          <div className="actionrow">
            {toggle}
            <button className="iconbtn" aria-label="Sign out" onClick={logout}>
              <LogOut size={18} />
            </button>
          </div>
        </div>
        <header className="header">
          <div>
            <div className="eyebrow">YOUR SOCIAL SPACE</div>
            <h1>Connect with your circle.</h1>
            <div className="small">
              Share ideas and keep up with people you follow.
            </div>
          </div>
          <div className="header-actions">{toggle}</div>
        </header>
        <ErrorLine error={error} />
        <OfflineIndicator/>
        <IncomingCallBanner />
        {!callPage&&<ResumeCallBanner userId={user.id}/>}
        <Routes>
          <Route path="/" element={<HomePage user={user} />} />
          <Route
            path="/explore"
            element={
              <>
                <Explore />
                <PostSearch user={user} />
              </>
            }
          />
          <Route path="/posts/:id" element={<SinglePost user={user} />} />
          <Route path="/discover/tag/:tag" element={<TagPage user={user} />} />
          <Route path="/stories" element={<Stories user={user} />} />
          <Route path="/reels" element={<Suspense fallback={<Busy />}><ReelsPage/></Suspense>} />
          <Route path="/reels/new" element={<ReelComposer />} />
          <Route
            path="/groups"
            element={<Groups user={user} connected={connected} />}
          />
          <Route
            path="/messages"
            element={<Messages user={user} connected={connected} />}
          />
          <Route
            path="/messages/:id"
            element={<Messages user={user} connected={connected} />}
          />
          <Route path="/calls" element={<CallsPage userId={user.id}/>} />
          <Route path="/notifications" element={<Notifications />} />
          <Route
            path="/bookmarks"
            element={
              <>
                <h2>Saved posts</h2>
                <Feed user={user} mode="saved" />
              </>
            }
          />
          <Route path="/profile/:id" element={<Profile user={user} theme={theme} onTheme={setTheme}/>} />
          <Route path="/admin" element={<Suspense fallback={<Busy />}><AdminDashboard user={user}/></Suspense>} />
          <Route path="/moderation" element={<Moderation user={user} />} />
          <Route
            path="/settings"
            element={
              <>
                <GoogleConnection user={user}/><PushSettings userId={user.id}/>
                <ThemePicker theme={theme} onChange={setTheme}/>
                <VerifyEmail user={user} />
                <ProfilePhotos user={user} onUser={onUser} />
                <InterestSettings />
                <OfflineSettings owner={user.id}/>
                <WindowingSettings/>
                <SettingsPage user={user} onUser={onUser} />
                <button className="primary" onClick={logout}>
                  Sign out
                </button>
              </>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <aside className="right">
        <section className="card">
          <div className="sectionhead">
            <h2>
              <Users size={16} /> Suggested accounts
            </h2>
            <Link className="follow cl-pill" to="/explore">
              See all <ChevronRight size={15}/>
            </Link>
          </div>
          <People compact />
        </section>
        <section className="card banner">
          <h2>
            <Shield size={19} /> Your space, your choice.
          </h2>
          <p>Control who can see your posts and manage follow requests.</p>
          <Link className="follow cl-pill" to="/settings">
            Privacy settings <ChevronRight size={15}/>
          </Link>
        </section>
        <div className="footer">ConnectLoop · v1.0</div>
      </aside>
      <nav className="mobilebar" aria-label="Mobile navigation">
        {links.filter(l=>["Home","Reels","Messages","Calls"].includes(l.label)).map(({to,label,Icon})=><NavLink key={to} to={to} end={to==="/"} aria-label={label}><Icon size={22}/><span>{label}</span>{label==="Messages"&&messageBadge}</NavLink>)}
        <button className="cl-more-nav" aria-expanded={moreOpen} aria-label="More navigation" onClick={()=>setMoreOpen(v=>!v)}><Plus size={22}/><span>More</span>{activityBadge}</button>
      </nav>
      {moreOpen&&<div className="cl-mobile-more"><button className="cl-more-dismiss" aria-label="Close navigation" onClick={()=>setMoreOpen(false)}/><div className="card cl-more-panel">{links.filter(l=>!["Home","Reels","Messages","Calls"].includes(l.label)).map(({to,label,Icon})=><NavLink key={to} to={to} onClick={()=>setMoreOpen(false)}><Icon size={20}/>{label}{label==="Activity"&&activityBadge}{label==="Messages"&&messageBadge}</NavLink>)}</div></div>}
    </div>
  );
}
function App() {
  function acceptAccount(next:string|null,broadcast=false){
    const previous=offlineOwner();setOfflineOwner(next);
    if(previous&&previous!==next)void purgeOffline(previous).catch(()=>{});
    try{
      const stored=localStorage.getItem("cl-last-account")??"";
      if(stored!==(next??"")){
        if(stored&&stored!==previous)void purgeOffline(stored).catch(()=>{});
        localStorage.setItem("cl-last-account",next??"");
        broadcast=true;
      }
      if(broadcast)localStorage.setItem("cl-auth-change",crypto.randomUUID());
    }catch{}
  }
  const [linkRecovery, setLinkRecovery] = useState(() =>
    /^#(reset|verify)=/.test(location.hash),
  );
  const [session, setSession] = useState<Session | null>(null),
    [error, setError] = useState<unknown>(null);
  async function load() {
    setError(null);
    try {
      const s = await api<Session>("/auth/session");
      acceptAccount(s.user?.id??null);
      setToken(s.csrf);
      setSession(s);
    } catch (e) {
      setError(e);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  useEffect(()=>{
    const crossTab=(event:StorageEvent)=>{
      if(event.key==="cl-auth-change"){setOfflineOwner(null);qc.clear();location.reload();}
    };
    const expired=()=>{qc.clear();setSession(null);void load();};
    window.addEventListener("storage",crossTab);
    window.addEventListener("cl:session-expired",expired);
    return()=>{window.removeEventListener("storage",crossTab);window.removeEventListener("cl:session-expired",expired);};
  },[]);
  function onAuth(s: Session) {
    qc.clear();
    acceptAccount(s.user?.id??null,true);
    setToken(s.csrf);
    setSession(s);
  }
  if (!session)
    return (
      <div className="authwrap">
        <section className="card authcard">
          <Brand />
          {error ? (
            <>
              <ErrorLine error={error} />
              <button className="primary" onClick={load}>
                Retry connection
              </button>
            </>
          ) : (
            <p role="status">Connecting…</p>
          )}
        </section>
      </div>
    );
  if (linkRecovery)
    return (
      <main className="authwrap">
        <Recovery
          onDone={() => {
            setLinkRecovery(false);
            void load();
          }}
        />
      </main>
    );
  if (!session.user) return <Auth onAuth={onAuth} />;
  return (
    <Shell
      user={session.user}
      onUser={(u) => setSession((s) => (s ? { ...s, user: u } : s))}
      onLogout={async () => {
        await api("/auth/logout", "POST");
        const previous=offlineOwner();
        setOfflineOwner(null);
        if(previous)await purgeOffline(previous).catch(()=>{});
        acceptAccount(null,true);
        qc.clear();
        setSession(null);
        await load();
      }}
    />
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={qc}>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </QueryClientProvider>,
);
