"use client";
import {useEffect,useState} from "react";
import {canGoBack} from "../lib/shell-lifecycle";

/** 全站返回控制：僅在瀏覽器歷史存在上一頁時顯示，提供一致的 44px 最小觸控目標。 */
export function BackControl(){
 const [available,setAvailable]=useState(false);
 useEffect(()=>{setAvailable(canGoBack(window.history));},[]);
 if(!available)return null;
 return <div className="back-row"><button type="button" className="back-control" onClick={()=>window.history.back()}>返回</button></div>;
}
