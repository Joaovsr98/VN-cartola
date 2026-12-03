import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import worker from '../worker.js';
import {migrationSql,createPortableDb,validatePortableDb,sqliteBinding,reconcilePortableDbs} from '../portable-db.js';
import {portableEnv,createPortableServer} from '../portable-server.js';
import {backupDatabase} from '../scripts/backup.js';
const token='synthetic-only-admin-token-1234567890';
test('portable: restore 29 synthetic members, scores, session, audit and Worker routes',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'arena-portable-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'beta.sqlite'),secret='a'.repeat(64),hash=createHash('sha256').update(secret).digest('hex');
 let sql=migrationSql();
 for(let i=1;i<=29;i++)sql+=`\nINSERT INTO beta_invites VALUES ('invite-${i}',1,9999999999); INSERT INTO beta_members VALUES ('member-${i}','invite-${i}','${i===1?hash:'hash-'+i}','Synthetic ${i}','${900000+i}','approved',1); INSERT INTO beta_scores VALUES ('member-${i}',37,${9000+i}); INSERT INTO beta_audit VALUES (${i},'member-${i}','score','{}',1);`;
 const counts=createPortableDb(path,sql);assert.equal(counts.beta_members,29);assert.equal(counts.beta_scores,29);assert.equal(counts.beta_audit,29);
 const db=new DatabaseSync(path);const env=portableEnv(db,token);const origin='http://localhost:3001',call=(p,options={})=>worker.fetch(new Request(origin+p,options),env);
 const admin={Authorization:'Bearer '+token};
 assert.equal((await call('/api/beta/admin/members')).status,401);
 assert.equal((await call('/api/beta/admin/members',{headers:admin})).status,200);
 assert.equal((await(await call('/api/beta/status')).json()).enabled,true);
 assert.equal((await(await call('/api/beta/admin/cartola/status',{headers:admin})).json()).enabled,false);
 assert.equal((await(await call('/api/beta/admin/sync/status',{headers:admin})).json()).enabled,false);
 assert.equal((await call('/admin/')).status,200);assert.equal((await call('/admin-ui.js')).status,200);
 const login=await call('/api/beta/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({accessKey:secret})});
 assert.equal(login.status,200);const cookie=login.headers.get('Set-Cookie');assert.match(cookie,/Secure; HttpOnly; SameSite=Strict/);
 const session={Cookie:cookie.split(';')[0]};const rank=await(await call('/api/beta/ranking?round=37',{headers:session})).json();assert.equal(rank.ranking.length,29);assert.equal(rank.ranking[0].total,9029);
 assert.equal((await call('/api/beta/admin/share?round=37',{headers:admin})).status,409);
 assert.equal((await call('/api/beta/admin/turn',{method:'POST',headers:{...admin,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({start:20})})).status,200);
 assert.equal((await call('/api/beta/admin/share?round=37',{headers:admin})).status,200);
 const copy=join(dir,'restored.sqlite');await backupDatabase(path,copy);
 const restored=new DatabaseSync(copy);try{assert.equal(validatePortableDb(restored).beta_sessions,1);assert.equal(restored.prepare('SELECT SUM(points) n FROM beta_scores').get().n,261435);const r=await worker.fetch(new Request(origin+'/api/beta/me',{headers:session}),portableEnv(restored,token));assert.equal(r.status,200);}finally{restored.close();db.close();}
 assert.throws(()=>createPortableDb(path,sql));assert.equal(existsSync(path),true);
});
test('portable: rejects malformed or foreign-key-invalid restore, atomic batch rollback',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'arena-portable-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const path=join(dir,'beta.sqlite');
 assert.throws(()=>createPortableDb(path,'CREATE TABLE wrong(id INTEGER);'));assert.equal(existsSync(path),false);
 createPortableDb(path);const db=new DatabaseSync(path);t.after(()=>db.close());const binding=sqliteBinding(db);
 await assert.rejects(binding.batch([binding.prepare("INSERT INTO arena_meta VALUES ('synthetic','1')"),binding.prepare("INSERT INTO beta_scores VALUES ('unknown',37,1)")]));
 assert.equal(await binding.prepare("SELECT * FROM arena_meta WHERE key='synthetic'").first(),null);
});

test('portable HTTP: host enforcement, origin enforcement, secure response and actual health probe',async t=>{
 const {get}=await import('node:http');const {once}=await import('node:events');const {execFile}=await import('node:child_process');const {promisify}=await import('node:util');
 const db=new DatabaseSync(':memory:');db.exec(migrationSql());const env=portableEnv(db,token),origin='http://localhost:3001';
 const server=createPortableServer(env,origin);server.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();});
 const port=server.address().port;
 const call=(host,path)=>new Promise((resolve,reject)=>{get({hostname:'127.0.0.1',port,path,headers:{Host:host}},res=>{let body='';res.on('data',c=>body+=c);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}));}).on('error',reject);});
 assert.equal((await call('wrong.test','/api/beta/status')).status,403);
 const health=await call('localhost:3001','/api/beta/status');assert.equal(health.status,200);assert.equal(JSON.parse(health.body).enabled,true);assert.equal(health.headers['x-vn-storage'],'sqlite');
 assert.equal((await call('localhost:3001','/admin/')).headers['x-robots-tag'],'noindex, nofollow');
 const denied=await new Promise((resolve,reject)=>{const r=server.address();import('node:http').then(({request})=>{const req=request({hostname:'127.0.0.1',port:r.port,path:'/api/beta/admin/turn',method:'POST',headers:{Host:'localhost:3001',Origin:'http://wrong.test',Authorization:'Bearer '+token,'Content-Type':'application/json'}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});req.on('error',reject);req.end('{"start":20}');}).catch(reject);});
 assert.equal(denied,403);
 await promisify(execFile)(process.execPath,['scripts/portable-health.js'],{env:{...process.env,PORT:String(port),PORTABLE_ORIGIN:origin}});
 await assert.rejects(promisify(execFile)(process.execPath,['scripts/portable-health.js'],{env:{...process.env,PORT:String(port),PORTABLE_ORIGIN:'http://wrong.test'}}));
});

test('portable: reconciliation detects same-count tampering, rejects weakened constraints and extra triggers',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'arena-reconcile-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const source=join(dir,'source.sqlite'),dest=join(dir,'dest.sqlite'),bad=join(dir,'bad.sqlite');
 createPortableDb(source);await backupDatabase(source,dest);
 const result=reconcilePortableDbs(source,dest);assert.equal(result.ok,true);assert.equal(result.tables.length,10);assert.ok(result.tables.every(x=>x.equal));
 const d=new DatabaseSync(dest);try{d.exec("UPDATE scores SET points=points+1 WHERE league_id=1 AND team_id=1 AND round=20");}finally{d.close();}
 const changed=reconcilePortableDbs(source,dest);assert.equal(changed.ok,false);assert.deepEqual(changed.tables.filter(x=>!x.equal).map(x=>x.table),['scores']);assert.equal(changed.tables.find(x=>x.table==='scores').sourceCount,changed.tables.find(x=>x.table==='scores').destinationCount);
 const sql=migrationSql();
 assert.throws(()=>createPortableDb(bad,sql.replace('CHECK(points BETWEEN -100000 AND 100000)','')));assert.equal(existsSync(bad),false);
 assert.throws(()=>createPortableDb(bad,sql.replace('CREATE INDEX beta_sessions_expiry ON beta_sessions(expires_at);','')));assert.equal(existsSync(bad),false);
 assert.throws(()=>createPortableDb(bad,sql+"\nCREATE TRIGGER extra AFTER INSERT ON beta_scores BEGIN SELECT 1; END;"));assert.equal(existsSync(bad),false);
});
test('portable CLI: private synthetic SQL restore and fail-closed reconciliation',async t=>{
 const {writeFileSync}=await import('node:fs');const {execFile}=await import('node:child_process');const {promisify}=await import('node:util');const exec=promisify(execFile);
 const dir=mkdtempSync(join(tmpdir(),'arena-cli-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const sql=join(dir,'fixture.private.sql'),source=join(dir,'source.sqlite'),dest=join(dir,'dest.sqlite');
 writeFileSync(sql,migrationSql(),{mode:0o600});
 await assert.rejects(exec(process.execPath,['scripts/restore-d1.js',sql,source]));assert.equal(existsSync(source),false);
 const restored=await exec(process.execPath,['scripts/restore-d1.js',sql,source,'--confirm-private-export']);assert.equal(JSON.parse(restored.stdout).ok,true);
 await backupDatabase(source,dest);
 const args=['scripts/reconcile-portable.js',source,dest,'--confirm-private-snapshots'];
 assert.equal(JSON.parse((await exec(process.execPath,args)).stdout).ok,true);
 await assert.rejects(exec(process.execPath,['scripts/reconcile-portable.js',source,source,'--confirm-private-snapshots']));
 const db=new DatabaseSync(dest);try{db.exec("UPDATE arena_meta SET value='modified' WHERE key='unrelated'; INSERT INTO arena_meta VALUES ('synthetic','changed')");}finally{db.close();}
 await assert.rejects(exec(process.execPath,args),e=>JSON.parse(e.stdout).ok===false);
});
