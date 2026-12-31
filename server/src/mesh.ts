import {Router} from "express";
import mongoose from "mongoose";
import {z} from "zod";
import {auth,me,wrap,HttpError} from "./http.js";
import {validMeshPacket} from "./mesh-policy.mjs";
const schema=new mongoose.Schema({
 packetId:{type:String,required:true,unique:true},
 route:{type:String,required:true,index:true},
 uploader:{type:String,required:true,index:true},
 expiresAt:{type:Date,required:true,index:{expires:0}},
 wire:{type:String,required:true}
},{timestamps:true,versionKey:false});
schema.index({route:1,createdAt:-1});
const Packet=mongoose.model("MeshPacket",schema);
export async function initMesh(){if(process.env.LOOPMESH_ENABLED==="1")await Packet.init();}
export const meshRouter=Router();
meshRouter.use("/mesh",(_req,res,next)=>{
 if(process.env.LOOPMESH_ENABLED!=="1"){res.status(404).json({error:"LoopMesh gateway is disabled."});return;}
 next();
},auth);
const requestSchema=z.object({
 packets:z.array(z.unknown()).max(4),
 wants:z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(8),
 seen:z.array(z.string().regex(/^[a-f0-9-]{36}$/)).max(128)
}).strict();
meshRouter.post("/mesh/exchange",wrap(async(req,res)=>{
 const body=requestSchema.parse(req.body);
 const uploader=String(me(req)),now=new Date();
 const accepted:string[]=[];
 // Every gateway is authenticated; route identifiers are public-key fingerprints,
 // not account IDs. The gateway sees only signed ciphertext and routing metadata.
 let remaining=Math.max(0,200-await Packet.countDocuments({uploader,expiresAt:{$gt:now}}));
 for(const value of body.packets){
  if(!validMeshPacket(value))throw new HttpError(400,"Invalid mesh packet.");
  const p=value as {id:string;to:string;expires:number;sig:string};
  const existing=await Packet.findOne({packetId:p.id}).lean();
  if(existing){if(JSON.parse(existing.wire).sig===p.sig)accepted.push(p.id);continue;}
  if(remaining<=0)continue;
  if(await Packet.countDocuments({route:p.to,expiresAt:{$gt:now}})>=128)continue;
  try{
   await Packet.create({packetId:p.id,route:p.to,uploader,expiresAt:new Date(p.expires),wire:JSON.stringify(value)});
   remaining--;accepted.push(p.id);
  }catch(e:any){if(e.code!==11000)throw e;}
 }
 const rows=await Packet.find({route:{$in:[...new Set(body.wants)]},packetId:{$nin:body.seen},expiresAt:{$gt:now}}).sort({createdAt:1}).limit(8).lean();
 res.json({accepted,packets:rows.map(r=>JSON.parse(r.wire))});
}));
