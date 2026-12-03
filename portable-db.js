import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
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
   // Strict schema comparison intentionally rejects unreviewed constraints/triggers.
   const ddl=d=>d.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?").get(table)?.sql?.replace(/\s+/g,' ').trim();
   if(ddl(db)!==ddl(reference))throw Error('Definição de tabela incompatível');
   const indexes=d=>d.prepare('PRAGMA index_list('+table+')').all().map(({name,unique,origin,partial})=>({name,unique,origin,partial,columns:d.prepare('SELECT * FROM pragma_index_xinfo(?)',).all(name)})).sort((a,b)=>a.name.localeCompare(b.name));
   if(JSON.stringify(indexes(db))!==JSON.stringify(indexes(reference)))throw Error('Índices incompatíveis');
   const fk=d=>d.prepare('PRAGMA foreign_key_list('+table+')').all();
   if(JSON.stringify(fk(db))!==JSON.stringify(fk(reference)))throw Error('Relacionamentos incompatíveis');
  }
  if(db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE type IN ('trigger','view')").get().n!==0)throw Error('Objetos não previstos no esquema');
  if(db.prepare("SELECT value FROM arena_meta WHERE key='schema'").get()?.value!=='arena-demo-v2'||db.prepare("SELECT value FROM arena_meta WHERE key='beta'").get()?.value!=='1')throw Error('Marcadores incompatíveis');
  if(db.prepare('PRAGMA integrity_check').all().some(x=>x.integrity_check!=='ok')||db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Banco inconsistente');
  return Object.fromEntries(tables.map(t=>[t,Number(db.prepare('SELECT COUNT(*) AS n FROM '+t).get().n)]));
 }finally{reference.close();}
}
// For two quiescent, private SQLite snapshots of the same schema, compare all application rows.
export function reconcilePortableDbs(source,destination){
 if(source===destination)throw Error('Snapshots distintos necessários');
 const a=new DatabaseSync(source,{readOnly:true,enableLoadExtension:false});
 let b;
 try{
  b=new DatabaseSync(destination,{readOnly:true,enableLoadExtension:false});
  a.exec('BEGIN');b.exec('BEGIN');
  const ac=validatePortableDb(a),bc=validatePortableDb(b);
  const fingerprint=(d,table)=>{
   const cols=d.prepare('PRAGMA table_info('+table+')').all().map(x=>'"'+x.name.replaceAll('"','""')+'"').join(',');
   const h=createHash('sha256');
   const stmt=d.prepare('SELECT '+cols+' FROM '+table+' ORDER BY '+cols);
   stmt.setReadBigInts(true);
   for(const row of stmt.iterate())h.update(JSON.stringify(Object.values(row).map(v=>typeof v==='bigint'?['integer',String(v)]:v instanceof Uint8Array?['blob',Buffer.from(v).toString('hex')]:[typeof v,v]))+'\n');
   return h.digest('hex');
  };
  const results=tables.map(table=>({table,sourceCount:ac[table],destinationCount:bc[table],equal:ac[table]===bc[table]&&fingerprint(a,table)===fingerprint(b,table)}));
  return {ok:results.every(r=>r.equal),tables:results};
 }finally{if(b)b.close();a.close();}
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
