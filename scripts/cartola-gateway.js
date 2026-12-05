import {createServer} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {cartolaEnabled} from '../cartola-provider.js';
import {directCartolaSource,gatewayTokenValid,gatewayCodes,validGatewayInput} from '../cartola-source.js';

// Single-instance pilot; no generic proxy, no database, no retry or raw upstream responses.
export function createGateway({env=process.env,source=directCartolaSource,clock=Date.now}={}){
 let active=0,windowStart=0,count=0,blockedUntil=0;
 const enabled=()=>cartolaEnabled(env)&&gatewayTokenValid(env.CARTOLA_GATEWAY_TOKEN);
 function send(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));}
 const server=createServer({requestTimeout:10000,headersTimeout:5000,keepAliveTimeout:3000,maxHeaderSize:8192},async(req,res)=>{
  const error=(status,code,upstreamStatus)=>send(res,status,{ok:false,code,upstreamStatus:upstreamStatus??null});
  // Public liveness only: browser entry point and health aliases; never read the provider.
  const healthPath=(req.url??'').split('?')[0];
  if((req.method==='GET'||req.method==='HEAD')&&['/','/health','/health/'].includes(healthPath))return send(res,200,{ok:true,mode:'read-only'});
  const diagnostic=req.method==='GET'&&req.url==='/v1/check';
  if(!diagnostic&&(req.method!=='POST'||req.url!=='/v1/read'))return error(404,'gateway-invalid');
  if(diagnostic?!gatewayTokenValid(env.CARTOLA_GATEWAY_TOKEN):!enabled())return error(503,'gateway-config');
  const token=req.headers.authorization?.slice(7);
  if(!req.headers.authorization?.startsWith('Bearer ')||!gatewayTokenValid(token)||!timingSafeEqual(Buffer.from(token),Buffer.from(env.CARTOLA_GATEWAY_TOKEN)))return error(401,'access-limited');
  // Authenticated liveness only, independent of provider permission and backoff.
  if(diagnostic)return send(res,200,{ok:true,authenticated:true,upstreamQueried:false});
  if(req.headers['content-type']?.split(';')[0].trim().toLowerCase()!=='application/json')return error(415,'content-type');
  if(Number(req.headers['content-length'])>1024)return error(413,'body-limit');
  const now=clock();
  if(now<blockedUntil)return error(503,'access-limited');
  if(now-windowStart>=60000){windowStart=now;count=0;}
  if(count>=30||active>=2)return error(429,'gateway-limit');
  count++;active++;
  try{
   let size=0;const chunks=[];
   for await(const chunk of req){size+=chunk.length;if(size>1024){error(413,'body-limit');return;}chunks.push(chunk);}
   let d;try{d=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return error(400,'invalid-json');}
   if(!d||Object.keys(d).length!==2||!validGatewayInput(d.operation,d.input))return error(400,'gateway-invalid');
   if(clock()<blockedUntil)return error(503,'access-limited');
   const data=await (d.operation==='market'?source.market():source[d.operation](d.input));
   return send(res,200,{ok:true,data});
  }catch(e){
   if(e?.code==='access-limited'||[401,403,429].includes(e?.upstreamStatus))blockedUntil=clock()+900000;
   if(!res.headersSent)return error([400,404,502,503].includes(e?.status)?e.status:502,gatewayCodes.has(e?.code)?e.code:'unconfirmed-response',Number.isInteger(e?.upstreamStatus)?e.upstreamStatus:null);
  }finally{active--;}
 });
 server.maxHeadersCount=30;
 return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const port=Number(process.env.PORT??3000);
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid PORT');
 createGateway().listen(port,process.env.HOST??'0.0.0.0',()=>console.log('VN Cartola gateway ready (read-only)'));
}
