"use client";
import {useEffect,useRef,useState,type ReactNode} from "react";
export function HeritageReading({children,hasBody,path,title}:{children:ReactNode;hasBody:boolean;path:string;title:string}){
 const body=useRef<HTMLDivElement>(null),[progress,setProgress]=useState(0),[size,setSize]=useState(1),[shareUrl,setShareUrl]=useState(""),[message,setMessage]=useState("");
 useEffect(()=>{
  if(!hasBody||!body.current)return;
  let frame=0;
  const update=()=>{if(frame)return;frame=requestAnimationFrame(()=>{frame=0;const r=body.current?.getBoundingClientRect();if(r)setProgress(r.height>0?Math.round(Math.max(0,Math.min(1,(window.innerHeight-r.top)/r.height))*100):0);});};
  const observer=new ResizeObserver(update);observer.observe(body.current);window.addEventListener("scroll",update,{passive:true});window.addEventListener("resize",update);update();
  return()=>{observer.disconnect();window.removeEventListener("scroll",update);window.removeEventListener("resize",update);cancelAnimationFrame(frame);};
 },[hasBody,path]);
 async function share(){
  const url=new URL(path,window.location.origin).href;setMessage("");setShareUrl("");
  if(navigator.share){try{await navigator.share({title,url});setMessage("分享操作已完成。");return;}catch(e){if(e instanceof DOMException&&e.name==="AbortError")return;}}
  if(navigator.clipboard){try{await navigator.clipboard.writeText(url);setMessage("已複製公開文章連結。");return;}catch{}}
  setShareUrl(url);setMessage("請選取並複製公開文章連結。");
 }
 return <><section className="heritage-reading-tools" aria-label="閱讀工具">
  <div className="member-actions"><button type="button" className="auth-secondary" onClick={()=>void share()}>分享文章</button>
   {hasBody&&<><button type="button" className="auth-secondary" disabled={size===0} onClick={()=>setSize(s=>Math.max(0,s-1))}>縮小字級</button><button type="button" className="auth-secondary" disabled={size===2} onClick={()=>setSize(s=>Math.min(2,s+1))}>放大字級</button><button type="button" className="auth-secondary" disabled={size===1} onClick={()=>setSize(1)}>還原字級</button></>}
  </div>
  {shareUrl&&<label className="heritage-share-url">公開文章連結<input readOnly value={shareUrl} onFocus={e=>e.currentTarget.select()}/></label>}
  {message&&<p role="status">{message}</p>}
  {hasBody&&<div className="heritage-reading-meter"><label htmlFor="heritage-progress">正文閱讀位置 {progress}%</label><progress id="heritage-progress" max={100} value={progress}/></div>}
 </section><div ref={body} id="heritage-reading-body" className={"editorial-body heritage-reading-size-"+size}>{children}</div></>;
}
