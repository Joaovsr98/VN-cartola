import test from 'node:test';import assert from 'node:assert/strict';import {compatibleShareText,whatsappLink} from '../public/share-text.js';
test('WhatsApp: texto compatível mantém acentos, posições, formatação, quebras e nomes',()=>{
 const original='⭐ *MELHOR DA RODADA*\n📅 Rodada 37\n1/29 times com pontos registrados · parcial\n\n🥇 São João FC — 94,66 pts\n🥈 União & Cia + 100% — 80,00 pts\n🥉 Time 🚀 — 70,00 pts\n\nVN Arena | Pernas de Pau';
 const expected='*MELHOR DA RODADA*\nRodada 37\n1/29 times com pontos registrados · parcial\n\n1º São João FC — 94,66 pts\n2º União & Cia + 100% — 80,00 pts\n3º Time 🚀 — 70,00 pts\n\nVN Arena | Pernas de Pau';
 assert.equal(compatibleShareText(original),expected);
 const url=new URL(whatsappLink(original));assert.equal(url.origin,'https://wa.me');assert.equal(url.searchParams.get('text'),expected);assert.equal([...url.searchParams].length,1);
 assert.equal(new URL(whatsappLink(original,{compatible:false})).searchParams.get('text'),original);
 assert.ok(!expected.includes('\uFFFD'));
});
test('WhatsApp: não altera ícones no meio dos nomes nem duplica codificação',()=>{
 const msg='🏆 *MITO DO TURNO*\n⚔️ *DUELOS*\n🔄 Ida\n🤝 Empate.\n📊 *RESUMO*\nTime 🏆 %20 & ?';
 assert.equal(new URL(whatsappLink(msg)).searchParams.get('text'),'*MITO DO TURNO*\n*DUELOS*\nIda\nEmpate.\n*RESUMO*\nTime 🏆 %20 & ?');
});
