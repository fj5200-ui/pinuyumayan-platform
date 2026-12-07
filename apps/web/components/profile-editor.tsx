"use client";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {isProfileInput,isOwnProfile,type ProfileInput,type OwnProfile} from "../../../packages/platform-contract/member.ts";
const editable=(p:OwnProfile):ProfileInput=>({displayName:p.displayName,handle:p.handle,indigenousName:p.indigenousName,village:p.village,bio:p.bio,visibility:p.visibility,showIndigenousName:p.showIndigenousName,showVillage:p.showVillage,showBio:p.showBio});
export function ProfileEditor({initial,mode="profile"}:{initial:OwnProfile;mode?:"profile"|"privacy"}){
 const [saved,setSaved]=useState(initial),[value,setValue]=useState(editable(initial)),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState(false);
 const dirty=JSON.stringify(value)!==JSON.stringify(editable(saved)),dirtyRef=useRef(dirty);dirtyRef.current=dirty;
 const router=useRouter();
 useEffect(()=>{const fn=(e:BeforeUnloadEvent)=>{if(dirtyRef.current){e.preventDefault();e.returnValue="";}};window.addEventListener("beforeunload",fn);return()=>window.removeEventListener("beforeunload",fn);},[]);
 const patch=(p:Partial<ProfileInput>)=>{setValue(v=>({...v,...p}));setMessage("");};
 async function submit(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy)return;
  const profile={...value,displayName:value.displayName.trim(),handle:value.handle.trim().toLowerCase(),indigenousName:value.indigenousName.trim(),village:value.village.trim(),bio:value.bio.trim()};
  if(!isProfileInput(profile)){setError(true);setMessage("請檢查名稱、唯一識別碼及文字長度。");return;}
  const exposure=profile.visibility==="public"&&(saved.visibility!=="public"||profile.showIndigenousName&&!saved.showIndigenousName||profile.showVillage&&!saved.showVillage||profile.showBio&&!saved.showBio||profile.displayName!==saved.displayName||profile.showIndigenousName&&profile.indigenousName!==saved.indigenousName||profile.showVillage&&profile.village!==saved.village||profile.showBio&&profile.bio!==saved.bio);
  if(exposure&&!confirm("確認這些欄位可供訪客查看？目前隔離驗證帳號仍不會出現在正式公開檔案。"))return;
  setBusy(true);setMessage("");setError(false);
  try{const r=await fetch("/api/member/profile",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({expectedVersion:saved.version,profile}),cache:"no-store"});
   if(!r.ok){setError(true);setMessage(r.status===409?"識別名稱已被使用或資料版本已更新。請核對後再儲存。":r.status===401||r.status===403?"登入已失效，請重新登入；輸入尚未清除。":"儲存失敗，請檢查欄位與服務狀態。");return;}
   const v:unknown=await r.json();if(!isOwnProfile(v))throw Error();setSaved(v);setValue(editable(v));dirtyRef.current=false;setMessage("已儲存 Z1 會員資料，版本 "+v.version);router.refresh();
  }catch{setError(true);setMessage("未能確認儲存結果，請先重新載入核對。");}finally{setBusy(false);}
 }
 if(mode==="privacy"&&saved.version===0)return <section className="auth-card"><p>目前尚未建立個人檔案，所有欄位保持私人。</p><Link href="/member/profile">設定個人資料</Link></section>;
 return <form onSubmit={submit} className="member-form"><p className="auth-note">隔離驗證環境。頭像、封面與社群關係尚待實際媒體及社群接線。</p>
 {mode==="profile"&&<fieldset disabled={busy} className="member-section"><legend>個人資料</legend><label>顯示名稱<input required maxLength={80} value={value.displayName} onChange={e=>patch({displayName:e.target.value})}/></label><label>唯一識別名稱（3–32 個小寫英數字及連字號）<input required maxLength={32} autoComplete="off" value={value.handle} readOnly={saved.version>0} onChange={e=>patch({handle:e.target.value})}/></label><p className="member-help">首次儲存後固定識別名稱，正式改名治理尚未開放。</p><label>族語名稱（選填）<input lang="pyu" maxLength={80} value={value.indigenousName} onChange={e=>patch({indigenousName:e.target.value})}/></label><label>自願填寫部落（選填）<input maxLength={100} value={value.village} onChange={e=>patch({village:e.target.value})}/></label><label>自我介紹<textarea maxLength={1000} rows={5} value={value.bio} onChange={e=>patch({bio:e.target.value})}/><small>{value.bio.length} / 1000</small></label></fieldset>}
 <fieldset disabled={busy} className="member-section"><legend>公開範圍</legend><label>整體檔案<select value={value.visibility} onChange={e=>patch({visibility:e.target.value==="public"?"public":"private"})}><option value="private">僅自己</option><option value="public">公開給訪客（隔離預覽）</option></select></label>{([["showIndigenousName","族語名稱"],["showVillage","部落資料"],["showBio","自我介紹"]] as const).map(([k,t])=><label key={k} className="member-check"><input type="checkbox" checked={value[k]} onChange={e=>patch({[k]:e.target.checked})}/>允許公開{t}</label>)}<p>私人設定優先於個別公開選項。電子郵件、登入裝置、學習紀錄與收藏不提供公開選項；搜尋引擎索引保持關閉。</p></fieldset>
 <div className="member-actions"><button className="auth-primary" disabled={busy||!dirty&&saved.version>0} type="submit">{busy?"儲存中…":"儲存變更"}</button><button type="button" className="auth-secondary" disabled={busy||!dirty} onClick={()=>{setValue(editable(saved));setMessage("");}}>還原未儲存變更</button><Link href="/member/profile/preview" onClick={e=>{if(dirty&&!confirm("離開將捨棄未儲存修改；預覽使用伺服器已儲存的版本。"))e.preventDefault();}}>訪客視角預覽</Link></div>{dirty&&<p className="member-help">尚有未儲存的變更</p>}<p role={error?"alert":"status"}>{message}</p></form>;
}