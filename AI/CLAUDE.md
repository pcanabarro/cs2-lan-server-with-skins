# CLAUDE.md

Servidor CS2 de LAN com skins (MetaMod + CounterStrikeSharp + PixelSkins) e o app **PixelLan Host**
(`app/`, Electron) que substitui os `.bat` (alternativa manual em `scripts/`: `setup-server.bat`, `start-competitive.bat`,
`start-deathmatch-bots.bat`; `web-ui/`, `start_ui.bat` e `legacy/` foram removidos). Plano, decisões e o que já foi feito em cada fase:
`AI/PLAN-lan-host-app.md`. Detalhes do app (comandos, módulos): `app/README.md`.
Contexto e instruções para IA ficam em `AI/` (este arquivo, plano, checklist de QA); o `CLAUDE.md` da raiz só importa
este. A skill `update-cs2` fica em `.claude/skills/` (é onde o Claude Code procura skills).

## Estado (2026-12-18)
- App 1.2.1 (Release `v1.2.1`); 1.1.0 foi o merge de `fix/live-after-stop` em `master`. Tags de release: `v<version>` (o electron-builder publica nelas).
- 1.1.0 trouxe: painel reorganizado (Home, Live match só com servidor ligado, Public page com Share, Veto, Matches,
  Health & updates, Settings); veto só no app (a página pública só assiste); séries com resultado automático, próximo
  mapa automático e Home pré-selecionando o próximo mapa; round faca com escolha só no app; nomes dos times no placar;
  `mp_maxrounds` lido do servidor; vida/dinheiro ocultos por padrão na página pública (`mp_logmoney 1`).
- 1.1.1: interface em pt-BR (inglês é o padrão; `ui/live/i18n.js`), otimizações (stats e ligação backup/log sem
  algoritmo quadrático, SSE com um frame compartilhado, animações só com transform/opacity) e correções de layout
  (placar no celular, botão Join, botões em PT). Textos do produto, README e release notes sempre em inglês.
- 1.1.2: Linux nativo + CLI `cs2lan`, painel em `/config`; correção do OT: o Setup troca o `server.cfg` só de comentários
  que vem com o CS2 pelo nosso, e `core/matchRules.ts` leva as regras da partida (rounds, OT, freezetime...) para o
  próximo mapa (changelevel zera os cvars). `server.cfg` não define `hostname` (roda de novo a cada mapa).
  Presets do painel em `cfg/lan.cfg`, `nades.cfg`, `warmup.cfg`; cfgs que faltam são copiados a cada Start do servidor.
- 1.1.3: senha do servidor (só modo internet), barra de ações por fase em Live match (`renderActions`), mapa Cache.
- 1.2.0: projeto renomeado para **PixelLan** (grafia exata): "PixelLan Host" no painel, "PixelLan Server" na página
  pública. Logo: alvo (crosshair) laranja `#ff803b` (`docs/images/logo.svg`, `app/scripts/make-icon.mjs`). Ids internos
  continuam com o nome antigo para o update não perder nada: `appId`, `executableName`, pasta de dados `CS2 LAN Host`,
  regras de firewall, pacote `cs2-lan-host`, serviço systemd, repositório. UI retrô 16-bit (DM Mono), switches em Controls,
  aviso de versões novas dos plugins (`core/pluginReleases.ts`, só informa), rating ao vivo `lanRating` (estimativa inspirada no HLTV 3.0; Stats mostra 1.0 e 3.0; o 3.0 só em partidas com `lanTotals` gravado), `/config` em outro PC.
- 1.2.1: BO7 no veto (7 mapas = 6 picks + decider; primeiro a 4), textos de leitura maiores no painel com o peso Medium da DM Mono.
  Site (`docs/`) com cenas guiadas pelo scroll: `site.css` + `site.js` sem dependências, imagens em `docs/media/`. As páginas
  EN e pt-BR têm o mesmo markup: mudou uma, mude a outra. Merge em `master` publica o site.
- 1.2.2, parte 1, `feat/live-radar`: radar ao vivo na página pública, oculto por padrão
  (`publicShowRadar`, switch "Show live radar" em Public page). Plugin próprio `plugin/PixelLanRadar` (C#, CSSharp, .NET 10)
  manda posição/lado/yaw/C4 a 4 Hz para `POST /radar/<liveToken>` (loopback); o app copia o plugin a cada Start
  (`core/radarPlugin.ts`, arquivo `VERSION`) e escreve `configs/plugins/PixelLanRadar/PixelLanRadar.json`.
  Imagens/calibração extraídas do `pak01_dir.vpk` do servidor com Source2Viewer-CLI (`core/radarAssets.ts`) para
  `lan-host/radar/`; sem imagem vira grade. CI faz `dotnet publish` (extraResources `plugins/PixelLanRadar`).
  Plugin 1.1.1 também manda granadas (`fx`: voo, smoke, chamas, explosões) e cegueira; a página tem tamanho (−/+) e Recolher.
  Clone de dev: sem `plugin/PixelLanRadar/bin/publish` (`dotnet publish -c Release -o bin/publish`, SDK .NET 10) o app não
  instala o plugin e o radar fica vazio (só avisa no log). Mudou o plugin: suba `Version` no csproj e `ModuleVersion`.
  Copiar a DLL com o servidor ligado já recarrega o plugin sozinho; `css_plugins load` em seguida carrega em dobro.
  Armadilhas do CS2/CSSharp: linhas `money change` do log trazem o ID de conexão +1 (nunca usar como identidade);
  arrays de `Vector` (`CInferno.FirePositions`) lançam exceção, ler como `float` com `Schema.GetFixedArray<float>`.
- 1.2.2, parte 2, `feat/pixelskins`: **PixelSkins** substitui o Inventory Simulator.
  Site (Docker) e plugin ficam no repositório próprio `pcanabarro/pixelskins` (`site/` e `plugin/`), aqui como submódulo em `pixelskins/`.
  Mudou algo neles: commit e push lá, depois avance o submódulo aqui. Clone: `--recurse-submodules` (ou `git submodule update --init`).
  Plugin: Inventory Simulator 3.8.4 modificado, cvars ainda `invsim_*`, embutido no app a partir de `pixelskins/plugin/bin/publish`:
  `core/skinsPlugin.ts` copia no Setup e a cada Start e move o InventorySimulator para `plugins/disabled`. Cfg: `cfg/PixelSkins/`.
  Site no ar: `https://skin.pcanabarro.com` (Vercel + Postgres da Neon; antes `skin.canabarro.me`, no servidor Linux). O `Setup` não altera um `config.cfg` que já existe no servidor.
  Assinaturas novas pós-update do CS2 agora exigem release do app. `manifest.json` mantém `inventorySimulator` para apps até 1.2.x.
- 1.3.0: Rating 3.0 no Stats; veto "Selected"/"In order"; reiniciar o app no meio da partida retoma a mesma partida
  pelo arquivo de stats (`MatchState.offerResume`, confirmado no próximo resultado de round; os abates do round do reinício
  anteriores a ele se perdem); no overtime os times só trocam no meio de cada OT (`sideAtRound`, conferido no CS2 real); sem senha padrão de admin (`nitron`
  vira vazia = desligado, mínimo 8 caracteres); limite de 256 streams do placar, 24 por IP.
- 1.3.1 (branch `release/1.3.1`; publicada só quando existir a tag `v1.3.1`): partidas privadas por padrão, switch "Public" em Matches
  (`lan-host/public-matches.json`); só as públicas aparecem na página pública (aba Matches com demo, e Stats). `tv.html`: placar ES5
  para TVs antigas (manter ES5; ícones copiados de `kill-icons.js`). `syncAlive`: o radar corrige quem está vivo.
- Release: o workflow cria a release como rascunho com título e `release-notes/X.Y.Z.md` (falta o arquivo, falha), os builds
  só enviam os arquivos e o último job publica. Não criar a release à mão antes. Se o electron-builder criar a release,
  ele pode criar duas e dividir os arquivos (aconteceu no 1.2.2).
- Fase 4 (descoberta A2S) segue pendente.
- Branch `feat/linux` (2026-12-07): app roda no Linux nativo (servidor CS2 Linux, AppImage/.deb via `npm run dist:linux`,
  modo headless `npm run serve` + `scripts/linux/cs2-lan-host.service`). Detalhes em `app/README.md` (seção Linux).
  `manifest.json` ganhou `sha256Linux`. Clone de teste Linux: `/home/server/server/cs/cs2-lan-server-with-skins`
  (lá npm roda no próprio Linux; a regra "npm só pelo Windows" vale para o clone do Windows).
  CLI `cs2lan` (`app/src/cli/`, wrapper `scripts/linux/cs2lan`): cliente da API do painel (127.0.0.1:3000) + controle
  do app via systemd user service (`cs2lan install`). Feito para controlar por SSH. Detalhes em `app/README.md`.
- Mesmo branch: painel também na porta 80 em `/config` (engrenagem na página pública; outros PCs digitam a senha
  `adminPassword`, vazia por padrão = desligado), botão Skins (`https://skin.pcanabarro.com`), `connect lan` quando a página foi aberta
  pelo nome. Nome `lan`/`lan.local` + porta 80 sem root no Linux: `sudo bash scripts/linux/setup-lan-name.sh`.
- Próximas versões: subir `version` em `app/package.json` (e o lock), merge em `master`, tag `vX.Y.Z`.
- Prints do README: dados de exemplo (servidor de prévia + Edge headless via CDP), nunca dados reais.

## Regras de trabalho
- Fale com o usuário em português.
- **Não commitar/pushar/mergear/taguear sem o usuário pedir.** Ele testa primeiro.
- **npm/node só pelo Windows:** `cmd.exe /c "cd /d C:\Users\pedro\repos\lan-cs-plugin\app && npm run build && npx vitest run"`.
  Rodar npm pelo WSL quebra os binários win32 (electron, esbuild).
- **Nunca matar todos os `node.exe`/`cs2.exe`.** Pare só o processo certo (ex.: pela porta com `Get-NetTCPConnection`).
- **Nunca imprimir segredos** (`.env`: `RCON_PASSWORD`, `STEAM_ACCOUNT_TOKEN`; `settings.json`). Leia o valor dentro do script, sem ecoar.
- Pergunte antes de rodar o Setup completo (para o servidor e baixa GBs).

## Fatos do ambiente
- Servidor em `C:\cs2server` (WSL: `/mnt/c/cs2server`). Demos novas vão para `game/csgo/replays/` (antigas na raiz de `game/csgo`).
- Backups de round: `game/csgo/backup_roundNN.txt`, sobrescritos a cada partida; o app arquiva em `C:\cs2server\lan-host\matches\<id>\`.
  **O CS2 só grava backups com `-allow_round_backup_files` na linha de comando** (o launcher passa) e
  **não grava durante o warmup** (`server.cfg` faz `mp_warmup_start`): sem `mp_warmup_end`, nada vira partida.
- Settings do app: `%APPDATA%\CS2 LAN Host\settings.json`. Painel em `127.0.0.1:3000`, página dos amigos na 80 (fallback 3001).
- Estado do placar ao vivo: `curl.exe -s http://127.0.0.1/api/live` (tem `phase`: idle/warmup/live/over).
- Testar páginas com SSE em Edge headless: use `--remote-debugging-port` + script CDP; `--dump-dom`/`--virtual-time-budget` travam.
