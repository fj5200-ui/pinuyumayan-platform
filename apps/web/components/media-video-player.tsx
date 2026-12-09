"use client";
// 共用影片播放器（eng-03-02）：速度控制、續播位置、錯誤恢復、緩衝提示、無障礙進度。
import {memo,useCallback,useEffect,useRef,useState} from "react";
import {PLAYBACK_SPEEDS} from "../../../packages/platform-contract/media.ts";
export type VideoSource={url:string;mime:string;sha256:string};
export type VideoMeta={title:string;durationHintMs?:number;poster?:string};
const RESTORE_KEY="pinu-video-position-v1";
const readRestore=(sha:string):number|null=>{
 try{const raw=localStorage.getItem(RESTORE_KEY);if(!raw)return null;
  const map=JSON.parse(raw) as Record<string,number>;
  const v=map[sha];return typeof v==="number"&&Number.isFinite(v)&&v>0?v:null;
 }catch{return null;}
};
const writeRestore=(sha:string,seconds:number)=>{
 try{const raw=localStorage.getItem(RESTORE_KEY);const map=(raw?JSON.parse(raw):{}) as Record<string,number>;
  if(!/^[a-f0-9]{64}$/.test(sha)||!Number.isFinite(seconds)||seconds<0)return;
  delete map[sha];map[sha]=seconds;
  localStorage.setItem(RESTORE_KEY,JSON.stringify(Object.fromEntries(Object.entries(map).slice(-64))));
 }catch{/* storage unavailable; position restore silently skipped */}
};
export const VideoPlayer=memo(function VideoPlayer({source,meta}:{source:VideoSource;meta:VideoMeta}){
 return <VideoInstance key={source.sha256+":"+source.url} source={source} meta={meta}/>;
});
function VideoInstance({source,meta}:{source:VideoSource;meta:VideoMeta}){
 const video=useRef<HTMLVideoElement>(null);
 const [speed,setSpeed]=useState(1),[playing,setPlaying]=useState(false),[buffering,setBuffering]=useState(false);
 const [failed,setFailed]=useState(false),[elapsed,setElapsed]=useState(0),[duration,setDuration]=useState(meta.durationHintMs?meta.durationHintMs/1000:0);
 const restored=useRef(false),seekTo=useRef<number|null>(null);
 const [touchControls,setTouchControls]=useState(false);
 const touchTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const revealTouchControls=useCallback(()=>{
  setTouchControls(true);
  if(touchTimer.current!==null)clearTimeout(touchTimer.current);
  touchTimer.current=setTimeout(()=>{setTouchControls(false);touchTimer.current=null;},3000);
 },[]);
 useEffect(()=>()=>{if(touchTimer.current!==null)clearTimeout(touchTimer.current);},[]);
 useEffect(()=>{seekTo.current=readRestore(source.sha256);restored.current=false;},[source.sha256]);
 useEffect(()=>{const v=video.current;if(v)v.playbackRate=speed;},[speed]);
 const onLoadedMetadata=useCallback(()=>{
  const v=video.current;if(!v||v.currentSrc!==v.src)return;
  setDuration(Number.isFinite(v.duration)&&v.duration>0?v.duration:(meta.durationHintMs?meta.durationHintMs/1000:0));
  if(!restored.current&&seekTo.current!==null&&Number.isFinite(v.duration)&&v.duration>0){
   restored.current=true;
   const target=Math.min(seekTo.current,Math.max(0,v.duration-2));
   try{v.currentTime=target;}catch{/* browser refused seek; start from beginning */}
  }
 },[meta.durationHintMs]);
 const onTimeUpdate=useCallback(()=>{
  const v=video.current;if(!v||v.currentSrc!==v.src)return;
  setElapsed(v.currentTime);
  if(Math.floor(v.currentTime)%5===0)writeRestore(source.sha256,v.currentTime);
 },[source.sha256]);
 const onWaiting=useCallback(()=>{const v=video.current;if(v&&v.currentSrc===v.src&&!v.ended)setBuffering(true);},[]);
 const onPlaying=useCallback(()=>{const v=video.current;if(!v||v.currentSrc!==v.src||v.paused||v.ended)return;setBuffering(false);setPlaying(true);setFailed(false);},[]);
 const onPause=useCallback(()=>{
  const v=video.current;if(!v||v.currentSrc!==v.src)return;
  setPlaying(false);setBuffering(false);
  if(!v.ended&&Number.isFinite(v.currentTime)&&v.currentTime>0)writeRestore(source.sha256,v.currentTime);
 },[source.sha256]);
 const onError=useCallback(()=>{const v=video.current;if(v&&v.currentSrc===v.src){setFailed(true);setPlaying(false);setBuffering(false);}},[]);
 const toggle=useCallback(async()=>{
  const v=video.current;if(!v)return;
  try{
   if(v.paused){await v.play();}
   else{v.pause();}
  }catch{setFailed(true);}
 },[]);
 const retry=useCallback(()=>{
  setFailed(false);restored.current=false;seekTo.current=readRestore(source.sha256);
  const v=video.current;
  if(v){try{v.load();}catch{setFailed(true);}}
 },[source.sha256]);
 useEffect(()=>{const v=video.current;return ()=>{v?.pause();};},[]);
 const fmt=(s:number)=>{const m=Math.floor(s/60),r=Math.floor(s%60);return m+":"+String(r).padStart(2,"0");};
 return <section className="media-video" data-playing={playing} data-touch-controls={touchControls}
  onPointerDown={e=>{if(e.pointerType!=="mouse")revealTouchControls();}} aria-label={meta.title+"影片播放器"}>
  <video ref={video} src={source.url} poster={meta.poster} preload="metadata"
   playsInline controls={false} aria-busy={buffering}
   onLoadedMetadata={onLoadedMetadata} onTimeUpdate={onTimeUpdate} onWaiting={onWaiting}
   onPlaying={onPlaying} onPause={onPause} onError={onError}
   onEnded={()=>{const v=video.current;if(v&&v.currentSrc===v.src&&v.ended){setPlaying(false);setBuffering(false);writeRestore(source.sha256,0);}}} onSeeked={()=>setBuffering(false)}/>
  <div className="media-video-bar">
   <button type="button" className="media-video-toggle" aria-pressed={playing} onClick={()=>failed?retry():void toggle()}>
    {failed?"重試載入":buffering?"緩衝中":playing?"暫停":"播放"}
   </button>
   <div className="media-video-time" role="progressbar" aria-label={meta.title+"播放進度"} aria-valuemin={0}
    aria-valuenow={Math.round(elapsed)} aria-valuemax={Math.round(duration)||undefined}
    aria-valuetext={"已播放 "+fmt(elapsed)+"，共 "+(duration>0?fmt(duration):"未知長度")}>
    {fmt(elapsed)} / {duration>0?fmt(duration):"--:--"}
   </div>
   <label className="media-video-speed">速度
    <select value={speed} onChange={e=>{const value=Number(e.target.value);if((PLAYBACK_SPEEDS as readonly number[]).includes(value))setSpeed(value);}} aria-label="播放速度">
     {PLAYBACK_SPEEDS.map(s=><option key={s} value={s}>{s}×</option>)}
    </select>
   </label>
  </div>
  <p role="status" className="media-video-status">
   {failed?"無法載入影片來源，請點擊重試。":buffering?"影片緩衝中，播放位置已保留。":playing?"":""}
  </p>
 </section>;
}
