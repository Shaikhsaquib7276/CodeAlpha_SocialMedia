import {Router} from "express";
import mongoose,{Schema} from "mongoose";
import {createHash,createPrivateKey,sign} from "node:crypto";
import {z} from "zod";
import rateLimit from "express-rate-limit";
import {auth,wrap,me,HttpError} from "./http.js";
import {User,Block,Message,DirectReceipt,Conversation} from "./models.js";
import {config} from "./config.js";

const webSchema=z.object({apiKey:z.string().min(10),projectId:z.string().regex(/^[a-z0-9-]+$/),messagingSenderId:z.string().regex(/^\d+$/),appId:z.string().min(5),authDomain:z.string().optional()});
const accountSchema=z.object({project_id:z.string(),client_email:z.string().email(),private_key:z.string()});
function settings(){
  // Log only fixed diagnostic descriptions, never environment values or parser
  // exception messages (which can contain credentials).
  const rawWeb=process.env.FCM_WEB_CONFIG?.trim();
  const rawVapid=process.env.FCM_VAPID_PUBLIC_KEY?.trim();
  const rawAccount=process.env.FCM_SERVICE_ACCOUNT_JSON?.trim();
  const issues:string[]=[];
  if(!rawWeb)issues.push("FCM_WEB_CONFIG is missing or empty");
  if(!rawVapid)issues.push("FCM_VAPID_PUBLIC_KEY is missing or empty");
  if(!rawAccount)issues.push("FCM_SERVICE_ACCOUNT_JSON is missing or empty");
  function parseJson<T extends z.ZodTypeAny>(raw:string|undefined,name:string,schema:T):z.infer<T>|undefined{
    if(!raw)return undefined;
    let value:unknown;
    try{value=JSON.parse(raw);}catch{issues.push(name+" is not valid JSON (paste the JSON object only, with double-quoted keys)");return undefined;}
    const parsed=schema.safeParse(value);
    if(!parsed.success){
      const fields=parsed.error.issues.map(issue=>issue.path.join(".")||"JSON object");
      issues.push(name+" has missing or invalid fields: "+[...new Set(fields)].join(", "));
      return undefined;
    }
    return parsed.data;
  }
  const web=parseJson(rawWeb,"FCM_WEB_CONFIG",webSchema);
  const account=parseJson(rawAccount,"FCM_SERVICE_ACCOUNT_JSON",accountSchema);
  // Accept surrounding whitespace and an optional standard base64 padding
  // character. Store the canonical base64url public key expected by Firebase.
  const vapid=rawVapid?.replace(/=$/,"").replace(/\+/g,"-").replace(/\//g,"_");
  if(rawVapid&&(!vapid||!/^[A-Za-z0-9_-]{87}$/.test(vapid)||Buffer.from(vapid,"base64url").length!==65||Buffer.from(vapid,"base64url")[0]!==4))
    issues.push("FCM_VAPID_PUBLIC_KEY must be the complete 65-byte uncompressed public Web Push certificate key (87 base64url characters)");
  if(web&&account&&web.projectId!==account.project_id)issues.push("FCM_WEB_CONFIG projectId does not match FCM_SERVICE_ACCOUNT_JSON project_id");
  let key:ReturnType<typeof createPrivateKey>|undefined;
  if(account){
    try{
      key=createPrivateKey(account.private_key);
      if(key.asymmetricKeyType!=="rsa"){key=undefined;issues.push("FCM_SERVICE_ACCOUNT_JSON private_key must be an RSA private key");}
    }catch{issues.push("FCM_SERVICE_ACCOUNT_JSON private_key cannot be parsed (paste the original downloaded JSON, preserving escaped newlines)");}
  }
  if(issues.length||!web||!account||!vapid||!key){
    console.warn("Web push disabled: invalid or incomplete FCM configuration.");
    for(const issue of issues)console.warn("FCM configuration: "+issue);
    return null;
  }
  console.info("Web push configuration validated (provider delivery not yet tested).");
  return {web,account,vapid,key};
}
const settingsValue=settings();
const enabled=!!settingsValue;
const hash=(value:string)=>createHash("sha256").update(value).digest("hex");
const pushSchema=new Schema({
 userId:{type:Schema.Types.ObjectId,required:true,index:true},tokenHash:{type:String,required:true,unique:true},
 token:{type:String,required:true,select:false},sessionHash:{type:String,required:true,index:true},
 sessionVersion:{type:Number,required:true},expiresAt:{type:Date,required:true}
},{timestamps:true});
pushSchema.index({expiresAt:1},{expireAfterSeconds:0});
const Device=mongoose.model("PushDevice",pushSchema);
export const initPush=()=>Promise.all([Device.init(),PushPreference.init()]);
export async function unlinkPushSession(sid:string){await Device.deleteMany({sessionHash:hash(sid)});}
const tokenSchema=z.string().min(40).max(4096).regex(/^[A-Za-z0-9_:\-.]+$/);
let cached:{value:string;until:number}|undefined, pending:Promise<string>|undefined;
async function accessToken(){
 if(cached&&cached.until>Date.now()+60000)return cached.value;
 if(pending)return pending;
 pending=(async()=>{
  if(!settingsValue)throw Error("Push disabled");
  const now=Math.floor(Date.now()/1000),enc=(v:unknown)=>Buffer.from(JSON.stringify(v)).toString("base64url");
  const claim=enc({alg:"RS256",typ:"JWT"})+"."+enc({iss:settingsValue.account.client_email,scope:"https://www.googleapis.com/auth/firebase.messaging",aud:"https://oauth2.googleapis.com/token",iat:now,exp:now+3600});
  const assertion=claim+"."+sign("RSA-SHA256",Buffer.from(claim),settingsValue.key).toString("base64url");
  const response=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion}),signal:AbortSignal.timeout(8000)});
  const data=await response.json();
  if(!response.ok||typeof data.access_token!=="string")throw Error("FCM authorization failed");
  cached={value:data.access_token,until:Date.now()+Math.min(Number(data.expires_in)||3600,3600)*1000};
  return cached.value;
 })();
 try{return await pending;}finally{pending=undefined;}
}
type Kind="message"|"group"|"audio"|"video"|"activity"|"missed"|"test";
const preferenceSchema=z.object({
 message:z.boolean().default(true),group:z.boolean().default(true),audio:z.boolean().default(true),video:z.boolean().default(true),
 missed:z.boolean().default(true),like:z.boolean().default(true),comment:z.boolean().default(true),follow:z.boolean().default(true),mention:z.boolean().default(true),
 showName:z.boolean().default(false),showPreview:z.boolean().default(false),showAvatar:z.boolean().default(false),
 sound:z.boolean().default(true),vibration:z.boolean().default(true),quiet:z.boolean().default(false)
}).strict();
type Preferences=z.infer<typeof preferenceSchema>;
const defaults=preferenceSchema.parse({});
const prefSchema=new Schema({userId:{type:Schema.Types.ObjectId,required:true,unique:true},
 values:{type:Schema.Types.Mixed,default:()=>({...defaults})},muted:{type:[String],default:[]}
},{timestamps:true});
const PushPreference=mongoose.model("PushPreference",prefSchema);
async function preferences(userId:string){
 const p=await PushPreference.findOne({userId}).lean();
 return {values:preferenceSchema.parse(p?.values??{}),muted:p?.muted??[]};
}
type Detail={text?:string;image?:boolean;groupName?:string;chatId?:string;eventId?:string;activity?:"like"|"comment"|"follow"|"mention";callKind?:"audio"|"video"};
const content:Record<Kind,string>={message:"You have a new message.",group:"You have a new group message.",audio:"Incoming audio call. Open ConnectLoop to answer.",video:"Incoming video call. Open ConnectLoop to answer.",activity:"You have new activity.",missed:"You have a missed call.",test:"This is your ConnectLoop test notification."};
const activityText={like:"liked your post.",comment:"commented on your post.",follow:"followed you or requested to follow.",mention:"mentioned you."};
function target(path:string){return /^\/(?:calls|groups(?:\?chat=[a-f0-9]{24})?|notifications|settings|messages\/[a-f0-9]{24}|posts\/[a-f0-9]{24})$/.test(path)?path:"/notifications";}
function clean(value:string,max:number){return value.replace(/[\u0000-\u001f\u007f]/g," ").replace(/\s+/g," ").trim().slice(0,max);}
// Counts use the existing receipt markers rather than counting push attempts.
// Never expose another account's messages, or increment on duplicate sends.
async function chatUnread(userId:string,kind:Kind,id?:string){
 if(!id||!["message","group"].includes(kind))return 0;
 if(kind==="message"){
  const receipt=await DirectReceipt.findOne({conversationId:id,userId}).select("lastReadId lastSeenId").lean();
  const seen=[receipt?.lastSeenId,receipt?.lastReadId].filter(Boolean).sort((a,b)=>String(a).localeCompare(String(b))).at(-1);
  return Message.countDocuments({conversationId:id,senderId:{$ne:userId},deletedAt:{$exists:false},...(seen?{_id:{$gt:seen}}:{})});
 }
 const receipt=await mongoose.models.GroupReceipt.findOne({groupId:id,userId}).select("lastReadId").lean() as {lastReadId:mongoose.Types.ObjectId}|null;
 return mongoose.models.GroupMessage.countDocuments({groupId:id,senderId:{$ne:userId},...(receipt?{_id:{$gt:receipt.lastReadId}}:{})});
}
const badgeUrl="/api/v1/push/badge.png";
type Alert={title:string;body:string;icon:string;tag:string;silent:boolean;vibrate:boolean;unread:number};
function alertFor(kind:Kind,path:string,p:Preferences,d:Detail={},actor?:{displayName:string;avatarMediaId?:unknown;_id:unknown},unread=0):Alert{
 const name=p.showName&&actor?clean(actor.displayName,60):"";
 const group=p.showName&&d.groupName?clean(d.groupName,60):"";
 const title=group||name||"ConnectLoop";
 let body=content[kind];
 if(kind==="activity"&&name&&d.activity)body=name+" "+activityText[d.activity];
 if(kind==="missed"&&name)body="Missed "+(d.callKind??"")+" call from "+name+".";
 if((kind==="message"||kind==="group")&&p.showPreview){
  const preview=clean(d.text??"",160)|| (d.image?"Sent a photo.":body);
  body=(group&&name?name+": ":"")+preview;
 }
 if((kind==="message"||kind==="group")&&unread>1){
  const summary=(unread>99?"99+":String(unread))+" new messages";
  body=p.showPreview?summary+"\n"+body:summary;
 }
 const identity=d.chatId??d.eventId??target(path);
 // Per-conversation replacement prevents different chats from overwriting one another.
 const tag=kind==="message"||kind==="group"?"cl-"+kind+"-"+hash(identity).slice(0,24):
  kind==="audio"||kind==="video"||kind==="missed"?"cl-call-"+hash(identity).slice(0,24):
  "cl-"+kind+"-"+hash(identity).slice(0,24);
 return {title,body,icon:name&&p.showAvatar&&actor?.avatarMediaId?config.APP_ORIGIN+"/api/v1/users/"+String(actor._id)+"/profile-media/avatar":config.APP_ORIGIN+"/favicon.svg",tag,silent:!p.sound,vibrate:p.sound&&p.vibration,unread};
}
async function deliver(token:string,kind:Kind,path:string,alert=alertFor(kind,path,defaults)){
 const bearer=await accessToken();
 const call=kind==="audio"||kind==="video";
 const response=await fetch("https://fcm.googleapis.com/v1/projects/"+settingsValue!.web.projectId+"/messages:send",{
  method:"POST",headers:{Authorization:"Bearer "+bearer,"Content-Type":"application/json"},
  body:JSON.stringify({message:{token,data:{kind,path:target(path),tag:alert.tag,unread:String(alert.unread),sound:alert.silent?"0":"1",vibration:alert.vibrate?"1":"0"},android:{priority:call?"HIGH":"NORMAL",ttl:call?"30s":"300s"},webpush:{headers:{TTL:call?"30":"300",Urgency:call||kind==="message"?"high":"normal"},notification:{title:alert.title,body:alert.body,icon:alert.icon,badge:config.APP_ORIGIN+badgeUrl,tag:alert.tag,silent:alert.silent,...(alert.vibrate?{vibrate:[150,80,150]}:{}),...(!alert.silent?{renotify:true}:{})},fcm_options:{link:config.APP_ORIGIN+target(path)}}}}),signal:AbortSignal.timeout(8000)});
 if(response.ok)return "sent";
 if(response.status===401)cached=undefined;
 const data=await response.json().catch(()=>null);
 if(data?.error?.details?.some((d:any)=>d.errorCode==="UNREGISTERED"))return "gone";
 console.warn("FCM delivery rejected",{status:response.status});
 return "failed";
}
let activeJobs=0;
export async function pushToUser(userId:string,kind:Kind,path:string,actorId?:string,detail:Detail={}){
 if(!enabled||activeJobs>=40||userId===actorId)return;
 activeJobs++;
 try{
  const user=await User.findOne({_id:userId,status:"active"}).select("sessionVersion").lean();
  if(!user)return;
  if(actorId&&await Block.exists({$or:[{blockerId:userId,blockedId:actorId},{blockerId:actorId,blockedId:userId}]}))return;
  const {values:p,muted}=await preferences(userId);
  const category=kind==="activity"?(detail.activity??"like"):kind;
  if(p.quiet||(category!=="test"&&!p[category]))return;
  if((kind==="message"||kind==="group")&&detail.chatId&&muted.includes(kind+":"+detail.chatId))return;
  const actor=p.showName&&actorId?await User.findOne({_id:actorId,status:"active"}).select("displayName avatarMediaId").lean():undefined;
  if(p.showName&&actorId&&!actor)return;
  const unread=await chatUnread(userId,kind,detail.chatId);
  const alert=alertFor(kind,path,p,detail,actor??undefined,unread);
  const devices=await Device.find({userId,sessionVersion:user.sessionVersion??0,expiresAt:{$gt:new Date()}}).select("+token").sort({updatedAt:-1}).limit(5);
  if(!devices.length){console.info("FCM event skipped",{kind,reason:"no active receiver device"});return;}
  const results=await Promise.allSettled(devices.map(async d=>{
    const result=await deliver(d.token,kind,path,alert);
    if(result==="gone")await Device.deleteOne({_id:d._id,userId,sessionHash:d.sessionHash});
    return result;
  }));
  // Aggregate outcomes only: no user IDs, tokens, credentials or message text.
  console.info("FCM event delivery",{kind,devices:devices.length,
    accepted:results.filter(r=>r.status==="fulfilled"&&r.value==="sent").length,
    expired:results.filter(r=>r.status==="fulfilled"&&r.value==="gone").length,
    failed:results.filter(r=>r.status==="rejected"||(r.status==="fulfilled"&&r.value==="failed")).length});
 }catch{console.warn("Push delivery unavailable.");}finally{activeJobs--;}
}
export const pushRouter=Router();
// Transparent monochrome Android/Chromium notification badge, not account data.
const badgePng=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAABS0lEQVR42u3cQZLCMAxE0VjF/a+c2c6CYgZw0on1/jZliLotCcVFtg0AAAAAAAAAAACHMs76on3f99uJM8a4tQF3FP1sMwbhs0YU8bPxFfGzcRbxs/EW8bNxF/Gz8deGKGX3Z7NABtw5AxA0QPmZo4cMUIIYAAYwAAxgABjAAJzMI30Dv89Y350mU2unxn/26P1MgHc/O7X2m5iUID3g/zvl1fXUWk1YBmAZA/5qdq+up9bKgEWJ/QxdcQ74pInHDVhqN5sDNGEwgAFgAAPAAAbgSAMSj25XG8JkgBKESqSd8iMD1ilB3bPg2/jrCjfRVfypJaibCbPirSveVBfxD2nCq5swOz4vbApvLK8sC2dzpFx8asaK5a3sRga0buxFfAa0niuK+AxoK/4lDej2TOlBeBnQ+kyhiN/YAGfKIfy5AwAAAAAAAAC68QMqg5ykwX8jtwAAAABJRU5ErkJggg==","base64");
pushRouter.get(badgeUrl.replace("/api/v1",""),(_req,res)=>res.type("png").set("Cache-Control","public, max-age=86400").send(badgePng));
// Only public Firebase identifiers are served; never the service account.
pushRouter.get("/push/config.js",(_req,res)=>res.type("application/javascript").send("self.CL_FIREBASE_CONFIG="+JSON.stringify(settingsValue?.web??null)+";"));
pushRouter.use("/push",auth);
pushRouter.get("/push/config",(_req,res)=>res.json({enabled,...(settingsValue?{web:settingsValue.web,vapid:settingsValue.vapid}:{})}));
pushRouter.get("/push/unread",wrap(async(req,res)=>{
 const viewer=me(req);
 const blocks=await Block.find({$or:[{blockerId:viewer},{blockedId:viewer}]}).select("blockerId blockedId").lean();
 const blocked=blocks.map(b=>String(b.blockerId)===String(viewer)?b.blockedId:b.blockerId);
 // Use the same receipt comparison as chatUnread/inbox, without a correlated
 // nested aggregation. Bound each page and use the compound message index.
 const blockedIds=new Set(blocked.map(String));
 let after:mongoose.Types.ObjectId|undefined,count=0;
 for(;;){
   const chats=await Conversation.find({members:viewer,...(after?{_id:{$gt:after}}:{})})
     .select("members").sort({_id:1}).limit(100).lean();
   if(!chats.length)break;
   const peers=chats.flatMap(c=>c.members.filter(m=>String(m)!==String(viewer)&&!blockedIds.has(String(m))));
   const [active,receipts]=await Promise.all([
     User.find({_id:{$in:peers},status:"active"}).select("_id").lean(),
     DirectReceipt.find({conversationId:{$in:chats.map(c=>c._id)},userId:viewer}).select("conversationId lastSeenId lastReadId").lean()
   ]);
   const allowed=new Set(active.map(u=>String(u._id)));
   const byChat=new Map(receipts.map(r=>[String(r.conversationId),r]));
   const filters=chats.flatMap(c=>{
     const peer=c.members.find(m=>String(m)!==String(viewer));
     if(!peer||!allowed.has(String(peer)))return [];
     const receipt=byChat.get(String(c._id));
     const seen=[receipt?.lastSeenId,receipt?.lastReadId].filter(Boolean).sort((a,b)=>String(a).localeCompare(String(b))).at(-1);
     return [{conversationId:c._id,senderId:peer,...(seen?{_id:{$gt:seen}}:{})}];
   });
   if(filters.length)count+=(await Message.distinct("conversationId",{deletedAt:{$exists:false},$or:filters})).length;
   after=chats.at(-1)!._id;
   if(chats.length<100)break;
 }
 res.json({directChats:count});
}));
pushRouter.get("/push/preferences",wrap(async(req,res)=>{res.json(await preferences(String(me(req))));}));
pushRouter.patch("/push/preferences",wrap(async(req,res)=>{
 const patch=preferenceSchema.partial().parse(req.body);
 const updates=Object.fromEntries(Object.entries(patch).map(([key,value])=>["values."+key,value]));
 if(Object.keys(updates).length)await PushPreference.updateOne({userId:me(req)},{$set:updates},{upsert:true,setDefaultsOnInsert:false});
 res.json(await preferences(String(me(req))));
}));
pushRouter.put("/push/mute",wrap(async(req,res)=>{
 const {kind,id,muted}=z.object({kind:z.enum(["message","group"]),id:z.string().regex(/^[a-f0-9]{24}$/),muted:z.boolean()}).strict().parse(req.body);
 const userId=me(req),key=kind+":"+id;
 if(muted){
  const model=mongoose.models[kind==="message"?"Conversation":"Group"];
  if(!model||!await model.exists({_id:id,members:userId}))throw new HttpError(404,"Chat unavailable.");
  await PushPreference.updateOne({userId},{$setOnInsert:{values:defaults}},{upsert:true});
  const result=await PushPreference.updateOne({userId,$or:[{muted:key},{$expr:{$lt:[{$size:{$ifNull:["$muted",[]]}},200]}}]},{$addToSet:{muted:key}});
  if(!result.matchedCount)throw new HttpError(400,"Mute limit reached.");
 }else await PushPreference.updateOne({userId},{$pull:{muted:key}});
 res.json(await preferences(String(userId)));
}));
const limit=rateLimit({windowMs:60000,limit:10,keyGenerator:req=>String(req.session.userId),standardHeaders:true,legacyHeaders:false,message:{error:"Too many push requests."}});
pushRouter.put("/push/device",limit,wrap(async(req,res)=>{
 if(!enabled)throw new HttpError(503,"Push notifications are not configured.");
 const {token}=z.object({token:tokenSchema}).strict().parse(req.body);
 const userId=me(req),sessionHash=hash(req.sessionID),tokenHash=hash(token);
 // One browser token is attached to just one signed-in account/session.
 await Device.findOneAndUpdate({tokenHash},{$set:{userId,token,sessionHash,sessionVersion:req.session.sessionVersion??0,expiresAt:new Date(Date.now()+7*86400000)}},{upsert:true});
 const older=await Device.find({userId}).sort({updatedAt:-1}).skip(5).select("_id").limit(100);
 if(older.length)await Device.deleteMany({userId,_id:{$in:older.map(d=>d._id)}});
 res.json({registered:true});
}));
pushRouter.delete("/push/device",wrap(async(req,res)=>{
 const {token}=z.object({token:tokenSchema}).strict().parse(req.body);
 await Device.deleteOne({userId:me(req),sessionHash:hash(req.sessionID),tokenHash:hash(token)});
 res.status(204).end();
}));
pushRouter.delete("/push/session",wrap(async(req,res)=>{await unlinkPushSession(req.sessionID);res.status(204).end();}));
pushRouter.post("/push/test",limit,wrap(async(req,res)=>{
 if(!enabled)throw new HttpError(503,"Push notifications are not configured.");
 const {token}=z.object({token:tokenSchema}).strict().parse(req.body);
 const d=await Device.findOne({userId:me(req),sessionHash:hash(req.sessionID),sessionVersion:req.session.sessionVersion??0,tokenHash:hash(token),expiresAt:{$gt:new Date()}}).select("+token");
 if(!d)throw new HttpError(404,"Enable notifications on this device first.");
 let result;try{result=await deliver(d.token,"test","/settings");}catch{throw new HttpError(503,"Push provider unavailable. Check server configuration.");}
 if(result==="gone"){await Device.deleteOne({_id:d._id});throw new HttpError(409,"Registration expired. Enable notifications again.");}
 if(result!=="sent")throw new HttpError(503,"Push provider rejected the test.");
 res.json({accepted:true});
}));
