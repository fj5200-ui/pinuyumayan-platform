"use client";
import {usePreferences} from "../../../components/site-shell";
export function AppearanceView(){
 const {value,update,reset,stored}=usePreferences();
 return <main id="main" className="content"><nav className="crumb" aria-label="目前位置">偏好設定 <span aria-hidden="true">/</span> 外觀與閱讀</nav>
 <div className="heading"><div><p className="eyebrow">本機裝置偏好</p><h1>外觀與閱讀</h1><p>即時套用至全站共用框架。會員同步尚未啟用。</p></div><button onClick={reset}>恢復平台預設</button></div>
 <div className="prefs-grid"><section className="prefs-panel" aria-labelledby="appearance-title"><h2 id="appearance-title">外觀設定</h2>
 <fieldset><legend>主題</legend><div className="theme-choices">{(["light","dark","system"] as const).map(theme=><label key={theme} className={"theme-choice theme-"+theme}><input type="radio" name="theme" checked={value.theme===theme} onChange={()=>update({theme})}/><span className="theme-preview" aria-hidden="true"><i/><b/><em/></span><span>{theme==="light"?"淺色":theme==="dark"?"深色":"跟隨系統"}</span></label>)}</div></fieldset>
 <label className="pref-field"><span>閱讀字級 <strong>{value.textScale}%</strong></span><input type="range" aria-label="閱讀字級" min={85} max={130} step={5} value={value.textScale} onChange={e=>update({textScale:Number(e.target.value)})}/></label>
 <label className="pref-field">閱讀行距<select value={value.lineHeight} onChange={e=>update({lineHeight:Number(e.target.value)})}><option value={1.5}>緊湊</option><option value={1.65}>標準</option><option value={1.8}>寬鬆</option></select></label>
 <label className="pref-field">介面密度<select value={value.density} onChange={e=>update({density:e.target.value as typeof value.density})}><option value="compact">緊湊</option><option value="standard">標準</option><option value="comfortable">舒適</option></select></label>
 </section><section className="prefs-panel" aria-labelledby="reading-title"><h2 id="reading-title">閱讀輔助</h2>
 <label className="pref-check"><input type="checkbox" checked={value.motion==="reduce"} onChange={e=>update({motion:e.target.checked?"reduce":"system"})}/> 降低非必要動態效果</label>
 <p className="pref-help">作業系統要求降低動態時，一律尊重系統偏好。</p>
 <label className="pref-check"><input type="checkbox" checked={value.enhancedLinks} onChange={e=>update({enhancedLinks:e.target.checked})}/> 強化連結辨識</label>
 <div className="reading-preview"><h3>閱讀預覽</h3><p>調整文字大小、閱讀行距及主題，讓頁面更符合你的閱讀習慣。</p><a href="/support/status">查看服務狀態</a></div>
 <p role="status" className="pref-help">{stored?"偏好已在本裝置套用；不代表會員資料已同步。":"瀏覽器未允許儲存，僅在本次頁面工作階段套用。"}</p>
 </section></div>
 </main>;
}
