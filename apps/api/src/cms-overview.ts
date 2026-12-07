import type pg from "pg";
import {isCmsOverviewForSpace,type CmsOverview,type Identity} from "../../../packages/platform-contract/identity.ts";
type Db=Pick<pg.Pool,"query">;
type Space=CmsOverview["space"];
const metricNames={collaboration:"已核定公開首頁圖片",system:"最近十分鐘實際監測紀錄"} as const;
const counts={
 collaboration:"(SELECT count(*) FROM platform_home.public_hero_assets)",
 system:"(SELECT count(*) FROM monitoring.service_observations WHERE checked_at>clock_timestamp()-interval '10 minutes')"
} as const;
function exactInteger(value:unknown,minimum:number):number{
 const n=typeof value==="number"?value:typeof value==="string"&&/^(0|[1-9][0-9]*)$/.test(value)?Number(value):NaN;
 if(!Number.isSafeInteger(n)||n<minimum)throw Error("invalid CMS metric");
 return n;
}
// Call only after the current strong-session workspace authorization. Project
// only that workspace's metric; all values are read from one SQL snapshot.
export async function readCmsOverview(db:Db,space:Space,identity:Identity):Promise<CmsOverview>{
 const r=await db.query("SELECT (SELECT revision FROM platform_config.public_active) AS config_revision,(SELECT revision FROM platform_home.public_active) AS home_revision,"+counts[space]+" AS metric");
 if(r.rows.length!==1)throw Error("invalid CMS snapshot");
 const row=r.rows[0];
 const result:CmsOverview={space,identity,records:[{name:metricNames[space],value:exactInteger(row.metric,0)}],configurationRevision:exactInteger(row.config_revision,1),homeRevision:exactInteger(row.home_revision,1)};
 if(!isCmsOverviewForSpace(result,space))throw Error("invalid CMS projection");
 return result;
}
