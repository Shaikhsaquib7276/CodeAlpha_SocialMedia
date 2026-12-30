import {Router} from "express";
import {z} from "zod";
import {User,Post,Comment,Reaction} from "./models.js";
import {auth,wrap,me,oid,HttpError,objectId} from "./http.js";
import {signal} from "./realtime.js";
export const adminRouter=Router();
adminRouter.use("/admin",auth,wrap(async(req,_res,next)=>{
  if(!await User.exists({_id:me(req),role:"admin",status:"active"}))throw new HttpError(403,"Administrator access required.");
  next();
}));
adminRouter.get("/admin/overview",wrap(async(_req,res)=>{
  const since=new Date(Date.now()-7*86400000);
  const [users,active,suspended,posts,reels,newUsers,newPosts,newComments]=await Promise.all([
    User.countDocuments(),User.countDocuments({status:"active"}),User.countDocuments({status:"suspended"}),
    Post.countDocuments({status:"active"}),Post.countDocuments({status:"active",videoId:{$exists:true,$ne:null}}),
    User.countDocuments({createdAt:{$gte:since}}),Post.countDocuments({createdAt:{$gte:since},status:"active"}),Comment.countDocuments({createdAt:{$gte:since}})
  ]);
  res.json({users,active,suspended,posts,reels,newUsers,newPosts,newComments});
}));
adminRouter.get("/admin/users",wrap(async(req,res)=>{
  const q=z.string().trim().max(80).default("").parse(req.query.q);
  const status=z.enum(["all","active","suspended"]).default("all").parse(req.query.status);
  const before=req.query.before?oid(req.query.before):undefined;
  const escaped=q.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
  const rows=await User.find({...(before?{_id:{$lt:before}}:{}),...(status!=="all"?{status}:{}),...(q?{$or:[{username:{$regex:escaped,$options:"i"}},{displayName:{$regex:escaped,$options:"i"}}]}:{})})
    .select("username displayName role status createdAt emailVerified").sort({_id:-1}).limit(31).lean();
  res.json({items:rows.slice(0,30).map(u=>({id:String(u._id),username:u.username,displayName:u.displayName,role:u.role,status:u.status,createdAt:u.createdAt,emailVerified:u.emailVerified})),nextCursor:rows.length>30?String(rows[29]._id):null});
}));
adminRouter.get("/admin/users/:id",wrap(async(req,res)=>{
  const id=oid(req.params.id);
  const user=await User.findById(id).select("username displayName role status createdAt emailVerified +accountActions").lean();
  if(!user)throw new HttpError(404,"Account unavailable.");
  const [posts,comments,reactions]=await Promise.all([Post.countDocuments({authorId:id,status:"active"}),Comment.countDocuments({authorId:id}),Reaction.countDocuments({userId:id})]);
  res.json({id:String(user._id),username:user.username,displayName:user.displayName,role:user.role,status:user.status,createdAt:user.createdAt,emailVerified:user.emailVerified,activity:{posts,comments,reactions},actions:(user.accountActions??[]).slice().reverse().map(a=>({action:a.action,note:a.note,at:a.at,actorId:String(a.actorId)}))});
}));
adminRouter.patch("/admin/users/:id",wrap(async(req,res)=>{
  const id=oid(req.params.id),actor=me(req);
  const {action,note}=z.object({action:z.enum(["suspend","reactivate","sign-out"]),note:z.string().trim().min(3).max(500)}).strict().parse(req.body);
  if(String(id)===String(actor))throw new HttpError(403,"You cannot modify your own account.");
  const filter={_id:id,role:"user",...(action==="suspend"?{status:"active"}:action==="reactivate"?{status:"suspended"}:{})};
  const set=action==="suspend"?{status:"suspended"}:action==="reactivate"?{status:"active"}:{};
  const result=await User.updateOne(filter,{$set:set,$inc:{sessionVersion:1},$push:{accountActions:{$each:[{actorId:actor,action,note,at:new Date()}],$slice:-50}}});
  if(!result.matchedCount)throw new HttpError(409,"Account unavailable, already in this state, or protected staff account.");
  void signal(String(id));
  res.json({ok:true});
}));
