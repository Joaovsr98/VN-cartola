import test from 'node:test';
import assert from 'node:assert/strict';
import {projectPoints,optimizeLineup} from '../intelligence.js';
const FORMATIONS={"4-3-3":{"GOL":1,"LAT":2,"ZAG":2,"MEI":3,"ATA":3,"TEC":1},"4-4-2":{"GOL":1,"LAT":2,"ZAG":2,"MEI":4,"ATA":2,"TEC":1},"3-5-2":{"GOL":1,"LAT":0,"ZAG":3,"MEI":5,"ATA":2,"TEC":1},"3-4-3":{"GOL":1,"LAT":0,"ZAG":3,"MEI":4,"ATA":3,"TEC":1}};
function fixture(){let i=0;return Object.entries(FORMATIONS['4-3-3']).flatMap(([position,n])=>Array.from({length:n},()=>({id:'p'+(++i),position,price:100,expectedCents:100,eligible:true})))}
function checks(assert){
 assert.equal(projectPoints([1,2,3]).expectedCents,233);
 assert.equal(projectPoints([1,2,3],1).expectedCents,333);
 assert.throws(()=>projectPoints([1,2]));
 const players=fixture();
 const p=optimizeLineup({players,budget:1200});assert.equal(p.ids.length,12);assert.equal(p.projectedCents,1250);assert.equal(p.cost,1200);
 assert.equal(optimizeLineup({players,budget:1199}),null);
 const better={id:'extra',position:'ATA',price:200,expectedCents:500,eligible:true};
 const q=optimizeLineup({players:[...players,better],budget:1300});assert.equal(q.captain,'extra');assert.equal(q.projectedCents,1850);assert.equal(q.cost,1300);
 assert.equal(optimizeLineup({players:[...players,{...better,eligible:false}],budget:1300}).projectedCents,1250);
 assert.throws(()=>optimizeLineup({players:[...players,players[0]],budget:1300}));
 const coach=players.find(x=>x.position==='TEC');const r=optimizeLineup({players:players.map(x=>x===coach?{...x,expectedCents:900}:x),budget:1200});assert.equal(r.projectedCents,2050);assert.notEqual(r.captain,coach.id);
 const negative=players.map(p=>({...p,expectedCents:-101}));assert.equal(optimizeLineup({players:negative,budget:1200}).projectedCents,-1262);
}
test('projeção e otimizador: orçamento, capitão, elegibilidade e casos inválidos',()=>checks(assert));
