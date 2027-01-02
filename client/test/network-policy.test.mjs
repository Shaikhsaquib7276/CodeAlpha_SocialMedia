import test from "node:test";
import assert from "node:assert/strict";
import { ApiError, NetworkError, isTransientApiError, retryRead, api } from "../src/api.ts";

test("only bounded transient query failures retry", () => {
  for (const status of [408,500,502,503,504]) {
    assert.equal(retryRead(0,new ApiError("temporary",status)),true);
    assert.equal(retryRead(2,new ApiError("temporary",status)),false);
  }
  for (const status of [400,401,403,404,409,429])
    assert.equal(isTransientApiError(new ApiError("permanent",status)),false);
  assert.equal(retryRead(1,new NetworkError()),true);
  assert.equal(retryRead(0,new DOMException("Cancelled","AbortError")),false);
});
test("API preserves HTTP status and sends a cancellation signal", async (t) => {
  t.mock.method(globalThis,"fetch",async (_url,options)=>{
    assert.ok(options.signal instanceof AbortSignal);
    return new Response(JSON.stringify({error:"Forbidden"}),{status:403});
  });
  await assert.rejects(api("/example"),error=>error instanceof ApiError&&error.status===403);
});
test("network errors are classified without retrying a write inside api",async(t)=>{
  let calls=0;
  t.mock.method(globalThis,"fetch",async()=>{calls++;throw new TypeError("network");});
  await assert.rejects(api("/example","POST",{}),NetworkError);
  assert.equal(calls,1);
});
