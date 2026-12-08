"use client";

import {memo,useCallback,useEffect,useRef,useState} from "react";
import {DIALECTS,PLAYBACK_SPEEDS,type MediaCatalog,type MediaItem} from "../../../../packages/platform-contract/media.ts";
import {audioNeedsPlaybackData,mediaRetryOffset,readAudioTimeline,waveformBarClass,type AudioTimeline} from "../../lib/media-timeline.ts";
import {bindAudioSession,setAudioSessionState} from "../../lib/playback-system-controls.ts";
import {emptyQueue,enqueue,jump,next,previous,setMode,savePosition,resumeOffset,type QueueState,type QueueMode} from "../../lib/playback-queue.ts";
const QUEUE_MODE_LABELS:Record<QueueMode,string>={sequential:"循序播放", "loop-all":"全部循環", "loop-one":"單曲循環"};

const MediaRow=memo(function MediaRow({item,index,loading,playing,buffering,timeline,toggle}:{
 item:MediaItem;index:number;loading:boolean;playing:boolean;buffering:boolean;timeline:AudioTimeline|null;toggle:(id:string,index:number)=>Promise<void>;
}){
 const action=loading?"取消載入":playing?"暫停":"播放";
 const name=DIALECTS[item.dialect];
 const elapsed=timeline?.elapsed.toFixed(2);
 const duration=timeline?.duration.toFixed(2);
 return <article className="auth-card media-row">
  <div className="media-row-label"><h3>{name}</h3><small>真人來源音訊 · {(item.durationMs/1000).toFixed(2)} 秒</small></div>
  <div className="media-row-controls">
   <button type="button" className="waveform" aria-label={action+name+"語音"} aria-pressed={playing} aria-busy={loading||buffering} onClick={()=>void toggle(item.id,index)}>
    <span className="wave-bars" aria-hidden="true">{item.waveform.map((value,index)=>
     <span key={index} className={waveformBarClass(index,item.waveform.length,timeline)} style={{height:(Math.max(.06,value)*100)+"%"}}/>)}</span>
    <span className="wave-text">{loading?"載入中，點擊取消":buffering?"緩衝中，點擊暫停":playing?"點擊暫停":"點擊波紋播放"}</span>
   </button>
   {timeline&&<div className="media-time" role="progressbar" aria-label={name+"語音播放進度"} aria-valuemin={0}
    aria-valuenow={timeline.elapsed} aria-valuemax={timeline.duration} aria-valuetext={`已播放 ${elapsed} 秒，總長 ${duration} 秒`}>
    {elapsed} / {duration} 秒
   </div>}
  </div>
 </article>;
});

export function MediaPlayback({catalog}:{catalog:MediaCatalog}){
 const audio=useRef<HTMLAudioElement>(null),current=useRef(""),pending=useRef(false),operation=useRef(0);
 const lastPlaybackTime=useRef(0),restoreTime=useRef<number|null>(null);
 const [selected,setSelected]=useState(""),[playing,setPlaying]=useState(false),[speed,setSpeed]=useState(1);
 const [timeline,setTimeline]=useState<AudioTimeline|null>(null),[message,setMessage]=useState(""),[loading,setLoading]=useState(false);
 const [buffering,setBuffering]=useState(false);
 // 佇列以 ref 為同步真相源：所有變動經 applyQueue 同步更新 ref 與 state，
 // 事件處理器一律讀 queueRef.current，避免閉包內過期快照覆蓋剛儲存的播放位置。
 const queueRef=useRef<QueueState>(emptyQueue("sequential"));
 const [queue,setQueue]=useState<QueueState>(emptyQueue("sequential"));
 function applyQueue(fn:(q:QueueState)=>QueueState){
  queueRef.current=fn(queueRef.current);
  setQueue(queueRef.current);
 }
 useEffect(()=>{
  applyQueue(q=>enqueue(q,catalog.items.map(item=>({id:item.id,durationMs:item.durationMs}))));
 },[catalog]);

 function onPlaybackWaiting(a:HTMLAudioElement){
  if(current.current&&a.currentSrc===a.src&&!pending.current&&audioNeedsPlaybackData(a)){
   setBuffering(true);
   updateTimeline(a);
  }
 }

 function updateTimeline(a:HTMLAudioElement){
  if(!current.current||a.currentSrc!==a.src||a.readyState<1||a.error||restoreTime.current!==null)return;
  const snapshot=readAudioTimeline(a);
  if(snapshot)lastPlaybackTime.current=snapshot.elapsed;
  setTimeline(snapshot);
 }
 function restoreOnMetadata(a:HTMLAudioElement){
  if(!current.current||a.currentSrc!==a.src||a.readyState<1||a.error)return;
  const elapsed=restoreTime.current;
  restoreTime.current=null;
  const target=elapsed===null?null:mediaRetryOffset(elapsed,a.duration);
  if(target!==null){
   try{a.currentTime=target;}
   catch{/* Keep regular playback when the browser refuses a seek. */}
  }
  updateTimeline(a);
 }

 useEffect(()=>{
  const a=audio.current;
  return ()=>{
   operation.current++;
   pending.current=false;
   if(a){a.pause();a.removeAttribute("src");a.load();}
  };
 },[]);
 const toggle=useCallback(async function toggle(id:string,rowIndex?:number,resumeSeconds?:number|null){
  const a=audio.current;if(!a)return;
  if(typeof rowIndex==="number"){
   const index=queueRef.current.items.findIndex(item=>item.id===id);
   if(index<0)return;
   applyQueue(q=>jump(q,index));
  }
  setBuffering(false);
  if(current.current===id&&(pending.current||(!a.error&&!a.paused&&!a.ended))){
   const cancelLoading=pending.current;
   operation.current++;
   pending.current=false;
   if(!cancelLoading)rememberPosition(a);
   a.pause();
   if(cancelLoading){
    current.current="";
    restoreTime.current=null;
    lastPlaybackTime.current=0;
    a.removeAttribute("src");
    a.load();
    setSelected("");
    setTimeline(null);
   }
   setLoading(false);setPlaying(false);
   return;
  }
  const op=++operation.current;
  pending.current=true;
  setMessage("");setLoading(true);setPlaying(false);
  if(current.current!==id){
   // Capture old media position before replacing its source.
   rememberPosition(a);
   const saved=resumeSeconds===undefined?resumeOffset(queueRef.current,id):null;
   a.pause();
   // restoreTime 與 currentTime 同單位（秒）；呼叫端傳入的續播位移已由 ms 轉秒。
   restoreTime.current=resumeSeconds===undefined?(saved===null?null:saved/1000):resumeSeconds;
   lastPlaybackTime.current=0;
   current.current=id;setSelected(id);setTimeline(null);
   a.src="/api/validation/media/"+id;
  }else if(a.error){
   restoreTime.current=lastPlaybackTime.current>0?lastPlaybackTime.current:null;
   a.load();
  }else if(a.ended){
   a.currentTime=0;
   lastPlaybackTime.current=0;
   setTimeline(readAudioTimeline(a));
  }
  a.playbackRate=speed;
  try{
   await a.play();
   if(op===operation.current)setPlaying(!a.paused&&!a.ended);
  }catch{
   if(op===operation.current){restoreTime.current=null;setPlaying(false);setMessage("無法播放來源音訊，請再次點擊波紋重試。");}
  }finally{
   if(op===operation.current){pending.current=false;setLoading(false);}
  }
 },[speed]);
 function rememberPosition(a=audio.current){
  const id=current.current;
  if(!id||!a||a.currentSrc!==a.src||a.readyState<1||a.error||restoreTime.current!==null)return;
  const snapshot=readAudioTimeline(a);
  if(!snapshot)return;
  const ms=Math.round(snapshot.elapsed*1000);
  lastPlaybackTime.current=snapshot.elapsed;
  applyQueue(q=>savePosition(q,id,ms));
 }
 // resumeOffset 回傳毫秒；restoreTime/currentTime 為秒，於此邊界轉換。
 function playQueueItem(target:QueueState,resumeMs:number|null){
  const item=target.items[target.index];
  if(!item)return;
  applyQueue(()=>target);
  void toggle(item.id,undefined,resumeMs==null?null:resumeMs/1000);
 }
 function playNext(){
  rememberPosition();
  const advanced=next(queueRef.current);
  if(advanced.index===queueRef.current.index)return;
  playQueueItem(advanced,null);
 }
 function playPrevious(){
  rememberPosition();
  const stepped=previous(queueRef.current);
  if(stepped.index!==queueRef.current.index){playQueueItem(stepped,resumeOffset(stepped,stepped.items[stepped.index].id));return;}
  const a=audio.current;
  if(a){try{a.currentTime=0;}catch{/* 忽略拒絕 seek 的瀏覽器 */}setTimeline(readAudioTimeline(a));lastPlaybackTime.current=0;}
  applyQueue(()=>stepped);
 }
 function changeQueueMode(value:QueueMode){applyQueue(q=>setMode(q,value));}
 useEffect(()=>{
  if(!selected)return;
  return bindAudioSession(navigator.mediaSession,{
   play:()=>{
    if(current.current===selected&&audio.current?.paused&&!pending.current)void toggle(selected);
   },
   pause:()=>{
    const a=audio.current;
    if(current.current===selected&&a&&(pending.current||(!a.paused&&!a.ended)))void toggle(selected);
   },
  });
 },[selected,toggle]);
 useEffect(()=>{
  if(selected)setAudioSessionState(navigator.mediaSession,playing?"playing":"paused");
 },[selected,playing,toggle]);
 function changeSpeed(value:number){if(!(PLAYBACK_SPEEDS as readonly number[]).includes(value))return;setSpeed(value);if(audio.current)audio.current.playbackRate=value;}
 return <section className="media-list" aria-label="真人語音驗證樣本"><div className="media-list-heading"><div><h2>四方言語音</h2><p>{catalog.items.length} 筆來源樣本 · 尚未完成文化及公開授權複核</p></div>
 <div className="media-queue" role="group" aria-label="播放佇列控制">
  <button type="button" className="media-queue-btn" aria-label="上一首" onClick={playPrevious} disabled={queue.items.length===0}>上一首</button>
  <button type="button" className="media-queue-btn" aria-label="下一首" onClick={playNext} disabled={queue.items.length===0||(queue.mode==="sequential"&&queue.index>=queue.items.length-1)}>下一首</button>
  <label className="media-speed">佇列<select aria-label="播放佇列模式" value={queue.mode} onChange={e=>changeQueueMode(e.target.value as QueueMode)}>{(Object.keys(QUEUE_MODE_LABELS) as QueueMode[]).map(m=><option key={m} value={m}>{QUEUE_MODE_LABELS[m]}</option>)}</select></label>
  <span className="media-queue-position" aria-live="polite">{queue.index>=0?`第 ${queue.index+1} / ${queue.items.length} 首`:`佇列 ${queue.items.length} 首`}</span>
 </div>
 <label className="media-speed">播放速度<select aria-label="播放速度" value={speed} onChange={e=>changeSpeed(Number(e.target.value))}>{PLAYBACK_SPEEDS.map(s=><option key={s} value={s}>{s}×</option>)}</select></label></div>
 <audio ref={audio} preload="none"
  onPause={e=>{
   const a=e.currentTarget;
   if(current.current&&a.paused&&a.currentSrc===a.src&&!pending.current){
    setPlaying(false);setBuffering(false);rememberPosition(a);updateTimeline(a);
   }
  }}
  onEnded={e=>{const a=e.currentTarget;if(current.current&&a.ended&&a.currentSrc===a.src){
   setPlaying(false);setBuffering(false);rememberPosition(a);updateTimeline(a);
   const finishedId=current.current;
   if(queueRef.current.mode==="loop-one"&&finishedId){void toggle(finishedId);return;}
   const advanced=next(queueRef.current);
   if(advanced.index!==queueRef.current.index)playQueueItem(advanced,null);
  }}}
  onWaiting={e=>onPlaybackWaiting(e.currentTarget)}
  onStalled={e=>onPlaybackWaiting(e.currentTarget)}
  onPlaying={e=>{
   const a=e.currentTarget;
   if(current.current&&a.currentSrc===a.src&&!a.paused&&a.readyState>=a.HAVE_FUTURE_DATA)setBuffering(false);
  }}
  onLoadedMetadata={e=>restoreOnMetadata(e.currentTarget)}
  onDurationChange={e=>updateTimeline(e.currentTarget)}
  onProgress={e=>updateTimeline(e.currentTarget)}
  onTimeUpdate={e=>updateTimeline(e.currentTarget)}
  onError={e=>{
   if(!pending.current&&current.current&&e.currentTarget.error){
    setPlaying(false);setBuffering(false);setMessage("無法播放來源音訊，請再次點擊波紋重試。");
   }
  }}/>
 {catalog.items.map((item,qIndex)=>{
  const active=selected===item.id;
  return <MediaRow key={item.id} item={item} index={qIndex} loading={active&&loading} playing={active&&playing} buffering={active&&buffering}
   timeline={active?timeline:null} toggle={toggle}/>;
 })}
 <p role="status" className="media-message">{message||(buffering?"音訊緩衝中，播放位置已保留。":"")}</p></section>;
}
