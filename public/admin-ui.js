import {makeReportPages,downloadReportPage} from './report-card.js?v=0.8.17';
import {compatibleShareText,whatsappLink} from './share-text.js?v=0.8.17';
const $=s=>document.querySelector(s),el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;},status=$('#betaStatus');
let cartolaAvailable=false;
let adminActive=false,adminOffset=0,adminNext=null,adminQuery='',adminFilter='all',adminView='members';
function showAdmin(view){adminView=view;for(const [key,id] of [['members','#betaAdminList'],['invites','#betaAdminInvites'],['scores','#betaAdminScores'],['source','#betaAdminSource'],['share','#betaAdminShare'],['settings','#betaAdminSettings']])$(id).hidden=key!==view;document.querySelectorAll('[data-admin-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.adminView===view)));}
document.querySelectorAll('[data-admin-view]').forEach(b=>b.onclick=runAdminView);
async function runAdminView(e){const view=e.currentTarget.dataset.adminView;showAdmin(view);if(view==='share'||view==='settings'){try{await loadTurn();}catch(err){status.textContent=err.message;}return;}if(view==='scores'||view==='source'){try{if(view==='source')await loadSync();if(!$('#betaScore select').options.length){adminOffset=0;adminQuery='';adminFilter='approved';$('#betaAdminSearch').value='';$('#betaAdminFilter').value='approved';await members();}}catch(err){status.textContent=err.message;}}}
function stats(root,items){root.replaceChildren();for(const [name,value] of items){const card=el('div');card.className='beta-stat';card.append(el('small',name),el('strong',String(value)));root.append(card);}}
async function api(path,body,admin=false,credential){const headers={};if(body!==undefined)headers['Content-Type']='application/json';if(credential!==undefined)headers.Authorization='Bearer '+credential;const r=await fetch('/api/beta/'+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'same-origin'});const d=await r.json();if(!r.ok){if(admin&&r.status===401)clearAdmin();throw Object.assign(Error(d.error||'Falha na consulta'),{status:r.status});}return d;}
function clearAdmin(){$('#betaHistoryRows').replaceChildren();$('#betaHistoryNotice').textContent='';$('#betaGatewayResult').textContent='';$('#betaShareOverview').replaceChildren();$('#betaSyncRegisteredStatus').textContent='Entre para sincronizar os times.';$('#betaAutoSyncStatus').textContent='Entre para consultar a sincronização.';shareSequence++;turnSequence++;turnConfig=null;$('#betaTurnForm').reset();$('#betaTurnStatus').textContent='';$('#betaShareForm').hidden=true;$('#betaShareTurn').textContent='Configure o período da liga.';$('#betaShareMessages').replaceChildren();$('#betaShareForm').reset();$('#betaShareStatus').textContent='';cartolaAvailable=false;externalButtons(false);$('#betaSearchRows').replaceChildren();$('#betaPartialRows').replaceChildren();$('#betaMarketResult').textContent='';$('#betaBatchRows').replaceChildren();$('#betaBatchStatus').textContent='';$('#betaBatchApply').disabled=true;batchDraft=null;$('#betaBatch').reset();$('#betaCartolaResult').textContent='';$('#betaCartolaStatus').textContent='Entre para verificar a disponibilidade.';adminActive=false;$('#betaAdminLogin').hidden=false;showAdmin('members');$('#betaAdminTools').hidden=true;for(const id of ['#betaRecoveryKey','#betaInviteValue'])$(id).value='';$('#betaRecovery').hidden=true;$('#betaInviteValue').hidden=true;$('#betaAdminMembers').replaceChildren();$('#betaAdminSummary').textContent='';$('#betaManualResult').replaceChildren();adminOffset=0;adminNext=null;adminQuery='';adminFilter='all';$('#betaAdminSearch').value='';$('#betaAdminFilter').value='all';$('#betaAdminStats').replaceChildren();$('#betaInviteLink').value='';$('#betaInviteShare').hidden=true;$('#betaInviteNotice').textContent='';$('#betaScoreNotice').textContent='';}
const run=fn=>async e=>{e?.preventDefault();try{await fn(e);}catch(err){status.textContent=err.message;}};
async function members(){const d=await api('admin/members?offset='+adminOffset+'&status='+encodeURIComponent(adminFilter)+'&q='+encodeURIComponent(adminQuery),undefined,true),root=$('#betaAdminMembers'),select=$('#betaScore select');const selected=select.value;root.replaceChildren();select.replaceChildren();$('#betaExternalTeam').replaceChildren();for(const m of d.members){const row=el('div');row.className='team';const needsId=m.external_id.startsWith('pending:');row.append(el('span',m.team_name+' · '+(needsId?'ID a vincular':'ID '+m.external_id)+' · '+({pending:'Pendente',approved:'Aprovado',rejected:'Recusado'}[m.status]||m.status)));if(needsId){const link=el('button','Vincular ID');link.type='button';link.onclick=run(async()=>{const id=prompt('Informe o ID público numérico do time');if(id===null)return;await api('admin/link-id',{id:m.id,externalId:id.trim()},true);await members();status.textContent='ID vinculado. Você já pode aprovar.';});row.append(link);}else{const edit=el('button','Corrigir ID');edit.type='button';edit.onclick=run(async()=>{const id=prompt('ID público correto',m.external_id);if(id===null||id.trim()===m.external_id)return;if(!confirm('Você verificou a identidade do time? A correção só é possível antes de lançar pontos.'))return;await api('admin/edit-id',{id:m.id,externalId:id.trim(),verified:true},true);await members();status.textContent='ID corrigido.';});row.append(edit);}{for(const [key,label] of [['approved','Aprovar'],['rejected','Recusar']]){if(m.status===key||(needsId&&key==='approved'))continue;const b=el('button',label);b.type='button';b.onclick=run(async()=>{await api('admin/decision',{id:m.id,status:key},true);await members();status.textContent=key==='approved'?'Inscrição de '+m.team_name+' confirmada. O participante verá a confirmação ao acessar.':'Inscrição de '+m.team_name+' recusada.';});row.append(b);}}const recover=el('button','Recuperar acesso');recover.type='button';recover.onclick=run(async()=>{if(!confirm('Você confirmou a identidade do participante por um canal conhecido? A chave anterior será invalidada.'))return;const d=await api('admin/recover',{id:m.id,verified:true},true);$('#betaRecoveryKey').value=d.accessKey;$('#betaRecovery').hidden=false;$('#betaRecoveryKey').focus();$('#betaRecoveryKey').select();status.textContent='Chave substituída.';});const actions=el('details');actions.className='team-more';actions.append(el('summary','Mais ações'),recover);const rename=el('button','Editar nome');rename.type='button';rename.onclick=run(async()=>{const name=prompt('Nome do time',m.team_name);if(name===null)return;await api('admin/rename',{id:m.id,teamName:name},true);await members();status.textContent='Nome atualizado.';});actions.append(rename);row.append(actions);root.append(row);if(m.status==='approved'){const o=el('option',m.team_name);o.value=m.id;select.append(o);const copy=el('option',m.team_name);copy.value=m.id;$('#betaExternalTeam').append(copy);const score=el('button','Lançar pontos');score.type='button';score.className='team-score';score.onclick=()=>{select.value=m.id;showAdmin('scores');$('#betaScore').scrollIntoView({block:'start'});};row.insertBefore(score,actions);}}if([...select.options].some(o=>o.value===selected))select.value=selected;$('#betaScore').hidden=!select.options.length;$('#betaScoreEmpty').hidden=!!select.options.length;adminActive=true;$('#betaAdminLogin').hidden=true;$('#betaAdminTools').hidden=false;$('#betaAdminSummary').textContent=d.total+' inscrição(ões) · '+d.pending+' pendente(s)';stats($('#betaAdminStats'),[['Total',d.total],['Pendentes',d.pending],['Aprovados',d.approved],['Sem ID',d.unlinked]]);adminNext=d.nextOffset;$('#betaAdminPrev').disabled=adminOffset===0;$('#betaAdminNext').disabled=adminNext===null;$('#betaAdminPage').textContent=d.filtered&&d.members.length?'Mostrando '+(adminOffset+1)+'–'+(adminOffset+d.members.length)+' de '+d.filtered:'Nenhum time encontrado';if(!d.members.length)root.append(el('p','Nenhum time corresponde à busca.'));}
$('#betaAdminLogin').onsubmit=run(async e=>{const credential=e.target.elements.token.value;e.target.reset();await api('admin/login',{},true,credential);await members();await cartolaStatus();showAdmin('members');status.textContent='Administração autorizada por até 8 horas.';});
$('#betaAdminRefresh').onclick=run(async()=>{adminOffset=0;await members();});
const searchAdmin=run(async()=>{adminQuery=$('#betaAdminSearch').value.trim();adminFilter=$('#betaAdminFilter').value;adminOffset=0;await members();});
$('#betaAdminFind').onclick=searchAdmin;$('#betaAdminFilter').onchange=searchAdmin;$('#betaAdminSearch').onkeydown=e=>{if(e.key==='Enter')searchAdmin(e);};
$('#betaAdminPrev').onclick=run(async()=>{adminOffset=Math.max(0,adminOffset-50);await members();});
$('#betaAdminNext').onclick=run(async()=>{if(adminNext!==null){adminOffset=adminNext;await members();}});
function parseIds(raw){const ids=[];for(let line of raw.split(/\r?\n/)){line=line.trim();if(!line)continue;if(line.includes('=>'))line=line.slice(line.indexOf('=>')+2);for(const id of line.split(/[;,\s]+/).filter(Boolean)){if(!/^[1-9]\d{0,19}$/.test(id))throw Error('ID inválido na lista: '+id.slice(0,40));ids.push(id);}}return [...new Set(ids)];}
async function importTeams(teams,form){
 if(!teams.length)throw Error('Informe ao menos um ID.');
 const root=$('#betaManualResult'),button=form.querySelector('button[type="submit"],button');button.disabled=true;root.replaceChildren();
 let created=0,duplicates=0,processed=0;const progress=el('p','Iniciando cadastro…');root.append(progress);
 try{for(let i=0;i<teams.length;i+=10){const d=await api('admin/manual',{authorized:true,teams:teams.slice(i,i+10)},true);for(const t of d.teams){if(t.status==='created')created++;else duplicates++;processed++;}progress.textContent=processed+'/'+teams.length+' processados · '+created+' cadastrados · '+duplicates+' já existentes.';}form.reset();status.textContent='Cadastro manual concluído. '+created+' novo(s) time(s) aprovado(s).';await members();}
 catch(e){progress.textContent=processed+'/'+teams.length+' processados · '+created+' cadastrados · '+duplicates+' já existentes. Interrompido: '+e.message+' Você pode repetir a lista; duplicados serão ignorados.';throw e;}finally{button.disabled=false;}
}
$('#betaManual').onsubmit=run(async e=>{const f=e.target;if(!f.elements.authorized.checked)throw Error('Confirme a autorização.');await importTeams([{externalId:f.elements.externalId.value.trim(),teamName:f.elements.teamName.value.trim()}],f);});
$('#betaBulk').onsubmit=run(async e=>{const f=e.target;if(!f.elements.authorized.checked)throw Error('Confirme a autorização.');const ids=parseIds(f.elements.ids.value);await importTeams(ids.map(externalId=>({externalId})),f);});
$('#betaInvite').onclick=run(async()=>{const d=await api('admin/invites',{mode:'group'},true),field=$('#betaInviteValue');field.value=d.invite;field.hidden=false;const link=new URL('/',location.origin);link.hash='beta?invite='+d.invite;$('#betaInviteLink').value=link.href;$('#betaInviteShare').hidden=false;$('#betaInviteNotice').textContent='Convite criado. Compartilhe o link somente com o grupo.';status.textContent='Convite do grupo criado.';});
$('#betaCopyInvite').onclick=run(async()=>{const field=$('#betaInviteLink'),message='VN Arena · Liga Pernas de Pau\nCadastre seu time pelo convite: '+field.value+'\nAguarde a aprovação do organizador. Nunca informe sua senha do Cartola.';try{await navigator.clipboard.writeText(message);$('#betaInviteNotice').textContent='Mensagem copiada. Envie ao grupo.';}catch{field.focus();field.select();$('#betaInviteNotice').textContent='Copie o link selecionado.';}});
$('#betaAdminExit').onclick=run(async()=>{await api('admin/logout',{},true);clearAdmin();status.textContent='Administração encerrada.';});
$('#betaScore').onsubmit=run(async e=>{const d=Object.fromEntries(new FormData(e.target));d.round=Number(d.round);d.points=Number(d.points);const notice=$('#betaScoreNotice');notice.textContent='Salvando…';try{await api('admin/score',d,true);notice.textContent='Pontuação registrada na rodada '+d.round+'.';status.textContent=notice.textContent;}catch(err){notice.textContent=err.message;throw err;}});
$('#betaRecoveryClear').onclick=()=>{$('#betaRecoveryKey').value='';$('#betaRecovery').hidden=true;};
$('#betaRevoke').onsubmit=run(async e=>{await api('admin/revoke-invite',Object.fromEntries(new FormData(e.target)),true);e.target.reset();$('#betaInviteValue').value='';$('#betaInviteValue').hidden=true;$('#betaInviteLink').value='';$('#betaInviteShare').hidden=true;status.textContent='Convite revogado.';});

let batchDraft=null;
const batchForm=$('#betaBatch'),batchStatus=$('#betaBatchStatus');
function invalidateBatch(){batchDraft=null;$('#betaBatchApply').disabled=true;}
batchForm.oninput=invalidateBatch;
function batchInput(){return {round:Number(batchForm.elements.round.value),rows:batchForm.elements.rows.value};}
batchForm.onsubmit=run(async()=>{invalidateBatch();const root=$('#betaBatchRows'),input=batchInput();root.replaceChildren();batchStatus.textContent='Validando…';try{const d=await api('admin/scores/batch',{...input,apply:false},true);for(const item of d.rows){const row=el('p',(item.teamName??'ID '+item.externalId)+' · '+(item.points/100).toLocaleString('pt-BR',{minimumFractionDigits:2})+' pts · '+(item.valid?(item.previous===null?'Novo lançamento':'Substitui '+(item.previous/100).toLocaleString('pt-BR')+' pts'):'Time não aprovado'));root.append(row);}batchStatus.textContent=d.valid?'Lote validado. Confira os valores e salve.':'Corrija os IDs antes de salvar.';if(d.valid&&JSON.stringify(batchInput())===JSON.stringify(input)){batchDraft=input;$('#betaBatchApply').disabled=false;}}catch(e){batchStatus.textContent=e.message;}});
$('#betaBatchApply').onclick=run(async()=>{if(!batchDraft||JSON.stringify(batchInput())!==JSON.stringify(batchDraft))return;if(!confirm('Salvar este lote e substituir valores existentes na rodada?'))return;const input=batchDraft;invalidateBatch();try{const d=await api('admin/scores/batch',{...input,apply:true},true);batchStatus.textContent=d.count+' pontuações salvas na rodada '+d.round+'.';batchForm.reset();$('#betaBatchRows').replaceChildren();}catch(e){batchStatus.textContent=e.message+' Valide o lote novamente.';}});
$('#betaGatewayCheck').onclick=run(async()=>{
 const button=$('#betaGatewayCheck'),notice=$('#betaGatewayResult');
 button.disabled=true;notice.textContent='Testando conexão com o Render…';
 try{
  const d=await api('admin/cartola/gateway-check',{},true);
  const errors={'gateway-config':'Confira as configurações do gateway nos dois servidores.','access-limited':'Chave do gateway recusada. Confira se os dois secrets são iguais.','gateway-invalid':'Rota de diagnóstico ausente ou resposta inválida. Confira a versão publicada no Render.','timeout':'Tempo limite. O Render gratuito pode estar iniciando.','network-or-redirect':'Falha de conexão com o Render.','redirect-refused':'Redirecionamento recusado.'};
  if(adminActive)notice.textContent=d.ok===true&&d.authenticated===true&&d.upstreamQueried===false?'Conexão autenticada confirmada · '+d.elapsedMs+' ms. Nenhuma consulta ao Cartola.':(errors[d.code]||'Não foi possível confirmar a conexão.');
 }catch(e){if(adminActive)notice.textContent=e.message;}finally{button.disabled=false;}
});
function externalButtons(enabled){for(const id of ['#betaSearchButton','#betaMarketButton','#betaCartolaPreview','#betaPartialButton','#betaSyncRegistered','#betaHistoryBatch'])$(id).disabled=!enabled;}
async function cartolaStatus(){try{const d=await api('admin/cartola/status',undefined,true);cartolaAvailable=d.enabled;$('#betaCartolaStatus').textContent=d.enabled?'Consulta autorizada habilitada. Confira a temporada e os dados.':'Desativada: aguardando autorização da fonte. O lançamento manual continua disponível.';externalButtons(d.enabled);}catch(e){cartolaAvailable=false;$('#betaCartolaStatus').textContent=e.message;externalButtons(false);}}
async function renderHistory(){
 const d=await api('admin/history',undefined,true);
 if(!adminActive)return;
 const root=$('#betaHistoryRows');root.replaceChildren();
 root.append(el('p','Temporada alvo '+d.season+' · '+d.registered+'/'+d.expected+' pontuações registradas · '+d.consulted+'/'+d.expected+' consultadas no histórico.'));
 root.append(el('p','— = sem dado; prévia = não gravada como pontuação oficial; divergência = dado existente preservado.'));
 const fmt=p=>p===null?'—':(p/100).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
 const table=el('table'),head=el('thead'),hr=el('tr');
 table.className='rank-table';
 for(const label of ['Time',...d.rounds.map(String),'Total registrado']){const th=el('th',label);th.scope='col';hr.append(th);}
 head.append(hr);table.append(head);const body=el('tbody');
 for(const row of d.rows){
  const tr=el('tr'),th=el('th',row.name+' · ID '+row.externalId);th.scope='row';tr.append(th);
  for(let i=0;i<d.rounds.length;i++){
   const p=row.points[i],v=row.previews[i];
   let label=fmt(p);
   if(v&&p===null)label=fmt(v.points)+' (prévia'+(v.verified?' confirmada':'; temporada não confirmada')+')';
   if(v&&p!==null&&v.points!==p)label+=' (fonte: '+fmt(v.points)+'; divergência'+(v.verified?'':'; temporada não confirmada')+')';
   if(v&&p!==null&&v.points===p&&!v.verified)label+=' (consulta sem temporada confirmada)';
   tr.append(el('td',label));
  }
  tr.append(el('td',fmt(row.total)+' · '+row.played+'/9'));body.append(tr);
 }
 table.append(body);const wrapper=el('div');wrapper.style.overflowX='auto';wrapper.tabIndex=0;wrapper.setAttribute('aria-label','Pontuações por rodada');wrapper.append(table);root.append(wrapper);
}
$('#betaHistoryRefresh').onclick=run(async()=>{await renderHistory();});
$('#betaHistoryBatch').onclick=run(async()=>{
 const round=Number($('#betaHistoryRound').value),notice=$('#betaHistoryNotice');
 if(!cartolaAvailable||!confirm('Consultar até quatro times da rodada '+round+'? Pontos existentes não serão substituídos.'))return;
 await externalRun(async()=>{
  const d=await api('admin/history/batch',{round,confirm:true},true);
  const msg={disabled:'Leitura desativada.',busy:'Sincronização em andamento ou intervalo de segurança.',backoff:'Aguarde o intervalo de segurança.',complete:'Todos os times elegíveis desta rodada foram consultados.',pending:'Lote concluído.',incomplete:'Consulta interrompida por resposta não confirmada.', 'season-unverified':'Temporada do mercado não confirmada.', 'waiting-market':'Rodada ainda não consolidada.', 'source-limited':'Fonte recusou ou limitou a consulta. Interrompa as consultas.', 'source-unavailable':'Fonte indisponível.'};
  notice.textContent=(msg[d.state]||d.state)+(d.consulted!==undefined?' · '+d.consulted+' consultados, '+d.imported+' importados, '+d.unverified+' sem temporada explícita.':'')+(d.remaining!=null?' · '+d.remaining+' pendentes.':'')+(d.retryAfter?' · Nova tentativa após '+new Date(d.retryAfter*1000).toLocaleString('pt-BR'):'');
  await renderHistory();
 },notice);
});
async function externalRun(fn,notice){if(!cartolaAvailable)return;externalButtons(false);notice.textContent='Consultando…';try{await fn();}catch(e){notice.textContent=e.message;}finally{externalButtons(cartolaAvailable);}}
$('#betaCartolaSearch').onsubmit=run(async()=>{const root=$('#betaSearchRows'),notice=$('#betaCartolaStatus');root.replaceChildren();await externalRun(async()=>{const d=await api('admin/cartola/search',{query:$('#betaCartolaSearch').elements.query.value},true);notice.textContent=d.teams.length?'Confira os resultados e a identidade do time antes de cadastrar.':'Nenhum time encontrado.';for(const t of d.teams)root.append(el('p',t.teamName+' · ID '+t.externalId));},notice);});
$('#betaMarketButton').onclick=run(()=>externalRun(async()=>{const d=await api('admin/cartola/market',{},true);$('#betaMarketResult').textContent='Rodada '+d.round+' · código do mercado: '+d.status+' · '+(d.verifiedSeason===true&&Number.isInteger(d.season)?'temporada '+d.season:'temporada não confirmada')+'.';},$('#betaMarketResult')));
async function previewTeam(partial){const id=$('#betaExternalTeam').value,round=Number($('#betaExternalRound').value),notice=$('#betaCartolaResult'),root=$('#betaPartialRows');root.replaceChildren();if(!id||!Number.isInteger(round)||round<1||round>38){notice.textContent='Selecione um time e uma rodada.';return;}await externalRun(async()=>{const d=await api('admin/cartola/'+(partial?'partial':'preview'),{id,round},true);if(partial){notice.textContent=d.teamName+' · '+d.known+'/'+d.total+' pontuações disponíveis · estimativa '+(d.estimate??'—')+' pts. Não inclui substituições/reserva de luxo. Não é resultado oficial; temporada não confirmada.';for(const p of d.players)root.append(el('p',p.name+(p.captain?' (capitão)':'')+' · '+(p.points??'Aguardando')));}else notice.textContent=d.teamName+' · ID '+d.externalId+' · Rodada '+d.round+' · '+d.points.toLocaleString('pt-BR',{minimumFractionDigits:2})+' pts. Temporada não confirmada. Nenhum dado salvo.';},notice);}
$('#betaCartolaPreview').onclick=run(()=>previewTeam(false));
$('#betaPartialButton').onclick=run(()=>previewTeam(true));
let shareSequence=0,turnSequence=0,turnConfig=null;
const turnForm=$('#betaTurnForm'),shareForm=$('#betaShareForm');
function renderTurn(d){
 turnConfig=d;const configured=d.start!==null;
 turnForm.elements.start.value=configured?d.start:'';
 $('#betaTurnPreview').textContent=configured?'Rodadas '+d.start+' a '+d.end+' (19 rodadas).':'Informe a rodada inicial.';
 $('#betaShareTurn').textContent=configured?'Turno: rodadas '+d.start+' a '+d.end+' · 19 rodadas':'Nenhum período configurado. Defina o turno uma vez.';
 $('#betaGoSettings').textContent=configured?'Alterar período':'Configurar período';
 shareForm.hidden=!configured;
 const select=shareForm.elements.round,previous=Number(select.value);select.replaceChildren();
 if(configured){for(let r=d.start;r<=d.end;r++){const option=el('option','Rodada '+r);option.value=String(r);select.append(option);}select.value=String(previous>=d.start&&previous<=d.end?previous:d.latestRound??d.start);}
}
async function loadTurn(){
 const seq=++turnSequence;shareForm.hidden=true;
 try{const d=await api('admin/turn',undefined,true);if(seq!==turnSequence||!adminActive)return;renderTurn(d);}
 catch(e){if(seq===turnSequence){$('#betaShareTurn').textContent=e.message;$('#betaTurnStatus').textContent=e.message;}throw e;}
}
$('#betaGoSettings').onclick=run(async()=>{showAdmin('settings');await loadTurn();});
turnForm.oninput=()=>{const start=Number(turnForm.elements.start.value);$('#betaTurnPreview').textContent=Number.isInteger(start)&&start>=1&&start<=20?'Rodadas '+start+' a '+(start+18)+' (19 rodadas).':'Informe uma rodada entre 1 e 20.';};
turnForm.onsubmit=run(async e=>{const start=Number(turnForm.elements.start.value),notice=$('#betaTurnStatus'),button=turnForm.querySelector('button[type=submit]');if(turnConfig?.start!==null&&turnConfig?.start!==undefined&&turnConfig.start!==start&&!confirm('Alterar o período dos relatórios? Os pontos registrados serão mantidos.'))return;button.disabled=true;try{const seq=++turnSequence,d=await api('admin/turn',{start},true);if(seq!==turnSequence||!adminActive)return;shareSequence++;$('#betaShareOverview').replaceChildren();$('#betaShareMessages').replaceChildren();$('#betaShareStatus').textContent='';renderTurn(d);notice.textContent='Período salvo. Abra a aba WhatsApp para gerar os textos.';}catch(err){notice.textContent=err.message;}finally{button.disabled=false;}});

$('#betaShareForm').oninput=()=>{shareSequence++;$('#betaShareOverview').replaceChildren();$('#betaShareMessages').replaceChildren();$('#betaShareStatus').textContent='Gere novamente após alterar os filtros.';};
$('#betaShareForm').onsubmit=run(async e=>{
 const seq=++shareSequence,root=$('#betaShareMessages'),notice=$('#betaShareStatus'),overview=$('#betaShareOverview'),params=new URLSearchParams(new FormData(e.target));root.replaceChildren();overview.replaceChildren();notice.textContent='Gerando relatórios…';
 try{
  const d=await api('admin/share?'+params.toString(),undefined,true);if(seq!==shareSequence||!adminActive)return;
  const s=d.summary;
  for(const [label,value] of [['Times com pontuação',s.covered+'/'+s.participants],['Lançamentos do turno',s.registered+'/'+s.expected],['Média dos times com pontos',s.average===null?'—':(s.average/100).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})+' pts'],['Situação',s.covered===0?'Sem dados':s.roundComplete?'Rodada preenchida':'Rodada parcial']]){
   const item=el('div');item.className='beta-stat';item.append(el('small',label),el('strong',value));overview.append(item);
  }
  for(const [key,title] of [['mito','Mito do turno'],['better','Melhor da rodada'],['top','Top 32'],['duel','Duelos'],['recap','Resumo da rodada']]){
   const card=el('article'),label=el('h3',title),area=el('textarea'),copy=el('button','Copiar mensagem'),link=el('a','Abrir WhatsApp'),png=el('button','Baixar card PNG');
   const provisional=key==='mito'||key==='top'?!d.complete||d.cutoffTie:!s.roundComplete;
   const tag=el('p',!d.exports[key]?'Sem dados suficientes':provisional?'Apuração provisória':'Resultados registrados');tag.className='share-report-tag';
   area.readOnly=true;area.rows=key==='top'?12:7;area.setAttribute('aria-label',title);area.value=d.messages[key];copy.type=png.type='button';
   copy.onclick=async()=>{if(seq!==shareSequence||!adminActive)return;try{await navigator.clipboard.writeText(area.value);notice.textContent='Mensagem copiada.';}catch{area.focus();area.select();notice.textContent='Copie o texto selecionado.';}};
   link.href=whatsappLink(area.value);link.target='_blank';link.rel='noopener noreferrer';link.className='share-whatsapp';link.textContent='Abrir WhatsApp (compatível)';
   const safeCopy=el('button','Copiar sem ícones');safeCopy.type='button';safeCopy.onclick=async()=>{if(seq!==shareSequence||!adminActive)return;try{await navigator.clipboard.writeText(compatibleShareText(area.value));notice.textContent='Mensagem compatível copiada.';}catch{notice.textContent='Não foi possível copiar. Use Abrir WhatsApp (compatível).';}};
   png.disabled=!d.exports[key];png.onclick=run(async()=>{
    if(seq!==shareSequence||!adminActive)return;
    const pages=makeReportPages(compatibleShareText(d.messages[key]));const controls=el('div');controls.className='share-page-controls';
    if(pages.length===1){await downloadReportPage({lines:pages[0],round:d.round,key,page:1,total:1,provisional});return;}
    for(let i=0;i<pages.length;i++){const b=el('button','Página '+(i+1));b.type='button';b.onclick=run(async()=>{if(seq!==shareSequence||!adminActive)return;await downloadReportPage({lines:pages[i],round:d.round,key,page:i+1,total:pages.length,provisional});});controls.append(b);}
    card.querySelector('.share-page-controls')?.remove();card.append(controls);notice.textContent='Card dividido em '+pages.length+' imagens. Escolha as páginas.';
   });
   card.append(label,tag,area,copy,safeCopy,link,png);root.append(card);
  }
  notice.textContent=s.covered===0?'Nenhum time com pontuação nesta rodada. Imagens sem dados estão desabilitadas.':s.roundComplete?'Relatórios gerados. Confira a cobertura do turno antes de enviar.':'Relatórios provisórios: faltam pontos de '+(s.participants-s.covered)+' times.';
 }catch(err){if(seq===shareSequence)notice.textContent=err.message;}
});
async function loadSync(){const d=await api('admin/sync/status',undefined,true),last=d.last,issues={timeout:'Tempo limite', 'network-or-redirect':'Falha de conexão ou redirecionamento recusado','redirect-refused':'Redirecionamento recusado',http:'Erro HTTP','access-limited':'Acesso negado ou limitado','content-type':'Resposta não é JSON','empty-body':'Resposta vazia','body-limit':'Resposta muito grande','body-read':'Falha de leitura','invalid-json':'JSON inválido','invalid-market':'Formato de mercado não reconhecido','unconfirmed-response':'Dados não confirmados'};$('#betaAutoSyncStatus').textContent=!d.enabled?'Sincronização automática desativada. Aguarda autorização e validação da fonte.':!last?'Sincronização de resultados consolidados a cada 15 minutos; aguardando primeira execução.':'Rodada '+(last.round??'—')+' · '+(last.mode==='final'?'Resultados consolidados':'Aguardando apuração')+' · '+last.updated+' atualizados, '+last.failed+' não confirmados · '+last.state+' · '+new Date(last.at*1000).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})+(last.issue?' · '+(issues[last.issue.code]||'Falha não identificada')+' ('+last.issue.stage+')'+(last.issue.httpStatus?' HTTP '+last.issue.httpStatus:''):'')+(last.retryAfter?' · Nova tentativa após '+new Date(last.retryAfter*1000).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'');}
$('#betaAutoSyncRefresh').onclick=run(loadSync);
$('#betaSyncRegistered').onclick=run(async()=>{
 const notice=$('#betaSyncRegisteredStatus');
 if(!cartolaAvailable||!confirm('Buscar nomes oficiais e pontuações consolidadas dos times aprovados, preservando os dados existentes?'))return;
 await externalRun(async()=>{
  const d=await api('admin/sync/registered',{confirm:true},true);
  const messages={'busy':'Outra sincronização está em andamento ou em intervalo de segurança.','backoff':'Aguarde o intervalo de segurança antes de tentar novamente.','waiting-market':'Ainda não há rodada anterior confirmada.','season-unverified':'Temporada não confirmada: pontos não importados.','source-limited':'Fonte limitou a consulta.','source-unavailable':'Fonte indisponível.','up-to-date':'Nenhum dado pendente.','incomplete':'Há respostas não confirmadas; tente novamente depois.','pending':'Lote concluído; continue com os próximos times.','updated':'Lote concluído.'};
  notice.textContent=(messages[d.state]||d.state)+(d.round?' · Rodada '+d.round:'')+(d.renamed!==undefined?' · '+d.renamed+' nomes atualizados, '+d.updated+' pontuações importadas, '+d.failed+' falhas':'')+(d.remaining!=null?' · '+d.remaining+' times pendentes neste modo.':'');
  if(d.retryAfter)notice.textContent+=' Nova tentativa após '+new Date(d.retryAfter*1000).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
  await members();
 },notice);
});
async function init(){try{const d=await api('status');if(!d.enabled){status.textContent='Administração indisponível neste ambiente.';return;}$('#betaAdmin').hidden=false;try{await members();await cartolaStatus();status.textContent='Sessão administrativa ativa.';}catch(e){if(e.status!==401)throw e;status.textContent='Entre para administrar a liga.';}}catch(e){status.textContent=e.message||'Não foi possível carregar a administração.';}}
init();
