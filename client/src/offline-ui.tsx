import {useEffect,useState} from "react";
import {useQueryClient,type InfiniteData} from "@tanstack/react-query";
import {api,ApiError,isTransientApiError,setToken,type Session} from "./api";
import {enableOffline,getOutbox,hasOutbox,hasSavedContent,markSavedContent,offlineEnabled,offlineOwner,purgeOffline,readOfflinePage,removeOutbox,updateOutbox,type OutboxItem} from "./offline-store";

export function useCachedFirstPage<T>(owner:string,key:readonly unknown[],path:string){
  const qc=useQueryClient(),hash=JSON.stringify(key);
  useEffect(()=>{
    if(!path||!offlineEnabled(owner)||qc.getQueryData(key)!==undefined||qc.getQueryState(key)?.status==="error")return;
    let cancelled=false;
    void readOfflinePage<T>(owner,path).then(data=>{
      if(!cancelled&&offlineOwner()===owner&&data!==undefined&&qc.getQueryData(key)===undefined&&qc.getQueryState(key)?.status!=="error"){
        markSavedContent(path,true);
        qc.setQueryData(key,{pages:[data],pageParams:[""]},{updatedAt:1});
      }
    });
    return()=>{cancelled=true;};
  },[owner,hash,path,qc]);
}
export function useQueuedMessages(owner:string,conversationId:string){
  const [items,setItems]=useState<OutboxItem[]>([]);
  useEffect(()=>{
    let cancelled=false;
    const refresh=()=>void getOutbox(owner).then(list=>{if(!cancelled){const next=list.filter(x=>x.conversationId===conversationId);setItems(old=>JSON.stringify(old)===JSON.stringify(next)?old:next);}}).catch(()=>{});
    refresh();window.addEventListener("cl:offline-change",refresh);
    const timer=window.setInterval(refresh,5000);
    return()=>{cancelled=true;clearInterval(timer);window.removeEventListener("cl:offline-change",refresh);};
  },[owner,conversationId]);
  return items;
}
type Sent={id:string;senderId:string;text:string;hasImage:boolean;createdAt:string;edited:boolean;deleted:boolean;read:boolean};
export function useOfflineSync(owner:string){
  const qc=useQueryClient();
  useEffect(()=>{
    let stopped=false,running=false,rerun=false,nextSessionCheck=0,sessionFailures=0,verifiedAt=Date.now();
    const flush=async()=>{
      if(stopped||Date.now()<nextSessionCheck||offlineOwner()!==owner||!offlineEnabled(owner)||!navigator.onLine)return;
      if(running){rerun=true;return;}
      running=true;rerun=false;
      const work=async()=>{
        const items=(await getOutbox(owner)).filter(x=>!x.failure&&x.nextAt<=Date.now()).slice(0,8);
        if(!items.length||stopped)return;
        // The mounted shell is already authenticated; avoid an extra round trip
        // for each message. Revalidate after reconnect, token errors, or 30 seconds.
        if(Date.now()-verifiedAt>30_000){
          let session:Session;
          try{session=await api<Session>("/auth/session","GET",undefined,{signal:AbortSignal.timeout(15000)});sessionFailures=0;nextSessionCheck=0;}
          catch{sessionFailures++;nextSessionCheck=Date.now()+Math.min(60_000,1000*2**Math.min(sessionFailures,6));return;}
          if(session.user?.id!==owner||offlineOwner()!==owner){await purgeOffline(owner);return;}
          setToken(session.csrf);verifiedAt=Date.now();
        }
        const changed=new Set<string>();
        for(const item of items){
          if(stopped||offlineOwner()!==owner||!offlineEnabled(owner)||!navigator.onLine)break;
          // A discarded row is not intentionally submitted; server idempotency covers uncertain responses.
          if(!await hasOutbox(owner,item.clientId))continue;
          try{
            const sent=await api<Sent>("/conversations/"+item.conversationId+"/messages","POST",
              {clientId:item.clientId,text:item.text},{signal:AbortSignal.timeout(20000)});
            await removeOutbox(owner,item.clientId);
            if(stopped||offlineOwner()!==owner)break;
            const key=["messages",item.conversationId];
            await qc.cancelQueries({queryKey:key,exact:true});
            qc.setQueryData<InfiniteData<{items:Sent[];nextCursor:string|null}>>(key,old=>
              !old||!sent?.id||old.pages.some(p=>p.items.some(m=>m.id===sent.id))?old:
                {...old,pages:old.pages.map((p,i)=>i===0?{...p,items:[sent,...p.items]}:p)});
            changed.add(item.conversationId);
          }catch(error){
            if(stopped||offlineOwner()!==owner)break;
            const status=error instanceof ApiError?error.status:0;
            if(status===401||status===403)verifiedAt=0;
            const retry=isTransientApiError(error)||[401,403,429].includes(status)||
              (error instanceof DOMException&&["TimeoutError","AbortError"].includes(error.name));
            const attempts=item.attempts+1;
            await updateOutbox(owner,{...item,attempts,nextAt:Date.now()+Math.min(60_000,1000*2**Math.min(attempts,6)),
              ...(retry?{}:{failure:error instanceof Error?error.message:"Message could not be sent."})});
            if(retry)break;
          }
        }
        if(changed.size&&offlineOwner()===owner){
          for(const id of changed)void qc.invalidateQueries({queryKey:["messages",id]});
          void qc.invalidateQueries({queryKey:["conversations"]});
        }
      };
      try{
        if(navigator.locks)await navigator.locks.request("cl-offline-sync:"+owner,{ifAvailable:true},async lock=>{if(lock)await work();});
        else await work(); // same client UUID prevents duplicates on unsupported browsers
      }catch{/* leave durable messages for reconnect */}
      finally{running=false;if(rerun&&!stopped){rerun=false;queueMicrotask(()=>void flush());}}
    };
    const kick=()=>void flush();kick();
    const timer=window.setInterval(kick,5000);
    const reconnect=()=>{verifiedAt=0;nextSessionCheck=0;kick();};
    window.addEventListener("online",reconnect);window.addEventListener("cl:offline-change",kick);
    return()=>{stopped=true;clearInterval(timer);window.removeEventListener("online",reconnect);window.removeEventListener("cl:offline-change",kick);};
  },[owner,qc]);
}
export function OfflineIndicator(){
  const [state,setState]=useState(()=>({offline:!navigator.onLine,stale:hasSavedContent()}));
  useEffect(()=>{
    const refresh=()=>setState({offline:!navigator.onLine,stale:hasSavedContent()});
    window.addEventListener("online",refresh);window.addEventListener("offline",refresh);window.addEventListener("cl:offline-change",refresh);
    return()=>{window.removeEventListener("online",refresh);window.removeEventListener("offline",refresh);window.removeEventListener("cl:offline-change",refresh);};
  },[]);
  return state.offline||state.stale?<p className="cl-offline-banner" role="status">{state.offline?"Offline. ":""}{state.stale?"Showing saved content; it may be out of date. ":""}{offlineEnabled()?"Queued text messages sync when connected.":""}</p>:null;
}
export function OfflineSettings({owner}:{owner:string}){
  const [enabled,setEnabled]=useState(()=>offlineEnabled(owner)),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
  async function toggle(value:boolean){
    if(!value&&!confirm("Remove saved pages and any unsent offline messages from this browser?"))return;
    setBusy(true);setNotice("");
    try{await enableOffline(owner,value);setEnabled(offlineEnabled(owner));}
    catch(e){setEnabled(offlineEnabled(owner));setNotice(e instanceof Error?e.message:"Offline storage unavailable.");}
    finally{setBusy(false);}
  }
  return <section className="card contentcard"><h2>Offline storage</h2><label><input type="checkbox" checked={enabled} disabled={busy} onChange={e=>void toggle(e.target.checked)}/> Keep recent pages and queued text messages on this device</label>
    <p className="small">Opt in only on a trusted device. Recent first pages are retained for one hour; unsent text messages for up to seven days. Data is encrypted with a browser-local key, not end-to-end encryption. Sign-in still requires an internet connection. Signing out deletes this account’s stored data. Messages sync while ConnectLoop is open or when you reopen and sign in.</p>{notice&&<p role="status">{notice}</p>}</section>;
}
