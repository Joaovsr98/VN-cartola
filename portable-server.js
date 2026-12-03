// Isolated local parity lab. Do not deploy publicly or use real participant data.
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {existsSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import worker from './worker.js';
import {createPortableDb,validatePortableDb,sqliteBinding} from './portable-db.js';
const types={html:'text/html; charset=utf-8',js:'application/javascript; charset=utf-8',css:'text/css; charset=utf-8',webmanifest:'application/manifest+json',svg:'image/svg+xml'};
const assets={async fetch(req){
 const path=new URL(req.url).pathname, name=path==='/'?'index.html':path.slice(1);
 if(!/^[a-zA-Z0-9_-]+\.(html|js|css|svg|webmanifest)$/.test(name))return new Response('Not found',{status:404});
 try{return new Response(req.method==='HEAD'?null:readFileSync(new URL('./public/'+name,import.meta.url)),{headers:{'Content-Type':types[name.split('.').pop()]}});}catch{return new Response('Not found',{status:404});}
}};
export function portableEnv(db,adminToken){
 if(typeof adminToken!=='string'||adminToken.length<32||adminToken.length>256)throw Error('Configure PORTABLE_ADMIN_TOKEN exclusivo (32–256 caracteres).');
 return {DB:sqliteBinding(db),ASSETS:assets,ADMIN_API_TOKEN:adminToken,BETA_ENABLED:'true',CARTOLA_READ_AUTHORIZED:'false',CARTOLA_AUTOSYNC_ENABLED:'false'};
}
export function createPortableServer(env,origin){
 const expected=new URL(origin);
 if(!['localhost','127.0.0.1'].includes(expected.hostname)||expected.protocol!=='http:'||expected.origin!==origin)throw Error('Somente origem HTTP local de laboratório.');
 return http.createServer({requestTimeout:15000,headersTimeout:10000,maxHeaderSize:8192},async(req,res)=>{
  try{
   if(req.headers.host!==expected.host||!req.url?.startsWith('/')||req.url.startsWith('//')){res.writeHead(403).end();return;}
   const url=new URL(req.url,origin);if(url.origin!==origin){res.writeHead(403).end();return;}
   let size=0;const chunks=[];
   if(!['GET','HEAD'].includes(req.method))for await(const chunk of req){size+=chunk.length;if(size>4096){res.writeHead(413).end();return;}chunks.push(chunk);}
   const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(v!==undefined)headers.set(k,Array.isArray(v)?v.join(', '):v);
   const request=new Request(url,{method:req.method,headers,...(['GET','HEAD'].includes(req.method)?{}:{body:Buffer.concat(chunks)})});
   const response=await worker.fetch(request,env);
   for(const [k,v] of response.headers)if(k!=='set-cookie')res.setHeader(k,v);
   const cookies=response.headers.getSetCookie();if(cookies.length)res.setHeader('Set-Cookie',cookies);
   res.setHeader('X-VN-Runtime','portable-lab');res.setHeader('X-VN-Storage','sqlite');
   res.statusCode=response.status;res.end(Buffer.from(await response.arrayBuffer()));
  }catch{if(!res.headersSent)res.writeHead(503,{'Cache-Control':'no-store'});res.end();}
 });
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const path=process.env.PORTABLE_DB||'data/portable.sqlite',origin=process.env.PORTABLE_ORIGIN||'http://localhost:3001';
 if(!existsSync(path)){if(process.env.PORTABLE_INIT_DEMO!=='true')throw Error('Banco ausente; inicialização sintética requer autorização explícita.');createPortableDb(path);}
 const db=new DatabaseSync(path,{enableLoadExtension:false});validatePortableDb(db);
 const env=portableEnv(db,process.env.PORTABLE_ADMIN_TOKEN),server=createPortableServer(env,origin);
 server.listen(Number(process.env.PORT||3001),process.env.HOST||'127.0.0.1');
 for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>server.close(()=>{db.close();process.exit(0);}));
}
