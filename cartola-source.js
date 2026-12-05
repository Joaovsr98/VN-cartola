import {cartolaEnabled,readCartolaMarket,readCartolaTeam,readCartolaSearch,readCartolaLineup,readCartolaAthletes} from './cartola-provider.js';

export const directCartolaSource=Object.freeze({market:readCartolaMarket,team:readCartolaTeam,search:readCartolaSearch,lineup:readCartolaLineup,athletes:readCartolaAthletes});
export const gatewayTokenValid=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const gatewayCodes=new Set(['timeout','network-or-redirect','redirect-refused','http','access-limited','content-type','empty-body','body-limit','body-read','invalid-json','invalid-market','gateway-config','gateway-limit','gateway-invalid','unconfirmed-response']);
const fail=(status,code,upstreamStatus)=>{throw Object.assign(Error('Consulta à fonte externa indisponível ou não confirmada.'),{status,code,upstreamStatus});};
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const id=x=>typeof x==='string'&&/^[1-9]\d{0,15}$/.test(x)&&Number.isSafeInteger(Number(x));
const round=x=>Number.isInteger(x)&&x>=1&&x<=38;
const name=x=>typeof x==='string'&&x===x.trim()&&x.length>=2&&x.length<=80&&!/[\x00-\x1f\x7f]/.test(x);
const season=x=>x===null||Number.isInteger(x);
const number=x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1000;
export function validGatewayInput(op,input){
 if(op==='market')return input===null;
 if(op==='search')return typeof input==='string'&&input.trim().length>=2&&input.trim().length<=60&&!/[\x00-\x1f\x7f]/.test(input);
 if(op==='athletes')return round(input);
 if(op==='team'||op==='lineup')return object(input)&&Object.keys(input).length===2&&id(input.externalId)&&round(input.round);
 return false;
}
function validate(op,input,d){
 if(!object(d))return false;
 if(op==='market')return round(d.round)&&Number.isInteger(d.status)&&season(d.season)&&typeof d.gameOver==='boolean'&&d.verifiedSeason===(d.season!==null)&&d.source==='external-preview';
 if(op==='search')return Array.isArray(d.teams)&&d.teams.length<=20&&d.teams.every(t=>object(t)&&id(t.externalId)&&name(t.teamName))&&new Set(d.teams.map(t=>t.externalId)).size===d.teams.length&&d.source==='external-preview';
 if(op==='athletes')return d.round===input&&object(d.points)&&Object.entries(d.points).every(([k,v])=>id(k)&&Number.isSafeInteger(v)&&Math.abs(v)<=100000);
 if(d.externalId!==input.externalId||d.round!==input.round||!name(d.teamName)||d.source!=='external-preview')return false;
 if(op==='team')return number(d.points)&&season(d.season)&&d.verifiedSeason===(d.season!==null)&&typeof d.roundEvidence==='boolean';
 return op==='lineup'&&d.verifiedSeason===false&&Array.isArray(d.starters)&&d.starters.length===12&&d.starters.every(a=>object(a)&&id(a.id)&&name(a.name)&&Number.isInteger(a.position)&&a.position>=1&&a.position<=6)&&new Set(d.starters.map(a=>a.id)).size===12&&d.starters.filter(a=>a.position===6).length===1&&d.starters.some(a=>a.id===d.captainId&&a.position!==6);
}
async function boundedJson(response){
 if(!response.headers.get('content-type')?.toLowerCase().includes('application/json'))fail(502,'content-type');
 const reader=response.body?.getReader();if(!reader)fail(502,'empty-body');
 const decoder=new TextDecoder();let size=0,body='';
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>262144){await reader.cancel();fail(502,'body-limit');}body+=decoder.decode(value,{stream:true});}body+=decoder.decode();}catch(e){if(e.code&&gatewayCodes.has(e.code))throw e;fail(502,'body-read');}
 try{return JSON.parse(body);}catch{fail(502,'invalid-json');}
}
export function createCartolaSource(env,fetcher=(...args)=>globalThis.fetch(...args)){
 const mode=env.CARTOLA_TRANSPORT??'direct';
 if(mode==='direct')return directCartolaSource;
 const origin=gatewayOrigin(env);
 async function read(op,input){
  if(!cartolaEnabled(env))fail(403,'access-limited');
  if(!validGatewayInput(op,input))fail(400,'gateway-invalid');
  let r;try{r=await fetcher(origin.origin+'/v1/read',{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json',Accept:'application/json',Authorization:'Bearer '+env.CARTOLA_GATEWAY_TOKEN},body:JSON.stringify({operation:op,input}),signal:AbortSignal.timeout(8000)});}catch(e){fail(502,e?.name==='TimeoutError'||e?.name==='AbortError'?'timeout':'network-or-redirect');}
  try{
   if(r.status>=300&&r.status<400)fail(502,'redirect-refused');
   if([401,403,429].includes(r.status))fail(503,'access-limited');
   const d=await boundedJson(r);
   if(!r.ok){const code=gatewayCodes.has(d?.code)?d.code:'gateway-invalid';fail(r.status===503?503:r.status===404?404:502,code,Number.isInteger(d?.upstreamStatus)?d.upstreamStatus:undefined);}
   if(d?.ok!==true||!validate(op,input,d.data))fail(502,'gateway-invalid');
   return d.data;
  }catch(e){e.gatewayStatus=r.status;throw e;}
 }
 return {market:()=>read('market',null),team:input=>read('team',input),search:input=>read('search',input),lineup:input=>read('lineup',input),athletes:input=>read('athletes',input)};
}

function gatewayOrigin(env){
 if(env.CARTOLA_TRANSPORT!=='gateway'||!gatewayTokenValid(env.CARTOLA_GATEWAY_TOKEN))fail(503,'gateway-config');
 let origin;try{origin=new URL(env.CARTOLA_GATEWAY_ORIGIN);}catch{fail(503,'gateway-config');}
 if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)fail(503,'gateway-config');
 return origin;
}
// Explicit admin-only transport check; no call to the data provider, even when reads are enabled.
export async function checkCartolaGateway(env,fetcher=(...args)=>globalThis.fetch(...args)){
 const origin=gatewayOrigin(env),started=Date.now();
 let r;try{r=await fetcher(origin.origin+'/v1/check',{method:'GET',redirect:'manual',headers:{Accept:'application/json',Authorization:'Bearer '+env.CARTOLA_GATEWAY_TOKEN},signal:AbortSignal.timeout(65000)});}catch(e){fail(502,e?.name==='TimeoutError'||e?.name==='AbortError'?'timeout':'network-or-redirect');}
 if(r.status>=300&&r.status<400)fail(502,'redirect-refused');
 if([401,403].includes(r.status))fail(502,'access-limited');
 if(!r.ok)fail(502,r.status===404?'gateway-invalid':r.status===503?'gateway-config':'http');
 const d=await boundedJson(r);
 if(d?.ok!==true||d.authenticated!==true||d.upstreamQueried!==false)fail(502,'gateway-invalid');
 return {ok:true,authenticated:true,upstreamQueried:false,elapsedMs:Math.max(0,Date.now()-started)};
}

 // Only fixed codes and numeric HTTP statuses may be exposed in the authenticated admin panel.
export function cartolaErrorDetails(e){
 const code=gatewayCodes.has(e?.code)?e.code:'unconfirmed-response';
 const upstreamStatus=Number.isInteger(e?.upstreamStatus)&&e.upstreamStatus>=100&&e.upstreamStatus<=599?e.upstreamStatus:null;
 const gatewayStatus=Number.isInteger(e?.gatewayStatus)&&e.gatewayStatus>=100&&e.gatewayStatus<=599?e.gatewayStatus:null;
 const messages={'timeout':'Tempo limite da consulta.','network-or-redirect':'Falha na conexão ou no transporte.','gateway-config':'Configuração do gateway incompleta ou leitura desativada no Render.','access-limited':'Acesso recusado ou limitado. Interrompa as consultas e verifique autorização e limites.','gateway-invalid':'Resposta do gateway inválida.','invalid-market':'Formato de mercado não reconhecido.','content-type':'A resposta não contém JSON.','redirect-refused':'Redirecionamento recusado.','gateway-limit':'Limite do gateway atingido.'};
 const error=(messages[code]||'Consulta à fonte externa indisponível ou não confirmada.')+' [código: '+code+(gatewayStatus!==null?' · HTTP gateway '+gatewayStatus:'')+(upstreamStatus!==null?' · HTTP fonte '+upstreamStatus:'')+']';
 return {error,code,gatewayStatus,upstreamStatus};
}
