import test from "node:test";
import assert from "node:assert/strict";
import {mediaRetryOffset,readAudioTimeline,waveformBarClass} from "../apps/web/lib/media-timeline.ts";

function audioTiming(duration,currentTime,ranges=[]){
 return {duration,currentTime,buffered:{length:ranges.length,start:index=>ranges[index][0],end:index=>ranges[index][1]}};
}

test("audio timeline waits for finite duration and bounds actual playback position",()=>{
 assert.equal(readAudioTimeline(audioTiming(NaN,0)),null);
 assert.equal(readAudioTimeline(audioTiming(Infinity,0)),null);
 assert.equal(readAudioTimeline(audioTiming(0,0)),null);
 assert.equal(readAudioTimeline(audioTiming(4,NaN)),null);
 assert.deepEqual(readAudioTimeline(audioTiming(4,-1)),{elapsed:0,duration:4,buffered:[]});
 assert.deepEqual(readAudioTimeline(audioTiming(4,4.1)),{elapsed:4,duration:4,buffered:[]});
});

test("waveform distinguishes played, buffered and unbuffered spans with gaps",()=>{
 const timeline=readAudioTimeline(audioTiming(4,1,[[-2,1.1],[2,5],[Infinity,Infinity],[3,2]]));
 assert.deepEqual(timeline,{elapsed:1,duration:4,buffered:[[0,1.1],[2,4]]});
 assert.deepEqual(Array.from({length:4},(_,index)=>waveformBarClass(index,4,timeline)),
  ["played",undefined,"buffered","buffered"]);
 assert.equal(waveformBarClass(0,4,null),undefined);
 assert.equal(waveformBarClass(3,4,readAudioTimeline(audioTiming(4,4))),"played");
});

test("media retry can restore real elapsed time only inside the newly decoded clip",()=>{
 assert.equal(mediaRetryOffset(1.375,4),1.375);
 for(const elapsed of [0,-1,4,5,Infinity,NaN])assert.equal(mediaRetryOffset(elapsed,4),null);
 for(const duration of [0,-1,Infinity,NaN])assert.equal(mediaRetryOffset(1,duration),null);
});
