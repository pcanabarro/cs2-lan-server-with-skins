---
name: update-cs2
description: Atualiza este repo (servidor CS2 LAN com skins) para a versão mais recente do CS2 — descobre as últimas versões de MetaMod, CounterStrikeSharp e Inventory Simulator, atualiza os pins em scripts/setup-server.bat e no manifest.json, roda o setup (steamcmd + plugins) e valida servidor/plugins/RCON. Use quando o usuário pedir para "atualizar o cs2", "atualizar plugins", "saiu update do CS2", "servidor parou de funcionar depois do update" ou similar.
---

# Atualizar o servidor CS2 LAN para a versão mais recente

Contexto do repo:
- Windows host, servidor dedicado em `C:\cs2server` (no WSL: `/mnt/c/cs2server`). steamcmd em `C:\cs2server\tools\steamcmd`.
- `scripts/setup-server.bat` para o servidor, roda `steamcmd app_update 730 validate`, instala os plugins, re-aplica o patch do `gameinfo.gi` e copia `cfg/` para o servidor.
- As versões dos plugins ficam **só** em 3 variáveis no topo de `scripts/setup-server.bat`:
  `METAMOD_VERSION`, `COUNTERSTRIKESHARP_VERSION`, `INVENTORYSIM_VERSION` (+ comentário `Verified on <data>`).

Se estiver rodando no WSL, comandos Windows vão via `cmd.exe /c ...` / `powershell.exe -NoProfile -Command ...` (filtre `| tr -d '\r'`).

## 1. Estado atual

```bash
grep -E '^set "(METAMOD|COUNTERSTRIKESHARP|INVENTORYSIM)_VERSION=' scripts/setup-server.bat
grep -E 'PatchVersion|VersionDate' /mnt/c/cs2server/game/csgo/steam.inf
```

## 2. Descobrir as últimas versões

```bash
for r in alliedmodders/metamod-source roflmuffin/CounterStrikeSharp ianlucas/cs2-css-inventory-simulator; do
  echo "== $r"
  curl -s "https://api.github.com/repos/$r/releases?per_page=6" | python3 -c "
import json,sys
for x in json.load(sys.stdin): print(x['tag_name'], x['published_at'][:10], [a['name'] for a in x['assets'] if 'windows' in a['name'].lower() or a['name'].endswith('.zip')][:2])"
done
```

Regras de escolha:
- **MetaMod**: a última tag `2.0.0.NNNN` (ignore a linha `1.12.x`, que é do CS:GO). `METAMOD_VERSION=2.0.0-gitNNNN`.
- **CounterStrikeSharp**: a última `v1.0.NNN`. `COUNTERSTRIKESHARP_VERSION=1.0.NNN` (sem o `v`). As release notes costumam citar "Game Update 1.4x.y.z"; compare com o `PatchVersion` do CS2.
- **PixelSkins** (submódulo `pixelskins/`, plugin em `pixelskins/plugin`, repositório `pcanabarro/pixelskins`): é nosso, não é baixado. Compare a versão base citada no `README.md` dele com a última tag do `cs2-css-inventory-simulator`. Se houver versão nova (assinaturas em `gamedata/` ou correções em `source/`), traga o diff entre as duas tags para cá mantendo os trechos marcados `PixelSkins`, suba `Version` no `.csproj` e `ModuleVersion`, atualize o README dele, dê push lá e avance o submódulo aqui. **Chega aos amigos só com uma release do app**, não pelo `manifest.json`.
- Leia as release notes intermediárias atrás de breaking changes (`body` das releases).

## 3. Validar as URLs antes de editar

Todas têm que responder `200`:
```bash
MM=2.0.0-gitNNNN; CSS=1.0.NNN
for u in \
  "https://mms.alliedmods.net/mmsdrop/2.0/mmsource-$MM-windows.zip" \
  "https://github.com/roflmuffin/CounterStrikeSharp/releases/download/v$CSS/counterstrikesharp-with-runtime-windows-$CSS.zip" \
  "https://mms.alliedmods.net/mmsdrop/2.0/mmsource-$MM-linux.tar.gz" \
  "https://github.com/roflmuffin/CounterStrikeSharp/releases/download/v$CSS/counterstrikesharp-with-runtime-linux-$CSS.zip"; do
  echo "$(curl -sIL -o /dev/null -w '%{http_code}' "$u") $u"; done
```
As duas últimas são os pacotes Linux (o app também roda no Linux).
Se o build do MetaMod ainda não estiver no `mmsdrop`, use o build anterior que responda 200.

## 4. Atualizar os pins

Edite **somente** as 2 variáveis (MetaMod e CounterStrikeSharp) e a linha `REM Verified on YYYY-MM-DD ...` em `scripts/setup-server.bat`. O arquivo é CRLF: use a ferramenta Edit e não reescreva o arquivo inteiro.

Atualize também o `manifest.json` na raiz com as mesmas versões, mais `cs2PatchVersion` (do `steam.inf`) e `verifiedAt`. É de lá que o app (`app/`) lê as versões: os amigos recebem a versão nova direto do GitHub quando ela chega no `master`. Os hashes também: `sha256` (pacotes Windows) **e** `sha256Linux` (MetaMod `-linux.tar.gz`, CSS `-linux-` zip). Deixe `inventorySimulator` e o hash dele como estão: só os apps até a 1.2.x usam. Baixe cada pacote e use `sha256sum`. As duas fontes **precisam** bater; rode `cd app && npx vitest run` para validar o formato.

Confira se as cvars do plugin mudaram:
```bash
curl -s https://raw.githubusercontent.com/ianlucas/cs2-css-inventory-simulator/main/Readme.txt | grep -E '^invsim_'
grep -E '^invsim_' cfg/PixelSkins/config.cfg
```
Remova de `cfg/PixelSkins/config.cfg` as cvars que deixaram de existir. Cvars novas são opcionais.

## 5. Rodar o setup

**Peça confirmação ao usuário antes**: o setup derruba o servidor que estiver rodando e baixa vários GB.

```bash
# --inner pula o wrapper interativo (pause). 2º arg: 0 = atualiza CS2, 1 = só plugins
cmd.exe /c 'cd /d C:\Users\pedro\repos\lan-cs-plugin && scripts\setup-server.bat --inner 0' 2>&1 | tr -d '\r' | tail -30
```
Pode levar de 10 a 30 min (o validate verifica uns 70 GB). Rode em background. Sucesso = `Success! App '730' fully installed.` + `[9/9] Repair complete.`

## 6. Validar

1. Versão do CS2: `grep PatchVersion /mnt/c/cs2server/game/csgo/steam.inf`
2. FACEIT **não pode** estar rodando, senão o cs2.exe dá "Acesso negado":
   `powershell.exe -NoProfile -Command "Get-Process FACEIT -ErrorAction SilentlyContinue; (Get-Service FACEITService -ErrorAction SilentlyContinue).Status"`
   Se estiver rodando, peça ao usuário para fechar o FACEIT e rodar `sc stop FACEITService` como admin.
3. Suba o servidor com o `.bat`. **Não** passe a saída por pipe: o `cs2.exe` herda o pipe e o comando trava.
   ```bash
   cmd.exe /c 'cd /d C:\Users\pedro\repos\lan-cs-plugin && scripts\start-competitive.bat de_mirage 1' > /dev/null 2>&1 &
   ```
   Espere a porta: `Get-NetTCPConnection -LocalPort 27015 -State Listen` deve mostrar `0.0.0.0`.
4. Plugins: o log mais recente em `/mnt/c/cs2server/game/csgo/addons/counterstrikesharp/logs/` deve ter `Finished loading plugin PixelSkins` e nenhum erro de gamedata/signature.
5. RCON, com o Node do Windows (é lá que está o `rcon-client`). Escreva um script temporário em `app/`, rode e apague:
   ```js
   const fs=require('fs'); const { Rcon } = require('rcon-client');
   const pw=fs.readFileSync('../.env','utf8').match(/^RCON_PASSWORD=(.*)$/m)[1].trim();
   (async()=>{ const r=await Rcon.connect({host:'127.0.0.1',port:27015,password:pw,timeout:3000});
     console.log(await r.send('mp_warmuptime')); r.end(); })().catch(e=>console.log('ERR',e.message));
   ```
   `cmd.exe /c "cd /d C:\\Users\\pedro\\repos\\lan-cs-plugin\\app && node rcontest.tmp.cjs"`
6. Peça ao usuário para entrar no servidor (`connect nitron.local:27015`) e testar `!ws`.

Nunca imprima o conteúdo do `.env` nem o `sv_setsteamaccount` da linha de comando do processo. Mascare esses valores.

## 7. Commit

Quando o usuário confirmar que funcionou: atualize as versões citadas no README, se houver, e faça commit (`Update CS2 plugins: MetaMod gitNNNN, CSS 1.0.NNN, InvSim X.Y.Z`). Push só se o usuário pedir.

## Armadilhas já resolvidas (não reintroduza)

- **`gameinfo.gi` é resetado** a cada update/validate do CS2. O passo 6 do setup re-insere `Game csgo/addons/metamod`. No replace do PowerShell o `$1` precisa ser `` `$1 `` (com crase); sem isso ele vira variável vazia e apaga a linha `Game_LowViolence`.
- **`wmic` não existe** mais no Windows do usuário. Use `Get-CimInstance Win32_Process`.
- **`rcon_password` não pode ficar em `cfg/server.cfg`**: o arquivo roda depois dos argumentos de launch e sobrescreve a senha do `.env`. Nos `.bat`, o `+rcon_password` fica depois dos `+exec`.
- **`-usercon +ip 0.0.0.0`** nos `.bat`. Sem isso o RCON escuta só no IP do adaptador do WSL (`172.18.208.1`) e o `127.0.0.1` é recusado.
- **FACEIT** bloqueia o servidor dedicado ("Acesso negado"). Os `.bat` e a Web UI já detectam.
- Plugins legados (MatchZy, WeaponPaints, etc.) ficam desabilitados (`.disabled`). Não reative.
