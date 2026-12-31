import {createPublicKey,verify} from "node:crypto";
const life=86400000;
const base64=/^[A-Za-z0-9_-]+$/;
export function validMeshPacket(p,now=Date.now()){
 try{
  if(!p||typeof p!=="object"||Array.isArray(p))return false;
  if(Object.keys(p).sort().join(",")!=="cipher,created,expires,from,hops,id,iv,sig,to,wrapped")return false;
  if(JSON.stringify(p).length>7000||typeof p.id!=="string"||!/^[a-f0-9-]{36}$/.test(p.id)||typeof p.to!=="string"||!/^[a-f0-9]{64}$/.test(p.to))return false;
  if(!Number.isSafeInteger(p.created)||!Number.isSafeInteger(p.expires)||p.created<=now-life||p.created>now+120000||p.expires!==p.created+life||p.expires<=now||!Number.isInteger(p.hops)||p.hops<0||p.hops>8)return false;
  for(const k of ["from","wrapped","iv","cipher","sig"])if(typeof p[k]!=="string"||!base64.test(p[k]))return false;
  if(p.from.length>1800||Buffer.from(p.iv,"base64url").length!==12||Buffer.from(p.wrapped,"base64url").length!==256||Buffer.from(p.cipher,"base64url").length<16||Buffer.from(p.cipher,"base64url").length>4096||p.sig.length>200)return false;
  const c=JSON.parse(Buffer.from(p.from,"base64url").toString("utf8"));
  if(c.v!==1||typeof c.e!=="string"||typeof c.s!=="string"||!base64.test(c.e)||!base64.test(c.s))return false;
  const ek=createPublicKey({key:Buffer.from(c.e,"base64url"),format:"der",type:"spki"});
  const sk=createPublicKey({key:Buffer.from(c.s,"base64url"),format:"der",type:"spki"});
  if(ek.asymmetricKeyType!=="rsa"||ek.asymmetricKeyDetails?.modulusLength!==2048||sk.asymmetricKeyType!=="ec"||sk.asymmetricKeyDetails?.namedCurve!=="prime256v1")return false;
  const signed=["id","from","to","created","expires","wrapped","iv","cipher"].map(k=>String(p[k])).join("|");
  return verify("sha256",Buffer.from(signed),sk,Buffer.from(p.sig,"base64url"));
 }catch{return false;}
}
