# Plano: transformar o repo num app instalável ("LAN Host")

Status: **rascunho para refinar**. Branch: `feature/lan-host-app`.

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

1. **Core em Node:** portar a lógica dos `.bat` para `core/`, com testes. O web-ui atual passa a usar o core. *(Sem mudança visível; tira a fragilidade de batch e PowerShell.)*
2. **Doctor + manifesto:** checagens com auto-fix, botão "Verificar e corrigir", `manifest.json` no repo, senha RCON gerada sozinha.
3. **App Electron:** instalador, wizard de primeiro uso (pasta, espaço em disco, GSLT opcional com link para gerar), bandeja, auto-update. GitHub Action para buildar o instalador a cada tag.
4. **Robô de versões:** rotina agendada (Claude) ou Action que abre PR no `manifest.json`.
5. **Descoberta e "Entrar":** varredura da LAN e `steam://connect`.
6. **Placar ao vivo, presets e ranking.**

## Riscos e limites

- **Não dá para empacotar o servidor CS2** no instalador (licença da Valve, e são 70 GB). O app sempre baixa pelo steamcmd. Por isso o pilar 1 é essencial.
- **Skins via Inventory Simulator** violam as diretrizes de servidor da Valve (por isso `FollowCS2ServerGuidelines=false`). Em LAN (`sv_lan 1`) o risco é baixo; no **modo internet com GSLT**, o token pode ser banido. O app deve avisar e usar skins só em LAN por padrão.
- **Updates do CS2 no dia do patch:** os plugins levam de horas a dias para atualizar. O doctor precisa detectar "CS2 mais novo que o manifesto" e oferecer "rodar sem plugins (sem skins)" para a LAN não parar.
- **FACEIT:** só dá para avisar e oferecer parar o serviço com UAC; não há como contornar.
- **SmartScreen:** sem assinatura de código, o Windows avisa "app desconhecido" no instalador. É aceitável entre amigos; um certificado custa caro.

## Perguntas para refinar

1. Só você hospeda, ou os amigos também vão hospedar? (Isso define se o "modo só entrar" é prioridade.)
2. Jogam também pela internet ou só em LAN? (Isso define o peso do GSLT e do port-forward.)
3. Electron (rápido, reaproveita o código) ou Tauri (leve, mais trabalho)?
4. O placar ao vivo e o ranking entram no MVP ou ficam para depois?
5. Algum amigo usa Linux ou Mac? (O CS2 server tem build Linux; o MVP seria só Windows.)
