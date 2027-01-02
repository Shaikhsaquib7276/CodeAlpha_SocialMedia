import {useEffect,useRef,useState} from "react";
import {useInfiniteQuery,useQueryClient} from "@tanstack/react-query";
import {Link} from "react-router-dom";
import {Heart,MessageCircle,Bookmark,Share2,Download,Volume2,VolumeX,Play,Pause,Plus,Film} from "lucide-react";
import {api,isTransientApiError,type Post,type Page} from "./api";
import {LinkedText} from "./media-ui";
import {AvatarPhoto} from "./phase5";
import {useVideoSource} from "./adaptive-video";
function Reel({post,active,preloadNext,muted,setMuted}:{post:Post;active:boolean;preloadNext:boolean;muted:boolean;setMuted:(v:boolean)=>void}){
 const video=useRef<HTMLVideoElement>(null),qc=useQueryClient();
 const [paused,setPaused]=useState(false),[playing,setPlaying]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
 const [like,setLike]=useState<boolean|null>(null),[save,setSave]=useState<boolean|null>(null);
 const liked=like??post.liked,saved=save??post.saved,likes=Math.max(0,post.likes+(liked===post.liked?0:liked?1:-1));
 useVideoSource(video,post.id,!!post.hasHls,active?"active":preloadNext?"preload":"off",active&&!paused);
 useEffect(()=>{const v=video.current;if(!v)return;const sync=()=>{if(active&&!paused&&document.visibilityState==="visible")void v.play().catch(()=>setPlaying(false));else v.pause();};sync();document.addEventListener("visibilitychange",sync);return()=>{document.removeEventListener("visibilitychange",sync);v.pause();};},[active,paused]);
 async function action(kind:"likes"|"bookmarks",enabled:boolean){if(busy)return;setBusy(true);setNotice("");const change=kind==="likes"?setLike:setSave;change(!enabled);try{await api("/posts/"+post.id+"/"+kind,enabled?"DELETE":"PUT");await Promise.all([qc.invalidateQueries({queryKey:["feed"]}),qc.invalidateQueries({queryKey:["post",post.id]})]);}catch(e){setNotice(e instanceof Error?e.message:"Request failed");}finally{change(null);setBusy(false);}}
 async function share(){const url=location.origin+"/posts/"+post.id;try{if(navigator.share)await navigator.share({title:"ConnectLoop reel",url});else{await navigator.clipboard.writeText(url);setNotice("Link copied");}}catch(e){if(!(e instanceof DOMException&&e.name==="AbortError"))setNotice("Open the post to copy its link.");}}
 function toggle(){const v=video.current;if(!v)return;if(v.paused){setPaused(false);void v.play().catch(()=>setNotice("Tap play to resume"));}else{setPaused(true);v.pause();}}
 return <article className="cl-reel-item" data-reel={post.id}>
 <video ref={video} poster={"/api/v1/posts/"+post.id+"/video/poster"} preload="metadata" playsInline loop muted={muted} onPlay={()=>{setPlaying(true);setError("");}} onPause={()=>setPlaying(false)} onError={()=>{if(active)setError("Video unavailable. Try reopening this reel.");}}/>
 <button className="cl-reel-play" aria-label={playing?"Pause reel":"Play reel"} onClick={toggle}>{!playing&&<Play size={42} fill="currentColor"/>}</button>
 <div className="cl-reel-shade"/>
 <div className="cl-reel-author"><Link to={"/profile/"+post.author.id}><span className="avatar cl5-avatar">{post.author.displayName.charAt(0).toUpperCase()}<AvatarPhoto user={post.author}/></span><strong>{post.author.displayName}</strong></Link><p><LinkedText text={post.text}/></p><Link to={"/posts/"+post.id}>View post</Link>{notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}</div>
 <div className="cl-reel-actions">
 <button aria-label={muted?"Unmute reel":"Mute reel"} onClick={()=>setMuted(!muted)}>{muted?<VolumeX/>:<Volume2/>}</button>
 <button aria-label={playing?"Pause video":"Play video"} onClick={toggle}>{playing?<Pause/>:<Play/>}</button>
 <button aria-label="Like reel" aria-pressed={liked} disabled={busy} onClick={()=>void action("likes",liked)}><Heart fill={liked?"#ff5577":"none"} stroke={liked?"#ff5577":"currentColor"}/><small>{likes}</small></button>
 <Link aria-label="Comments" to={"/posts/"+post.id}><MessageCircle/><small>{post.comments}</small></Link>
 <button aria-label="Save reel" aria-pressed={saved} disabled={busy} onClick={()=>void action("bookmarks",saved)}><Bookmark fill={saved?"currentColor":"none"}/></button>
 <button aria-label="Share reel" onClick={()=>void share()}><Share2/></button>
 <a aria-label="Download reel" href={"/api/v1/posts/"+post.id+"/video?download=1"} download><Download/></a>
 </div></article>;
}
export function ReelsPage(){
 const ref=useRef<HTMLDivElement>(null);
 const [active,setActive]=useState(""),[muted,setMuted]=useState(true);
 const feed=useInfiniteQuery({queryKey:["feed","reels"],initialPageParam:"",queryFn:({pageParam,signal})=>api<Page<Post>>("/feed?mode=reels&cursor="+encodeURIComponent(pageParam),"GET",undefined,{signal}),getNextPageParam:p=>p.nextCursor??undefined});
 const posts=feed.data?.pages.flatMap(p=>p.items).filter(p=>p.hasVideo)??[];
 const key=posts.map(p=>p.id).join(",");
 const connection=(navigator as Navigator & {connection?:{saveData?:boolean;effectiveType?:string}}).connection;
 const canPreload=!connection?.saveData&&!["slow-2g","2g","3g"].includes(connection?.effectiveType??"");
 const activeIndex=posts.findIndex(p=>p.id===active);
 useEffect(()=>{if(!posts.length)return;setActive(prev=>posts.some(p=>p.id===prev)?prev:posts[0].id);const root=ref.current;if(!root)return;const obs=new IntersectionObserver(entries=>{for(const e of entries)if(e.isIntersecting&&e.intersectionRatio>=.65){const id=(e.target as HTMLElement).dataset.reel;if(id)setActive(id);}},{root,threshold:[.65,.85]});root.querySelectorAll("[data-reel]").forEach(e=>obs.observe(e));return()=>obs.disconnect();},[key]);
 useEffect(()=>{if(active&&posts.length&&posts.findIndex(p=>p.id===active)>=posts.length-2&&feed.hasNextPage&&!feed.isFetchingNextPage)void feed.fetchNextPage();},[active,key,feed.hasNextPage,feed.isFetchingNextPage]);
 return <section className="cl-reel-page"><div className="cl-reel-header"><h2><Film size={21}/> Reels</h2><Link className="follow" to="/reels/new"><Plus size={18}/> Create</Link></div>{feed.isPending?<div className="card empty">Loading reels…</div>:feed.error&&(!feed.data||!isTransientApiError(feed.error))?<div className="card contentcard"><p className="error">{feed.error.message}</p><button className="follow" onClick={()=>void feed.refetch()}>Try again</button></div>:posts.length?<div className="cl-reel-scroll" ref={ref}>{posts.map((p,i)=><Reel key={p.id} post={p} active={active===p.id} preloadNext={canPreload&&activeIndex>=0&&i===activeIndex+1} muted={muted} setMuted={setMuted}/>)}{feed.hasNextPage&&<button className="follow cl-reel-more" disabled={feed.isFetchingNextPage} onClick={()=>void feed.fetchNextPage()}>Load more</button>}</div>:<div className="card empty"><Film size={36}/><p>No reels yet.</p><Link className="primary" to="/reels/new">Create a reel</Link></div>}</section>;
}
