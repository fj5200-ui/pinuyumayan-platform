// Generate PREPARE/EXECUTE checks from actual registered public API handlers, with no HTTP or DB substitutes in the query being checked.
import {writeFileSync} from 'node:fs';
import {registerKnowledgePublic} from '../apps/api/src/knowledge.ts';
const handlers=new Map(),captured=[];
registerKnowledgePublic({get:(path,fn)=>handlers.set(path,fn)},{query:async(sql,args)=>{captured.push({sql,args});throw Error('capture-only');}});
const reply={header(){return this;},code(){return this;},send(){return this;}};
await handlers.get('/api/v1/content/knowledge')({query:{q:'服務與支援',format:'guide',function:'support'},params:{},id:'sql-proof'},reply);
await handlers.get('/api/v1/knowledge/suggestions')({query:{q:'服務',limit:'8'},params:{},id:'sql-proof'},reply);
await handlers.get('/api/v1/knowledge/:slug/related')({query:{limit:'8'},params:{slug:'r25-guide'},id:'sql-proof'},reply);
const quote=v=>typeof v==='number'?String(v):"'"+v.replaceAll("'","''")+"'";
const proof=['BEGIN;','SET LOCAL ROLE status_reader_writer;',...captured.flatMap(({sql,args},n)=>['PREPARE r25_query_'+n+' AS '+sql+';','EXECUTE r25_query_'+n+'('+args.map(quote).join(',')+');','DEALLOCATE r25_query_'+n+';']),"RESET ROLE;","ROLLBACK;"];
writeFileSync(process.argv[2]??'knowledge-public-query-proof.sql',proof.join('\n')+'\n');
console.log(JSON.stringify({actualApiQueries:captured.length,output:process.argv[2]??'knowledge-public-query-proof.sql'}));
