# VN Cartola Intelligence — fase experimental 01

Base isolada sobre v0.8.13. Nenhum endpoint, cron, segredo, deploy, inscrição ou pagamento alterado. Não consulta Cartola nem habilita flags externas.

## Entrada e modelo
- `projectPoints(history, matchupAdjustment)`: 3–10 pontuações anteriores, em ordem cronológica, média ponderada por recência. Ajuste opcional explícito de confronto (entre -5 e +5 pontos), zero por padrão; não calibrado. A fonte e o instante de coleta precisam ser registrados na ingestão futura, e dados da rodada prevista não podem compor a entrada.
- `optimizeLineup({players,budget,formation})`: IDs únicos em string, position GOL/LAT/ZAG/MEI/ATA/TEC, price e expectedCents em centésimos inteiros, eligible boolean. A elegibilidade deve ser confirmada pelo chamador; dados ausentes não são inventados. Até 200 candidatos e C$300 por execução; o limite evita consumo excessivo, mas a carga máxima ainda exige benchmark antes de servir via Worker.
- Programação dinâmica com poda de estados dominados por custo e pontuação, incluindo capitão (bônus ilustrativo de 50%, arredondado ao centésimo). Otimiza pontuação projetada sob orçamento, sem duplicatas, com 11 atletas e técnico; retorna null se inviável. Empates favorecem menor custo; ordem dos IDs estabiliza empates restantes.
- Não é previsão calibrada, não calcula probabilidades, não reproduz todas as regras oficiais (reservas, substituições, limite por clube, mudanças futuras de pontuação). Sem interface nesta fase.

## Caso de referência — rodada 38 de 2026
Resultado observado em captura fornecida pelo responsável: 96,91 pontos com bônus; 90,66 sem bônus. Marlon 10,50 vs Luciano Juba 1,40; Kaio César 12,90 vs Kaio Jorge 13,90. Diferença líquida das duas trocas: +8,10 pontos. Simulação original 88,81, condicionada à mesma substituição de luxo e capitão. Não usar este resultado para treinar e avaliar a mesma rodada. Nenhuma identificação de conta armazenada.

## Próximos gates
1. CI e homologação D1 reais: confirmar Worker e migrações sem reaplicar automaticamente, preservar flags/segredos e verificar isolamento do piloto 2026.
2. Fonte autorizada de dados pré-rodada: preços, disponibilidade, minutagem, desarmes, cabeceios, bolas paradas, dados por adversário. Ausência de dado é distinta de zero. Não contornar bloqueios.
3. Backtest walk-forward por rodada: comparar média histórica, menor custo e modelo com ajustes; medir erro absoluto, viés e pontuação sob orçamento, incluindo regras oficiais de reserva e capitão quando verificadas.
4. Benchmark de mercado completo, divisão de temporadas, interface e revisão de segurança antes de disponibilizar a recomendação. Sem alegação de superioridade baseada em uma rodada.
