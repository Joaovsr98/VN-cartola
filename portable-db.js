import {DatabaseSync} from 'node:sqlite';
import {readFileSync,openSync,closeSync,unlinkSync} from 'node:fs';
export const migrationSql=()=>['0001_homologacao.sql','0002_beta.sql'].map(n=>readFileSync(new URL('./migrations/'+n,import.meta.url),'utf8')).join('\n');
const tables=['arena_meta','leagues','teams','scores','audit','beta_invites','beta_members','beta_sessions','beta_scores','beta_audit'];
export function validatePortableDb(db){
 const reference=new DatabaseSync(':memory:');
 try{
  reference.exec(migrationSql());
  for(const table of tables){
   const shape=d=>d.prepare('PRAGMA table_info('+table+')').all().map(({name,type,notnull,pk})=>[name,type,notnull,pk]);
   if(JSON.stringify(shape(db))!==JSON.stringify(shape(reference)))throw Error('Esquema incompatível');
   const fk=d=>d.prepare('PRAGMA foreign_key_list('+table+')').all();
   if(JSON.stringify(fk(db))!==JSON.stringify(fk(reference)))throw Error('Relacionamentos incompatíveis');
  }
  if(db.prepare("SELECT value FROM arena_meta WHERE key='schema'").get()?.value!=='arena-demo-v2'||db.prepare("SELECT value FROM arena_meta WHERE key='beta'").get()?.value!=='1')throw Error('Marcadores incompatíveis');
  if(db.prepare('PRAGMA integrity_check').all().some(x=>x.integrity_check!=='ok')||db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Banco inconsistente');
  return Object.fromEntries(tables.map(t=>[t,Number(db.prepare('SELECT COUNT(*) AS n FROM '+t).get().n)]));
 }finally{reference.close();}
}
// Only trusted, private SQL exports; never accept SQL from a request or an untrusted source.
export function createPortableDb(path,sql=migrationSql()){
 closeSync(openSync(path,'wx',0o600));
 try{
  const db=new DatabaseSync(path,{enableLoadExtension:false});
  try{db.exec('PRAGMA foreign_keys=ON');db.exec(sql);validatePortableDb(db);}finally{db.close();}
  const restored=new DatabaseSync(path,{readOnly:true,enableLoadExtension:false});
  try{return validatePortableDb(restored);}finally{restored.close();}
 }catch{unlinkSync(path);throw Error('Restauração rejeitada; arquivo novo removido.');}
}
// Single process lab adapter: transactions execute synchronously, without await inside BEGIN.
export function sqliteBinding(db){
 db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
 const bind=(sql,args=[])=>({sql,args,bind:(...p)=>bind(sql,p),first:async()=>db.prepare(sql).get(...args)??null,all:async()=>({results:db.prepare(sql).all(...args)}),run:async()=>({meta:{changes:Number(db.prepare(sql).run(...args).changes)}})});
 return {prepare:sql=>bind(sql),batch:async statements=>{
  db.exec('BEGIN IMMEDIATE');
  try{
   const out=statements.map(s=>/^\s*SELECT\b/i.test(s.sql)?{results:db.prepare(s.sql).all(...s.args)}:{meta:{changes:Number(db.prepare(s.sql).run(...s.args).changes)}});
   db.exec('COMMIT');return out;
  }catch(e){db.exec('ROLLBACK');throw e;}
 }};
}
