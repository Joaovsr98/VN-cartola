const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const name=v=>String(v).replace(/[\x00-\x1f\x7f*_~\x60]/g,' ').replace(/\s+/g,' ').trim();
const pts=v=>v==null?'Aguardando':(v/100).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})+' pts';
const sign='\n\nVN Arena | Pernas de Pau';
export async function readTurn(db){
 const row=await db.prepare("SELECT value FROM arena_meta WHERE key='beta-turn-start'").first();
 if(!row)return {start:null,end:null,latestRound:null};
 const start=Number(row.value);if(!Number.isInteger(start)||start<1||start>21)fail(503,'Configuração de turno inválida.');
 if(start===21)return {start:null,end:null,latestRound:null}; // Período antigo de 18 rodadas: exige escolha válida, sem alterar dados.
 const end=start+18,latest=await db.prepare("SELECT MAX(s.round) AS latest FROM beta_scores s JOIN beta_members m ON m.id=s.member_id WHERE m.status='approved' AND s.round BETWEEN ? AND ?").bind(start,end).first();
 return {start,end,latestRound:latest?.latest??null};
}
export async function saveTurn(db,start){
 if(!Number.isInteger(start)||start<1||start>20)fail(400,'Escolha uma rodada inicial entre 1 e 20.');
 await db.prepare("INSERT INTO arena_meta(key,value) VALUES ('beta-turn-start',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(String(start)).run();
 return readTurn(db);
}
export function reportInput(q,start){
 const round=Number(q.get('round')),end=start+18;
 if(!Number.isInteger(start)||start<1||end>38||!Number.isInteger(round)||round<start||round>end)fail(400,'Informe o início do turno e uma rodada dentro das 19 rodadas.');
 const a=q.get('a')||'',b=q.get('b')||'',leg=q.get('leg')||'ida';
 if((a||b)&&(!/^[1-9]\d{0,19}$/.test(a)||!/^[1-9]\d{0,19}$/.test(b)||a===b||!['ida','volta'].includes(leg)))fail(400,'Informe dois IDs diferentes e ida ou volta.');
 return {start,end,round,a,b,leg};
}
export async function shareReports(db,q){
 const turn=await readTurn(db);if(turn.start===null)fail(409,'Configure o turno antes de gerar mensagens.');
 const {start,end,round,a,b,leg}=reportInput(q,turn.start);
 const [best,rs,ts,coverage]=await db.batch([
 db.prepare("SELECT m.team_name AS name,s.round,s.points FROM beta_scores s JOIN beta_members m ON m.id=s.member_id WHERE m.status='approved' AND s.round BETWEEN ? AND ? AND s.points=(SELECT MAX(x.points) FROM beta_scores x JOIN beta_members y ON y.id=x.member_id WHERE y.status='approved' AND x.round BETWEEN ? AND ?) ORDER BY s.round,m.team_name,m.id").bind(start,round,start,round),
 db.prepare("SELECT m.team_name AS name,s.points FROM beta_scores s JOIN beta_members m ON m.id=s.member_id WHERE m.status='approved' AND s.round=? ORDER BY s.points DESC,m.team_name,m.id").bind(round),
 db.prepare("SELECT m.team_name AS name,COUNT(s.round) AS played,COALESCE(SUM(s.points),0) AS total FROM beta_members m LEFT JOIN beta_scores s ON s.member_id=m.id AND s.round BETWEEN ? AND ? WHERE m.status='approved' GROUP BY m.id,m.team_name ORDER BY CASE WHEN COUNT(s.round)>0 THEN 0 ELSE 1 END,total DESC,m.team_name,m.id").bind(start,round),
 db.prepare("SELECT COUNT(*) AS scored FROM beta_scores s JOIN beta_members m ON m.id=s.member_id WHERE m.status='approved' AND s.round=?").bind(round)
 ]);
 const teams=ts.results,complete=teams.length>0&&round===end&&teams.every(t=>t.played===19),covered=coverage.results[0].scored,rows=rs.results;
 const window='Rodadas '+start+' a '+end+' · apuração até '+round;
 const mito='👑 *MITO DO TURNO*\n'+window+'\n'+(complete?'Apuração completa':'Provisório')+'\n\n'+(best.results.length?best.results.map(t=>'🏆 '+name(t.name)+' — '+pts(t.points)+' (rodada '+t.round+')').join('\n'):'Nenhuma pontuação registrada.')+sign;
 let pos=0,prev=null;const medal=['🥇','🥈','🥉'];
 const podium=rows.map((r,i)=>{if(i===0||r.points!==prev)pos=i+1;prev=r.points;return {...r,pos};}).filter(r=>r.pos<=3);
 const better='⭐ *MELHOR DA RODADA*\n📅 Rodada '+round+'\n'+covered+'/'+teams.length+' times com pontos registrados'+(covered===teams.length&&covered>0?'':' · parcial')+'\n\n'+(podium.length?podium.map(t=>medal[t.pos-1]+' '+name(t.name)+' — '+pts(t.points)).join('\n'):'Nenhuma pontuação registrada.')+sign;
 const scored=teams.filter(t=>t.played>0),cut=scored.slice(0,32),tie=cut.length===32&&scored.length>32&&cut[31].total===scored[32].total;
 const final=complete&&!tie;
 const top='🏆 *TOP 32 — ELIMINATÓRIAS*\n'+window+'\n'+(final?'Classificação do turno apurada':'Classificação provisória')+'\n\n'+(cut.length?cut.map((t,i)=>(i+1)+'º '+name(t.name)+' — '+pts(t.total)).join('\n'):'Nenhum time com pontuação.')+'\n\n'+(tie?'Empate no corte do 32º lugar: aguardar critério de desempate.':final?'Até 32 times classificados.':'A classificação ainda não é definitiva.')+sign;
 let duel='⚔️ *DUELOS — PONTOS CORRIDOS*\n📅 Rodada '+round+'\n🔄 '+(leg==='ida'?'Ida':'Volta')+'\n\nInforme os dois IDs públicos para gerar o confronto.'+sign;
 if(a&&b){
 const r=await db.prepare("SELECT m.external_id,m.team_name AS name,s.points FROM beta_members m LEFT JOIN beta_scores s ON s.member_id=m.id AND s.round=? WHERE m.status='approved' AND m.external_id IN (?,?)").bind(round,a,b).all();
 const x=r.results.find(t=>t.external_id===a),y=r.results.find(t=>t.external_id===b);if(!x||!y)fail(404,'Os dois times precisam estar aprovados.');
 const result=x.points==null||y.points==null?'Aguardando pontuação dos dois times.':x.points===y.points?'🤝 Empate.':'🏆 Vencedor: '+name(x.points>y.points?x.name:y.name);
 duel='⚔️ *DUELOS — PONTOS CORRIDOS*\n📅 Rodada '+round+'\n🔄 '+(leg==='ida'?'Ida':'Volta')+'\n\n'+name(x.name)+' ('+pts(x.points)+') × ('+pts(y.points)+') '+name(y.name)+'\n\n'+result+'\nConfronto informado pelo organizador; pontuação de liga ainda não definida.'+sign;
 }
 const participants=teams.length,expected=participants*(round-start+1),registered=teams.reduce((sum,t)=>sum+t.played,0);
 const roundComplete=participants>0&&covered===participants;
 const average=covered?Math.round(rows.reduce((sum,t)=>sum+t.points,0)/covered):null;
 const summary={participants,covered,roundComplete,expected,registered,missing:expected-registered,average,highest:rows[0]?.points??null,lowest:rows.at(-1)?.points??null};
 const recap='📊 *RESUMO DA RODADA*\n📅 Rodada '+round+'\n'+(roundComplete?'Todos os times com lançamento':'Apuração parcial')+'\n\n'+covered+'/'+participants+' times com pontos\nMédia dos times com pontos: '+pts(average)+'\nMaior pontuação: '+pts(summary.highest)+'\nMenor pontuação: '+pts(summary.lowest)+'\nCobertura do turno até a rodada: '+registered+'/'+expected+' lançamentos'+sign;
 return {start,end,round,complete,cutoffTie:tie,summary,messages:{mito,better,top,duel,recap},exports:{mito:best.results.length>0,better:covered>0,top:scored.length>0,duel:Boolean(a&&b)&&!duel.includes('Aguardando pontuação dos dois times.'),recap:covered>0}};
}
