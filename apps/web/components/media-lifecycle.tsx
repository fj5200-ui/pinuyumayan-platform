"use client";
import {useEffect} from "react";
import {usePathname} from "next/navigation";
import {pauseMediaElements,playingMedia} from "../lib/shell-lifecycle";

/**
 * 全站媒體生命週期：路由切換與頁面卸載時停止仍在播放的音訊／影片，
 * 避免跨頁殘留聲音。刻意不在背景分頁暫停——播放器已綁定 MediaSession，
 * 背景收聽是既有產品行為；離開頁面本身（pagehide）仍須清理。
 */
export function MediaLifecycle(){
 const pathname=usePathname();
 useEffect(()=>{
  pauseMediaElements(playingMedia(document));
 },[pathname]);
 useEffect(()=>{
  const onPageHide=()=>{pauseMediaElements(playingMedia(document));};
  window.addEventListener("pagehide",onPageHide);
  return ()=>{window.removeEventListener("pagehide",onPageHide);};
 },[]);
 return null;
}
