import {useEffect,useState} from "react";
import {BellRing,BellOff,Send} from "lucide-react";
import {api} from "./api";
type WebConfig={enabled:boolean;web?:Record<string,string>;vapid?:string};
type Messaging={getToken:(o:{vapidKey:string;serviceWorkerRegistration:ServiceWorkerRegistration})=>Promise<string>;deleteToken:()=>Promise<boolean>;onMessage:(f:()=>void)=>()=>void};
type Firebase={apps:unknown[];initializeApp:(c:Record<string,string>)=>unknown;messaging:()=>Messaging};
let sdk:Promise<Firebase>|undefined;
const key=(userId:string)=>"cl-push-enabled:"+userId;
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
 return {token,messaging};
}
export function PushSettings({userId}:{userId:string}){
 const [cfg,setCfg]=useState<WebConfig|null>(null),[enabled,setEnabled]=useState(()=>localStorage.getItem(key(userId))==="yes"),[busy,setBusy]=useState(false),[note,setNote]=useState(""),[error,setError]=useState("");
 const [available]=useState(supported);
 useEffect(()=>{let live=true;void api<WebConfig>("/push/config").then(v=>{if(live)setCfg(v);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[]);
 async function enable(){
  setBusy(true);setError("");setNote("");
  try{
   if(!available||!cfg?.enabled)throw Error("Push not available.");
   if(await Notification.requestPermission()!=="granted")throw Error("Allow notifications in browser site settings.");
   const {token}=await tokenFor(cfg);await api("/push/device","PUT",{token});
   localStorage.setItem(key(userId),"yes");setEnabled(true);setNote("Notifications enabled on this device.");
  }catch(e){setError(e instanceof Error?e.message:"Could not enable notifications.");}finally{setBusy(false);}
 }
 async function disable(){
  setBusy(true);setNote("");setError("");
  try{if(cfg?.enabled&&Notification.permission==="granted"){const {token,messaging}=await tokenFor(cfg);await api("/push/device","DELETE",{token});await messaging.deleteToken();}
   localStorage.removeItem(key(userId));setEnabled(false);setNote("Notifications disabled on this device.");
  }catch(e){setError(e instanceof Error?e.message:"Could not disable notifications.");}finally{setBusy(false);}
 }
 async function test(){
  setBusy(true);setNote("");setError("");
  try{const {token}=await tokenFor(cfg!);await api("/push/device","PUT",{token});await api("/push/test","POST",{token});setNote("Firebase accepted the test. Switch to another tab to check background delivery; delivery is not guaranteed.");}
  catch(e){setError(e instanceof Error?e.message:"Test failed.");}finally{setBusy(false);}
 }
 return <section className="card contentcard"><div className="sectionhead"><h2><BellRing size={22}/> Background notifications</h2></div><p className="small">Receive messages, incoming call alerts and activity even when this website is not open. Private message content is hidden.</p>
 {!available?<p>Use a supported HTTPS browser. On iPhone, install the web app on your Home Screen when supported.</p>:!cfg?<p>Checking notification availability…</p>:!cfg.enabled?<p className="small">Background notifications are not configured by the administrator yet.</p>:<><p>{enabled&&Notification.permission==="granted"?"Enabled preference on this device":"Notifications are off"}</p><div className="actionrow"><button className="primary" disabled={busy} onClick={()=>void enable()}><BellRing size={17}/>{enabled?"Refresh registration":"Enable notifications"}</button>{enabled&&<><button className="follow" disabled={busy} onClick={()=>void disable()}><BellOff size={17}/> Disable</button><button className="follow" disabled={busy} onClick={()=>void test()}><Send size={17}/> Send test notification</button></>}</div></>}
 {note&&<p role="status">{note}</p>}{error&&<p className="error" role="alert">{error}</p>}</section>;
}
export function usePushRefresh(userId:string){
 useEffect(()=>{
  if(!supported()||Notification.permission!=="granted"||localStorage.getItem(key(userId))!=="yes")return;
  let cancelled=false,unsubscribe:(()=>void)|undefined;
  void (async()=>{try{const cfg=await api<WebConfig>("/push/config");if(!cfg.enabled||cancelled)return;
   const {token,messaging}=await tokenFor(cfg);if(cancelled)return;await api("/push/device","PUT",{token});
   if(!cancelled)unsubscribe=messaging.onMessage(()=>window.dispatchEvent(new Event("cl:push-received")));
  }catch{/* Existing in-app notifications remain available. */}})();
  return()=>{cancelled=true;unsubscribe?.();};
 },[userId]);
}
