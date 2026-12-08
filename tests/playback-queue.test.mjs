import test from "node:test";import assert from "node:assert/strict";
import {emptyQueue,enqueue,remove,jump,next,previous,setMode,recordFailure,clearFailure,failedBeyondRetry,savePosition,resumeOffset,setSegments,segmentAt,nextSegment,preloadOrder,MAX_QUEUE,MAX_FAILURES} from "../apps/web/lib/playback-queue.ts";
const mk=(id,ms)=>({id,durationMs:ms});
test("queue enqueue dedupes and caps size",()=>{
 let q=emptyQueue();
 q=enqueue(q,[mk("a",1000),mk("b",2000),mk("a",1000)]);
 assert.equal(q.items.length,2);assert.equal(q.index,0);
 const many=Array.from({length:MAX_QUEUE+5},(_,i)=>mk("i"+i,500));
 const capped=enqueue(q,many);
 assert.equal(capped.items.length,MAX_QUEUE);
});
test("queue remove adjusts index and clears state",()=>{
 let q=enqueue(emptyQueue(),[mk("a",1000),mk("b",2000),mk("c",3000)]);
 q=jump(q,2);q=savePosition(q,"c",1500);q=savePosition(q,"b",999);q=recordFailure(q,"b");
 q=remove(q,"b");
 assert.equal(q.items.length,2);assert.equal(q.index,1);
 assert.equal(q.positions.b,undefined);assert.equal(q.failures.b,undefined);
 assert.equal(q.positions.c,1500);
 const emptied=remove(q,"a");
 assert.equal(emptied.index,0);
 const last=remove(emptied,"c");
 assert.equal(last.index,-1);
});
test("next respects sequential, loop-all and loop-one",()=>{
 let q=enqueue(emptyQueue(),[mk("a",1000),mk("b",2000),mk("c",3000)]);
 q=jump(q,2);
 assert.equal(next(q).index,2);
 assert.equal(next(setMode(q,"loop-all")).index,0);
 const one=setMode(q,"loop-one");
 assert.equal(next(one).index,2);
});
test("previous restarts near start and walks back otherwise",()=>{
 let q=enqueue(emptyQueue(),[mk("a",1000),mk("b",8000),mk("c",3000)]);
 q=jump(q,1);q=savePosition(q,"b",5000);
 const restarted=previous(q);
 assert.equal(restarted.index,1);assert.equal(restarted.positions.b,0);
 q=jump(q,1);q=savePosition(q,"b",2000);
 assert.equal(previous(q).index,0);
 const wrapQ=jump(setMode(enqueue(emptyQueue(),[mk("a",1000),mk("b",8000),mk("c",3000)]),"loop-all"),0);
 assert.equal(previous(wrapQ).index,2);
});
test("failure counting, retry ceiling and clearing",()=>{
 let q=enqueue(emptyQueue(),[mk("a",1000)]);
 assert.equal(failedBeyondRetry(q,"a"),false);
 for(let i=0;i<MAX_FAILURES;i++)q=recordFailure(q,"a");
 assert.equal(failedBeyondRetry(q,"a"),true);
 assert.equal(recordFailure(q,"ghost"),q);
 q=clearFailure(q,"a");
 assert.equal(failedBeyondRetry(q,"a"),false);
});
test("resume offset only returns usable mid positions",()=>{
 let q=enqueue(emptyQueue(),[mk("a",10000)]);
 assert.equal(resumeOffset(q,"a"),null);
 q=savePosition(q,"a",500);
 assert.equal(resumeOffset(q,"a"),null);
 q=savePosition(q,"a",5000);
 assert.equal(resumeOffset(q,"a"),5000);
 q=savePosition(q,"a",12000);
 assert.equal(q.positions.a,10000);
 assert.equal(resumeOffset(q,"a"),null);
});
test("segments validate ordering and answer lookups",()=>{
 let q=enqueue(emptyQueue(),[mk("a",10000)]);
 const bad=setSegments(q,"a",[{id:"s2",startMs:5000,endMs:8000},{id:"s1",startMs:1000,endMs:6000}]);
 assert.equal(bad.segments.a,undefined);
 let seg=setSegments(q,"a",[{id:"s1",startMs:1000,endMs:4000},{id:"s2",startMs:4000,endMs:9000}]);
 assert.equal(segmentAt(seg,"a",2000).id,"s1");
 assert.equal(segmentAt(seg,"a",4500).id,"s2");
 assert.equal(segmentAt(seg,"a",9500),null);
 assert.equal(nextSegment(seg,"a",2000).id,"s2");
 assert.equal(nextSegment(seg,"a",8500),null);
});
test("preload order follows mode",()=>{
 let q=enqueue(emptyQueue(),[mk("a",1000),mk("b",2000),mk("c",3000)]);
 q=jump(q,0);
 assert.deepEqual(preloadOrder(q,2),["b","c"]);
 const loopAll=setMode(q,"loop-all");
 assert.deepEqual(preloadOrder(loopAll,2),["b","c"]);
 q=jump(q,2);
 assert.deepEqual(preloadOrder(setMode(q,"loop-all"),2),["a","b"]);
 assert.deepEqual(preloadOrder(setMode(q,"loop-one"),2),["c"]);
 assert.deepEqual(preloadOrder(emptyQueue()),[]);
});
test("jump rejects invalid indexes",()=>{
 let q=enqueue(emptyQueue(),[mk("a",1000)]);
 assert.equal(jump(q,5),q);
 assert.equal(jump(q,-1),q);
 assert.equal(jump(q,0).index,0);
});

test("duplicate entries do not consume capacity or accept malformed duration",()=>{
 const q=enqueue(emptyQueue(),[...Array.from({length:MAX_QUEUE},()=>mk("a",1000)),mk("b",2000),mk("bad",NaN),mk("negative",-1),mk("",100)]);
 assert.deepEqual(q.items.map(x=>x.id),["a","b"]);
});
test("segments cannot extend beyond the media duration or duplicate a segment ID",()=>{
 const q=enqueue(emptyQueue(),[mk("a",1000)]);
 assert.equal(setSegments(q,"a",[{id:"s",startMs:0,endMs:1001}]),q);
 assert.equal(setSegments(q,"a",[{id:"s",startMs:0,endMs:500},{id:"s",startMs:500,endMs:1000}]),q);
});
test("preloading is bounded and never repeats current or already listed tracks",()=>{
 const q=enqueue(emptyQueue("loop-all"),[mk("a",1000),mk("b",2000)]);
 assert.deepEqual(preloadOrder(q,5),["b"]);
 assert.deepEqual(preloadOrder(q,0),[]);
 assert.deepEqual(preloadOrder(q,Infinity),[]);
 assert.deepEqual(preloadOrder(setMode(q,"loop-one"),0),[]);
});
test("queue state handles inherited object names as item IDs",()=>{
 let q=enqueue(emptyQueue(),[mk("constructor",1000),mk("__proto__",1000)]);
 q=recordFailure(q,"constructor");
 assert.equal(q.failures.constructor,1);
 q=savePosition(q,"__proto__",500);
 assert.equal(q.positions["__proto__"],500);
 assert.equal(failedBeyondRetry(q,"__proto__"),false);
});
