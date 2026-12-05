import {pathToFileURL} from 'node:url';

// One authorized, read-only market request using the existing adapter.
const codes=new Set(['timeout','network-or-redirect','redirect-refused','http','access-limited','content-type','empty-body','body-limit','body-read','invalid-json','invalid-market']);
export async function probe({env=process.env,readMarket=async()=>{
 const {readCartolaMarket}=await import('../cartola-provider.js');
 return readCartolaMarket();
}}={}){
 if(env.CARTOLA_READ_AUTHORIZED!=='true')return {ok:false,state:'disabled'};
 const start=Date.now();
 try{
  const market=await readMarket();
  return {ok:true,state:'reachable',round:market.round,status:market.status,season:market.season,gameOver:market.gameOver,elapsedMs:Date.now()-start};
 }catch(e){
  return {ok:false,state:'failed',code:codes.has(e?.code)?e.code:'unconfirmed-response',httpStatus:Number.isInteger(e?.upstreamStatus)?e.upstreamStatus:null,elapsedMs:Date.now()-start};
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await probe();
 console.log(JSON.stringify(result));
 process.exitCode=result.ok?0:result.state==='disabled'?2:1;
}
