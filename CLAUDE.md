# CLAUDE.md

Servidor CS2 de LAN com skins (MetaMod + CounterStrikeSharp + Inventory Simulator) e o app **CS2 LAN Host**
(`app/`, Electron) que substitui os `.bat` (alternativa manual em `scripts/`: `setup-server.bat`, `start-competitive.bat`,
`start-deathmatch-bots.bat`; `web-ui/`, `start_ui.bat` e `legacy/` foram removidos). Plano, decisões e o que já foi feito em cada fase:
`docs/PLAN-lan-host-app.md`. Detalhes do app (comandos, módulos): `app/README.md`.

## Estado (2026-12-02)
- Branch `feature/lan-host-app`, tudo commitado e no `origin`: fases 1, 2, 3 e 5, UI nova (sidebar), aba Matches
  (backups de round + partidas pelo log + demos + filtros + restore + excluir + controles da partida ao vivo),
  página dos amigos (`http://<pc>.local/`, porta 80, Join com IP público no modo internet + placar) e `/config` só no PC do host.
- Também no `origin`: página pública com abas Placar / Stats / Veto (`ui/live/`, `src/core/stats.ts`, `src/core/veto.ts`)
  e a reorganização do repo (scripts em `scripts/`, README novo). PR #1 aberto para `master`.
- Falta (quando o usuário pedir): merge do PR #1 em `master` e tag `app-v1.0.0` (dispara `.github/workflows/release-app.yml`).
- Fase 4 (descoberta A2S) fica para a 1.1.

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
