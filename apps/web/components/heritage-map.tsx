import Link from "next/link";
import {PLACE_CATEGORIES,type HeritageClusterQuery,type HeritageClusterResult,type HeritageItem,type HeritageQuery} from "../../../packages/platform-contract/heritage.ts";
import {heritageMapCellBounds,heritageMapLink} from "../lib/heritage-map";

const counts=new Intl.NumberFormat("zh-TW");
const compactCounts=new Intl.NumberFormat("zh-TW",{notation:"compact",maximumFractionDigits:1});

export function HeritageMap({query,viewport,result,items}:{query:HeritageQuery;viewport:HeritageClusterQuery;result:HeritageClusterResult|null;items:HeritageItem[]}){
 const names=new Map(items.map(item=>[item.id,item.title]));
 const clusters=[...(result?.clusters??[])].sort((a,b)=>b.row-a.row||a.column-b.column);
 const namedPlaces=clusters.flatMap(({placeId,marker,row,column})=>placeId&&marker?[{placeId,marker,row,column}]:[]);
 return <section id="place-map" className="heritage-map" aria-labelledby="place-map-title">
  <div className="heritage-map-heading">
   <div>
    <h2 id="place-map-title">公開地點分布</h2>
    <p>依核定公開座標分區顯示。正式地圖底圖仍待授權與驗收。</p>
   </div>
   {query.bbox&&<Link href={heritageMapLink(query)} prefetch={false}>回到總覽</Link>}
  </div>
  {!result?<p role="status">暫時無法取得目前範圍的地點分布。</p>:
   result.total===0?<p role="status">目前範圍沒有符合篩選條件的公開座標。</p>:<>
    <p role="status">目前範圍 {counts.format(result.total)} 處。選擇地點查看詳情，或選擇分群縮小範圍。<span className="heritage-map-north">上方為北</span></p>
    <ul className="heritage-map-grid" aria-label="公開地點及分群" style={{gridTemplateColumns:`repeat(${result.grid},minmax(0,1fr))`,gridTemplateRows:`repeat(${result.grid},minmax(44px,1fr))`}}>
     {clusters.map(cluster=>{
      const cellBounds=heritageMapCellBounds(viewport,cluster);
      const cellName=`第 ${result.grid-cluster.row} 列、第 ${cluster.column+1} 欄`;
      const count=counts.format(cluster.count);
      const marker=cluster.marker;
      const markerCategory=marker?PLACE_CATEGORIES[marker.category]:null;
      const markerLabel=marker?[marker.title,marker.indigenousTitle,markerCategory].filter(Boolean).join("，"):
       names.get(cluster.placeId??"")??`查看地點，${cellName}`;
      const label=cluster.placeId?markerLabel:
       cellBounds?`${count} 處地點，${cellName}，縮小範圍`:`${count} 處地點，查看目前範圍清單`;
      const href=cluster.placeId?"/map/"+cluster.placeId:
       cellBounds?heritageMapLink(query,cellBounds):"#place-results";
      return <li key={`${cluster.row}:${cluster.column}`} style={{gridColumn:cluster.column+1,gridRow:result.grid-cluster.row}}>
       <Link href={href} prefetch={false} aria-label={label} title={label} className={marker?"heritage-map-marker heritage-map-marker-named":"heritage-map-marker"}>
        {cluster.placeId?markerCategory??"地點":compactCounts.format(cluster.count)}
       </Link>
      </li>;
     })}
    </ul>
    {namedPlaces.length>0&&<ul className="heritage-map-legend" aria-label="目前範圍的單點地名">
     {namedPlaces.map(({placeId,marker,row,column})=><li key={placeId}>
      <Link href={"/map/"+placeId} prefetch={false}>
       <span>{marker.title}{marker.indigenousTitle&&<> · <span lang="pyu">{marker.indigenousTitle}</span></>}</span>
       <small>第 {result.grid-row} 列、第 {column+1} 欄</small>
      </Link>
     </li>)}
    </ul>}
   </>}
 </section>;
}
