import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {historyOverview,historyBatch,historicalSeasonEvidence} from '../cartola-sync.js';
function fixture(t){
 const sqlite=new DatabaseSync(':memory:');t.after(()=>sqlite.close());
 sqlite.exec("CREATE TABLE arena_meta(key TEXT PRIMARY KEY,value TEXT); INSERT INTO arena_meta VALUES ('beta','1'); CREATE TABLE beta_members(id TEXT PRIMARY KEY,external_id TEXT,team_name TEXT,status TEXT); CREATE TABLE beta_scores(member_id TEXT,round INTEGER,points INTEGER,PRIMARY KEY(member_id,round)); CREATE TABLE beta_audit(member_id TEXT,action TEXT,detail TEXT,created_at INTEGER);");
 const insert=sqlite.prepare("INSERT INTO beta_members VALUES (?,?,?,?)");
 for(let i=1;i<=29;i++)insert.run(String(i).padStart(3,'0'),String(i),'Team '+i,'approved');
 insert.run('999','999','Rejected','rejected');
 sqlite.exec("INSERT INTO beta_scores VALUES ('001',30,12345)");
 const db={prepare(sql){return build(sql,[])},async batch(stmts){sqlite.exec('BEGIN');try{const result=stmts.map(s=>s.exec());sqlite.exec('COMMIT');return result;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 function build(sql,args){const query=()=>sqlite.prepare(sql);return {bind(...values){return build(sql,values)},async first(){return query().get(...args)},async all(){return {results:query().all(...args)}},async run(){return {meta:{changes:Number(query().run(...args).changes)}}},exec(){const q=query();return /^SELECT/i.test(sql)?{results:q.all(...args)}:{meta:{changes:Number(q.run(...args).changes)}};}}}
 return {db,sqlite,env:{DB:db,BETA_ENABLED:'true',CARTOLA_READ_AUTHORIZED:'true'}};
}
const market={season:2026,round:38,status:6,gameOver:true};
const team=({externalId,round})=>({externalId,round,teamName:'Team '+externalId,season:externalId==='2'?null:2026,roundEvidence:true,points:90.12});
test('historic season evidence requires explicit team and market season',()=>{
 assert.equal(historicalSeasonEvidence(market,team({externalId:'1',round:30}),30),'explicit-team-season');
 assert.equal(historicalSeasonEvidence(market,team({externalId:'2',round:30}),30),null);
 assert.equal(historicalSeasonEvidence({...market,season:2027},team({externalId:'1',round:30}),30),null);
});
test('29 x 9 history, bounded batches, preserved points, previews and shared lease',async t=>{
 const {db,sqlite,env}=fixture(t),calls=[],time=Math.floor(Date.now()/1000);
 const source={market:async()=>market,team:async d=>{calls.push(d);return team(d)}};
 const initial=await historyOverview(db);assert.equal(initial.expected,261);assert.equal(initial.registered,1);assert.equal(initial.consulted,0);
 const first=await historyBatch(env,{round:30,confirm:true},source,time);
 assert.equal(first.state,'pending');assert.equal(first.consulted,4);assert.equal(first.imported,2);assert.equal(first.unverified,1);assert.equal(first.remaining,25);
 assert.equal((await historyBatch(env,{round:30,confirm:true},source,time+1)).state,'busy');
 const second=await historyBatch(env,{round:30,confirm:true},source,time+16);
 assert.equal(second.consulted,4);assert.equal(second.remaining,21);
 assert.equal(calls.length,8);assert.equal(new Set(calls.map(c=>c.externalId)).size,8);
 const result=await historyOverview(db);assert.equal(result.consulted,8);assert.equal(result.registered,7);
 const a=result.rows.find(r=>r.externalId==='1'),b=result.rows.find(r=>r.externalId==='2');
 assert.equal(a.points[0],12345);assert.equal(a.previews[0].points,9012);
 assert.equal(b.points[0],null);assert.deepEqual(b.previews[0],{points:9012,verified:false});
 assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM beta_audit").get().n,6);
});
test('denial stops batch and shared backoff prevents next call',async t=>{
 const {env}=fixture(t);let calls=0;const time=Math.floor(Date.now()/1000);
 const source={market:async()=>market,team:async()=>{calls++;throw Object.assign(Error('denied'),{status:503,code:'access-limited',upstreamStatus:429})}};
 const first=await historyBatch(env,{round:30,confirm:true},source,time);
 assert.equal(first.state,'source-limited');assert.equal(calls,1);
 assert.equal((await historyBatch(env,{round:31,confirm:true},source,time+30)).state,'backoff');
 assert.equal(calls,1);
});
test('disabled and wrong-season source never query team',async t=>{
 const {env}=fixture(t);let calls=0;const source={market:async()=>({...market,season:2027}),team:async()=>{calls++}};
 assert.equal((await historyBatch({...env,CARTOLA_READ_AUTHORIZED:'false'},{round:30,confirm:true},source)).state,'disabled');
 assert.equal((await historyBatch(env,{round:30,confirm:true},source)).state,'season-unverified');
 assert.equal(calls,0);
 await assert.rejects(historyBatch(env,{round:29,confirm:true},source),e=>e.status===400);
});
