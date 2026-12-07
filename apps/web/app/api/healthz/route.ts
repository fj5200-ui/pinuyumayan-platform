import {GENERATION} from "../../../../../packages/platform-contract/status.ts";
export const dynamic="force-dynamic";
export function GET(){return Response.json({ready:true,generation:GENERATION,service:"web"},{headers:{"cache-control":"no-store"}});}
