# Fixes de confiabilidade — fix/live-after-stop

Base: `cb7b29f`, 03/12/2026. Implementação dos itens 2–6 da revisão técnica, sem nova release.

## Mudanças

1. **Instância:** Stop/Setup/status/Doctor/RCON filtram o executável e a porta do dedicado selecionado, não todos os `cs2.exe -dedicated`. CIM sem identidade suficiente bloqueia operações. `lan-host/instance.json` registra PID, executável, pasta e porta sem credenciais. Start/Stop/Setup/alterações de pasta são serializados dentro do app. A interface continua administrando uma instalação por vez, na porta de jogo 27015; isto não é um painel multisservidor nem um lock de instalação entre processos externos.
2. **Partidas:** resultados repetidos não fecham rounds duas vezes; reset limpa JSON incompleto; modos usam propriedades próprias; lifecycle explícito determina encerramento e a inferência de backups legados considera MR12/MR8 e MR3. Modo é salvo com a telemetria. Restauração explícita rebobina checkpoints da sessão; sem telemetria antiga disponível, as estatísticas detalhadas são marcadas incompletas e não recebem números inventados.
3. **Atualização:** pacotes têm SHA-256, timeout e limite de bytes; ZIPs são validados em staging com restrição de caminhos/escopo. Plugins/config/gameinfo têm backup e journal em `lan-host/setup-backups/update-*`; falhas de instalação fazem rollback e operações futuras recuperam journals interrompidos. Configs existentes não são substituídas por templates. `server.cfg` e `InventorySimulator/config.cfg` anteriores ao SteamCMD são preservados mesmo após validate.
4. **Prontidão:** consultas A2S_INFO locais com challenge, fallback RCON e estados offline/starting/loading/ready/warmup/live/over; o painel e a página dos amigos não confundem PID com mapa pronto. Consultas compartilham caches single-flight. O botão “Friends can't join?” reúne verificações e orientação LAN/CGNAT, sem afirmar teste externo realizado.
5. **Evento:** ativar em Settings → Event mode. O host cria/cancela veto e aprova/revoga capitães pelo preview em Friends. Participantes pedem capitania e só agem após aprovação. Dados públicos e estatísticas são atrasados pelo backend (30 s por padrão, configurável 15–300 s); o host usa Live match para controles em tempo real. Resultados de knife desconhecidos aguardam confirmação antes do próximo mapa. Timers da série não mudam mapa depois de Stop/troca de sessão. O endpoint de resultado manual não confunde sucesso `null` com erro.
6. **Autoridade:** painel e ações do host verificam peer local, Host e Origin/Fetch Metadata. A página pública não concede privilégios ao host por um domínio de rebinding. Isto não substitui uma validação completa em navegadores/Windows nem protege contra malware já executando como o usuário local.

## Limites importantes

- O rollback cobre **plugins, CFGs e gameinfo**, não os dezenas de GB de conteúdo de jogo que o SteamCMD altera. Também não é ainda um rollback automático após crash do CS2 causado por uma incompatibilidade que só apareça em execução.
- Os hashes protegem integridade dos pacotes, mas o manifesto GitHub continua mutável e sem assinatura. Não há defesa adicional contra comprometimento do publicador/repositório.
- MetaMod: hash calculado do ZIP distribuído em `mms.alliedmods.net`, com CRC verificado. CSS e Inventory Simulator: digests SHA-256 publicados nos assets GitHub das versões fixadas. Novos pins precisam de hashes correspondentes; não existe fallback para instalar pacote sem hash.
- Retenção agora configurável em Settings: cinco backups reconhecidos e orçamento de 2048 MB por padrão (0 desativa limpeza). Preserva o mais recente; backups em andamento, legados sem identificação e pastas com arquivos adicionais do usuário ficam fora da limpeza. O snapshot novo é recusado se exceder o orçamento; o orçamento não autoriza apagar dados protegidos/legados.
- A2S implementado aqui é prontidão local, **não descoberta broadcast de servidores na LAN** nem teste de portas a partir da internet.
- Modo de evento não implementa brackets, inscrições, roster SteamID, anti-cheat ou isolamento físico entre jogadores/espectadores. Configure delay compatível com o evento; 30 s não significa isolamento total de informação durante rounds longos.
- O aplicativo não ganha autorização da Valve para skins simuladas por estas mudanças.
- O batch manual também recebeu Stop por executável/porta, mas não foi migrado para o mecanismo transacional do app. Seus downloads/CFGs ainda exigem uma migração separada; este trabalho de integridade/rollback se refere ao Setup do aplicativo.

## Validação executada neste ambiente

Ambiente macOS; Node/npm do projeto não foram executados fora do Windows.

- Mesmas 67 verificações isoladas originais contra o fonte desta branch; baseline em `graphify-out/BRANCH_BASELINE_TESTS.json`.
- Mais 44 regressões síncronas: 111 checks de lógica aprovados no JavaScriptCore, transpilando o fonte com TypeScript 5.7 standalone. Não é Vitest nem build TS 7.
- Nove verificações de rotas de evento com mocks, além das observações de autoridade anteriores. Sem transporte HTTP real.
- Quinze testes de recuperação/persistência com arquivos temporários reais através de uma ponte Python restrita, executando os corpos dos testes no JavaScriptCore. Incluem recuperação de settings (inclusive UTF-8 inválido), arquivos preservados, exclusão de stats por identidade e retenção conservadora de backups. Não são as APIs filesystem do Node.
- Sintaxe dos nove scripts de UI; sem renderização/automação de navegador.
- Checagem suplementar TypeScript 5.7 de src/test contra as declarações instaladas; não substitui o compilador TS 7 do projeto.
- `git diff --check`.

Helpers e resultados estão em `graphify-out/`, não fazem parte do produto. O mapa `graph.json` antigo ainda retrata a revisão anterior e não deve ser usado como prova destes fixes.

## Obrigatório antes de release — Windows

```cmd
cd app
npm run build
npx vitest run
```

Foi adicionado `.github/workflows/test-app.yml` para CI Windows em PRs/push das branches relevantes. O resultado da execução remota deve ser conferido antes de release.

Checklist manual:

- Duas instalações/portas: Stop e Setup nunca encerram a outra instância; cliente CS2 permanece aberto.
- Stop, console quit, crash e start repetidos; cliques simultâneos retornam conflito, não disparam jobs duplicados.
- Fonte A2S/RCON durante carga de mapa, firewall bloqueado e senha inválida; Join só habilita quando há mapa pronto.
- Customizar CFG antes de Setup; verificar preservação, falha de pacote, crash durante applying e recuperação no próximo start. Setup completo deve ser autorizado explicitamente pelo usuário.
- MR12, wingman, overtime, restore de round da sessão e restore antigo sem telemetria.
- Event mode com dois celulares: pedido/negação/aprovação/revogação; participante não cria/cancela veto nem muda mapa.
- Verificar delay em `/api/live`, SSE, `/api/stats` e resultados públicos da série; o preview público do host também é atrasado.
- BO3 com knife manual e próximo mapa; cancelar/trocar veto ou parar servidor antes do timer.
- Painel em localhost, hostname, `.local` e IP do próprio PC; acesso administrativo negado de outro dispositivo e de origem externa.
- Instalação/auto-update do Electron, UAC, FACEIT e assinatura/SmartScreen.

## Segunda rodada — seis bugs corrigidos

- Stats usam ID explícito do registro; backups podem persistir `statsId` vinculando seu log. Não se escolhe o último arquivo numa janela de cinco minutos. A migração legada só cria vínculo quando há uma única combinação backup/log com início próximo (15 s); registros ambíguos são mantidos separados. Exclusão respeita o mesmo vínculo.
- Presença usa IDs de conexão do RCON/log, atualiza nomes renomeados e não revive a identidade antiga quando um ID é reutilizado. Bots homônimos não são fundidos.
- Settings inválidos são preservados em cópia `.corrupt-<hash>.json`; recupera `.last-good.json` validado, ou para com erro claro sem escrever defaults. Erros de leitura/permissão não viram instalação nova. O backup preserva os bytes originais; settings públicas usam allowlist de campos.
- Arquivos de match/stats têm validação de schema/tamanho e escrita atômica. Estruturas inválidas são ignoradas sem apagar arquivos nem derrubar a página.
- Cache de demos tem LRU/TTL, máximo de 256 caminhos e apenas uma revisão por caminho. Arquivos ainda não finalizados são relidos.
- Navegação Electron compara origem exata e rejeita userinfo; IPC exige o frame principal da própria janela. Retenção de backups tem contagem/orçamento e proteção de dados não reconhecidos.

Ainda precisam de validação/melhorias antes de oferta comercial: manifesto assinado, assinatura Windows, proteção de RCON em disco/firewall, lock entre processos externos, migração do Setup batch para rollback e testes com CS2/players reais. Migração legada ambígua não inventa identidade nem descarta automaticamente registros.
