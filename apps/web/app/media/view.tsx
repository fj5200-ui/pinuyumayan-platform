"use client";

import {memo,useCallback,useEffect,useRef,useState} from "react";
import {DIALECTS,PLAYBACK_SPEEDS,type MediaCatalog,type MediaItem} from "../../../../packages/platform-contract/media.ts";
import {audioNeedsPlaybackData,mediaRetryOffset,readAudioTimeline,waveformBarClass,type AudioTimeline} from "../../lib/media-timeline.ts";
import {bindAudioSession,setAudioSessionState} from "../../lib/playback-system-controls.ts";

const MediaRow=memo(function MediaRow({item,loading,playing,buffering,timeline,toggle}:{
 item:MediaItem;loading:boolean;playing:boolean;buffering:boolean;timeline:AudioTimeline|null;toggle:(id:string)=>Promise<void>;
}){
 const action=loading?"取消載入":playing?"暫停":"播放";
 const name=DIALECTS[item.dialect];
 const elapsed=timeline?.elapsed.toFixed(2);
 const duration=timeline?.duration.toFixed(2);
 return <article className="auth-card media-row">
  <div className="media-row-label"><h3>{name}</h3><small>真人來源音訊 · {(item.durationMs/1000).toFixed(2)} 秒</small></div>
  <div className="media-row-controls">
   <button type="button" className="waveform" aria-label={action+name+"語音"} aria-pressed={playing} aria-busy={loading||buffering} onClick={()=>void toggle(item.id)}>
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
 const toggle=useCallback(async function toggle(id:string){
  const a=audio.current;if(!a)return;
  setBuffering(false);
  if(current.current===id&&(pending.current||(!a.error&&!a.paused&&!a.ended))){
   const cancelLoading=pending.current;
   operation.current++;
   pending.current=false;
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
   a.pause();
   restoreTime.current=null;
   lastPlaybackTime.current=0;
   current.current=id;setSelected(id);setTimeline(null);
   a.src="/api/validation/media/"+id;
  }else if(a.error){
   restoreTime.current=lastPlaybackTime.current>0?lastPlaybackTime.current:null;
   a.load();
  }else if(a.ended){
   a.currentTime=0;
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
 return <section className="media-list" aria-label="真人語音驗證樣本"><div className="media-list-heading"><div><h2>四方言語音</h2><p>{catalog.items.length} 筆來源樣本 · 尚未完成文化及公開授權複核</p></div><label className="media-speed">播放速度<select aria-label="播放速度" value={speed} onChange={e=>changeSpeed(Number(e.target.value))}>{PLAYBACK_SPEEDS.map(s=><option key={s} value={s}>{s}×</option>)}</select></label></div>
 <audio ref={audio} preload="none"
  onPause={e=>{if(e.currentTarget.paused){setPlaying(false);setBuffering(false);updateTimeline(e.currentTarget);}}}
  onEnded={e=>{if(e.currentTarget.ended){setPlaying(false);setBuffering(false);updateTimeline(e.currentTarget);}}}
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
 {catalog.items.map(item=>{
  const active=selected===item.id;
  return <MediaRow key={item.id} item={item} loading={active&&loading} playing={active&&playing} buffering={active&&buffering}
   timeline={active?timeline:null} toggle={toggle}/>;
 })}
 <p role="status" className="media-message">{message||(buffering?"音訊緩衝中，播放位置已保留。":"")}</p></section>;
}
