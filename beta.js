import {authorizeAdmin} from './d1.js';
import {validScore} from './core.js';
import {cartolaEnabled,estimatePartial} from './cartola-provider.js';
import {createCartolaSource,checkCartolaGateway,gatewayCodes,cartolaErrorDetails} from './cartola-source.js';
import {scoreBatchInput,scoreBatchStatements} from './pilot-scores.js';
import {shareReports,readTurn,saveTurn} from './share-reports.js';
import {syncStatus,syncRound,liveRanking,historyOverview,historyBatch} from './cartola-sync.js';
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
const validToken=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const now=()=>Math.floor(Date.now()/1000);
// Reserved sentinel identifies reusable group invitations without a schema migration.
const GROUP_EXPIRY=253402300799;
const cookie=(value,maxAge)=>'__Host-arena_beta='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+maxAge;
const sessionToken=req=>req.headers.get('Cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith('__Host-arena_beta='))?.slice('__Host-arena_beta='.length);
const ADMIN_TTL=8*3600;
const ADMIN_PREFIX='beta-admin-session:';
const adminCookie=(value,age)=>'__Host-arena_admin='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+age;
const adminSession=req=>req.headers.get('Cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith('__Host-arena_admin='))?.slice('__Host-arena_admin='.length);
// Keyed digest binds sessions to the current administrative secret, so rotation invalidates them.
async function adminSessionKey(key,secret){return ADMIN_PREFIX+await hash(secret+':'+key);}
async function requireAdmin(req,env){
 if(req.headers.has('Authorization'))return authorizeAdmin(req,env.ADMIN_API_TOKEN);
 const key=adminSession(req);if(!validToken(key))fail(401,'Entre na administração.');
 const row=await env.DB.prepare('SELECT value FROM arena_meta WHERE key=?').bind(await adminSessionKey(key,env.ADMIN_API_TOKEN)).first();
 if(!row||Number(row.value)<=now())fail(401,'Sessão administrativa expirada. Entre novamente.');
}
export async function betaReady(env){if(!env.DB||env.BETA_ENABLED!=='true'||typeof env.ADMIN_API_TOKEN!=='string'||env.ADMIN_API_TOKEN.length<32||env.ADMIN_API_TOKEN.length>256)return false;const row=await env.DB.prepare("SELECT value FROM arena_meta WHERE key='beta'").first();return row?.value==='1';}
async function member(db,req){
 const key=sessionToken(req);if(!validToken(key))fail(401,'Entre com sua chave de acesso.');
 const row=await db.prepare('SELECT m.id,m.team_name,m.external_id,m.status FROM beta_sessions s JOIN beta_members m ON m.id=s.member_id WHERE s.hash=? AND s.expires_at>?').bind(await hash(key),now()).first();
 if(!row)fail(401,'Sessão inválida ou expirada.');return row;
}
async function login(db,id,accessHash){const key=token(),time=now(),ttl=7*86400;const [,saved]=await db.batch([db.prepare('DELETE FROM beta_sessions WHERE expires_at<=?').bind(time),db.prepare('INSERT INTO beta_sessions SELECT ?,id,? FROM beta_members WHERE id=? AND access_hash=?').bind(await hash(key),time+ttl,id,accessHash)]);if(saved.meta.changes!==1)fail(401,'Chave inválida.');return cookie(key,ttl);}
// Fixed cache slots avoid accumulating participant records and arbitrary search queries.
async function externalCache(db,slot,key,load){
 const name='cartola-cache:'+slot,time=now(),old=await db.prepare('SELECT value FROM arena_meta WHERE key=?').bind(name).first();
 if(old)try{const hit=JSON.parse(old.value);if(hit.key===key&&hit.expires>time)return hit.data;}catch{}
 const data=await load();await db.prepare('INSERT INTO arena_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(name,JSON.stringify({key,expires:now()+60,data})).run();return data;
}
async function externalLimit(db){const time=now(),limit=await db.prepare("INSERT INTO arena_meta(key,value) VALUES ('cartola-preview-after',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE CAST(arena_meta.value AS INTEGER)<=?").bind(String(time+15),time).run();if(limit.meta.changes!==1)fail(429,'Aguarde 15 segundos antes de consultar novamente.');}
function cleanName(s){if(typeof s!=='string')return '';return s.trim().replace(/\s+/g,' ');}
export async function betaRoute(req,env,path,readInput,json){
 const reply=(data,status=200,session=null)=>{const r=json(data,status);if(session)r.headers.set('Set-Cookie',session);return r;};
 if(path==='/api/beta/status'&&req.method==='GET')return reply({enabled:await betaReady(env),payments:false});
 if(!await betaReady(env))return reply({error:'Beta fechada ainda não habilitada.'},403);
 const db=env.DB,method=req.method;
 if(method==='POST'&&(req.headers.get('Origin')!==new URL(req.url).origin||req.headers.get('Sec-Fetch-Site')==='cross-site'))fail(403,'Origem inválida');
 if(path.startsWith('/api/beta/admin/')){
  if(path==='/api/beta/admin/login'&&method==='POST'){
   await authorizeAdmin(req,env.ADMIN_API_TOKEN);
   const key=token(),expires=now()+ADMIN_TTL;
   await db.batch([
    db.prepare("DELETE FROM arena_meta WHERE key LIKE 'beta-admin-session:%' AND CAST(value AS INTEGER)<=?").bind(now()),
    db.prepare('INSERT INTO arena_meta(key,value) VALUES (?,?)').bind(await adminSessionKey(key,env.ADMIN_API_TOKEN),String(expires))
   ]);
   return reply({ok:true,expiresAt:expires},200,adminCookie(key,ADMIN_TTL));
  }
  if(path==='/api/beta/admin/logout'&&method==='POST'){
   const key=adminSession(req);
   if(validToken(key))await db.prepare('DELETE FROM arena_meta WHERE key=?').bind(await adminSessionKey(key,env.ADMIN_API_TOKEN)).run();
   return reply({ok:true},200,adminCookie('',0));
  }
  await requireAdmin(req,env);
  if(path==='/api/beta/admin/history'&&method==='GET')return reply(await historyOverview(db));
  if(path==='/api/beta/admin/history/batch'&&method==='POST'){
   if(!cartolaEnabled(env))fail(403,'Integração externa desativada.');
   return reply(await historyBatch(env,await readInput(req)));
  }
  if(path==='/api/beta/admin/sync/status'&&method==='GET')return reply(await syncStatus(env));
  if(path==='/api/beta/admin/sync/registered'&&method==='POST'){
   if(!cartolaEnabled(env))fail(403,'Integração externa desativada. É necessária autorização da fonte.');
   const d=await readInput(req);if(d.confirm!==true)fail(400,'Confirme a sincronização dos times aprovados.');
   return reply(await syncRound(env,undefined,undefined,{manual:true}));
  }
  if(path==='/api/beta/admin/turn'&&method==='GET')return reply(await readTurn(db));
  if(path==='/api/beta/admin/turn'&&method==='POST'){const d=await readInput(req);return reply(await saveTurn(db,d.start));}
  if(path==='/api/beta/admin/share'&&method==='GET')return reply(await shareReports(db,new URL(req.url).searchParams));
  if(path==='/api/beta/admin/cartola/gateway-check'&&method==='POST'){
   await externalLimit(db);
   try{return reply(await checkCartolaGateway(env));}
   catch(e){return reply({ok:false,code:gatewayCodes.has(e?.code)?e.code:'gateway-invalid',upstreamQueried:false});}
  }
  if(path==='/api/beta/admin/cartola/status'&&method==='GET')return reply({enabled:cartolaEnabled(env),mode:'read-only-preview'});
  if(path.startsWith('/api/beta/admin/cartola/')&&method==='POST'){
   if(!cartolaEnabled(env))fail(403,'Integração externa desativada. É necessária autorização da fonte.');
   const operation=path.split('/').at(-1),d=await readInput(req);
   if(operation==='market'){
    await externalLimit(db);
    try{return reply(await externalCache(db,'market','current',()=>createCartolaSource(env).market()));}
    catch(e){
     const details=cartolaErrorDetails(e);
     console.warn(JSON.stringify({event:'cartola-market-diagnostic',code:details.code,gatewayStatus:details.gatewayStatus,upstreamStatus:details.upstreamStatus}));
     return reply(details,[400,403,404,429,502,503].includes(e?.status)?e.status:502);
    }
   }
   const source=createCartolaSource(env);
   if(!['search','market','preview','partial'].includes(operation))fail(404,'Consulta não encontrada.');
   if(operation==='search'){
    if(typeof d.query!=='string'||d.query.trim().length<2||d.query.trim().length>60||/[\x00-\x1f\x7f]/.test(d.query))fail(400,'Informe de 2 a 60 caracteres do nome do time.');
    const q=d.query.trim();await externalLimit(db);return reply(await externalCache(db,'search',q,()=>source.search(q)));
   }
   if(!validToken(d.id)||!Number.isInteger(d.round)||d.round<1||d.round>38)fail(400,'Selecione um time e uma rodada válidos.');
   const m=await db.prepare("SELECT external_id FROM beta_members WHERE id=? AND status='approved'").bind(d.id).first();if(!m||!/^[1-9]\d{0,15}$/.test(m.external_id))fail(404,'Time aprovado com ID externo válido não encontrado.');
   await externalLimit(db);const input={externalId:m.external_id,round:d.round},key=m.external_id+':'+d.round;
   if(operation==='preview')return reply(await externalCache(db,'team',key,()=>source.team(input)));
   const market=await externalCache(db,'market','current',()=>source.market());
   if(market.round!==d.round||market.status!==2)fail(409,'As parciais exigem mercado fechado e a rodada atual confirmada.');
   const [lineup,athletes]=await Promise.all([externalCache(db,'lineup',key,()=>source.lineup(input)),externalCache(db,'athletes',String(d.round),()=>source.athletes(d.round))]);
   return reply(estimatePartial(lineup,athletes));
  }
  if(path==='/api/beta/admin/scores/batch'&&method==='POST'){
   const d=await readInput(req),input=scoreBatchInput(d),ids=input.rows.map(r=>r.externalId),slots=ids.map(()=>'?').join(',');
   if(d.apply!==true&&d.apply!==false)fail(400,'Escolha validar ou salvar o lote.');
   if(!d.apply){
    const members=await db.prepare("SELECT m.external_id,m.team_name,m.status,s.points AS previous FROM beta_members m LEFT JOIN beta_scores s ON s.member_id=m.id AND s.round=? WHERE m.external_id IN ("+slots+")").bind(input.round,...ids).all(),map=new Map(members.results.map(m=>[m.external_id,m]));
    const rows=input.rows.map(r=>{const m=map.get(r.externalId);return {...r,teamName:m?.team_name??null,previous:m?.previous??null,valid:m?.status==='approved'};});
    return reply({round:input.round,rows,valid:rows.every(r=>r.valid),saved:false});
   }
   const [written,audit]=await db.batch(scoreBatchStatements(db,input,now()));
   if(written.meta.changes!==ids.length||audit.meta.changes!==ids.length)fail(409,'Lote não salvo. Confirme se todos os IDs pertencem a times aprovados.');
   return reply({round:input.round,saved:true,count:ids.length,source:'manual'});
  }
  if(path==='/api/beta/admin/invites'&&method==='POST'){
   const d=await readInput(req);if(d.mode!==undefined&&!['group','individual'].includes(d.mode))fail(400,'Tipo de convite inválido.');
   const group=d.mode==='group',key=token(),time=now(),expiry=group?GROUP_EXPIRY:time+7*86400;
   await db.prepare('INSERT INTO beta_invites VALUES (?,?,?)').bind(await hash(key),time,expiry).run();
   return reply({invite:key,mode:group?'group':'individual',expiresAt:group?null:expiry},201);
  }
  if(path==='/api/beta/admin/revoke-invite'&&method==='POST'){
   const d=await readInput(req);if(!validToken(d.invite))fail(400,'Convite inválido.');
   const result=await db.prepare("UPDATE beta_invites SET expires_at=0 WHERE hash=? AND expires_at>? AND NOT EXISTS(SELECT 1 FROM beta_members WHERE invite_hash=beta_invites.hash)").bind(await hash(d.invite),now()).run();
   if(result.meta.changes!==1)fail(409,'Convite inexistente, expirado ou utilizado.');return reply({ok:true});
  }
  if(path==='/api/beta/admin/recover'&&method==='POST'){
   const d=await readInput(req);if(!validToken(d.id)||d.verified!==true)fail(400,'Confirme a identidade do participante fora do sistema.');
   const access=token(),time=now();const [changed]=await db.batch([db.prepare("UPDATE beta_members SET access_hash=? WHERE id=?").bind(await hash(access),d.id),db.prepare("DELETE FROM beta_sessions WHERE member_id=?").bind(d.id),db.prepare("INSERT INTO beta_audit(member_id,action,detail,created_at) SELECT id,'recover','Chave substituída',? FROM beta_members WHERE id=?").bind(time,d.id)]);
   if(changed.meta.changes!==1)fail(404,'Participante não encontrado.');return reply({accessKey:access});
  }
  if(path==='/api/beta/admin/members'&&method==='GET'){
   const q=new URL(req.url).searchParams,offset=Number(q.get('offset')??0),filter=q.get('status')||'all',search=(q.get('q')||'').trim().slice(0,80);
   if(!Number.isSafeInteger(offset)||offset<0||!['all','pending','approved','rejected','unlinked'].includes(filter))fail(400,'Filtro ou página inválida.');
   const where="(?='all' OR status=? OR (?='unlinked' AND external_id LIKE 'pending:%')) AND (?='' OR instr(lower(team_name),lower(?))>0 OR instr(external_id,?)>0 AND external_id NOT LIKE 'pending:%')";
   const args=[filter,filter,filter,search,search,search];
   const [rows,counts,matching]=await db.batch([
    db.prepare("SELECT id,team_name,external_id,status,created_at FROM beta_members WHERE "+where+" ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,created_at,id LIMIT 50 OFFSET ?").bind(...args,offset),
    db.prepare("SELECT COUNT(*) AS total,COALESCE(SUM(status='pending'),0) AS pending,COALESCE(SUM(status='approved'),0) AS approved,COALESCE(SUM(status='rejected'),0) AS rejected,COALESCE(SUM(external_id LIKE 'pending:%'),0) AS unlinked FROM beta_members"),
    db.prepare("SELECT COUNT(*) AS n FROM beta_members WHERE "+where).bind(...args)
   ]);
   const stats=counts.results[0],filtered=matching.results[0].n;
   return reply({members:rows.results,...stats,filtered,offset,nextOffset:offset+rows.results.length<filtered?offset+rows.results.length:null});
  }
  if(path==='/api/beta/admin/edit-id'&&method==='POST'){
   const d=await readInput(req),external=typeof d.externalId==='string'?d.externalId.trim():'';
   if(!validToken(d.id)||!/^[1-9]\d{0,19}$/.test(external)||d.verified!==true)fail(400,'Confira o ID público e confirme a identidade do time.');
   const predicate="id=? AND external_id<>? AND NOT EXISTS(SELECT 1 FROM beta_members WHERE external_id=?) AND NOT EXISTS(SELECT 1 FROM beta_scores WHERE member_id=beta_members.id)";
   const [,changed]=await db.batch([
    db.prepare("INSERT INTO beta_audit(member_id,action,detail,created_at) SELECT id,'edit-id','ID corrigido pelo organizador',? FROM beta_members WHERE "+predicate).bind(now(),d.id,external,external),
    db.prepare("UPDATE beta_members SET external_id=? WHERE "+predicate).bind(external,d.id,external,external)
   ]);
   if(changed.meta.changes!==1)fail(409,'ID repetido, inalterado, time inexistente ou com pontuações registradas.');return reply({ok:true});
  }
  if(path==='/api/beta/admin/manual'&&method==='POST'){
   const d=await readInput(req);
   if(d.authorized!==true||!Array.isArray(d.teams)||d.teams.length<1||d.teams.length>10)fail(400,'Confirme a autorização e envie de 1 a 10 times por lote.');
   const seen=new Set(),items=[];
   for(const item of d.teams){
    const external=typeof item?.externalId==='string'?item.externalId.trim():'',name=cleanName(item?.teamName)||'Time '+external;
    if(!/^[1-9]\d{0,19}$/.test(external)||name.length<2||name.length>80||/[\x00-\x1f\x7f]/.test(name)||seen.has(external))fail(400,'ID ou nome inválido, ou ID repetido no lote.');
    seen.add(external);items.push({external,name,id:token(),child:await hash(token()),accessHash:await hash(token())});
   }
   const time=now(),stmts=[];
   for(const x of items){
    stmts.push(
     db.prepare("INSERT INTO beta_invites(hash,created_at,expires_at) SELECT ?,?,0 WHERE NOT EXISTS(SELECT 1 FROM beta_members WHERE external_id=?)").bind(x.child,time,x.external),
     db.prepare("INSERT OR IGNORE INTO beta_members(id,invite_hash,access_hash,team_name,external_id,status,created_at) SELECT ?,hash,?,?,?,'approved',? FROM beta_invites WHERE hash=?").bind(x.id,x.accessHash,x.name,x.external,time,x.child),
     db.prepare("INSERT INTO beta_audit(member_id,action,detail,created_at) SELECT id,'manual','Cadastro administrativo autorizado',? FROM beta_members WHERE id=?").bind(time,x.id),
     db.prepare("DELETE FROM beta_invites WHERE hash=? AND NOT EXISTS(SELECT 1 FROM beta_members WHERE invite_hash=?)").bind(x.child,x.child)
    );
   }
   const results=await db.batch(stmts);
   return reply({teams:items.map((x,i)=>({externalId:x.external,teamName:x.name,status:results[i*4+1].meta.changes===1?'created':'duplicate'}))},201);
  }
  if(path==='/api/beta/admin/rename'&&method==='POST'){
   const d=await readInput(req),name=cleanName(d.teamName);
   if(!validToken(d.id)||name.length<2||name.length>80||/[\x00-\x1f\x7f]/.test(name))fail(400,'Nome inválido.');
   const [changed]=await db.batch([db.prepare('UPDATE beta_members SET team_name=? WHERE id=?').bind(name,d.id),db.prepare("INSERT INTO beta_audit(member_id,action,detail,created_at) SELECT id,'rename','Nome atualizado',? FROM beta_members WHERE id=?").bind(now(),d.id)]);
   if(changed.meta.changes!==1)fail(404,'Time não encontrado.');return reply({ok:true,teamName:name});
  }
  if(path==='/api/beta/admin/link-id'&&method==='POST'){
   const d=await readInput(req),external=typeof d.externalId==='string'?d.externalId.trim():'';
   if(!validToken(d.id)||! /^[1-9]\d{0,19}$/.test(external))fail(400,'Informe um ID público numérico válido.');
   const predicate="id=? AND external_id LIKE 'pending:%' AND status<>'approved' AND NOT EXISTS(SELECT 1 FROM beta_members WHERE external_id=?)";
   const [,changed]=await db.batch([
    db.prepare("INSERT INTO beta_audit(member_id,action,detail,created_at) SELECT id,'link-id','ID público informado pelo organizador',? FROM beta_members WHERE "+predicate).bind(now(),d.id,external),
    db.prepare("UPDATE beta_members SET external_id=? WHERE "+predicate).bind(external,d.id,external)
   ]);
   if(changed.meta.changes!==1)fail(409,'ID já cadastrado ou time sem pendência de identificação.');return reply({ok:true});
  }
  if(path==='/api/beta/admin/decision'&&method==='POST'){
   const d=await readInput(req);if(!validToken(d.id)||!['approved','rejected'].includes(d.status))fail(400,'Decisão inválida');
   const predicate="id=? AND status<>? AND (? <> 'approved' OR external_id NOT LIKE 'pending:%')";
   const [,changed]=await db.batch([db.prepare("INSERT INTO beta_audit(member_id,action,detail,created_at) SELECT id,'decision',?,? FROM beta_members WHERE "+predicate).bind(d.status,now(),d.id,d.status,d.status),db.prepare("UPDATE beta_members SET status=? WHERE "+predicate).bind(d.status,d.id,d.status,d.status)]);
   if(changed.meta.changes!==1)fail(409,'Inscrição não encontrada, já neste estado ou sem ID público vinculado');return reply({ok:true});
  }
  if(path==='/api/beta/admin/score'&&method==='POST'){
   const d=await readInput(req);if(!validToken(d.id)||!validScore(d.round,d.points))fail(400,'Pontuação inválida');const points=Math.round(d.points*100);
   const [result]=await db.batch([db.prepare("INSERT INTO beta_scores(member_id,round,points) SELECT id,?,? FROM beta_members WHERE id=? AND status='approved' ON CONFLICT(member_id,round) DO UPDATE SET points=excluded.points").bind(d.round,points,d.id),db.prepare("INSERT INTO beta_audit(member_id,action,detail,created_at) SELECT id,'score',?,? FROM beta_members WHERE id=? AND status='approved'").bind(JSON.stringify({round:d.round,points}),now(),d.id)]);
   if(result.meta.changes!==1)fail(404,'Participante aprovado não encontrado');return reply({ok:true});
  }
  return reply({error:'Recurso não encontrado'},404);
 }
 if(path==='/api/beta/register'&&method==='POST'){
  const d=await readInput(req),name=cleanName(d.teamName),provided=typeof d.externalId==='string'?d.externalId.trim():'';
  if(!validToken(d.invite))fail(400,'Código de convite inválido. Confira os 64 caracteres.');
  if(name.length<2||name.length>80||/[\x00-\x1f\x7f]/.test(name))fail(400,'Informe o nome do time (2 a 80 caracteres).');
  if(provided&&!/^[1-9]\d{0,19}$/.test(provided))fail(400,'O ID público contém apenas números. Se não souber, deixe em branco. Nunca informe senha.');
  if(d.consent!==true)fail(400,'Confirme o aceite para continuar.');
  const id=token(),access=token(),time=now(),invite=await hash(d.invite),external=provided||'pending:'+id;
  const accessHash=await hash(access);
  const invitation=await db.prepare('SELECT expires_at FROM beta_invites WHERE hash=? AND expires_at>?').bind(invite,time).first();
  if(!invitation)fail(409,'Convite inválido, expirado ou revogado.');
  let result;
  if(invitation.expires_at===GROUP_EXPIRY){
   // Each registration receives its own unusable child invite. Existing unique FK and
   // account deletion stay intact; revoking/deleting one account never disables the group.
   const child=await hash(token());
   const results=await db.batch([
    db.prepare("INSERT INTO beta_invites(hash,created_at,expires_at) SELECT ?,?,0 FROM beta_invites WHERE hash=? AND expires_at=? AND NOT EXISTS(SELECT 1 FROM beta_members WHERE external_id=?)").bind(child,time,invite,GROUP_EXPIRY,external),
    db.prepare("INSERT OR IGNORE INTO beta_members(id,invite_hash,access_hash,team_name,external_id,created_at) SELECT ?,hash,?,?,?,? FROM beta_invites WHERE hash=? AND expires_at=0").bind(id,accessHash,name,external,time,child),
    db.prepare("DELETE FROM beta_invites WHERE hash=? AND NOT EXISTS(SELECT 1 FROM beta_members WHERE invite_hash=?)").bind(child,child)
   ]);result=results[1];
  }else{
   result=await db.prepare("INSERT OR IGNORE INTO beta_members(id,invite_hash,access_hash,team_name,external_id,created_at) SELECT ?,hash,?,?,?,? FROM beta_invites WHERE hash=? AND expires_at>? AND expires_at<>?").bind(id,accessHash,name,external,time,invite,time,GROUP_EXPIRY).run();
  }
  if(result.meta.changes!==1)fail(409,'Convite inválido, utilizado, revogado ou time já inscrito.');
  // Return access key independently of session creation, so no account is stranded on session failure.
  return reply({accessKey:access,status:'pending',teamName:name,needsId:!provided,message:'Inscrição recebida! Aguarde a aprovação do administrador. Guarde sua chave de acesso.'},201);
 }
 if(path==='/api/beta/login'&&method==='POST'){
  const d=await readInput(req);if(!validToken(d.accessKey))fail(401,'Chave inválida.');
  const accessHash=await hash(d.accessKey),row=await db.prepare('SELECT id FROM beta_members WHERE access_hash=?').bind(accessHash).first();if(!row)fail(401,'Chave inválida.');
  return reply({ok:true},200,await login(db,row.id,accessHash));
 }
 if(path==='/api/beta/logout'&&method==='POST'){const key=sessionToken(req);if(validToken(key))await db.prepare('DELETE FROM beta_sessions WHERE hash=?').bind(await hash(key)).run();return reply({ok:true},200,cookie('',0));}
 if(path==='/api/beta/delete'&&method==='POST'){
  const d=await readInput(req);if(d.confirmation!=='EXCLUIR'||!validToken(d.accessKey))fail(400,'Confirme a exclusão com sua chave de acesso.');
  const m=await member(db,req),proof=await hash(d.accessKey),record=await db.prepare('SELECT id FROM beta_members WHERE id=? AND access_hash=?').bind(m.id,proof).first();if(!record)fail(401,'Chave inválida.');
  const condition='EXISTS(SELECT 1 FROM beta_members WHERE id=? AND access_hash=?)',id=m.id;
  const result=await db.batch([
   db.prepare('UPDATE beta_invites SET expires_at=0 WHERE hash=(SELECT invite_hash FROM beta_members WHERE id=? AND access_hash=?)').bind(id,proof),
   ...['beta_sessions','beta_scores','beta_audit'].map(table=>db.prepare('DELETE FROM '+table+' WHERE member_id=? AND '+condition).bind(id,id,proof)),
   db.prepare("DELETE FROM arena_meta WHERE key=? AND "+condition).bind('beta-live:'+id,id,proof),
   db.prepare('DELETE FROM beta_members WHERE id=? AND access_hash=?').bind(id,proof)
  ]);
  if(result.at(-1).meta.changes!==1)fail(409,'A chave mudou. Entre novamente.');return reply({ok:true},200,cookie('',0));
 }
 if(path==='/api/beta/me'&&method==='GET'){return reply({member:await member(db,req)});}
 if(path==='/api/beta/live'&&method==='GET'){const m=await member(db,req);if(m.status!=='approved')fail(403,'Aguarde a aprovação do administrador.');return reply(await liveRanking(env,m.id));}
 if(path==='/api/beta/ranking'&&method==='GET'){
  const m=await member(db,req);if(m.status!=='approved')fail(403,'Aguarde a aprovação do administrador.');
  const requested=new URL(req.url).searchParams.get('round')||'38';const round=requested==='latest'?(await db.prepare("SELECT COALESCE(MAX(s.round),1) AS round FROM beta_scores s JOIN beta_members m ON m.id=s.member_id WHERE m.status='approved'").first()).round:Number(requested);if(!Number.isInteger(round)||round<1||round>38)fail(400,'Rodada inválida');
  const rows=await db.prepare("SELECT m.id AS memberId,m.team_name AS name,COUNT(s.round) AS played,COALESCE(SUM(s.points),0) AS total,MAX(CASE WHEN s.round=? THEN s.points END) AS roundPoints FROM beta_members m LEFT JOIN beta_scores s ON s.member_id=m.id AND s.round<=? WHERE m.status='approved' GROUP BY m.id,m.team_name ORDER BY CASE WHEN COUNT(s.round)>0 THEN 0 ELSE 1 END,total DESC,m.team_name,m.id").bind(round,round).all();
  const ranking=rows.results.map(({memberId,...r},i)=>({...r,mine:memberId===m.id,position:r.played?i+1:null}));
  const update=await db.prepare("SELECT MAX(a.created_at) AS updated FROM beta_audit a JOIN beta_members m ON m.id=a.member_id WHERE a.action='score' AND m.status='approved'").first();
  return reply({round,source:'recorded',updatedAt:update?.updated??null,ranking,summary:{participants:ranking.length,scored:ranking.filter(r=>r.played>0).length,leader:ranking.find(r=>r.played>0)?.name??null,latestRound:ranking.some(r=>r.roundPoints!==null)?round:null},payments:false});
 }
 return reply({error:'Recurso não encontrado'},404);
}
