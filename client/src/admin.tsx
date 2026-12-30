import {useState} from "react";
import {useInfiniteQuery,useQuery,useQueryClient} from "@tanstack/react-query";
import {ShieldCheck,Users,UserCheck,UserX,Film,Activity,FileText,Search,ArrowLeft,LogOut} from "lucide-react";
import {Link} from "react-router-dom";
import {api,type User,type Page} from "./api";
type Account={id:string;username:string;displayName:string;role:string;status:string;createdAt:string;emailVerified:boolean};
type Detail=Account&{activity:{posts:number;comments:number;reactions:number};actions:{action:string;note:string;at:string;actorId:string}[]};
const error=(e:unknown)=>e instanceof Error?e.message:"Request failed.";
export function AdminDashboard({user}:{user:User}){
 const enabled=user.role==="admin",qc=useQueryClient();
 const [q,setQ]=useState(""),[query,setQuery]=useState(""),[status,setStatus]=useState("all"),[selected,setSelected]=useState(""),[note,setNote]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[err,setErr]=useState("");
 const overview=useQuery({queryKey:["admin","overview"],queryFn:()=>api<Record<string,number>>("/admin/overview"),enabled});
 const users=useInfiniteQuery({queryKey:["admin","users",query,status],queryFn:({pageParam})=>api<Page<Account>>("/admin/users?q="+encodeURIComponent(query)+"&status="+status+(pageParam?"&before="+encodeURIComponent(pageParam):"")),initialPageParam:"",getNextPageParam:p=>p.nextCursor??undefined,enabled});
 const details=useQuery({queryKey:["admin","user",selected],queryFn:()=>api<Detail>("/admin/users/"+selected),enabled:enabled&&!!selected});
 async function change(action:"suspend"|"reactivate"|"sign-out"){
   if(!selected||note.trim().length<3||busy)return;
   if(!confirm("Confirm "+action+" for this account?"))return;
   setBusy(true);setErr("");setNotice("");
   try{await api("/admin/users/"+selected,"PATCH",{action,note:note.trim()});setNote("");setNotice("Account updated.");await qc.invalidateQueries({queryKey:["admin"]});}catch(e){setErr(error(e));}finally{setBusy(false);}
 }
 if(!enabled)return <section className="card contentcard"><h2>Access denied</h2><p>Administrator permissions required.</p></section>;
 const cards=[["users","Total accounts",Users],["active","Active accounts",UserCheck],["suspended","Suspended",UserX],["posts","Posts",FileText],["reels","Reels",Film],["newUsers","New users · 7 days",Activity],["newPosts","New posts · 7 days",Activity],["newComments","Comments · 7 days",Activity]] as const;
 return <div className="cl-admin">
 <section className="card contentcard cl-admin-hero"><div><span className="eyebrow">ADMIN WORKSPACE</span><h1><ShieldCheck/> Admin dashboard</h1><p className="small">Manage accounts and community health. Private messages and credentials are not exposed.</p></div><Link className="follow" to="/moderation">Report moderation</Link></section>
 <div className="cl-admin-metrics">{cards.map(([key,label,Icon])=><div className="card cl-admin-metric" key={key}><Icon size={20}/><span>{label}</span><strong>{overview.data?.[key]?.toLocaleString()??"—"}</strong></div>)}</div>
 {overview.error&&<p className="error">{error(overview.error)}</p>}
 <section className="card contentcard"><h2>Account management</h2><form className="cl-admin-filters" onSubmit={e=>{e.preventDefault();setQuery(q.trim());}}><input className="field" aria-label="Search accounts" placeholder="Search name or username" value={q} onChange={e=>setQ(e.target.value)}/><select className="field" aria-label="Account status" value={status} onChange={e=>setStatus(e.target.value)}><option value="all">All accounts</option><option value="active">Active</option><option value="suspended">Suspended</option></select><button className="primary"><Search size={16}/> Search</button></form>
 {users.isPending&&<p>Loading accounts…</p>}{users.error&&<p className="error">{error(users.error)}</p>}
 <div className="cl-admin-userlist">{users.data?.pages.flatMap(p=>p.items).map(a=><button key={a.id} className="cl-admin-user" onClick={()=>{setSelected(a.id);setNote("");setErr("");setNotice("");}}><span className="cl-chat-avatar">{a.displayName.charAt(0).toUpperCase()}</span><span><strong>{a.displayName}</strong><small>@{a.username} · {a.role}</small></span><span className={"cl-status "+a.status}>{a.status}</span><span>Manage ›</span></button>)}</div>
 {users.data?.pages.every(p=>p.items.length===0)&&<p>No matching accounts.</p>}{users.hasNextPage&&<button className="follow" disabled={users.isFetchingNextPage} onClick={()=>void users.fetchNextPage()}>Load more accounts</button>}
 </section>
 {selected&&<section className="card contentcard"><div className="sectionhead"><h2>Account details</h2><button className="follow" onClick={()=>setSelected("")}><ArrowLeft size={16}/> Close</button></div>{details.isPending&&<p>Loading…</p>}{details.error&&<p className="error">{error(details.error)}</p>}{details.data&&<><h3>{details.data.displayName} · @{details.data.username}</h3><p>{details.data.status} · {details.data.role} · Joined {new Date(details.data.createdAt).toLocaleDateString()}</p><p>Email {details.data.emailVerified?"verified":"not verified"}</p><div className="cl-admin-metrics">{Object.entries(details.data.activity).map(([k,v])=><div className="card cl-admin-metric" key={k}><span>{k}</span><strong>{v}</strong></div>)}</div>
 {details.data.role==="user"&&details.data.id!==user.id?<><label>Reason for action<textarea className="field" value={note} maxLength={500} onChange={e=>setNote(e.target.value)} placeholder="Required audit reason"/></label><div className="actionrow"><button className="primary" disabled={busy||note.trim().length<3} onClick={()=>void change(details.data!.status==="suspended"?"reactivate":"suspend")}>{details.data.status==="suspended"?"Reactivate account":"Suspend account"}</button><button className="follow" disabled={busy||note.trim().length<3} onClick={()=>void change("sign-out")}><LogOut size={16}/> Revoke sessions</button></div></>:<p className="small">Staff accounts are protected from these actions.</p>}
 <h3>Recent admin actions</h3>{!details.data.actions.length&&<p className="small">No recorded account actions.</p>}{details.data.actions.map((a,i)=><div className="cl-admin-audit" key={i}><strong>{a.action}</strong><p>{a.note}</p><small>{new Date(a.at).toLocaleString()} · Admin {a.actorId}</small></div>)}</>}{err&&<p role="alert" className="error">{err}</p>}{notice&&<p role="status">{notice}</p>}</section>}
 </div>;
}
