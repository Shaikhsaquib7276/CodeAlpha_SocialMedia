// Isolated contract test; no live Redis request or Mongo connection.
import assert from "node:assert/strict";
import {Types} from "mongoose";
process.env.REDIS_REST_URL="https://redis.invalid";
process.env.REDIS_REST_TOKEN="test-only-not-a-secret";
process.env.REDIS_CACHE_NAMESPACE="connectloop-test";
const {Reaction,Comment}=await import("../dist/models.js");
const {postCounts,invalidatePostCounts}=await import("../dist/post-count-cache.js");
const id=new Types.ObjectId();
let calls=0,down=false;const store=new Map();
const originalFetch=globalThis.fetch;
globalThis.fetch=async(url,options)=>{
  assert.equal(url,"https://redis.invalid/pipeline");
  if(down)throw new TypeError("offline");
  const results=JSON.parse(options.body).map(([command,...args])=>{
    if(command==="MGET")return {result:args.map(k=>store.get(k)??null)};
    if(command==="SET"){assert.equal(args[2],"EX");assert.equal(args[3],8);store.set(args[0],args[1]);return {result:"OK"};}
    if(command==="DEL"){store.delete(args[0]);return {result:1};}
    throw Error("Unexpected command "+command);
  });
  return new Response(JSON.stringify(results));
};
Reaction.aggregate=async()=>{calls++;return [{_id:id,count:3}];};
Comment.aggregate=async()=>[{_id:id,count:2}];
try{
  assert.deepEqual((await postCounts([id])).get(String(id)),{likes:3,comments:2});
  await new Promise(r=>setTimeout(r,0));
  assert.equal(calls,1);
  assert.deepEqual((await postCounts([id])).get(String(id)),{likes:3,comments:2});assert.equal(calls,1);
  await invalidatePostCounts(id);
  await postCounts([id]);assert.equal(calls,2);
  down=true;await postCounts([id]);assert.equal(calls,3);
  console.log("Redis counts cache hit, mutation invalidation, and Mongo fallback contract passed.");
}finally{globalThis.fetch=originalFetch;}
