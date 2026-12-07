import Fastify from "fastify";
import {randomUUID} from "node:crypto";

// Every request uses a server-owned correlation ID. Never trust a caller's ID.
export function createPlatformApi() {
 const app=Fastify({logger:false,genReqId:()=>randomUUID(),requestIdHeader:false,bodyLimit:65536});
 app.addHook("onRequest",async(req,reply)=>{
  reply.header("x-request-id",req.id).header("cache-control","no-store").header("x-content-type-options","nosniff");
 });
 app.addHook("onSend",async(req,reply,payload)=>{
  // Route handlers may opt public successful reads into caching, never failures.
  reply.header("x-request-id",req.id).header("x-content-type-options","nosniff");
  if(reply.statusCode>=400){
   const policy=String(reply.getHeader("cache-control")??"");
   reply.header("cache-control",/\bprivate\b/i.test(policy)?"private, no-store":"no-store").removeHeader("etag");
  }
  return payload;
 });
 app.setErrorHandler((err,req,reply)=>{
  // Only known framework input failures receive client error status. Never expose
  // exception strings, validation internals, SQL or arbitrary error status codes.
  const code=err instanceof Error && "code" in err ? err.code : undefined;
  const failure=code==="FST_ERR_CTP_BODY_TOO_LARGE" ? [413,"PAYLOAD_TOO_LARGE"] as const :
   code==="FST_ERR_CTP_INVALID_MEDIA_TYPE" ? [415,"UNSUPPORTED_MEDIA_TYPE"] as const :
   (code==="FST_ERR_CTP_INVALID_JSON_BODY"||code==="FST_ERR_CTP_EMPTY_JSON_BODY"||code==="FST_ERR_CTP_INVALID_CONTENT_LENGTH"||code==="FST_ERR_VALIDATION") ? [400,"INVALID_REQUEST"] as const :
   [503,"STATUS_UNAVAILABLE"] as const;
  return reply.code(failure[0]).send({code:failure[1],requestId:req.id});
 });
 app.setNotFoundHandler((req,reply)=>reply.code(404).send({code:"NOT_FOUND",requestId:req.id}));
 return app;
}
