"use client";
import {useEffect,useRef,useState} from "react";
import {DIALECTS,PLAYBACK_SPEEDS,type MediaCatalog} from "../../../../packages/platform-contract/media.ts";
export function MediaPlayback({catalog}:{catalog:MediaCatalog}){
 const audio=useRef<HTMLAudioElement>(null),current=useRef(""),pending=useRef(false),operation=useRef(0);
 const [selected,setSelected]=useState(""),[playing,setPlaying]=useState(false),[speed,setSpeed]=useState(1),[progress,setProgress]=useState(0),[message,setMessage]=useState(""),[loading,setLoading]=useState(false);
 useEffect(()=>{
  const a=audio.current;
  return ()=>{
   operation.current++;
   pending.current=false;
   if(a){a.pause();a.removeAttribute("src");a.load();}
  };
 },[]);
 async function toggle(id:string){
  const a=audio.current;if(!a)return;
  if(current.current===id&&(pending.current||(!a.paused&&!a.ended))){
   const cancelLoading=pending.current;
   operation.current++;
   pending.current=false;
   a.pause();
   if(cancelLoading){
    current.current="";
    a.removeAttribute("src");
    a.load();
    setProgress(0);
   }
   setLoading(false);setPlaying(false);
   return;
  }
  const op=++operation.current;
  pending.current=true;
  setMessage("");setLoading(true);setPlaying(false);
  if(current.current!==id){
   a.pause();
   current.current=id;setSelected(id);setProgress(0);
   a.src="/api/validation/media/"+id;
  }else if(a.error){
   a.load();
   setProgress(0);
  }else if(a.ended){
   a.currentTime=0;
   setProgress(0);
  }
  a.playbackRate=speed;
  try{
   await a.play();
   if(op===operation.current)setPlaying(!a.paused&&!a.ended);
  }catch{
   if(op===operation.current){setPlaying(false);setMessage("無法播放來源音訊，請再次點擊波紋重試。");}
  }finally{
   if(op===operation.current){pending.current=false;setLoading(false);}
  }
 }
 function changeSpeed(value:number){if(!(PLAYBACK_SPEEDS as readonly number[]).includes(value))return;setSpeed(value);if(audio.current)audio.current.playbackRate=value;}
 return <section className="media-list" aria-label="真人語音驗證樣本"><div className="media-list-heading"><div><h2>四方言語音</h2><p>{catalog.items.length} 筆來源樣本 · 尚未完成文化及公開授權複核</p></div><label className="media-speed">播放速度<select aria-label="播放速度" value={speed} onChange={e=>changeSpeed(Number(e.target.value))}>{PLAYBACK_SPEEDS.map(s=><option key={s} value={s}>{s}×</option>)}</select></label></div>
 <audio ref={audio} preload="none"
  onPause={e=>{if(e.currentTarget.paused)setPlaying(false);}}
  onEnded={e=>{if(e.currentTarget.ended){setPlaying(false);setProgress(1);}}}
  onTimeUpdate={e=>{const a=e.currentTarget;if(a.currentSrc===a.src&&Number.isFinite(a.duration)&&a.duration>0)setProgress(Math.max(0,Math.min(1,a.currentTime/a.duration)));}}
  onError={e=>{
   if(!pending.current&&current.current&&e.currentTarget.error){
    setPlaying(false);setMessage("無法播放來源音訊，請再次點擊波紋重試。");
   }
  }}/>
 {catalog.items.map(item=>{
  const active=selected===item.id;
  const action=active&&loading?"取消載入":active&&playing?"暫停":"播放";
  return <article className="auth-card media-row" key={item.id}><div className="media-row-label"><h3>{DIALECTS[item.dialect]}</h3><small>真人來源音訊 · {(item.durationMs/1000).toFixed(2)} 秒</small></div><button type="button" className="waveform" aria-label={action+DIALECTS[item.dialect]+"語音"} aria-pressed={active&&playing} aria-busy={active&&loading} onClick={()=>void toggle(item.id)}><span className="wave-bars" aria-hidden="true">{item.waveform.map((v,i)=><span key={i} className={active&&i/48<progress?"played":""} style={{height:(Math.max(.06,v)*100)+"%"}}/>)}</span><span className="wave-text">{active&&loading?"載入中，點擊取消":active&&playing?"點擊暫停":"點擊波紋播放"}</span></button></article>;
 })}
 <p role="status" className="media-message">{message}</p></section>;
}
