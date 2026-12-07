import {readStatus} from "../../../lib/status-upstream.ts";
import {StatusView} from "./status-view";
export const dynamic="force-dynamic";
export default async function ServiceStatusPage(){
 let initial=null;
 try{initial=await readStatus();}catch{}
 return <StatusView initial={initial}/>;
}
