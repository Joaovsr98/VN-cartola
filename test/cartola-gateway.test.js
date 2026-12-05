import test from 'node:test';
import assert from 'node:assert/strict';
import {createGateway} from '../scripts/cartola-gateway.js';
import {createCartolaSource,directCartolaSource,checkCartolaGateway,cartolaErrorDetails} from '../cartola-source.js';

const env={CARTOLA_READ_AUTHORIZED:'true',CARTOLA_TRANSPORT:'gateway',CARTOLA_GATEWAY_TOKEN:'a'.repeat(64),CARTOLA_GATEWAY_ORIGIN:'https://gateway.example'};
const market={round:38,status:1,season:2026,gameOver:true,source:'external-preview',verifiedSeason:true};
async function fixture(t,source,settings=env){
 const server=createGateway({env:settings,source});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 const url='http://127.0.0.1:'+server.address().port;
 const client=createCartolaSource(env,(_url,options)=>fetch(url+'/v1/read',options));
 const call=(body,token=env.CARTOLA_GATEWAY_TOKEN)=>fetch(url+'/v1/read',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)});
 return {client,call,url};
}
test('direct default and strict gateway configuration',()=>{
 assert.equal(createCartolaSource({}),directCartolaSource);
 for(const e of [{...env,CARTOLA_GATEWAY_ORIGIN:'http://example.com'},{...env,CARTOLA_GATEWAY_ORIGIN:'https://example.com/path'},{...env,CARTOLA_GATEWAY_TOKEN:''},{...env,CARTOLA_TRANSPORT:'unknown'}])assert.throws(()=>createCartolaSource(e),e=>e.code==='gateway-config');
});
test('authenticated end-to-end market and team with fixtures',async t=>{
 const team={externalId:'123',teamName:'Time Teste',round:38,points:96.91,season:null,roundEvidence:true,source:'external-preview',verifiedSeason:false};
 const f=await fixture(t,{market:async()=>market,team:async i=>{assert.deepEqual(i,{externalId:'123',round:38});return team;}});
 assert.deepEqual(await f.client.market(),market);
 assert.deepEqual(await f.client.team({externalId:'123',round:38}),team);
});
test('disabled gateway, invalid secret, arbitrary route and input cannot call provider',async t=>{
 let calls=0;const source={market:async()=>{calls++;return market;}};
 const f=await fixture(t,source);
 assert.equal((await f.call({operation:'market',input:null},'b'.repeat(64))).status,401);
 assert.equal((await f.call({operation:'proxy',input:'https://example.com'})).status,400);
 assert.equal((await f.call({operation:'team',input:{externalId:'1/2',round:38}})).status,400);
 assert.equal((await fetch(f.url+'/anything')).status,404);
 const off=await fixture(t,source,{...env,CARTOLA_READ_AUTHORIZED:'false'});
 assert.equal((await off.call({operation:'market',input:null})).status,503);
 assert.equal(calls,0);
});
test('upstream denial pauses gateway, never retries or falls back',async t=>{
 let calls=0;const f=await fixture(t,{market:async()=>{calls++;throw Object.assign(Error('raw private detail'),{status:503,code:'access-limited',upstreamStatus:403});}});
 await assert.rejects(f.client.market(),e=>e.code==='access-limited'&&e.upstreamStatus===403&&!e.message.includes('private'));
 await assert.rejects(f.client.market(),e=>e.code==='access-limited');assert.equal(calls,1);
});
test('invalid or redirected gateway reply rejected without fallback',async()=>{
 let calls=0;
 const c=createCartolaSource(env,async()=>{calls++;return new Response(JSON.stringify({ok:true,data:{...market,season:'2026'}}),{headers:{'Content-Type':'application/json'}});});
 await assert.rejects(c.market(),e=>e.code==='gateway-invalid');assert.equal(calls,1);
 const r=createCartolaSource(env,async()=>new Response(null,{status:302,headers:{Location:'https://example.com'}}));
 await assert.rejects(r.market(),e=>e.code==='redirect-refused');
});
test('gateway client supports search, lineup and athlete points',async t=>{
 const starters=Array.from({length:12},(_,i)=>({id:String(i+1),name:'Atleta '+i,position:i===11?6:2}));
 const lineup={externalId:'123',teamName:'Time Teste',round:38,starters,captainId:'1',source:'external-preview',verifiedSeason:false};
 const search={teams:[{externalId:'123',teamName:'Time Teste'}],source:'external-preview'};
 const athletes={round:38,points:{'1':500}};
 const f=await fixture(t,{search:async()=>search,lineup:async()=>lineup,athletes:async()=>athletes});
 assert.deepEqual(await f.client.search('Time'),search);assert.deepEqual(await f.client.lineup({externalId:'123',round:38}),lineup);assert.deepEqual(await f.client.athletes(38),athletes);
});

test('public liveness supports browser URLs and HEAD without provider access',async t=>{
 let calls=0;
 const f=await fixture(t,{market:async()=>{calls++;return market;}},{...env,CARTOLA_READ_AUTHORIZED:'false'});
 for(const path of ['/','/health','/health/','/health?check=1','/?check=1']){
  const r=await fetch(f.url+path);
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{ok:true,mode:'read-only'});
 }
 const head=await fetch(f.url+'/health',{method:'HEAD'});
 assert.equal(head.status,200);assert.equal(await head.text(),'');
 assert.equal((await fetch(f.url+'/healthcheck')).status,404);
 assert.equal((await fetch(f.url+'/health',{method:'POST'})).status,404);
 assert.equal((await fetch(f.url+'/v1/read')).status,404);
 assert.equal(calls,0);
});

test('authenticated transport diagnostic works with provider disabled and never queries provider',async t=>{
 let calls=0;
 const f=await fixture(t,{market:async()=>{calls++;return market;}},{...env,CARTOLA_READ_AUTHORIZED:'false'});
 const settings={...env,CARTOLA_READ_AUTHORIZED:'false'};
 const fetcher=(url,opts)=>{assert.equal(url,'https://gateway.example/v1/check');assert.equal(opts.method,'GET');assert.equal(opts.redirect,'manual');return fetch(f.url+'/v1/check',opts);};
 const result=await checkCartolaGateway(settings,fetcher);
 assert.equal(result.ok,true);assert.equal(result.authenticated,true);assert.equal(result.upstreamQueried,false);assert.ok(result.elapsedMs>=0);
 assert.equal((await fetch(f.url+'/v1/check')).status,401);
 await assert.rejects(checkCartolaGateway({...settings,CARTOLA_GATEWAY_TOKEN:'b'.repeat(64)},fetcher),e=>e.code==='access-limited');
 assert.equal((await f.call({operation:'market',input:null})).status,503);
 assert.equal(calls,0);
});
test('transport diagnostic rejects unsafe config, redirects and false confirmations',async()=>{
 let calls=0;
 const bad=async()=>{calls++;throw Error('unexpected');};
 await assert.rejects(checkCartolaGateway({...env,CARTOLA_GATEWAY_ORIGIN:'http://example.com'},bad),e=>e.code==='gateway-config');
 assert.equal(calls,0);
 await assert.rejects(checkCartolaGateway(env,async()=>new Response(null,{status:302,headers:{Location:'https://example.com'}})),e=>e.code==='redirect-refused');
 await assert.rejects(checkCartolaGateway(env,async()=>new Response(JSON.stringify({ok:true,authenticated:true,upstreamQueried:true}),{headers:{'Content-Type':'application/json'}})),e=>e.code==='gateway-invalid');
});

test('market diagnostics distinguish upstream HTTP and gateway status, without leaking errors',async()=>{
 const client=createCartolaSource(env,async()=>new Response(JSON.stringify({ok:false,code:'http',upstreamStatus:520,secret:'private'}),{status:502,headers:{'Content-Type':'application/json'}}));
 await assert.rejects(client.market(),e=>{
  const d=cartolaErrorDetails(e);
  assert.equal(d.code,'http');assert.equal(d.gatewayStatus,502);assert.equal(d.upstreamStatus,520);
  assert.ok(!JSON.stringify(d).includes('private'));return true;
 });
 const unknown=cartolaErrorDetails({message:'SECRET',code:'SECRET',gatewayStatus:'SECRET',upstreamStatus:900});
 assert.equal(unknown.code,'unconfirmed-response');assert.equal(unknown.gatewayStatus,null);assert.equal(unknown.upstreamStatus,null);
 assert.ok(!JSON.stringify(unknown).includes('SECRET'));
 const denied=cartolaErrorDetails({code:'access-limited',gatewayStatus:503,upstreamStatus:403});
 assert.ok(denied.error.includes('Interrompa'));assert.equal(denied.upstreamStatus,403);
});
