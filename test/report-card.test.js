import test from 'node:test';import assert from 'node:assert/strict';import {paginateReport} from '../public/report-card.js';
test('card: pagina relatórios longos sem omitir posições ou cortar nomes',()=>{
 const msg=Array.from({length:32},(_,i)=>(i+1)+'º Time '+(i+1)+' — 10,00 pts').join('\n');
 const pages=paginateReport(msg,s=>s.length,80,10);
 assert.equal(pages.length,4);assert.equal(pages.flat().join('\n'),msg);
});
test('card: divide palavras longas, preserva unicode e remove marcação WhatsApp',()=>{
 const pages=paginateReport('*Título*\nABCDEFGHIJKLMN\n😀😀',s=>Array.from(s).length,5,2);
 assert.ok(pages.every(p=>p.length<=2));assert.ok(pages.flat().every(s=>Array.from(s).length<=5));assert.equal(pages.flat().join(''),'TítuloABCDEFGHIJKLMN😀😀');
});
