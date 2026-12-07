import {deliverMedia} from "../../../../../lib/media-upstream";
export const dynamic="force-dynamic";
export async function GET(req:Request,{params}:{params:Promise<{id:string}>}){return deliverMedia(req,(await params).id);}
export async function HEAD(req:Request,{params}:{params:Promise<{id:string}>}){return deliverMedia(req,(await params).id,true);}
