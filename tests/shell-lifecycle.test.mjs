import test from "node:test";
import assert from "node:assert/strict";
import {canGoBack,isOnline,offlineMessage,pauseMediaElements,playingMedia,recoveredMessage} from "../apps/web/lib/shell-lifecycle.ts";

function fakeDocument(elements){
 return {querySelectorAll:(selectors)=>{
  assert.equal(selectors,"audio,video");
  return {forEach:(callback)=>{for(const element of elements)callback(element);}};
 }};
}
const media=(paused,ended=false)=>({paused,ended,pause(){this.paused=true;}});

test("連線狀態讀取與離線訊息",()=>{
 assert.equal(isOnline({onLine:true}),true);
 assert.equal(isOnline({onLine:false}),false);
 assert.equal(isOnline(undefined),true);
 assert.equal(offlineMessage(true),"");
 assert.equal(offlineMessage(false),"目前離線，內容可能不是最新版。");
 assert.equal(recoveredMessage(),"連線已恢復。");
});

test("播放中媒體收集只取未暫停且未結束的元素",()=>{
 const a=media(false),b=media(true),c=media(false,true),d=media(false);
 const found=playingMedia(fakeDocument([a,b,c,d]));
 assert.deepEqual(found,[a,d]);
});

test("暫停全部播放中媒體並回報數量",()=>{
 const a=media(false),b=media(false);
 assert.equal(pauseMediaElements(playingMedia(fakeDocument([a,b]))),2);
 assert.equal(a.paused,true);
 assert.equal(b.paused,true);
 assert.equal(pauseMediaElements([a]),0);
});

test("單一元素暫停失敗不中斷其餘清理",()=>{
 const bad={paused:false,ended:false,pause(){throw new Error("refused");}};
 const good=media(false);
 assert.equal(pauseMediaElements([bad,good]),1);
 assert.equal(good.paused,true);
});

test("返回控制只在歷史存在上一頁時提供",()=>{
 assert.equal(canGoBack({length:1}),false);
 assert.equal(canGoBack({length:2}),true);
});
