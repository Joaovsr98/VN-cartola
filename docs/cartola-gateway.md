# VN Arena — gateway independente Cartola

Referência analisada estaticamente, sem execução: cartola-manager_v2.apk, SHA-256 65fc4dee63bb70cb6d39fe6065dffb71068016d9135904e370663378a73720c8. A tabela Hermes contém URLs explícitas Globo /mercado/status, /partidas/ e /time/id/, além do domínio próprio Render e strings de rotas de ligas, times, ranking e usuários. A análise não determina o fluxo de chamadas, código ou configuração do servidor do aplicativo. Não foram consultados endpoints privados nem reutilizadas credenciais.

## Serviço candidato

Node 22 + Docker, sem dependências adicionais. O gateway aceita apenas operações market, team, search, lineup e athletes; utiliza o adaptador existente, com retorno normalizado. Não oferece proxy arbitrário nem login na Globo. O Worker conserva os controles de autenticação, D1, evidência de rodada/temporada, cache, sincronização e backoff. A configuração padrão continua direct. Não há fallback automático do gateway para outra origem.

Build: `docker build --target gateway -t vn-arena-cartola-gateway .`.
Health: GET /health (apenas processo; não prova conectividade externa).
Configure TLS na plataforma de hospedagem, uma única instância e logs sem corpos ou cabeçalhos. Rate limit em memória (30/min, até duas consultas simultâneas); perde estado no reinício, não substitui proteção distribuída. Não publicar antes de revisar autorização, custos, limites e configuração do provedor. A autorização do aplicativo de referência não comprova extensão ao VN Arena.

## Configuração (não incluir segredos no GitHub)

No gateway: CARTOLA_READ_AUTHORIZED=true somente com autorização aplicável, CARTOLA_GATEWAY_TOKEN (64 caracteres hexadecimais aleatórios, exclusivo), PORT e HOST conforme plataforma.
No Worker: CARTOLA_TRANSPORT=gateway, CARTOLA_GATEWAY_ORIGIN (origem HTTPS própria, sem caminho), CARTOLA_GATEWAY_TOKEN como secret idêntico, CARTOLA_READ_AUTHORIZED somente com autorização aplicável. CARTOLA_AUTOSYNC_ENABLED deve permanecer false até homologação real. Nenhuma variável foi ativada por este lote. Para gerar token localmente: `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Não compartilhar token em chat.

Primeiro homologar mercado e um time autorizado, sem gravação; comparar resultado com fonte oficial. Confirmar IDs, rodada, temporada e valores antes de ativar agendamento. Se 401/403/429, interromper consultas e verificar autorização/limites; não trocar transporte para contornar restrições. Gateway preserva pausa de 15 minutos após recusa explícita. HTTP 520 continua sem causa comprovada. Retorno ao modo direct é decisão operacional explícita, não fallback automático.

## Limites deste lote

Sem nova cobrança, deploy, alteração de dados, configuração Cloudflare ou acesso ao servidor do irmão. A rota partidas encontrada no APK não foi integrada, pois não é exigida pelo sincronizador atual. Validação local por fixtures e CI não demonstram conectividade real. Requer homologação do novo head e teste real autorizado em ambiente próprio.
