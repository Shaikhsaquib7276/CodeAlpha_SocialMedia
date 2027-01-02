// Safe bounded load probe: never runs against production.
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {performance} from "node:perf_hooks";
if(process.env.RUN_DISPOSABLE_API_SMOKE!=="1"||process.env.NODE_ENV!=="test"||process.env.MONGODB_URI!=="mongodb://127.0.0.1:27017/connectloop_ci")throw Error("Disposable database required");
const base="http://127.0.0.1:4000/api/v1";
let cookie="",csrf="";
async function call(path,method="GET",body){
  const t=performance.now();
  const response=await fetch(base+path,{method,headers:{Cookie:cookie,"X-CSRF-Token":csrf,...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});
  const set=response.headers.get("set-cookie");if(set)cookie=set.split(";")[0];
  const data=await response.json();if(data?.csrf)csrf=data.csrf;
  assert.ok(response.ok,method+" "+path+" returned "+response.status);
  return {data,ms:performance.now()-t};
}
await call("/auth/session");
const id="perf"+randomBytes(5).toString("hex");
await call("/auth/register","POST",{username:id,email:id+"@example.com",displayName:"CI performance",password:"CI-only-password!123"});
for(let i=0;i<20;i++)await call("/posts","POST",{text:"Performance fixture "+i,visibility:"public"});
await call("/feed?mode=discover");
const samples=[];
for(let i=0;i<6;i++){
  const batch=await Promise.all(Array.from({length:6},(_,j)=>call(j%3===0?"/conversations":"/feed?mode=discover")));
  samples.push(...batch.map(x=>x.ms));
}
samples.sort((a,b)=>a-b);
const percentile=p=>Math.round(samples[Math.min(samples.length-1,Math.ceil(p*samples.length)-1)]);
console.log("PERF API",JSON.stringify({requests:samples.length,concurrency:6,p50Ms:percentile(.5),p95Ms:percentile(.95),maxMs:Math.round(samples.at(-1))}));
