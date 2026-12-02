# Plano: transformar o repo num app instalável ("LAN Host")

Status: **Fases 1, 2, 3 e 5 implementadas**. Falta a Fase 4 (descoberta na LAN e "Entrar"). Branch: `feature/lan-host-app`.

## O problema hoje

1. **Quebra sozinho com o tempo.** Todo patch do CS2 desatualiza o servidor e quebra os plugins (offsets e assinaturas). Quem fica semanas sem usar precisa lembrar de rodar o setup, e às vezes também atualizar as versões na mão.
2. **Difícil de passar para os amigos.** Hoje é preciso: steamcmd, ~70 GB do servidor em `C:\cs2server`, Node.js, `.bat` como admin, editar o `.env` e saber que o FACEIT bloqueia o servidor.
3. **Conhecimento só na cabeça (ou no README).** FACEIT, `rcon_password` no cfg, `+ip 0.0.0.0`, `gameinfo.gi` resetado: cada armadilha foi descoberta na dor.

## A ideia central: um app que se conserta sozinho

Um único instalador `.exe`. O amigo instala, clica **"Hospedar"** e o app resolve todo o resto. Três pilares:

### Pilar 1: "Doctor" que se cura sozinho (o coração do app)
Antes de cada start (e no boot do app), roda uma lista de checagens. Cada uma sabe se **detectar** e se **corrigir**:

| Checagem | Como detecta | Correção automática |
|---|---|---|
| CS2 server instalado | existe `cs2.exe` | baixa steamcmd e instala o app 730 |
| CS2 server desatualizado | `buildid` do `appmanifest_730.acf` vs build público (`steamcmd +app_info_print 730`) | `app_update 730` |
| Plugins incompatíveis | versões instaladas vs o **manifesto** (pilar 2) | baixa e instala as versões do manifesto |
| `gameinfo.gi` sem MetaMod | regex | re-aplica o patch |
| `rcon_password` em cfg | grep nos cfgs | remove a linha |
| FACEIT rodando | processo e serviço | avisa com botão "Parar FACEIT" (pede UAC) |
| Porta 27015 ocupada / firewall | `Get-NetTCPConnection` e regras de firewall | oferece criar a regra de firewall |
| Disco insuficiente | espaço livre < 80 GB | bloqueia com mensagem clara |
| Senha RCON | não existe | **gera sozinho**; ninguém edita `.env` |

Resultado: quem ficar 3 meses sem usar abre o app, clica Start e ele se atualiza sozinho.

### Pilar 2: manifesto de versões mantido por robô
Hoje as versões ficam fixadas no `.bat`. No app, elas passam para um `manifest.json` publicado neste repo:

```json
{
  "cs2PatchVersion": "1.42.0.1",
  "metamod": "2.0.0-git1494",
  "counterstrikesharp": "1.0.381",
  "inventorySimulator": "3.8.3",
  "verifiedAt": "2026-12-01"
}
```

- O app baixa o manifesto do GitHub (raw) a cada abertura. **Ninguém precisa atualizar o app** para receber versões novas de plugin.
- Uma **rotina agendada do Claude** (skill `/schedule`, usando a lógica da skill `update-cs2` que já existe) ou uma GitHub Action diária confere as releases novas e o patch do CS2 e **abre um PR** atualizando o manifesto. Você só aprova o merge.
- Fallback: se o manifesto estiver atrás do CS2, o app tenta "latest" das três releases e marca como "não verificado".

### Pilar 3: entrar no jogo sem digitar nada
- **Descoberta na LAN:** o app de cada amigo varre a rede com A2S_INFO (UDP 27015, protocolo que todo servidor Source responde) e/ou mDNS. Aparece um cartão: *"Servidor do nitron, de_mirage, 6/10, [ENTRAR]"*.
- O botão abre `steam://connect/nitron.local:27015`. O CS2 abre e já entra no servidor.
- O mesmo app serve para **hospedar** e para **entrar**: quem não vai hospedar não baixa os 70 GB.

## Ideias "uau" (fase posterior)

- **Placar ao vivo da LAN:** o CS2 suporta `logaddress_add_http "http://127.0.0.1:3000/log"` e manda kills, rounds e bomb plants por HTTP. O app monta um **dashboard ao vivo** (placar, K/D, MVP, kill feed) que qualquer um abre no celular ou na TV em `http://nitron.local:3000/live`.
- **Presets de partida em 1 clique:** 5v5 competitivo, 2v2 wingman, retake, DM com bots, 1v1 arena, aquecimento de nade (o `nades.cfg` já existe).
- **Ranking da LAN:** guarda os stats de cada noite (SQLite) e mostra o histórico: "quem carregou a LAN de dezembro".
- **Demos:** lista as demos gravadas (`tv_autorecord` já está ligado) com botão para baixar ou abrir.
- **Ícone na bandeja:** servidor rodando em segundo plano, notificação quando alguém entra.

## Arquitetura proposta

```
lan-host-app/
  core/           # Lógica pura em Node/TS, testável (substitui os .bat)
    steamcmd.ts   #   instalar/atualizar CS2
    plugins.ts    #   baixar/instalar a partir do manifesto
    doctor/       #   uma checagem por arquivo: detect() + fix()
    launcher.ts   #   monta os args (-usercon +ip 0.0.0.0 ...) e controla o processo
    rcon.ts       #   rcon-client com fallback de host
    discovery.ts  #   A2S/mDNS na LAN
    logs.ts       #   receptor do logaddress_add_http para o placar ao vivo
  ui/             # Reaproveita o web-ui atual (HTML/JS) e evolui depois
  electron/       # Shell desktop: janela, bandeja, auto-update
manifest.json     # Versões verificadas (atualizadas por robô via PR)
```

**Stack recomendada: Electron + electron-builder.**
- O backend atual já é Node (`server.js`, `rcon-client`), então quase tudo é reaproveitado.
- O electron-builder gera um instalador NSIS e o **auto-update do próprio app** via GitHub Releases (`electron-updater`).
- Alternativa: Tauri, com instalador de ~10 MB contra ~100 MB do Electron, mas exige reescrever o backend em Rust ou rodar o Node como sidecar. Não compensa agora.

Os `.bat` continuam funcionando durante a transição e são removidos no fim.

## Fases

**MVP (v1.0) = fases 1 a 5.**

1. ✅ **Core em Node/TS:** portar a lógica dos `.bat` para `core/`, com testes. *(Sem mudança visível; tira a fragilidade de batch e PowerShell.)*
2. ✅ **Doctor + manifesto:** checagens com auto-fix, botão "Verificar e corrigir", `manifest.json` no repo, senha RCON gerada sozinha, **flag de skins**.
3. ✅ **App Electron:** instalador NSIS, wizard de primeiro uso (pasta, espaço em disco, **token GSLT do próprio host** em `safeStorage`, modo LAN/internet), bandeja, auto-update. GitHub Action para buildar o instalador a cada tag.
4. **Descoberta e "Entrar":** varredura da LAN e `steam://connect`. No modo internet, mostra o IP público e um "copiar comando de connect".
5. ✅ **Placar ao vivo:** receptor de `logaddress_add_http`, página `/live` (placar, kill feed, K/D, MVP) acessível pela rede.
6. **Pós-MVP:** robô de versões (rotina agendada abrindo PR no manifesto), ranking histórico (SQLite), presets de partida, demos, UPnP.

## Riscos e limites

- **Não dá para empacotar o servidor CS2** no instalador (licença da Valve, e são 70 GB). O app sempre baixa pelo steamcmd. Por isso o pilar 1 é essencial.
- **Skins via Inventory Simulator** violam as diretrizes de servidor da Valve (por isso `FollowCS2ServerGuidelines=false`). Em LAN (`sv_lan 1`) o risco é baixo; no **modo internet com GSLT**, o token pode ser banido. O app deve avisar e usar skins só em LAN por padrão.
- **Updates do CS2 no dia do patch:** os plugins levam de horas a dias para atualizar. O doctor precisa detectar "CS2 mais novo que o manifesto" e oferecer "rodar sem plugins (sem skins)" para a LAN não parar.
- **FACEIT:** só dá para avisar e oferecer parar o serviço com UAC; não há como contornar.
- **SmartScreen:** sem assinatura de código, o Windows avisa "app desconhecido" no instalador. É aceitável entre amigos; um certificado custa caro.

## Decisões (2026-12-01)

1. **Qualquer amigo pode hospedar, sempre no próprio PC.** O fluxo "Hospedar" precisa ser à prova de leigo: wizard de primeiro uso, instalação completa do servidor (~70 GB) e doctor. O modo "só entrar" continua leve para quem não hospeda.
2. **LAN e internet.**
   - **Flag de skins** por servidor (`Skins: ligado/desligado`), configurável na UI. Desligado = Inventory Simulator não é carregado (a pasta do plugin vira `.disabled`) e `FollowCS2ServerGuidelines` volta a `true`. Ligar skins em modo internet mostra um aviso sobre o risco ao token.
   - **Cada host usa o próprio token GSLT.** O wizard pede o token (com link para `steamcommunity.com/dev/managegameservers`) e salva só na máquina dele, criptografado com `safeStorage` do Electron. Nada de `.env` compartilhado.
   - Modo internet: o doctor checa a regra de firewall (TCP+UDP 27015) e mostra o IP público com um teste de porta aberta. Port-forward no roteador continua manual (UPnP fica como ideia futura).
3. **Electron** (detalhes na seção "Por que Electron").
4. **Placar ao vivo entra no MVP.** O ranking histórico (SQLite) fica logo depois.
5. **Só Windows.** Sem builds Linux/Mac; pode usar PowerShell e APIs do Windows sem abstração.

## Por que Electron

| | Electron | Tauri |
|---|---|---|
| Backend | Node.js: reaproveita `server.js`, `rcon-client` e tudo do npm | Rust (ou Node como "sidecar", que é um processo extra para gerenciar) |
| Interface | Chromium embutido, igual em todo PC | WebView2 do Windows (já vem no Win10/11) |
| Instalador / RAM | ~100 MB / ~150-250 MB | ~10 MB / ~50 MB |
| Auto-update | `electron-updater` + GitHub Releases, maduro | plugin updater, bom, mas exige chaves de assinatura próprias |
| Curva | JS/TS do começo ao fim | precisa de Rust para qualquer coisa nativa |

**Escolha: Electron.** Quem hospeda já baixa 70 GB de CS2, então 100 MB de app não pesam. O que importa é chegar rápido num app confiável, e com Electron cada linha de backend que já existe e funciona (RCON, start/stop, demos) é reaproveitada. O Tauri só compensaria se o tamanho do app fosse crítico, e aqui não é.

## Próximo passo

Fase 4: descoberta na LAN (A2S) + botão "Entrar" (`steam://connect`) e, no modo internet, IP público com "copiar connect".

### Como ficou a Fase 2 (`app/src/core/doctor.ts`)
- Cada checagem retorna `ok | warn | error | skip` e, quando dá, uma correção de um destes tipos:
  `auto` (arquivo, aplicada no "Check & Fix" e antes de todo Start), `setup` / `setup-cs2` (roda o Setup),
  `elevated` (UAC, só com clique: parar FACEIT, regra de firewall) e `setting` (liga/desliga plugins ou skins).
- Versão do CS2: API `ISteamApps/UpToDateCheck` com o `ServerVersion` do `steam.inf` (offline = `skip`).
- Firewall: API COM `HNetCfg.FwPolicy2` (0,4 s; o `Get-NetFirewallApplicationFilter` leva 40 s).
- **Start = doctor:** aplica as correções `auto`, recusa se houver bloqueio (FACEIT, porta ocupada) e, se o CS2 ou os plugins estiverem desatualizados, roda o Setup e sobe o servidor no fim.
- **Dia de patch:** se o CS2 instalado for mais novo que o `cs2PatchVersion` do manifesto, oferece "Run without plugins" (`pluginsEnabled=false` tira o MetaMod do `gameinfo.gi`; o servidor sobe vanilla).

### Como ficou a Fase 5 (placar ao vivo)
- O launch passa `+log on +mp_logdetail 3 +logaddress_add_http "http://127.0.0.1:3001/log/<token>"`. O token fica nas settings (`liveToken`) e o endpoint só aceita POST vindo de loopback.
- `src/core/live/parser.ts` lê o log; `match.ts` monta o placar (K/D/A, ADR com dano limitado à vida restante, HS%, dinheiro, vivo/morto, kill feed, rounds, bomba). Frags do warmup são zerados no `Match_Start`.
- Servidor separado em `0.0.0.0:3001`, só leitura (sem RCON, sem settings, sem SteamID). Página `/live` com SSE e fallback de polling. Aba **Live** no app com os links (`nitron.local` e IP da LAN), QR code e preview.
- Doctor: checa a regra de firewall para a porta 3001 (redes privadas) e oferece criar com UAC.
- Visto no servidor real: o formato das linhas bate e a linha `"Bot<6><BOT>" switched from team` vem **sem** o campo de time (o parser aceita). Sem humanos no servidor o CS2 não avança o jogo, então kills reais só dá para ver com alguém jogando.

### Como ficou a Fase 3 (app instalável)
- **Wizard de primeiro uso** (`ui/wizard.js`): pasta do servidor com espaço livre e instalação detectada (seletor nativo de pasta pelo preload), nome, LAN/internet, skins (desliga sugerido no modo internet), token GSLT com passo a passo, e "INSTALL NOW" que dispara o Setup. Quem já usava (settings existente) não vê o wizard; dá para reabrir em Settings.
- **Bandeja:** fechar a janela esconde na bandeja (placar e painel continuam no ar). Menu: abrir painel, abrir placar, start/stop do servidor, checar updates, sair.
- **Instalador NSIS** (`npm run dist`): instala por usuário (sem admin), atalhos na área de trabalho e no menu Iniciar. Testado: instalar em silêncio, abrir, API/doctor/placar ok, desinstalar limpo.
- **Auto-update:** `electron-updater` lendo os Releases públicos do GitHub; checa ao abrir e a cada 4 h, baixa sozinho e pergunta se reinicia (reiniciar o app não derruba o servidor CS2).
- **Release:** `.github/workflows/release-app.yml`. Suba a `version` em `app/package.json`, commit, `git tag app-vX.Y.Z && git push origin app-vX.Y.Z`. A Action roda os testes, gera o instalador e publica o Release.
- Sem assinatura de código: o Windows SmartScreen mostra "app desconhecido" (Mais informações → Executar assim mesmo).

### Depois da Fase 3 (2026-12-02, sem commit até o usuário aprovar)
- **UI nova:** sidebar (Server, Controls, Friends, Matches | Health, Setup, Settings), topbar com chip de saúde, scroll só no conteúdo, scrollbar do tema.
- **Matches** (`src/core/matches.ts`, `ui/matches.js`): a cada 20 s e antes de todo Start o app copia os `backup_roundNN.txt` para `<serverDir>/lan-host/matches/<id>/` com `match.json`. Round 0, outro mapa ou 60 min de intervalo abre partida nova; rounds rejogados após restore ficam na mesma. Demos pareadas por mapa e horário. **Restore** copia para `game/csgo/lanhost_restore.txt` e roda `mp_backup_restore_load_file` (servidor precisa estar no mesmo mapa). Filtros: jogador, mapa, período, só com demo, mostrar demos de teste.
- **Demo de teste:** duração lida do bloco DEM_FileInfo (offset no header); < 3 min, ou < 5 MB sem duração, = teste (escondida). Sem DEM_FileInfo = "CUT" (gravação não fechou).
- **Página dos amigos:** `http://<pc>.local/` (porta 80, fallback 3001) junta "Join" (`steam://connect/<ip>:27015`, IP pelo qual o amigo chegou, + `connect` copiável) e o placar ao vivo. `/live` redireciona para `/`. Doctor checa a regra de firewall da porta.
- **Pegadinha:** rounds jogados em warmup não geram backup, então não viram partida.
