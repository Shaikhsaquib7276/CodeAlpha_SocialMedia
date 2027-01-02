// Explicit, account-scoped, bounded offline storage. No passwords, cookies or CSRF tokens.
type Kind="page"|"outbox";
type Row={id:string;owner:string;kind:Kind;created:number;expires:number;iv:Uint8Array<ArrayBuffer>;cipher:ArrayBuffer};
export type OutboxItem={clientId:string;conversationId:string;text:string;created:number;attempts:number;nextAt:number;failure?:string};
let owner:string|null=null, opening:Promise<IDBDatabase>|undefined;
const PAGE_TTL=60*60_000, OUTBOX_TTL=7*24*60*60_000;
const prefix=(id:string)=>"cl-offline-v1:"+id;
const stalePaths=new Set<string>();
const notify=()=>{if(typeof window!=="undefined")window.dispatchEvent(new Event("cl:offline-change"));};
export const offlineOwner=()=>owner;
export const offlineEnabled=(id:string|null=owner)=>{
  if(!id||typeof indexedDB==="undefined"||!globalThis.crypto?.subtle)return false;
  try{return localStorage.getItem(prefix(id))==="1";}catch{return false;}
};
export function setOfflineOwner(id:string|null){
  if(owner!==id){stalePaths.clear();owner=id;}
}
export const hasSavedContent=()=>stalePaths.size>0;
export function markSavedContent(path:string,stale:boolean){
  const previous=stalePaths.has(path);
  if(stale)stalePaths.add(path);else stalePaths.delete(path);
  if(previous!==stale)notify();
}
function db():Promise<IDBDatabase>{
  if(opening)return opening;
  opening=new Promise((resolve,reject)=>{
    const r=indexedDB.open("connectloop-offline-v1",1);
    r.onupgradeneeded=()=>{
      const rows=r.result.createObjectStore("rows",{keyPath:"id"});
      rows.createIndex("owner","owner");
      r.result.createObjectStore("keys");
    };
    r.onsuccess=()=>{r.result.onversionchange=()=>{r.result.close();opening=undefined;};resolve(r.result);};
    r.onerror=()=>{opening=undefined;reject(r.error);};
  });
  return opening;
}
function req<T>(request:IDBRequest<T>):Promise<T>{return new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});}
function done(tx:IDBTransaction):Promise<void>{return new Promise((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=tx.onerror=()=>reject(tx.error??Error("Offline storage transaction failed"));});}
async function read<T>(store:string,key:string):Promise<T|undefined>{
  const d=await db();return req(d.transaction(store).objectStore(store).get(key)) as Promise<T|undefined>;
}
async function write(row:Row,onlyExisting=false){
  const d=await db(),tx=d.transaction("rows","readwrite"),finished=done(tx),store=tx.objectStore("rows");
  if(!onlyExisting||await req(store.getKey(row.id))!==undefined)store.put(row);
  await finished;
}
async function remove(id:string){
  const d=await db(),tx=d.transaction("rows","readwrite"),finished=done(tx);
  tx.objectStore("rows").delete(id);await finished;
}
async function rows(id:string):Promise<Row[]>{
  const d=await db();return req(d.transaction("rows").objectStore("rows").index("owner").getAll(IDBKeyRange.only(id)));
}
async function keyFor(id:string){
  const existing=await read<CryptoKey>("keys",id);if(existing)return existing;
  const candidate=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
  const d=await db(),tx=d.transaction("keys","readwrite"),finished=done(tx),s=tx.objectStore("keys");
  const current=await req(s.get(id)) as CryptoKey|undefined;
  if(!current)s.put(candidate,id);
  await finished;return current??candidate;
}
async function encrypted(id:string,kind:Kind,recordId:string,value:unknown,created=Date.now(),onlyExisting=false){
  const key=await keyFor(id),iv=crypto.getRandomValues(new Uint8Array(12));
  const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:new TextEncoder().encode(recordId)},key,new TextEncoder().encode(JSON.stringify(value)));
  if(owner!==id||!offlineEnabled(id))throw Error("Offline storage is disabled.");
  await write({id:recordId,owner:id,kind,created,expires:created+(kind==="page"?PAGE_TTL:OUTBOX_TTL),iv,cipher},onlyExisting);
}
async function decrypt<T>(row:Row):Promise<T|undefined>{
  if(row.expires<Date.now()){await remove(row.id);return;}
  const key=await read<CryptoKey>("keys",row.owner);if(!key)return;
  const clear=await crypto.subtle.decrypt({name:"AES-GCM",iv:row.iv,additionalData:new TextEncoder().encode(row.id)},key,row.cipher);
  return JSON.parse(new TextDecoder().decode(clear)) as T;
}
export async function purgeOffline(id:string){
  try{localStorage.removeItem(prefix(id));}catch{}
  stalePaths.clear();notify();
  if(typeof indexedDB==="undefined")return;
  const d=await db(),tx=d.transaction(["keys","rows"],"readwrite"),finished=done(tx);
  tx.objectStore("keys").delete(id);
  const cursor=tx.objectStore("rows").index("owner").openKeyCursor(IDBKeyRange.only(id));
  cursor.onsuccess=()=>{const c=cursor.result;if(c){tx.objectStore("rows").delete(c.primaryKey);c.continue();}};
  await finished;
}
export async function enableOffline(id:string,enabled:boolean){
  if(!enabled){await purgeOffline(id);return;}
  if(owner!==id||!crypto.subtle||typeof indexedDB==="undefined")throw Error("Offline storage unavailable in this browser.");
  await db();await keyFor(id);localStorage.setItem(prefix(id),"1");notify();
}
export function canCachePage(path:string){
  return /^\/feed\?mode=(discover|following|saved|interests|reels)&cursor=$/.test(path)||
    path==="/conversations"||/^\/conversations\/[a-f0-9]{24}(?:\/messages)?$/.test(path);
}
async function pageId(id:string,path:string){
  const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(path)));
  return id+":page:"+Array.from(hash,b=>b.toString(16).padStart(2,"0")).join("");
}
export async function saveOfflinePage(id:string,path:string,data:unknown){
  if(owner!==id||!offlineEnabled(id)||!canCachePage(path)||data===null||data===undefined)return;
  try{
    if(JSON.stringify(data).length>512*1024)return;
    await encrypted(id,"page",await pageId(id,path),data);
    const pages=(await rows(id)).filter(r=>r.kind==="page").sort((a,b)=>b.created-a.created);
    await Promise.all(pages.filter((r,i)=>i>=36||r.expires<Date.now()).map(r=>remove(r.id)));
  }catch{/* private mode/quota errors must not break online use */}
}
export async function readOfflinePage<T>(id:string,path:string):Promise<T|undefined>{
  if(owner!==id||!offlineEnabled(id)||!canCachePage(path))return;
  try{
    const row=await read<Row>("rows",await pageId(id,path));
    const value=row?await decrypt<T>(row):undefined;
    return owner===id&&offlineEnabled(id)?value:undefined;
  }catch{return;}
}
export async function deleteOfflinePage(id:string,path:string){if(canCachePage(path))await remove(await pageId(id,path));}
const outboxId=(id:string,clientId:string)=>id+":outbox:"+clientId;
export async function hasOutbox(id:string,clientId:string){return !!(await read<Row>("rows",outboxId(id,clientId)));}
export async function enqueueText(id:string,conversationId:string,clientId:string,text:string){
  if(!offlineEnabled(id)||owner!==id||!text.trim()||text.length>2000)throw Error("Offline message storage is unavailable.");
  const existing=await read<Row>("rows",outboxId(id,clientId));
  if(existing)return;
  const pending=(await rows(id)).filter(r=>r.kind==="outbox"&&r.expires>=Date.now());
  if(pending.length>=100)throw Error("Offline message queue is full. Retry or remove a queued message.");
  const item:OutboxItem={conversationId,clientId,text,created:Date.now(),attempts:0,nextAt:0};
  await encrypted(id,"outbox",outboxId(id,clientId),item,item.created);notify();
}
export async function getOutbox(id:string):Promise<OutboxItem[]>{
  if(!offlineEnabled(id)||owner!==id)return [];
  const result:OutboxItem[]=[];
  for(const row of (await rows(id)).filter(r=>r.kind==="outbox")){
    try{const item=await decrypt<OutboxItem>(row);if(item)result.push(item);}catch{}
  }
  return result.sort((a,b)=>a.created-b.created);
}
export async function updateOutbox(id:string,item:OutboxItem){
  if(!await read<Row>("rows",outboxId(id,item.clientId)))return;
  await encrypted(id,"outbox",outboxId(id,item.clientId),item,item.created,true);notify();
}
export async function removeOutbox(id:string,clientId:string){await remove(outboxId(id,clientId));notify();}
