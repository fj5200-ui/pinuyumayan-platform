"use client";
import {useEffect,useState} from "react";
import {isOnline,offlineMessage,recoveredMessage} from "../lib/shell-lifecycle";

/** 全站離線狀態提示：離線時常駐顯示，恢復連線後短暫提示再收起。 */
export function OfflineStatus(){
 const [online,setOnline]=useState(true);
 const [recovered,setRecovered]=useState(false);
 useEffect(()=>{
  setOnline(isOnline(navigator));
  const offline=()=>{setOnline(false);setRecovered(false);};
  const onlineAgain=()=>{setOnline(true);setRecovered(true);};
  window.addEventListener("offline",offline);
  window.addEventListener("online",onlineAgain);
  return ()=>{window.removeEventListener("offline",offline);window.removeEventListener("online",onlineAgain);};
 },[]);
 useEffect(()=>{
  if(!recovered)return;
  const timer=setTimeout(()=>setRecovered(false),4000);
  return ()=>clearTimeout(timer);
 },[recovered]);
 if(online&&!recovered)return null;
 return <div className="offline-note" role="status">{online?recoveredMessage():offlineMessage(online)}</div>;
}
