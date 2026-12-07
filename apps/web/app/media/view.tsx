"use client";
import {useEffect,useRef,useState} from "react";
import {DIALECTS,PLAYBACK_SPEEDS,type MediaCatalog} from "../../../../packages/platform-contract/media.ts";
export function MediaPlayback({catalog}:{catalog:MediaCatalog}){
 const audio=useRef<HTMLAudioElement>(null),current=useRef(""),operation=useRef(0);
 const [selected,setSelected]=useState(""),[playing,setPlaying]=useState(false),[speed,setSpeed]=useState(1),[progress,setProgress]=useState(0),[message,setMessage]=useState(""),[loading,setLoading]=useState(false);
 useEffect(()=>()=>{operation.current++;const a=audio.current;if(a){a.pause();a.removeAttribute("src");a.load();}},[]);
 async function toggle(id:string){
  const a=audio.current;if(!a)return;
  if(current.current===id&&!a.paused){operation.current++;a.pause();setLoading(false);setPlaying(false);return;}
  const op=++operation.current;setMessage("");setLoading(true);
  if(current.current!==id){a.pause();current.current=id;setSelected(id);setProgress(0);a.src="/api/validation/media/"+id;}
  a.playbackRate=speed;
  try{await a.play();if(op===operation.current){setPlaying(!a.paused);setLoading(false);}}
  catch{if(op===operation.current){setPlaying(false);setLoading(false);setMessage("無法播放來源音訊，請再次點擊波紋重試。");}}
 }
 function changeSpeed(value:number){if(!(PLAYBACK_SPEEDS as readonly number[]).includes(value))return;setSpeed(value);if(audio.current)audio.current.playbackRate=value;}
 return <section className="media-list" aria-label="真人語音驗證樣本"><div className="media-list-heading"><div><h2>四方言語音</h2><p>{catalog.items.length} 筆來源樣本 · 尚未完成文化及公開授權複核</p></div><label className="media-speed">播放速度<select aria-label="播放速度" value={speed} onChange={e=>changeSpeed(Number(e.target.value))}>{PLAYBACK_SPEEDS.map(s=><option key={s} value={s}>{s}×</option>)}</select></label></div>
 <audio ref={audio} preload="none" onPlaying={()=>{setPlaying(true);setLoading(false);}} onPause={()=>setPlaying(false)} onEnded={()=>{setPlaying(false);setLoading(false);setProgress(1);}} onTimeUpdate={e=>{const a=e.currentTarget;if(Number.isFinite(a.duration)&&a.duration>0)setProgress(Math.max(0,Math.min(1,a.currentTime/a.duration)));}} onError={()=>{if(current.current){setPlaying(false);setLoading(false);setMessage("來源音訊無法取得或驗證失敗。");}}}/>
 {catalog.items.map(item=><article className="auth-card media-row" key={item.id}><div className="media-row-label"><h3>{DIALECTS[item.dialect]}</h3><small>真人來源音訊 · {(item.durationMs/1000).toFixed(2)} 秒</small></div><button type="button" className="waveform" aria-label={(selected===item.id&&playing?"暫停":"播放")+DIALECTS[item.dialect]+"語音"} aria-pressed={selected===item.id&&playing} aria-busy={selected===item.id&&loading} onClick={()=>void toggle(item.id)}><span className="wave-bars" aria-hidden="true">{item.waveform.map((v,i)=><span key={i} className={selected===item.id&&i/48<progress?"played":""} style={{height:(Math.max(.06,v)*100)+"%"}}/>)}</span><span className="wave-text">{selected===item.id&&loading?"載入中":selected===item.id&&playing?"點擊暫停":"點擊波紋播放"}</span></button></article>)}
 <p role="status" className="media-message">{message}</p></section>;
}
