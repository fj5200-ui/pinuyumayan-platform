"use client";
import {useEffect,useRef,useState,useCallback,type PointerEvent as ReactPointerEvent,type KeyboardEvent} from "react";
import type {GalleryItem} from "../../../packages/platform-contract/home.ts";
import {navigationColors} from "../../../packages/pds-foundation/navigation.mjs";
import {usePreferences} from "./site-shell";
import {PhotoRenderer} from "./photo-renderer.mjs";
const mod=(a:number,n:number)=>(a%n+n)%n;
const rgb=(v:number[])=>"rgb("+v.join(",")+")";
const palette=(im:HTMLImageElement)=>{const c=document.createElement("canvas");c.width=12;c.height=12;const g=c.getContext("2d",{willReadFrequently:true});if(!g)throw Error("palette unavailable");g.drawImage(im,0,0,12,12);const d=g.getImageData(0,0,12,12).data,v=[0,0,0];let w=0;for(let i=0;i<144;i++){const weight=1.6-Math.floor(i/12)/12;w+=weight;for(let j=0;j<3;j++)v[j]+=d[i*4+j]*weight;}return v.map(x=>Math.round(x/w));};
export function HomeGallery({title,summary,items,preview}:{title:string;summary:string;items:GalleryItem[];preview:boolean}){
 const {value}=usePreferences();
 const [index,setIndex]=useState(0),[want,setWant]=useState<"3d"|"2d">("3d"),[mode,setMode]=useState<"pending"|"3d"|"2d">("pending"),[osReduce,setOsReduce]=useState(false),[optionOpen,setOptionOpen]=useState(false),[attempt,setAttempt]=useState(0);
 const hero=useRef<HTMLElement>(null),stage=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null),more=useRef<HTMLButtonElement>(null),options=useRef<HTMLDialogElement>(null),viewer=useRef<HTMLDialogElement>(null),optionHandle=useRef<HTMLDivElement>(null),opener=useRef<HTMLElement|null>(null);
 const aLayer=useRef<HTMLDivElement>(null),bLayer=useRef<HTMLDivElement>(null);
 const images=useRef<HTMLImageElement[]>([]),palettes=useRef<number[][]>([]),renderer=useRef<PhotoRenderer|null>(null),frame=useRef(0),position=useRef(0),target=useRef(0),visible=useRef(true),selected=useRef(0),renderMode=useRef<"pending"|"3d"|"2d">("pending"),reduce=useRef(false),alive=useRef(true),drag=useRef<{id:number;x:number;y:number;pos:number;axis:"x"|"y"|null}|null>(null),sheetStart=useRef<number|null>(null);
 const n=items.length;
 const stop=useCallback(()=>{if(frame.current){cancelAnimationFrame(frame.current);frame.current=0;}},[]);
 const updateMode=useCallback((m:"pending"|"3d"|"2d")=>{renderMode.current=m;setMode(m);},[]);
 const dispose=useCallback(()=>{const r=renderer.current;renderer.current=null;r?.dispose();},[]);
 const paint=useCallback((pos:number,moving=false,orbit=0)=>{
  position.current=pos;
  const h=hero.current,header=document.querySelector<HTMLElement>(".site-header");
  if(!h||!header||!n)return;
  const floor=Math.floor(pos),a=mod(floor,n),b=mod(floor+1,n),fraction=pos-floor;
  if(aLayer.current&&bLayer.current){aLayer.current.style.backgroundImage="url("+JSON.stringify(items[a].url)+")";bLayer.current.style.backgroundImage="url("+JSON.stringify(items[b].url)+")";bLayer.current.style.opacity=String(fraction);}
  const dark=document.documentElement.dataset.theme==="dark"||(document.documentElement.dataset.theme==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);
  const bar=header.getBoundingClientRect().height,extent=Math.max(1,h.offsetHeight+bar),offset=Math.max(0,bar-h.getBoundingClientRect().top);
  const colors=navigationColors({palettes:palettes.current.length===n?palettes.current:items.map(()=>[86,105,110]),position:pos,offset,extent,barHeight:Math.max(1,bar),pageBackground:dark?[21,21,27]:[241,243,248]});
  header.dataset.homeTone="true";header.dataset.navContrast=colors.contrast.toFixed(3);header.dataset.navBlend=colors.blend.toFixed(4);
  header.style.setProperty("--home-nav-bg",rgb(colors.background));header.style.setProperty("--home-nav-fg",rgb(colors.foreground));
  h.style.setProperty("--home-top",rgb(colors.top));h.style.setProperty("--home-mid",rgb(colors.mid));h.style.setProperty("--home-parallax",reduce.current?"0px":Math.round(Math.min(extent,offset)*.19)+"px");
  if(!visible.current||document.hidden||renderMode.current!=="3d"||!renderer.current||!canvas.current)return;
  try{if(!renderer.current.drawPhotos(images.current,canvas.current,pos,{dark,moving,orbit}))throw Error("draw failed");canvas.current.dataset.rendered="true";}catch{stop();dispose();updateMode("2d");}
 },[items,n,dispose,stop,updateMode]);
 const settle=useCallback((to:number)=>{
  stop();target.current=to;
  if(reduce.current||!visible.current||document.hidden||renderMode.current!=="3d"){paint(to);return;}
  const from=position.current,start=performance.now();
  const tick=(now:number)=>{if(!alive.current||!visible.current||document.hidden){frame.current=0;position.current=target.current;return;}const t=Math.min(1,(now-start)/920),k=t*t*(3-2*t);paint(from+(to-from)*k,t<1,Math.sin(Math.PI*t)*Math.sign(to-from));if(t<1&&renderMode.current==="3d")frame.current=requestAnimationFrame(tick);else frame.current=0;};
  frame.current=requestAnimationFrame(tick);
 },[paint,stop]);
 const choose=useCallback((i:number,direction?:number)=>{
  if(!n)return;
  const next=mod(i,n);selected.current=next;setIndex(next);
  const base=target.current;
  const delta=direction??(mod(next-mod(base,n)+n/2,n)-n/2);
  settle(base+delta);
 },[n,settle]);
 useEffect(()=>{reduce.current=value.motion==="reduce"||osReduce;if(reduce.current){stop();paint(target.current);}},[value.motion,osReduce,stop,paint]);
 useEffect(()=>{const q=matchMedia("(prefers-reduced-motion: reduce)");const sync=()=>setOsReduce(q.matches);sync();q.addEventListener("change",sync);return()=>q.removeEventListener("change",sync);},[]);
 useEffect(()=>{
  alive.current=true;
  if(!n)return;
  let cancelled=false;const load=items.map(a=>{const im=new Image();im.src=a.url;return im.decode().then(()=>im);});
  Promise.all(load).then(img=>{if(cancelled)return;images.current=img;try{palettes.current=img.map(palette);}catch{palettes.current=[];}paint(position.current);if(want==="3d"){try{renderer.current=new PhotoRenderer(()=>{stop();dispose();updateMode("2d");});updateMode("3d");paint(target.current);}catch{dispose();updateMode("2d");}}else updateMode("2d");}).catch(()=>{if(!cancelled){dispose();updateMode("2d");}});
  return()=>{cancelled=true;stop();dispose();};
 },[items,n,want,attempt,paint,stop,dispose,updateMode]);
 useEffect(()=>{
  alive.current=true;
  const h=hero.current,s=stage.current,header=document.querySelector<HTMLElement>(".site-header");if(!h||!s||!header||!n)return;
  let scrollFrame=0;
  const redraw=()=>{if(!scrollFrame)scrollFrame=requestAnimationFrame(()=>{scrollFrame=0;paint(position.current);});};
  const io=new IntersectionObserver(e=>{visible.current=e[0].isIntersecting;if(!visible.current){stop();position.current=target.current;}else paint(target.current);},{threshold:.01});io.observe(s);
  const ro=new ResizeObserver(redraw);ro.observe(s);ro.observe(header);
  const theme=new MutationObserver(redraw);theme.observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
  const color=matchMedia("(prefers-color-scheme: dark)");color.addEventListener("change",redraw);
  const onVisibility=()=>{if(document.hidden){stop();position.current=target.current;}else redraw();};
  window.addEventListener("scroll",redraw,{passive:true});document.addEventListener("visibilitychange",onVisibility);redraw();
  return()=>{alive.current=false;stop();if(scrollFrame)cancelAnimationFrame(scrollFrame);io.disconnect();ro.disconnect();theme.disconnect();color.removeEventListener("change",redraw);window.removeEventListener("scroll",redraw);document.removeEventListener("visibilitychange",onVisibility);delete header.dataset.homeTone;delete header.dataset.navContrast;delete header.dataset.navBlend;header.style.removeProperty("--home-nav-bg");header.style.removeProperty("--home-nav-fg");};
 },[n,paint,stop]);
 function openViewer(from:HTMLElement|null){opener.current=from;options.current?.close();viewer.current?.showModal();}
 function showOptions(){const d=options.current,b=more.current;if(!d||!b)return;setOptionOpen(true);d.showModal();if(innerWidth>700){const r=b.getBoundingClientRect(),w=d.offsetWidth;d.style.left=Math.max(8,Math.min(innerWidth-w-8,r.right-w))+"px";d.style.top=Math.max(8,Math.min(innerHeight-d.offsetHeight-8,r.bottom+6))+"px";}else{d.style.removeProperty("left");d.style.removeProperty("top");}}
 function onOptionClose(){setOptionOpen(false);if(!viewer.current?.open)more.current?.focus();}
 function key(e:KeyboardEvent){if(e.target!==e.currentTarget||!n)return;if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();const d=e.key==="ArrowLeft"?-1:1;choose(selected.current+d,d);}else if(e.key==="Enter"||e.key===" "){e.preventDefault();openViewer(stage.current);}}
 function pointerDown(e:ReactPointerEvent<HTMLDivElement>){if(!n||e.button!==0||(e.target as HTMLElement).closest("button"))return;stop();drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,pos:position.current,axis:null};try{e.currentTarget.setPointerCapture(e.pointerId);}catch{}}
 function pointerMove(e:ReactPointerEvent<HTMLDivElement>){const d=drag.current;if(!d||d.id!==e.pointerId)return;const x=e.clientX-d.x,y=e.clientY-d.y;if(!d.axis&&Math.hypot(x,y)>9)d.axis=Math.abs(x)>Math.abs(y)*1.2?"x":"y";if(d.axis==="x"&&!reduce.current&&renderMode.current==="3d")paint(d.pos-Math.max(-1.25,Math.min(1.25,x/Math.max(100,e.currentTarget.clientWidth*.48))),true);}
 function pointerUp(e:ReactPointerEvent<HTMLDivElement>){const d=drag.current;if(!d||d.id!==e.pointerId)return;drag.current=null;const dx=e.clientX-d.x;if(d.axis==="x"&&Math.abs(dx)>Math.min(64,e.currentTarget.clientWidth*.16)){const step=dx<0?1:-1;choose(selected.current+step,step);}else if(!d.axis){const r=canvas.current?.getBoundingClientRect();const hit=renderer.current&&canvas.current&&r&&r.width>0?renderer.current.photoPick(canvas.current,(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height):null;if(hit!==null&&hit!==selected.current)choose(hit);else openViewer(stage.current);}else settle(target.current);}
 const current=items[index]??items[0];
 return <section className="home-hero" ref={hero} aria-label="首頁圖片主視覺" data-gallery-mode={n?mode:"empty"}>
 <div className="hero-ambient" aria-hidden="true"><div ref={aLayer}/><div ref={bLayer}/><span/></div>
 <div className="hero-copy"><p className="hero-kicker">PINUYUMAYAN · 卑南族文化綜合平台</p><h1>{title}</h1><p>{summary}</p>{preview&&<small className="hero-preview-label">私有設計驗證 · 原始插畫公開權利與文化核定待確認</small>}</div>
 {n>0&&current?<><div ref={stage} className="gallery-stage" tabIndex={0} role="group" aria-label={"圖片主視覺："+current.alt+"，左右方向鍵或滑動切換，Enter 放大原圖"} onKeyDown={key} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={()=>{drag.current=null;settle(target.current);}}>
 <img className={"gallery-fallback "+(mode==="3d"?"gallery-hidden":"")} src={current.url} alt={current.alt} draggable={false} fetchPriority="high"/>
 <canvas ref={canvas} className={"gallery-canvas "+(mode==="3d"?"":"gallery-hidden")} aria-hidden="true"/>
 <button type="button" className="gallery-arrow gallery-prev" aria-label="上一張" onClick={()=>choose(selected.current-1,-1)}><span className="gallery-icon back" aria-hidden="true"/></button><button type="button" className="gallery-arrow gallery-next" aria-label="下一張" onClick={()=>choose(selected.current+1,1)}><span className="gallery-icon back mirror" aria-hidden="true"/></button>
 </div><div className="gallery-footer"><strong aria-live="polite" className="gallery-count">{index+1} / {n}</strong><div className="gallery-dots" aria-label="選擇主視覺圖片">{items.map((a,i)=><button type="button" key={a.id} aria-label={"查看第 "+(i+1)+" 張圖片"} aria-current={i===index?"true":undefined} onClick={()=>choose(i)}/>)}</div><button type="button" ref={more} className="gallery-more" aria-label="圖片瀏覽選項" aria-haspopup="dialog" aria-expanded={optionOpen} onClick={showOptions}><span className="gallery-icon more" aria-hidden="true"/></button></div>
 <dialog ref={options} className="gallery-options" aria-labelledby="gallery-options-title" onClose={onOptionClose} onClick={e=>{if(e.target===e.currentTarget)options.current?.close();}}><div className="gallery-dialog-body"><div className="gallery-sheet-handle" ref={optionHandle} aria-hidden="true" onPointerDown={e=>{sheetStart.current=e.clientY;try{e.currentTarget.setPointerCapture(e.pointerId);}catch{}}} onPointerUp={e=>{if(sheetStart.current!==null&&e.clientY-sheetStart.current>35)options.current?.close();sheetStart.current=null;}}/><div className="gallery-dialog-head"><h2 id="gallery-options-title">圖片瀏覽</h2><button type="button" className="icon-action" aria-label="關閉圖片選項" onClick={()=>options.current?.close()}><span className="gallery-icon close" aria-hidden="true"/></button></div><div className="gallery-mode-actions"><button type="button" aria-pressed={mode==="3d"} onClick={()=>{setWant("3d");setAttempt(x=>x+1);options.current?.close();}}><span className="gallery-icon layers" aria-hidden="true"/>立體瀏覽</button><button type="button" aria-pressed={mode!=="3d"} onClick={()=>{setWant("2d");options.current?.close();}}><span className="gallery-icon image" aria-hidden="true"/>平面瀏覽</button><button type="button" onClick={()=>openViewer(more.current)}><span className="gallery-icon fullscreen" aria-hidden="true"/>放大原圖</button></div><div className="gallery-thumbs">{items.map((a,i)=><button type="button" key={a.id} aria-label={"選擇第 "+(i+1)+" 張圖片"} aria-current={i===index?"true":undefined} onClick={()=>{choose(i);options.current?.close();}}><img src={a.url} alt="" loading="lazy"/><span>第 {i+1} 張</span></button>)}</div></div></dialog>
 <dialog ref={viewer} className="gallery-viewer" aria-label="原圖燈箱" onClose={()=>opener.current?.focus()} onKeyDown={e=>{if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();const d=e.key==="ArrowLeft"?-1:1;choose(selected.current+d,d);}}}><div className="gallery-dialog-body"><div className="gallery-dialog-head"><h2>{current.title}</h2><button type="button" className="icon-action" aria-label="關閉原圖" onClick={()=>viewer.current?.close()}><span className="gallery-icon close" aria-hidden="true"/></button></div><img src={current.url} alt={current.alt} className="gallery-full-image" loading="lazy"/><div className="gallery-view-controls"><button className="icon-action" aria-label="燈箱上一張" onClick={()=>choose(selected.current-1,-1)}><span className="gallery-icon back" aria-hidden="true"/></button><span>{index+1} / {n}</span><button className="icon-action" aria-label="燈箱下一張" onClick={()=>choose(selected.current+1,1)}><span className="gallery-icon back mirror" aria-hidden="true"/></button></div><p>{current.credit}</p></div></dialog>
 </>:<div className="hero-no-assets"><p>目前沒有已核定、可公開交付的主視覺圖片。</p><small>圖片待權利及文化查核，不影響其他可用平台服務。</small></div>}
 </section>;
}
