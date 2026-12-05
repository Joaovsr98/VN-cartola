# Cartola — diagnóstico de transporte

Base de homologação: 0.8.17, branch bloco09-d1-integrado.
Inspeção estática do APK de referência confirmou strings Hermes para api.cartola.globo.com (mercado/status, partidas/, time/id/) e a existência de referência a backend de terceiros. Isso não comprova o fluxo de chamadas nem autorização de uso. Não usar o backend de terceiros, copiar credenciais ou alterar cabeçalhos para contornar bloqueios.

O adaptador existente já usa a mesma origem Globo. O Worker registrou HTTP 520. A causa permanece indeterminada. Este lote não modifica o Worker, D1, cron, flags, backoff, produção ou persistência.

## Teste comparativo

Somente se a leitura automatizada estiver autorizada pelo fornecedor, execute uma única consulta:
```sh
docker build --target runtime -t vn-arena-cartola-diagnostic .
docker run --rm --read-only --cap-drop ALL --security-opt no-new-privileges -e CARTOLA_READ_AUTHORIZED=true vn-arena-cartola-diagnostic node scripts/cartola-probe.js
```
Alternativa Node 22.13+: CARTOLA_READ_AUTHORIZED=true node scripts/cartola-probe.js.
Sem flag, nenhuma consulta e saída 2. Sucesso: saída 0. Falha: saída 1. Somente metadados de mercado e diagnóstico sanitizado. Sem escrita, retry ou consulta a times. O Dockerfile existente inclui scripts/ e o adaptador.

Comparar com Live Logs do Worker sem aumentar frequência de chamadas. 401/403/429: interromper e obter autorização; não tentar outro ambiente para superar restrição. 520 em ambos: investigar origem com fornecedor. 520 apenas no Worker: investigar incompatibilidade de transporte e confirmar permissão antes de avaliar outro ambiente. Sucesso em Node não comprova funcionamento em Railway nem autorização. Não contratar serviço ou implantar proxy neste lote.

## Gate

Testes novos isolados (mocks): 3 aprovados; execução sem autorização confirmada. Suíte completa, Docker real e consulta autorizada em rede permanecem pendentes. Nenhum resultado real de mercado é afirmado por este lote. Qualquer integração posterior deve reutilizar os controles existentes e preservar o caminho manual.
