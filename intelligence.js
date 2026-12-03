// VN Cartola Intelligence: experimental, offline, no external requests.
// Scores and prices are integer hundredths; projected points are not probabilities.
const FORMATIONS={"4-3-3":{"GOL":1,"LAT":2,"ZAG":2,"MEI":3,"ATA":3,"TEC":1},"4-4-2":{"GOL":1,"LAT":2,"ZAG":2,"MEI":4,"ATA":2,"TEC":1},"3-5-2":{"GOL":1,"LAT":0,"ZAG":3,"MEI":5,"ATA":2,"TEC":1},"3-4-3":{"GOL":1,"LAT":0,"ZAG":3,"MEI":4,"ATA":3,"TEC":1}};
export function projectPoints(history, matchupAdjustment=0) {
  if(!Array.isArray(history)||history.length<3||history.length>10||history.some(v=>typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>100))throw new Error('Informe de 3 a 10 pontuações históricas válidas, da mais antiga à mais recente.');
  if(typeof matchupAdjustment!=='number'||!Number.isFinite(matchupAdjustment)||Math.abs(matchupAdjustment)>5)throw new Error('Ajuste de confronto inválido.');
  const weighted=history.reduce((s,v,i)=>s+v*(i+1),0)/(history.length*(history.length+1)/2);
  return {expectedCents:Math.round((weighted+matchupAdjustment)*100),sampleSize:history.length,weightedMean:weighted,matchupAdjustment};
}
export function optimizeLineup({players,budget,formation='4-3-3'}){
  if(!Object.hasOwn(FORMATIONS,formation)||!Number.isSafeInteger(budget)||budget<0||budget>30000||!Array.isArray(players)||players.length>200)throw new Error('Parâmetros inválidos (até 200 atletas e C$ 300).');
  const slots=FORMATIONS[formation],ids=new Set();
  for(const p of players){
    if(!p||typeof p.id!=='string'||!p.id.trim()||p.id.length>80||ids.has(p.id)||!Object.hasOwn(slots,p.position)||!Number.isSafeInteger(p.price)||p.price<0||p.price>30000||!Number.isSafeInteger(p.expectedCents)||Math.abs(p.expectedCents)>10500||typeof p.eligible!=='boolean')throw new Error('Atleta inválido ou duplicado.');
    ids.add(p.id);
  }
  // Each state keeps the best projected score at an exact cost and captain flag.
  const put=(map,s)=>{const key=s.cost*2+Number(s.captain!==null);const old=map.get(key);if(!old||s.score>old.score)map.set(key,s);};
  const prune=map=>{
    const result=new Map();
    for(const flag of [0,1]){
      let best=-Infinity;
      for(const [k,s] of [...map].filter(([k])=>k%2===flag).sort((a,b)=>a[0]-b[0])){
        if(s.score>best){result.set(k,s);best=s.score;}
      }
    }
    return result;
  };
  let states=new Map([[0,{cost:0,score:0,ids:[],captain:null}]]);
  const sorted=players.filter(p=>p.eligible).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  for(const [pos,count] of Object.entries(slots)){
    if(count===0)continue;
    const group=sorted.filter(p=>p.position===pos);
    if(group.length<count)return null;
    const dp=Array.from({length:count+1},()=>new Map());
    dp[0]=states;
    for(const p of group){
      for(let n=count;n>=1;n--){
        for(const s of dp[n-1].values()){
          const cost=s.cost+p.price;if(cost>budget)continue;
          const next={cost,score:s.score+p.expectedCents,ids:[...s.ids,p.id],captain:s.captain};
          put(dp[n],next);
          if(pos!=='TEC'&&s.captain===null)put(dp[n],{...next,score:next.score+Math.round(p.expectedCents/2),captain:p.id});
        }
        dp[n]=prune(dp[n]);
      }
    }
    states=dp[count];if(!states.size)return null;
  }
  let best=null;
  for(const s of states.values())if(s.captain!==null&&(!best||s.score>best.score||(s.score===best.score&&s.cost<best.cost)))best=s;
  return best?{formation,ids:best.ids,captain:best.captain,cost:best.cost,remaining:budget-best.cost,projectedCents:best.score,method:'exact-budget-dp-v1'}:null;
}
