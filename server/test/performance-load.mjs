// Bounded authenticated multi-client load probe, never production.
import assert from "node:assert/strict";
import {randomBytes,randomUUID} from "node:crypto";
import {performance} from "node:perf_hooks";
if(process.env.RUN_DISPOSABLE_API_SMOKE!=="1"||process.env.NODE_ENV!=="test"||process.env.MONGODB_URI!=="mongodb://127.0.0.1:27017/connectloop_ci")throw Error("Disposable database required");
const base="http://127.0.0.1:4000/api/v1";
function client(){
  let cookie="",csrf="";
  return async(path,method="GET",body)=>{
    const t=performance.now();
    const response=await fetch(base+path,{method,headers:{Cookie:cookie,"X-CSRF-Token":csrf,...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});
    const set=response.headers.get("set-cookie");if(set)cookie=set.split(";")[0];
    const data=response.status===204?null:await response.json();if(data?.csrf)csrf=data.csrf;
    assert.ok(response.ok,method+" "+path+" returned "+response.status);
    return {data,ms:performance.now()-t};
  };
}
async function account(){
  const call=client();await call("/auth/session");
  const id="pf"+randomBytes(5).toString("hex");
  const {data}=await call("/auth/register","POST",{username:id,email:id+"@example.com",displayName:"CI performance",password:"CI-only-password!123"});
  return {call,user:data.user};
}
const a=await account(),b=await account();
const {data:chat}=await a.call("/conversations","POST",{userId:b.user.id});
for(let i=0;i<20;i++)await a.call("/posts","POST",{text:"Performance fixture "+i,visibility:"public"});
for(let i=0;i<12;i++)await (i%2?a:b).call("/conversations/"+chat.id+"/messages","POST",{clientId:randomUUID(),text:"Performance message "+i});
const routes={feed:"/feed?mode=discover",inbox:"/conversations",thread:"/conversations/"+chat.id+"/messages"};
for(const route of Object.values(routes))await a.call(route);
const samples=[];const start=performance.now(),names=Object.keys(routes);
for(let round=0;round<6;round++){
  const batch=await Promise.all(Array.from({length:9},async(_,j)=>{
    const name=names[j%names.length],result=await ((j+round)%2?a:b).call(routes[name]);
    return {name,ms:result.ms};
  }));
  samples.push(...batch);
}
const elapsed=performance.now()-start;
function stats(rows){
  const values=rows.map(x=>x.ms).sort((a,b)=>a-b);
  const pct=p=>Math.round(values[Math.min(values.length-1,Math.ceil(p*values.length)-1)]);
  return {requests:values.length,p50Ms:pct(.5),p95Ms:pct(.95),maxMs:Math.round(values.at(-1))};
}
console.log("PERF API",JSON.stringify({concurrency:9,throughputPerSecond:Math.round(samples.length/(elapsed/1000)),overall:stats(samples),endpoints:Object.fromEntries(names.map(n=>[n,stats(samples.filter(s=>s.name===n))]))}));
