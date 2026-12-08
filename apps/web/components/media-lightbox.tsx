"use client";
// 共用圖片燈箱（eng-03-02）：dialog 基礎、焦點停留、ESC/背景關閉、低動態尊重、無障礙標註。
import {useCallback,useEffect,useRef,type MouseEvent as ReactMouseEvent} from "react";
export type LightboxImage={url:string;alt:string;caption?:string;credit?:string};
export function MediaLightbox({images,index,onClose,onNavigate}:{images:LightboxImage[];index:number|null;onClose:()=>void;onNavigate:(next:number)=>void;}){
 const dialogRef=useRef<HTMLDialogElement>(null),closeRef=useRef<HTMLButtonElement>(null);
 const opener=useRef<HTMLElement|null>(null);
 const open=index!==null&&Number.isInteger(index)&&index>=0&&index<images.length;
 const n=images.length;
 const step=useCallback((delta:number)=>{if(index===null||!n)return;onNavigate((index+delta+n)%n);},[index,n,onNavigate]);
 useEffect(()=>{
  const dialog=dialogRef.current;
  if(!dialog)return;
  if(open&&!dialog.open){
   opener.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
   dialog.showModal();
   closeRef.current?.focus();
  }
  if(!open&&dialog.open){
   dialog.close();
   if(opener.current?.isConnected)opener.current.focus();
   opener.current=null;
  }
 },[open]);
 useEffect(()=>{
  if(!open)return;
  const onKey=(e:globalThis.KeyboardEvent)=>{
   if(e.key==="ArrowRight"){e.preventDefault();step(1);}
   else if(e.key==="ArrowLeft"){e.preventDefault();step(-1);}
  };
  const dialog=dialogRef.current;
  dialog?.addEventListener("keydown",onKey);
  return ()=>dialog?.removeEventListener("keydown",onKey);
 },[open,step]);
 useEffect(()=>{
  if(!open)return;
  const dialog=dialogRef.current;
  const onCancel=(e:Event)=>{e.preventDefault();onClose();};
  dialog?.addEventListener("cancel",onCancel);
  return ()=>dialog?.removeEventListener("cancel",onCancel);
 },[open,onClose]);
 if(!open||n===0)return <dialog ref={dialogRef} className="media-lightbox" aria-label="圖像瀏覽"/>;
 const current=images[index as number];
 const backdropClick=(e:ReactMouseEvent<HTMLDialogElement>)=>{
  if(e.target===dialogRef.current)onClose();
 };
 return <dialog ref={dialogRef} className="media-lightbox" aria-label={"圖像瀏覽："+(current.caption||current.alt)}
  onClick={backdropClick}>
  <figure className="media-lightbox-figure">
   <img src={current.url} alt={current.alt} className="media-lightbox-image" draggable={false}/>
   <figcaption className="media-lightbox-caption">
    <span>{current.caption||current.alt}</span>
    {current.credit&&<small>{current.credit}</small>}
    <small aria-live="polite">{(index as number)+1} / {n}</small>
   </figcaption>
  </figure>
  <div className="media-lightbox-controls">
   {n>1&&<button type="button" className="media-lightbox-nav" aria-label="上一張" onClick={()=>step(-1)}>‹</button>}
   <button type="button" ref={closeRef} className="media-lightbox-close" aria-label="關閉圖像瀏覽" onClick={onClose}>關閉</button>
   {n>1&&<button type="button" className="media-lightbox-nav" aria-label="下一張" onClick={()=>step(1)}>›</button>}
  </div>
 </dialog>;
}
