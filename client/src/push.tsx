import {useEffect,useState} from "react";
import {BellRing,BellOff,Send} from "lucide-react";
import {api} from "./api";
import {useQueryClient} from "@tanstack/react-query";
type WebConfig={enabled:boolean;web?:Record<string,string>;vapid?:string};
type Messaging={getToken:(o:{vapidKey:string;serviceWorkerRegistration:ServiceWorkerRegistration})=>Promise<string>;deleteToken:()=>Promise<boolean>;onMessage:(f:(payload:{data?:Record<string,string>})=>void)=>()=>void};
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
 const registration=await navigator.serviceWorker.register("/firebase-messaging-sw.js",{scope:"/"});
 const ready=await Promise.race([navigator.serviceWorker.ready,new Promise<never>((_,reject)=>setTimeout(()=>reject(Error("Notification worker did not start.")),15000))]);
 if(ready.scope!==registration.scope)throw Error("Notification worker unavailable.");
 const messaging=f.messaging();
 const token=await messaging.getToken({vapidKey:c.vapid,serviceWorkerRegistration:ready});
 if(!token)throw Error("No notification registration returned.");
 return {token,messaging,registration:ready};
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
 return <section className="card contentcard"><div className="sectionhead"><h2><BellRing size={22}/> Background notifications</h2></div><p className="small">Receive messages, incoming call alerts and activity even when this website is not open. Private message content is hidden.</p>
 {!available?<p>Use a supported HTTPS browser. On iPhone, install the web app on your Home Screen when supported.</p>:!cfg?<p>Checking notification availability…</p>:!cfg.enabled?<p className="small">Background notifications are not configured by the administrator yet.</p>:<><p>{enabled&&Notification.permission==="granted"?"Enabled preference on this device":"Notifications are off"}</p><div className="actionrow"><button className="primary" disabled={busy} onClick={()=>void enable()}><BellRing size={17}/>{enabled?"Refresh registration":"Enable notifications"}</button>{enabled&&<><button className="follow" disabled={busy} onClick={()=>void disable()}><BellOff size={17}/> Disable</button><button className="follow" disabled={busy} onClick={()=>void test()}><Send size={17}/> Send test notification</button></>}</div></>}
 {note&&<p role="status">{note}</p>}{error&&<p className="error" role="alert">{error}</p>}</section>;
}
export function usePushRefresh(userId:string){
 const qc=useQueryClient();
 useEffect(()=>{
  let disposed=false,revision=0,unsubscribe:(()=>void)|undefined;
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
      for(const name of ["notifications","conversations","messages","groupMessages","calls"])void qc.invalidateQueries({queryKey:[name]});
      const kind=payload.data?.kind??"";
      const bodies:Record<string,string>={message:"You have a new message.",group:"You have a new group message.",audio:"Incoming audio call. Open ConnectLoop to answer.",video:"Incoming video call. Open ConnectLoop to answer.",activity:"You have new activity.",test:"This is your ConnectLoop test notification."};
      if(!Object.prototype.hasOwnProperty.call(bodies,kind)||Notification.permission!=="granted"||!optedIn(userId))return;
      const raw=payload.data?.path??"/notifications";
      const path=/^\/(?:calls|groups|notifications|settings|messages\/[a-f0-9]{24}|posts\/[a-f0-9]{24})$/.test(raw)?raw:"/notifications";
      void registration.showNotification("ConnectLoop",{body:bodies[kind],icon:"/favicon.svg",tag:"cl-"+kind,data:{connectLoopForeground:true,path}}).catch(()=>{});
    });
   }catch{/* The existing notification feed remains available. */}
  }
  void refresh();
  window.addEventListener("cl:push-preference",refresh);
  const interval=window.setInterval(()=>{if(document.visibilityState==="visible")void refresh();},6*60*60*1000);
  return()=>{disposed=true;revision++;unsubscribe?.();window.removeEventListener("cl:push-preference",refresh);window.clearInterval(interval);};
 },[userId,qc]);
}
