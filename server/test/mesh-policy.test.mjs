import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,randomBytes,randomUUID,sign} from "node:crypto";
import {validMeshPacket} from "../src/mesh-policy.mjs";
const rsa=generateKeyPairSync("rsa",{modulusLength:2048});
const ec=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
const b=x=>x.toString("base64url");
const pub=x=>b(x.publicKey.export({format:"der",type:"spki"}));
const card=b(Buffer.from(JSON.stringify({v:1,e:pub(rsa),s:pub(ec)})));
function packet(now=Date.now()){
 const p={id:randomUUID(),from:card,to:"a".repeat(64),created:now,expires:now+86400000,hops:8,wrapped:b(randomBytes(256)),iv:b(randomBytes(12)),cipher:b(randomBytes(64))};
 p.sig=b(sign("sha256",Buffer.from(["id","from","to","created","expires","wrapped","iv","cipher"].map(k=>String(p[k])).join("|")),ec.privateKey));return p;
}
test("accepts valid signed encrypted envelope and mutable bounded hop count",()=>{const p=packet();assert.equal(validMeshPacket(p),true);p.hops=2;assert.equal(validMeshPacket(p),true);p.hops=9;assert.equal(validMeshPacket(p),false);});
test("rejects changed recipient, ciphertext, expiry, signature and extra plaintext field",()=>{for(const [k,v] of Object.entries({to:"b".repeat(64),cipher:b(randomBytes(64)),expires:0,sig:b(randomBytes(64)),text:"leak"})){const p=packet();p[k]=v;assert.equal(validMeshPacket(p),false);}});
test("rejects expired and future packets",()=>{assert.equal(validMeshPacket(packet(Date.now()-86400001)),false);assert.equal(validMeshPacket(packet(Date.now()+180000)),false);});
