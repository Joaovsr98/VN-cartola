import {cartolaEnabled,readCartolaMarket,readCartolaTeam} from './cartola-provider.js';
const clock=()=>Math.floor(Date.now()/1000),season=2026,limit=8;
const stateKey='beta-sync-state',leaseKey='beta-sync-lease';
const meta=async(db,key)=>(await db.prepare('SELECT value FROM arena_meta WHERE key=?').bind(key).first())?.value;
const put=(db,key,value)=>db.prepare('INSERT INTO arena_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(key,String(value));
function decode(value){try{return JSON.parse(value);}catch{return null;}}
export const syncEnabled=env=>cartolaEnabled(env)&&env.CARTOLA_AUTOSYNC_ENABLED==='true';
const knownCodes=new Set(['timeout','network-or-redirect','redirect-refused','http','access-limited','content-type','empty-body','body-limit','body-read','invalid-json','invalid-market']);
function recordFailure(state,e,stage,time){state.issue={stage,code:knownCodes.has(e?.code)?e.code:'unconfirmed-response',httpStatus:Number.isInteger(e?.upstreamStatus)?e.upstreamStatus:null};if(e?.status===503||stage==='market')state.retryAfter=time+900;}
const defaultSource={market:readCartolaMarket,team:readCartolaTeam};
export async function syncStatus(env){
 const saved=env.DB?decode(await meta(env.DB,stateKey)):null;
 return {enabled:syncEnabled(env),season,policy:'final-only',intervalMinutes:15,last:saved?.mode==='partial'?null:saved??null};
}
// Only a confirmed reopened market or end of season permits automatic final results.
export async function syncRound(env,source=defaultSource,time=clock()){
 if(!syncEnabled(env)||!env.DB||env.BETA_ENABLED!=='true')return {state:'disabled'};
 const db=env.DB;
 if(await meta(db,'beta')!=='1')return {state:'disabled'};
 const previous=decode(await meta(db,stateKey));if(previous?.retryAfter>time)return {state:'backoff',retryAfter:previous.retryAfter};
 const lock=await db.prepare("INSERT INTO arena_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE CAST(arena_meta.value AS INTEGER)<=?").bind(leaseKey,String(time+120),time).run();
 if(lock.meta.changes!==1)return {state:'busy'};
 let state={state:'waiting',at:time,season,round:null,mode:null,updated:0,failed:0},stage='market';
 try{
  const market=await source.market();state.round=market.round;
  if(market.season!==season){state.state='season-unverified';return state;}
  if(!Number.isInteger(market.round)||market.round<1||market.round>38){state.state='invalid-round';return state;}
  const round=market.gameOver===true?(market.round===38?38:null):market.status===1?market.round-1:null;
  if(!round||round<1){state.state='waiting-market';return state;}
  state.round=round;state.mode='final';
  // Rotate past failed members; retry on the next cycle instead of starving the rest.
  const cursor=previous?.mode==='final'&&previous.round===round&&typeof previous.cursor==='string'?previous.cursor:'';
  const select=after=>db.prepare("SELECT m.id,m.external_id FROM beta_members m WHERE m.status='approved' AND m.external_id NOT LIKE 'pending:%' AND m.id>? AND NOT EXISTS(SELECT 1 FROM beta_scores s WHERE s.member_id=m.id AND s.round=?) ORDER BY m.id LIMIT ?").bind(after,round,limit).all();
  let members=(await select(cursor)).results;
  if(!members.length&&cursor)members=(await select('')).results;
  if(!members.length){state.state='up-to-date';return state;}
  stage='team';
  for(const m of members){
   try{
    const d=await source.team({externalId:m.external_id,round});
    const contextual=d.season===null&&market.season===season&&(market.gameOver===true?round===38:market.status===1&&round===market.round-1);
    if(d.roundEvidence!==true||(d.season!==season&&!contextual)||d.round!==round||d.externalId!==m.external_id||typeof d.points!=='number'||!Number.isFinite(d.points)||Math.abs(d.points)>1000)throw Error('Pontuação, atletas ou temporada não confirmados.');
    const seasonEvidence=contextual?'current-market-context':'explicit-team-season';
    const points=Math.round(d.points*100),condition="m.id=? AND m.external_id=? AND m.status='approved' AND NOT EXISTS(SELECT 1 FROM beta_scores s WHERE s.member_id=m.id AND s.round=?)";
    const [_,written]=await db.batch([
     db.prepare("INSERT INTO beta_audit(member_id,action,detail,created_at) SELECT m.id,'score',?,? FROM beta_members m WHERE "+condition).bind(JSON.stringify({round,points,source:'cartola',season,seasonEvidence}),time,m.id,m.external_id,round),
     db.prepare("INSERT INTO beta_scores(member_id,round,points) SELECT m.id,?,? FROM beta_members m WHERE "+condition).bind(round,points,m.id,m.external_id,round)
    ]);if(written.meta.changes===1)state.updated++;
   }catch(e){state.failed++;recordFailure(state,e,'team',time);if(e.status===503){state.state='source-limited';break;}}
   finally{state.cursor=m.id;}
  }
  if(state.state!=='source-limited')state.state=state.failed?'incomplete':'updated';
  return state;
 }catch(e){recordFailure(state,e,stage,time);state.state=e.status===503?'source-limited':'source-unavailable';return state;}
 finally{await put(db,stateKey,JSON.stringify(state)).run();}
}
// Keep the authenticated endpoint compatible, but never expose stale partial estimates.
export async function liveRanking(env,memberId,time=clock()){
 const status=await syncStatus(env);
 return {enabled:status.enabled,policy:'final-only',state:status.enabled?status.last?.state??'waiting':'disabled',round:status.last?.round??null,updatedAt:status.last?.at??null,rows:[]};
}
