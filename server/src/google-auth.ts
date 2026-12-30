import {Router} from "express";
import {createHash,randomBytes,timingSafeEqual} from "node:crypto";
import bcrypt from "bcryptjs";
import {z} from "zod";
import rateLimit from "express-rate-limit";
import {User} from "./models.js";
import {config} from "./config.js";
import {auth,me,rotate,wrap,HttpError} from "./http.js";

declare module "express-session" {
 interface SessionData {
  googleFlow?: {state:string;verifier:string;expires:number;linkUser?:string;version?:number};
 }
}
export const googleRouter=Router();
const clientId=process.env.GOOGLE_CLIENT_ID?.trim(),clientSecret=process.env.GOOGLE_CLIENT_SECRET?.trim();
const enabled=!!(clientId&&clientSecret);
const callback=config.APP_ORIGIN+"/api/v1/auth/google/callback";
const limit=rateLimit({windowMs:15*60000,limit:20,standardHeaders:true,legacyHeaders:false});
const identity=z.object({sub:z.string().min(1).max(255),email:z.string().email().max(254).transform(v=>v.toLowerCase()),email_verified:z.literal(true),name:z.string().optional(),hd:z.string().optional()});
const save=(req:import("express").Request)=>new Promise<void>((resolve,reject)=>req.session.save(e=>e?reject(e):resolve()));
googleRouter.get("/google/config",wrap(async(req,res)=>{
 const user=req.session.userId?await User.findOne({_id:req.session.userId,status:"active",sessionVersion:req.session.sessionVersion??0}).select("+googleSub"):null;
 res.json({enabled,linked:!!user?.googleSub});
}));
async function start(req:import("express").Request,linkUser?:string){
 if(!enabled)throw new HttpError(503,"Google sign-in is not configured.");
 const state=randomBytes(32).toString("base64url"),verifier=randomBytes(48).toString("base64url");
 req.session.googleFlow={state,verifier,expires:Date.now()+10*60000,...(linkUser?{linkUser,version:req.session.sessionVersion??0}:{})};
 await save(req);
 const url=new URL("https://accounts.google.com/o/oauth2/v2/auth");
 url.search=new URLSearchParams({client_id:clientId!,redirect_uri:callback,response_type:"code",scope:"openid email profile",state,code_challenge:createHash("sha256").update(verifier).digest("base64url"),code_challenge_method:"S256",prompt:"select_account"}).toString();
 return url.href;
}
googleRouter.post("/google/start",limit,wrap(async(req,res)=>{
 if(req.session.userId)throw new HttpError(409,"Sign out first or link Google in Settings.");
 res.json({url:await start(req)});
}));
googleRouter.post("/google/link",auth,limit,wrap(async(req,res)=>{
 const {password}=z.object({password:z.string().min(1).max(72).refine(v=>Buffer.byteLength(v)<=72)}).strict().parse(req.body);
 const u=await User.findById(me(req)).select("+passwordHash +googleSub");
 if(!u||!await bcrypt.compare(password,u.passwordHash))throw new HttpError(401,"Incorrect password.");
 if(u.googleSub)throw new HttpError(409,"Google is already connected.");
 res.json({url:await start(req,String(u._id))});
}));
googleRouter.get("/google/callback",limit,wrap(async(req,res)=>{
 const flow=req.session.googleFlow;
 delete req.session.googleFlow;
 await save(req);
 const destination=flow?.linkUser?"/settings":"/";
 const fail=(reason:string)=>res.redirect(303,config.APP_ORIGIN+destination+"#google="+reason);
 if(!enabled||!flow||flow.expires<Date.now()||typeof req.query.state!=="string"||! /^[A-Za-z0-9_-]{43}$/.test(req.query.state)||req.query.state.length!==flow.state.length||!timingSafeEqual(Buffer.from(req.query.state),Buffer.from(flow.state)))return fail("invalid");
 if(typeof req.query.code!=="string"||!req.query.code||req.query.code.length>4096)return fail("canceled");
 try{
  // Exchange the one-time code directly with Google's fixed TLS endpoint,
  // then obtain identity from Google's authenticated OIDC UserInfo endpoint.
  // No user-supplied ID, email, access token or redirect URI is trusted.
  const tokenResponse=await fetch("https://oauth2.googleapis.com/token",{method:"POST",body:new URLSearchParams({code:req.query.code,client_id:clientId!,client_secret:clientSecret!,redirect_uri:callback,grant_type:"authorization_code",code_verifier:flow.verifier}),redirect:"error",signal:AbortSignal.timeout(10000)});
  const tokens=await tokenResponse.json();
  if(!tokenResponse.ok||typeof tokens.access_token!=="string"||!tokens.access_token)return fail("provider");
  const userResponse=await fetch("https://openidconnect.googleapis.com/v1/userinfo",{headers:{Authorization:"Bearer "+tokens.access_token},redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!userResponse.ok)return fail("provider");
  const parsed=identity.safeParse(await userResponse.json());
  if(!parsed.success)return fail("unverified");
  const g=parsed.data;
  const authoritative=g.email.endsWith("@gmail.com")||!!g.hd;
  if(flow.linkUser){
   if(req.session.userId!==flow.linkUser||(req.session.sessionVersion??0)!==flow.version)return fail("invalid");
   const u=await User.findOne({_id:flow.linkUser,status:"active",sessionVersion:flow.version,email:g.email}).select("+googleSub");
   if(!u||u.googleSub)return fail("link");
   const updated=await User.findOneAndUpdate({_id:u._id,status:"active",sessionVersion:flow.version,googleSub:{$exists:false}},{$set:{googleSub:g.sub,...(authoritative?{emailVerified:true}:{})}},{new:true});
   if(!updated)return fail("link");
   return res.redirect(303,config.APP_ORIGIN+"/settings#google=linked");
  }
  if(req.session.userId)return fail("invalid");
  let user=await User.findOne({googleSub:g.sub}).select("+googleSub");
  if(!user){
   // Never silently merge accounts using email, even if Google verifies it.
   if(await User.exists({email:g.email}))return fail("existing");
   // Third-party Google email ownership may be stale. Require an authoritative
   // Gmail/Workspace address for automatic account creation.
   if(!authoritative)return fail("unverified");
   const prefix=g.email.split("@")[0].toLowerCase().replace(/[^a-z0-9_]/g,"").slice(0,14)||"member";
   const username=prefix+"_"+randomBytes(4).toString("hex");
   try{user=await User.create({email:g.email,username,displayName:(g.name?.trim()||prefix).slice(0,60),googleSub:g.sub,emailVerified:true,passwordHash:await bcrypt.hash(randomBytes(32).toString("base64url"),12)});}
   catch(e:any){if(e.code!==11000)throw e;user=await User.findOne({googleSub:g.sub}).select("+googleSub");if(!user)return fail("existing");}
  }
  if(user.status!=="active")return fail("unavailable");
  await rotate(req,String(user._id),user.sessionVersion??0);
  return res.redirect(303,config.APP_ORIGIN+"/");
 }catch{
  // No provider response, authorization code, token, or credentials in logs.
  console.warn("Google authentication failed");
  return fail("provider");
 }
}));
