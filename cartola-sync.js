import {cartolaEnabled} from './cartola-provider.js';
import {createCartolaSource,gatewayCodes} from './cartola-source.js';
const clock=()=>Math.floor(Date.now()/1000),season=2026,limit=8;
const stateKey='beta-sync-state',manualKey='beta-sync-manual-state',leaseKey='beta-sync-lease',historyKey='beta-sync-history-state';
const meta=async(db,key)=>(await db.prepare('SELECT value FROM arena_meta WHERE key=?').bind(key).first())?.value;
const put=(db,key,value)=>db.prepare('INSERT INTO arena_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(key,String(value));
function decode(value){try{return JSON.parse(value);}catch{return null;}}
export const syncEnabled=env=>cartolaEnabled(env)&&env.CARTOLA_AUTOSYNC_ENABLED==='true';
const knownCodes=gatewayCodes;
function recordFailure(state,e,stage,time){state.issue={stage,code:knownCodes.has(e?.code)?e.code:'unconfirmed-response',httpStatus:Number.isInteger(e?.upstreamStatus)?e.upstreamStatus:null};if(e?.status===503||stage==='market')state.retryAfter=time+900;}
// HTTP 520 is an unexpected origin response, not an explicit rate-limit signal.
// Only shorten the operator's market retry; all explicit denials and other errors keep their backoff.
function effectiveRetry(saved,manual){
 if(saved?.issue?.stage==='market'&&saved.issue.code==='http'&&saved.issue.httpStatus===520&&Number.isSafeInteger(saved.at)&&saved.retryAfter)return saved.at+(manual?60:900);
 return saved?.retryAfter??0;
}
export async function syncStatus(env){
 const saved=env.DB?decode(await meta(env.DB,stateKey)):null;
 return {enabled:syncEnabled(env),season,policy:'final-only',intervalMinutes:15,last:saved?.mode==='partial'?null:saved??null,manual:env.DB?decode(await meta(env.DB,manualKey)):null};
}
// Only a confirmed reopened market or end of season permits automatic final results.
export async function syncRound(env,source,time=clock(),{manual=false}={}){
 if(!(manual?cartolaEnabled(env):syncEnabled(env))||!env.DB||env.BETA_ENABLED!=='true')return {state:'disabled'};
 const db=env.DB;
 if(await meta(db,'beta')!=='1')return {state:'disabled'};
 const key=manual?manualKey:stateKey,previous=decode(await meta(db,key)),other=decode(await meta(db,manual?stateKey:manualKey));const retryAfter=Math.max(effectiveRetry(previous,manual),effectiveRetry(other,manual),effectiveRetry(decode(await meta(db,historyKey)),false));if(retryAfter>time)return {state:'backoff',retryAfter};
 const lock=await db.prepare("INSERT INTO arena_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE CAST(arena_meta.value AS INTEGER)<=?").bind(leaseKey,String(time+120),time).run();
 if(lock.meta.changes!==1)return {state:'busy'};
 let state={state:'waiting',at:time,season,round:null,mode:null,updated:0,renamed:0,failed:0,remaining:null},stage='market';
 try{
  source??=createCartolaSource(env);
  const market=await source.market();state.round=market.round;
  const verified=market.season===season;
  // A manual identity-only lookup is safe without season evidence; never write scores then.
  if(!verified&&(!manual||market.season!==null)){state.state='season-unverified';return state;}
  if(!Number.isInteger(market.round)||market.round<1||market.round>38){state.state='invalid-round';return state;}
  const round=market.gameOver===true?(market.round===38?38:null):(market.status===1||(manual&&market.status===2))?market.round-1:null;
  if(!round||round<1){state.state='waiting-market';return state;}
  state.round=round;state.mode='final';state.namesOnly=!verified;
  // Rotate past failed members; retry on the next cycle instead of starving the rest.
  const cursor=previous?.mode==='final'&&previous.round===round&&typeof previous.cursor==='string'?previous.cursor:'';
  const eligible="m.status='approved' AND m.external_id NOT LIKE 'pending:%' AND (m.team_name='Time '||m.external_id"+(verified?" OR NOT EXISTS(SELECT 1 FROM beta_scores s WHERE s.member_id=m.id AND s.round=?)":"")+")";
  const args=verified?[round]:[];
  const select=after=>db.prepare("SELECT m.id,m.external_id,m.team_name FROM beta_members m WHERE "+eligible+" AND m.id>? ORDER BY m.id LIMIT ?").bind(...args,after,manual?4:limit).all();
  let members=(await select(cursor)).results;
  if(!members.length&&cursor)members=(await select('')).results;
  const count=async()=>Number((await db.prepare("SELECT COUNT(*) AS n FROM beta_members m WHERE "+eligible).bind(...args).first()).n);
  if(!members.length){state.state=verified?'up-to-date':'season-unverified';state.remaining=0;return state;}
  stage='team';
  for(const m of members){
   try{
    const d=await source.team({externalId:m.external_id,round});
    const contextual=d.season===null&&verified&&(market.gameOver===true?round===38:(market.status===1||(manual&&market.status===2))&&round===market.round-1);
    if(d.roundEvidence!==true||d.round!==round||d.externalId!==m.external_id||typeof d.points!=='number'||!Number.isFinite(d.points)||Math.abs(d.points)>1000||(d.season!==null&&d.season!==season))throw Error('Pontuação, atletas ou temporada não confirmados.');
    const name=d.teamName;
    if(typeof name==='string'&&name.length>=2&&name.length<=80&&name===name.trim()&&!/[\x00-\x1f\x7f]/.test(name)&&name!=='Time '+m.external_id){
     const predicate="id=? AND external_id=? AND status='approved' AND team_name='Time '||external_id";
     const [_,renamed]=await db.batch([
      db.prepare("INSERT INTO beta_audit(member_id,action,detail,created_at) SELECT id,'rename',?,? FROM beta_members WHERE "+predicate).bind(JSON.stringify({source:'cartola',round,field:'team_name'}),time,m.id,m.external_id),
      db.prepare('UPDATE beta_members SET team_name=? WHERE '+predicate).bind(name,m.id,m.external_id)
     ]);state.renamed+=renamed.meta.changes;
    }
    if(!verified)continue;
    if(d.season!==season&&!contextual)throw Error('Temporada não confirmada.');
    const seasonEvidence=contextual?'current-market-context':'explicit-team-season';
    const points=Math.round(d.points*100),condition="m.id=? AND m.external_id=? AND m.status='approved' AND NOT EXISTS(SELECT 1 FROM beta_scores s WHERE s.member_id=m.id AND s.round=?)";
    const [_,written]=await db.batch([
     db.prepare("INSERT INTO beta_audit(member_id,action,detail,created_at) SELECT m.id,'score',?,? FROM beta_members m WHERE "+condition).bind(JSON.stringify({round,points,source:'cartola',season,seasonEvidence}),time,m.id,m.external_id,round),
     db.prepare("INSERT INTO beta_scores(member_id,round,points) SELECT m.id,?,? FROM beta_members m WHERE "+condition).bind(round,points,m.id,m.external_id,round)
    ]);if(written.meta.changes===1)state.updated++;
   }catch(e){state.failed++;recordFailure(state,e,'team',time);if(e.status===503){state.state='source-limited';break;}}
   finally{state.cursor=m.id;}
  }
  state.remaining=await count();
  if(state.state!=='source-limited')state.state=state.failed?'incomplete':!verified?'season-unverified':state.remaining?'pending':'updated';
  return state;
 }catch(e){recordFailure(state,e,stage,time);if(manual&&stage==='market'&&state.issue.code==='http'&&state.issue.httpStatus===520)state.retryAfter=time+60;state.state=e.status===503?'source-limited':'source-unavailable';return state;}
 finally{await put(db,key,JSON.stringify(state)).run();if(manual)await db.prepare('UPDATE arena_meta SET value=? WHERE key=? AND value=?').bind(String(time+15),leaseKey,String(time+120)).run();}
}
// Keep the authenticated endpoint compatible, but never expose stale partial estimates.
export async function liveRanking(env,memberId,time=clock()){
 const status=await syncStatus(env);
 return {enabled:status.enabled,policy:'final-only',state:status.enabled?status.last?.state??'waiting':'disabled',round:status.last?.round??null,updatedAt:status.last?.at??null,rows:[]};
}

const historyRounds=Array.from({length:9},(_,i)=>i+30);
const previewPrefix='beta-history-preview:';
const previewKey=(round,id)=>previewPrefix+round+':'+id;
export function historicalSeasonEvidence(market,team,round){
 // For historical imports require the season explicitly on both records.
 return market.season===season&&team.season===season&&team.round===round&&team.roundEvidence===true?'explicit-team-season':null;
}
export async function historyOverview(db){
 const [scores,previews]=await db.batch([
  db.prepare("SELECT m.id,m.external_id,m.team_name,s.round,s.points FROM beta_members m LEFT JOIN beta_scores s ON s.member_id=m.id AND s.round BETWEEN 30 AND 38 WHERE m.status='approved' ORDER BY m.team_name,m.id,s.round"),
  db.prepare("SELECT key,value FROM arena_meta WHERE key LIKE 'beta-history-preview:%'")
 ]);
 const byId=new Map();
 for(const row of scores.results){
  if(!byId.has(row.id))byId.set(row.id,{externalId:row.external_id,name:row.team_name,points:Array(9).fill(null),previews:Array(9).fill(null)});
  if(historyRounds.includes(row.round))byId.get(row.id).points[row.round-30]=row.points;
 }
 for(const item of previews.results){
  const d=decode(item.value),m=byId.get(d?.memberId);
  if(!m||d.externalId!==m.externalId||!historyRounds.includes(d.round)||item.key!==previewKey(d.round,d.memberId)||!Number.isSafeInteger(d.points)||Math.abs(d.points)>100000)continue;
  m.previews[d.round-30]={points:d.points,verified:d.verified===true};
 }
 const rows=[...byId.values()].map(r=>({...r,played:r.points.filter(p=>p!==null).length,total:r.points.some(p=>p!==null)?r.points.reduce((s,p)=>s+(p??0),0):null}));
 return {rounds:historyRounds,season,rows,registered:rows.reduce((s,r)=>s+r.played,0),consulted:rows.reduce((s,r)=>s+r.previews.filter(p=>p!==null).length,0),expected:rows.length*9};
}
export async function historyBatch(env,{round,confirm=false}={},source,time=clock()){
 if(!historyRounds.includes(round)||confirm!==true)throw Object.assign(Error('Escolha uma rodada de 30 a 38 e confirme a consulta.'),{status:400});
 if(!cartolaEnabled(env)||!env.DB||env.BETA_ENABLED!=='true')return {state:'disabled'};
 const db=env.DB;
 if(await meta(db,'beta')!=='1')return {state:'disabled'};
 const saved=await Promise.all([stateKey,manualKey,historyKey].map(async k=>decode(await meta(db,k))));
 const retryAfter=Math.max(...saved.map(s=>effectiveRetry(s,false)));
 if(retryAfter>time)return {state:'backoff',retryAfter};
 const lease=String(time+120);
 const lock=await db.prepare("INSERT INTO arena_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE CAST(arena_meta.value AS INTEGER)<=?").bind(leaseKey,lease,time).run();
 if(lock.meta.changes!==1)return {state:'busy'};
 let state={state:'waiting',at:time,round,season,consulted:0,imported:0,unverified:0,remaining:null},stage='market';
 try{
  source??=createCartolaSource(env);
  const market=await source.market();
  if(market.season!==season){state.state='season-unverified';return state;}
  if(!(market.gameOver===true&&market.round===38)&&!([1,2].includes(market.status)&&round<market.round)){state.state='waiting-market';return state;}
  const condition="m.status='approved' AND m.external_id NOT LIKE 'pending:%' AND NOT EXISTS(SELECT 1 FROM arena_meta a WHERE a.key=?||m.id AND CASE WHEN json_valid(a.value) THEN json_extract(a.value,'$.externalId')=m.external_id ELSE 0 END)";
  const prefix=previewPrefix+round+':';
  const members=(await db.prepare("SELECT m.id,m.external_id,m.team_name FROM beta_members m WHERE "+condition+" ORDER BY m.id LIMIT 4").bind(prefix).all()).results;
  stage='team';
  for(const m of members){
   try{
    const d=await source.team({externalId:m.external_id,round});
    if(d.externalId!==m.external_id||d.round!==round||d.roundEvidence!==true||typeof d.points!=='number'||!Number.isFinite(d.points)||Math.abs(d.points)>1000||(d.season!==null&&d.season!==season))throw Error('Dados não confirmados.');
    const points=Math.round(d.points*100),evidence=historicalSeasonEvidence(market,d,round);
    const preview={memberId:m.id,externalId:m.external_id,round,points,verified:!!evidence,at:time};
    const statements=[put(db,previewKey(round,m.id),JSON.stringify(preview))];
    if(evidence){
     const guard="m.id=? AND m.external_id=? AND m.status='approved' AND NOT EXISTS(SELECT 1 FROM beta_scores s WHERE s.member_id=m.id AND s.round=?)";
     statements.push(
      db.prepare("INSERT INTO beta_audit(member_id,action,detail,created_at) SELECT m.id,'score',?,? FROM beta_members m WHERE "+guard).bind(JSON.stringify({round,points,source:'cartola',season,seasonEvidence:evidence}),time,m.id,m.external_id,round),
      db.prepare("INSERT INTO beta_scores(member_id,round,points) SELECT m.id,?,? FROM beta_members m WHERE "+guard).bind(round,points,m.id,m.external_id,round)
     );
    }
    const result=await db.batch(statements);
    state.consulted++;
    if(!evidence)state.unverified++;
    else state.imported+=result[2].meta.changes;
   }catch(e){
    recordFailure(state,e,'team',time);state.retryAfter=time+900;state.state=e?.status===503||[401,403,429].includes(e?.upstreamStatus)?'source-limited':'incomplete';break;
   }
  }
  state.remaining=Number((await db.prepare("SELECT COUNT(*) AS n FROM beta_members m WHERE "+condition).bind(prefix).first()).n);
  if(state.state==='waiting')state.state=state.remaining?'pending':'complete';
  return state;
 }catch(e){recordFailure(state,e,stage,time);state.state='source-unavailable';return state;}
 finally{
  await put(db,historyKey,JSON.stringify(state)).run();
  await db.prepare('UPDATE arena_meta SET value=? WHERE key=? AND value=?').bind(String(Math.max(time+15,clock())),leaseKey,lease).run();
 }
}
