import { Types } from "mongoose";
import { Reaction, Comment } from "./models.js";
import { config } from "./config.js";

type Counts = { likes:number; comments:number };
let unavailableUntil = 0;
const key = (id:string) => config.REDIS_CACHE_NAMESPACE + ":post-count:v1:" + id;
const ttl = 8;
// REST Redis (e.g. Upstash). No credentials, identities, permissions, feeds or chat content cached.
async function redis(commands:(string|number)[][]):Promise<unknown[]|null>{
  if(!config.REDIS_REST_URL || !config.REDIS_REST_TOKEN || Date.now()<unavailableUntil || !commands.length) return null;
  try{
    const response = await fetch(config.REDIS_REST_URL.replace(/\/$/,"")+"/pipeline",{
      method:"POST",headers:{Authorization:"Bearer "+config.REDIS_REST_TOKEN,"Content-Type":"application/json"},
      body:JSON.stringify(commands),signal:AbortSignal.timeout(350),redirect:"error"
    });
    if(!response.ok) throw Error("Redis response");
    const data:unknown = await response.json();
    if(!Array.isArray(data)||data.length!==commands.length||data.some(x=>!x||x.error||!("result" in x))) throw Error("Redis result");
    return data.map(x=>x.result);
  }catch{unavailableUntil=Date.now()+30_000;return null;}
}
export async function invalidatePostCounts(id:Types.ObjectId){
  await redis([["DEL",key(String(id))]]);
}
export async function postCounts(ids:Types.ObjectId[]):Promise<Map<string,Counts>>{
  const result=new Map<string,Counts>();
  if(!ids.length)return result;
  const cached=await redis([["MGET",...ids.map(id=>key(String(id)))]]);
  if(Array.isArray(cached?.[0])){
    ids.forEach((id,i)=>{
      try{
        const v=JSON.parse(String((cached[0] as unknown[])[i]));
        if(v&&Number.isSafeInteger(v.likes)&&v.likes>=0&&Number.isSafeInteger(v.comments)&&v.comments>=0)
          result.set(String(id),v);
      }catch{}
    });
  }
  const missing=ids.filter(id=>!result.has(String(id)));
  if(missing.length){
    const [likes,comments]=await Promise.all([
      Reaction.aggregate([{ $match:{postId:{$in:missing}} },{$group:{_id:"$postId",count:{$sum:1}}}]),
      Comment.aggregate([{ $match:{postId:{$in:missing}} },{$group:{_id:"$postId",count:{$sum:1}}}])
    ]);
    const l=new Map(likes.map(row=>[String(row._id),Number(row.count)]));
    const c=new Map(comments.map(row=>[String(row._id),Number(row.count)]));
    for(const id of missing)result.set(String(id),{likes:l.get(String(id))??0,comments:c.get(String(id))??0});
    // Best effort; concurrent mutation/refill may show stale display counts for at most TTL.
    void redis(missing.map(id=>["SET",key(String(id)),JSON.stringify(result.get(String(id))),"EX",ttl]));
  }
  return result;
}
