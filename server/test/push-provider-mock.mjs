// Only preloaded by the disposable production-proxy API smoke test.
import assert from "node:assert/strict";
import {appendFile} from "node:fs/promises";
import {createPublicKey,verify} from "node:crypto";
if(process.env.RUN_DISPOSABLE_API_SMOKE!=="1"||process.env.MONGODB_URI!=="mongodb://127.0.0.1:27017/connectloop_ci"||!process.env.CI_PUSH_LOG)throw Error("Refusing mock outside disposable CI.");
const original=globalThis.fetch;
globalThis.fetch=async (input,init)=>{
 const url=String(input);
 if(url==="https://oauth2.googleapis.com/token"&&init.body.get("grant_type")==="authorization_code"){
  assert.equal(init.body.get("client_id"),"ci-google-client");
  assert.equal(init.body.get("client_secret"),"ci-google-secret");
  assert.equal(init.body.get("redirect_uri"),"https://connectloop-ci.onrender.com/api/v1/auth/google/callback");
  assert.match(init.body.get("code_verifier"),/^[A-Za-z0-9_-]{64}$/);
  const code=init.body.get("code");
  assert.match(code,/^ci-google-(new|existing|unverified)$/);
  return Response.json({access_token:code});
 }
 if(url==="https://openidconnect.googleapis.com/v1/userinfo"){
  const code=init.headers.Authorization.slice(7);
  return Response.json({sub:code,email:code==="ci-google-existing"?process.env.CI_GOOGLE_EXISTING_EMAIL:"ci-google-new@gmail.com",email_verified:code!=="ci-google-unverified",name:"Google CI User"});
 }
 if(url==="https://oauth2.googleapis.com/token"){
  const assertion=init.body.get("assertion"),[header,payload,signature]=assertion.split(".");
  const account=JSON.parse(process.env.FCM_SERVICE_ACCOUNT_JSON);
  assert.ok(verify("RSA-SHA256",Buffer.from(header+"."+payload),createPublicKey(account.private_key),Buffer.from(signature,"base64url")));
  const claims=JSON.parse(Buffer.from(payload,"base64url").toString());
  assert.equal(claims.iss,account.client_email);
  assert.equal(claims.scope,"https://www.googleapis.com/auth/firebase.messaging");
  assert.equal(claims.aud,url);
  return Response.json({access_token:"ci-fcm-access-token",expires_in:3600});
 }
 if(url==="https://fcm.googleapis.com/v1/projects/connectloop-ci/messages:send"){
  assert.equal(init.headers.Authorization,"Bearer ci-fcm-access-token");
  const {message}=JSON.parse(init.body);
  assert.match(message.token,/^ci-token-/);
  assert.equal(typeof message.webpush.notification.title,"string");
  assert.equal(typeof message.webpush.notification.silent,"boolean");
  assert.match(message.webpush.notification.tag,/^cl-/);
  assert.equal(message.data.tag,message.webpush.notification.tag);
  const call = ["audio","video"].includes(message.data.kind);
  assert.deepEqual(message.android,{priority:call?"HIGH":"NORMAL",ttl:call?"30s":"300s"});
  assert.equal(message.webpush.headers.TTL,call?"30":"300");
  assert.equal(message.android.notification,undefined);
  assert.match(message.data.unread,/^\d+$/);
  assert.equal(message.webpush.notification.badge,"https://connectloop-ci.onrender.com/api/v1/push/badge.png");
  assert.ok(message.webpush.fcm_options.link.startsWith("https://connectloop-ci.onrender.com/"));
  // Store only synthetic event type and generic text, not token or credentials.
  await appendFile(process.env.CI_PUSH_LOG,JSON.stringify({kind:message.data.kind,unread:Number(message.data.unread),title:message.webpush.notification.title,body:message.webpush.notification.body,link:message.webpush.fcm_options.link,ttl:message.webpush.headers.TTL,tag:message.webpush.notification.tag,silent:message.webpush.notification.silent,icon:message.webpush.notification.icon})+"\n");
  return Response.json({name:"projects/connectloop-ci/messages/ci"});
 }
 return original(input,init);
};
