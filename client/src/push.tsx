import {useEffect,useState} from "react";
import {BellRing,BellOff,Send,Bell} from "lucide-react";
import {api} from "./api";
import {useQuery,useQueryClient} from "@tanstack/react-query";
type WebConfig={enabled:boolean;web?:Record<string,string>;vapid?:string};
type Messaging={getToken:(o:{vapidKey:string;serviceWorkerRegistration:ServiceWorkerRegistration})=>Promise<string>;deleteToken:()=>Promise<boolean>;onMessage:(f:(payload:{data?:Record<string,string>;notification?:{title?:string;body?:string;icon?:string}})=>void)=>()=>void};
type Firebase={apps:unknown[];initializeApp:(c:Record<string,string>)=>unknown;messaging:()=>Messaging};
let sdk:Promise<Firebase>|undefined;
const key=(userId:string)=>"cl-push-enabled:"+userId;
function optedIn(userId:string){try{return localStorage.getItem(key(userId))==="yes";}catch{return false;}}
function preferenceChanged(){window.dispatchEvent(new Event("cl:push-preference"));}
function loadScript(url:string){return new Promise<void>((resolve,reject)=>{const s=document.createElement("script");s.src=url;s.onload=()=>resolve();s.onerror=()=>{s.remove();reject(Error("Firebase SDK could not load."));};document.head.appendChild(s);});}
async function firebase(web:Record<string,string>){
 if(!sdk)sdk=(async()=>{
  await loadScript("https://www.gstatic.com/firebasejs/10.13.2/firebase-app-compat.js");
  await loadScript("https://www.gstatic.com/firebasejs/10.13.2/firebase-messaging-compat.js");
  const f=(window as unknown as {firebase:Firebase}).firebase;if(!f.apps.length)f.initializeApp(web);return f;
 })().catch(e=>{sdk=undefined;throw e;});
 return sdk;
}
function supported(){return window.isSecureContext&&"Notification" in window&&"serviceWorker" in navigator&&"PushManager" in window;}
async function tokenFor(c:WebConfig){
 if(!c.enabled||!c.web||!c.vapid)throw Error("Push is not configured.");
 const f=await firebase(c.web);
 const registration=await navigator.serviceWorker.register("/firebase-messaging-sw.js",{scope:"/",updateViaCache:"none"});
 const ready=await Promise.race([navigator.serviceWorker.ready,new Promise<never>((_,reject)=>setTimeout(()=>reject(Error("Notification worker did not start.")),15000))]);
 if(ready.scope!==registration.scope)throw Error("Notification worker unavailable.");
 const messaging=f.messaging();
 const token=await messaging.getToken({vapidKey:c.vapid,serviceWorkerRegistration:ready});
 if(!token)throw Error("No notification registration returned.");
 return {token,messaging,registration:ready};
}
const categories=[["message","Private messages"],["group","Group messages"],["audio","Audio calls"],["video","Video calls"],["missed","Missed calls"],["like","Post likes"],["comment","Comments"],["follow","Follows and requests"],["mention","Mentions"]] as const;
const privacy=[["showName","Show sender and group name"],["showPreview","Show private message preview"],["showAvatar","Show sender profile photo"]] as const;
const delivery=[["sound","Notification sound"],["vibration","Vibration"],["quiet","Pause all background alerts (Do Not Disturb)"]] as const;
type PreferenceKey=(typeof categories)[number][0]|(typeof privacy)[number][0]|(typeof delivery)[number][0];
type PreferenceState={values:Record<PreferenceKey,boolean>;muted:string[]};
const prefKey=(userId:string)=>["pushPreferences",userId];
function usePreferences(userId:string){return useQuery({queryKey:prefKey(userId),queryFn:()=>api<PreferenceState>("/push/preferences")});}
export function ChatPushMute({userId,kind,id}:{userId:string;kind:"message"|"group";id:string}){
 const q=usePreferences(userId),qc=useQueryClient(),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const muted=q.data?.muted.includes(kind+":"+id)??false;
 return <span className="cl-push-mute"><button type="button" className="cl-chat-call" title={muted?"Unmute notifications":"Mute notifications"} aria-label={muted?"Unmute notifications":"Mute notifications"} aria-pressed={muted} disabled={busy||!q.data} onClick={async()=>{setBusy(true);setError("");try{qc.setQueryData(prefKey(userId),await api<PreferenceState>("/push/mute","PUT",{kind,id,muted:!muted}));}catch(e){setError(e instanceof Error?e.message:"Could not change mute.");}finally{setBusy(false);}}}>{muted?<BellOff size={19}/>:<Bell size={19}/>}</button>{error&&<span className="error" role="alert">{error}</span>}</span>;
}
function PreferencePanel({userId}:{userId:string}){
 const q=usePreferences(userId),qc=useQueryClient(),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function change(k:PreferenceKey,value:boolean){
  setBusy(true);setError("");
  try{qc.setQueryData(prefKey(userId),await api<PreferenceState>("/push/preferences","PATCH",{[k]:value,...(k==="showName"&&!value?{showAvatar:false}:{})}));}catch(e){setError(e instanceof Error?e.message:"Could not save preference.");}finally{setBusy(false);}
 }
 if(q.isPending)return <p className="small">Loading preferences…</p>;
 if(q.error||!q.data)return <p className="error" role="alert">Could not load notification preferences.</p>;
 const values=q.data.values;
 function section(title:string,items:ReadonlyArray<readonly [PreferenceKey,string]>){
  return <div className="cl-push-section"><h3>{title}</h3>{items.map(([k,label])=><label className="cl-push-option" key={k}><span>{label}</span><input type="checkbox" className="cl-push-switch" checked={values[k]} disabled={busy||(k==="showAvatar"&&!values.showName)} onChange={e=>void change(k,e.target.checked)}/></label>)}</div>;
 }
 return <div className="cl-push-preferences"><p className="small">These preferences apply to all your registered devices. In-app messages and call history remain available even when push alerts are paused.</p>
 {section("Notification categories",categories)}
 {section("Lock-screen privacy",privacy)}
 <p className="small">Names, previews and photos are off by default. Enabling them sends those details in the push payload and may expose them on your lock screen. Profile photos require an authenticated browser and may not appear on every device.</p>
 {section("Sound and quiet mode",delivery)}
 <p className="small">Sound, vibration and notification display depend on browser and system permissions. Muting a chat affects messages, not calls.</p>
 {error&&<p className="error" role="alert">{error}</p>}</div>;
}
export function PushSettings({userId}:{userId:string}){
 const [cfg,setCfg]=useState<WebConfig|null>(null),[enabled,setEnabled]=useState(()=>optedIn(userId)),[busy,setBusy]=useState(false),[note,setNote]=useState(""),[error,setError]=useState("");
 const [available]=useState(supported);
 useEffect(()=>{let live=true;void api<WebConfig>("/push/config").then(v=>{if(live)setCfg(v);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[]);
 async function enable(){
  setBusy(true);setError("");setNote("");
  try{
   if(!available||!cfg?.enabled)throw Error("Push not available.");
   if(await Notification.requestPermission()!=="granted")throw Error("Allow notifications in browser site settings.");
   const {token}=await tokenFor(cfg);await api("/push/device","PUT",{token});
   localStorage.setItem(key(userId),"yes");setEnabled(true);preferenceChanged();setNote("Notifications enabled on this device.");
  }catch(e){setError(e instanceof Error?e.message:"Could not enable notifications.");}finally{setBusy(false);}
 }
 async function disable(){
  setBusy(true);setNote("");setError("");
  try{await api("/push/session","DELETE");localStorage.removeItem(key(userId));setEnabled(false);preferenceChanged();
   if(cfg?.enabled&&cfg.web&&Notification.permission==="granted"){try{await (await firebase(cfg.web)).messaging().deleteToken();}catch{/* Server registration is already removed. */}}
   setNote("Notifications disabled on this device.");
  }catch(e){setError(e instanceof Error?e.message:"Could not disable notifications.");}finally{setBusy(false);}
 }
 async function test(){
  setBusy(true);setNote("");setError("");
  try{const {token}=await tokenFor(cfg!);await api("/push/device","PUT",{token});await api("/push/test","POST",{token});setNote("Firebase accepted the test. Check your notification tray. Provider acceptance does not guarantee delivery.");}
  catch(e){setError(e instanceof Error?e.message:"Test failed.");}finally{setBusy(false);}
 }
 return <section className="card contentcard"><div className="sectionhead"><h2><BellRing size={22}/> Background notifications</h2></div><p className="small">Receive messages, incoming call alerts and activity even when this website is not open. Private content is hidden by default. Manage previews and categories below.</p>
 {!available?<p>Use a supported HTTPS browser. On iPhone, install the web app on your Home Screen when supported.</p>:!cfg?<p>Checking notification availability…</p>:!cfg.enabled?<p className="small">Background notifications are not configured by the administrator yet.</p>:<><p>{enabled&&Notification.permission==="granted"?"Enabled preference on this device":"Notifications are off"}</p><div className="actionrow"><button className="primary" disabled={busy} onClick={()=>void enable()}><BellRing size={17}/>{enabled?"Refresh registration":"Enable notifications"}</button>{enabled&&<><button className="follow" disabled={busy} onClick={()=>void disable()}><BellOff size={17}/> Disable</button><button className="follow" disabled={busy} onClick={()=>void test()}><Send size={17}/> Send test notification</button></>}</div></>}
 {note&&<p role="status">{note}</p>}{error&&<p className="error" role="alert">{error}</p>}<PreferencePanel userId={userId}/></section>;
}
export function usePushRefresh(userId:string){
 const qc=useQueryClient();
 useEffect(()=>{
  let disposed=false,revision=0,unsubscribe:(()=>void)|undefined,audio:AudioContext|undefined;
  function unlock(){if(!optedIn(userId)||!window.AudioContext)return;try{audio??=new AudioContext();if(audio.state==="suspended")void audio.resume().catch(()=>{});}catch{/* Browser audio unavailable. */}}
  window.addEventListener("pointerdown",unlock);
  async function refresh(){
   const id=++revision;unsubscribe?.();unsubscribe=undefined;
   if(!supported()||!optedIn(userId))return;
   try{
    if(Notification.permission!=="granted"){await api("/push/session","DELETE");return;}
    const cfg=await api<WebConfig>("/push/config");if(!cfg.enabled||disposed||id!==revision)return;
    const {token,messaging,registration}=await tokenFor(cfg);
    if(disposed||id!==revision)return;
    await api("/push/device","PUT",{token});
    if(disposed||id!==revision)return;
    unsubscribe=messaging.onMessage(payload=>{
      // Firebase routes messages to onMessage rather than automatically
      // displaying them when a ConnectLoop tab is visible. Display the same
      // privacy-safe alert here, including real messages and calls.
      for(const name of ["notifications","conversations","messages","groupMessages","calls","pushUnread"])void qc.invalidateQueries({queryKey:[name]});
      const kind=payload.data?.kind,path=payload.data?.path??"/notifications";
      const call=kind==="audio"||kind==="video";
      // Don't interrupt the user with a system notification for the chat
      // they are actively viewing. Keep incoming calls visible.
      const visible=document.visibilityState==="visible";
      if(kind==="test"||(visible&&(call||path!==location.pathname+location.search))){
        const tag=/^cl-[a-z0-9-]{1,80}$/.test(payload.data?.tag??"")?payload.data!.tag:"cl-"+(kind??"activity");
        const sound=payload.data?.sound==="1";
        let localSound=false;
        if(kind!=="test"&&sound&&audio?.state==="running"){try{const osc=audio.createOscillator(),gain=audio.createGain();osc.frequency.value=660;gain.gain.setValueAtTime(0.04,audio.currentTime);gain.gain.exponentialRampToValueAtTime(0.001,audio.currentTime+0.18);osc.connect(gain).connect(audio.destination);osc.start();osc.stop(audio.currentTime+0.2);localSound=true;}catch{/* Optional sound. */}}
        const icon=payload.notification?.icon;
        const safeIcon=icon&&icon.startsWith(location.origin+"/")?icon:"/favicon.svg";
        void registration.showNotification(payload.notification?.title??"ConnectLoop",{
          body:payload.notification?.body??(kind==="test"?"This is your ConnectLoop test notification.":"You have a new notification."),
          icon:safeIcon,badge:"/api/v1/push/badge.png",tag,
          ...(kind==="test"?{}:{silent:!sound||localSound}),
          data:{connectLoopForeground:true,path}
        }).catch(()=>{});
        if(kind!=="test"&&payload.data?.vibration==="1"&&navigator.vibrate)navigator.vibrate([120,70,120]);
      }
    });
   }catch{/* The existing notification feed remains available. */}
  }
  void refresh();
  window.addEventListener("cl:push-preference",refresh);
  const interval=window.setInterval(()=>{if(document.visibilityState==="visible")void refresh();},6*60*60*1000);
  return()=>{disposed=true;revision++;unsubscribe?.();window.removeEventListener("cl:push-preference",refresh);window.clearInterval(interval);window.removeEventListener("pointerdown",unlock);if(audio)void audio.close().catch(()=>{});};
 },[userId,qc]);
}
