'use strict';
// Interface language: English is the source and the default; Brazilian Portuguese is a translation layer.
// Texts are written in English in the HTML/JS; this file translates them as they reach the page (a
// MutationObserver), so the code keeps one language. Keys are the exact English text (whitespace collapsed);
// PATTERNS cover texts with variable parts ("{team} bans a map"). User content (player and team names,
// commands, logs) is skipped. Loaded by the friends' page and by the control panel (served as live/i18n.js).
(function () {
    const STORE = 'lanhost-lang';

    const EXACT = {
        // ---------- navigation / shell ----------
        'Home': 'Início', 'Live match': 'Partida ao vivo', 'Server on': 'Servidor ligado', 'Public page': 'Página pública',
        'Map veto': 'Veto de mapas', 'Veto': 'Veto', 'Matches': 'Partidas', 'Health & updates': 'Saúde e atualizações',
        'Settings': 'Configurações', 'Open Health & updates': 'Abrir Saúde e atualizações', 'Checking...': 'Verificando...',
        'OFFLINE': 'OFFLINE', 'STARTING': 'INICIANDO', 'UPDATING': 'ATUALIZANDO', 'DISCONNECTED': 'DESCONECTADO', 'LIVE': 'AO VIVO',
        'READY': 'PRONTO', 'WARMUP': 'AQUECIMENTO', 'LOADING': 'CARREGANDO', 'OVER': 'ENCERRADA',
        'CS2 server not installed.': 'Servidor CS2 não instalado.', 'Open': 'Abra', 'and click': 'e clique em',
        '(downloads ~70 GB).': '(baixa ~70 GB).', 'All good': 'Tudo certo',

        // ---------- home ----------
        'Server offline': 'Servidor desligado', 'Start a match': 'Comece uma partida',
        'Pick the map, the mode and who plays. Friends join from the public page.': 'Escolha o mapa, o modo e quem joga. Os amigos entram pela página pública.',
        'Map': 'Mapa', 'Dust 2': 'Dust 2', 'Game mode': 'Modo de jogo', 'Competitive 5v5': 'Competitivo 5v5', 'Wingman 2v2': 'Wingman 2v2',
        'Casual': 'Casual', 'Deathmatch + Bots': 'Deathmatch + Bots', 'Network': 'Rede', 'LAN only': 'Só LAN', 'Internet': 'Internet',
        'START SERVER': 'LIGAR SERVIDOR', 'Open live match': 'Abrir partida ao vivo', 'STOP': 'DESLIGAR', 'Players': 'Jogadores',
        'Join button, live scoreboard, stats and the map veto (to follow) for everyone on your network.': 'Botão de entrar, placar ao vivo, estatísticas e o veto de mapas (para acompanhar) para todos na sua rede.',
        'Copy link': 'Copiar link', 'Open & share': 'Abrir e compartilhar', "Friends can't join?": 'Não conseguem entrar?',
        'Activity': 'Atividade', 'System ready.': 'Sistema pronto.', 'Starting process…': 'Iniciando processo…', 'Loading map…': 'Carregando mapa…',
        'Ready to join': 'Pronto para entrar', 'Ready · warmup': 'Pronto · aquecimento', 'Match live': 'Partida valendo', 'Match over': 'Partida encerrada',
        'Updating': 'Atualizando', 'Starting server...': 'Ligando o servidor...', 'Stopping server...': 'Desligando o servidor...',
        'Competitive': 'Competitivo', 'Wingman': 'Wingman', 'Deathmatch': 'Deathmatch', 'Starting…': 'Iniciando…', 'Starting...': 'Iniciando...', 'No players': 'Sem jogadores', 'Server offline.': 'Servidor desligado.',
        'Checking local readiness and network configuration…': 'Verificando o servidor e a configuração de rede…', 'Could not run diagnostics.': 'Não foi possível rodar o diagnóstico.',
        'The map takes ~30s to load before commands work.': 'O mapa leva ~30 s para carregar antes dos comandos funcionarem.',
        'The server is running and will be stopped. Continue?': 'O servidor está ligado e será desligado. Continuar?',

        // ---------- live match ----------
        'Knife round': 'Round faca', 'End warmup · start match': 'Encerrar aquecimento · começar partida', 'Pause': 'Pausar', 'Resume': 'Retomar',
        'Restart': 'Reiniciar', 'Restart the match for everyone? Score, money and stats go back to 0:0.': 'Reiniciar a partida para todos? Placar, dinheiro e estatísticas voltam a 0:0.',
        'Everyone in? Start the match, or play a knife round for the sides first.': 'Todos prontos? Comece a partida ou decida os lados no round faca antes.',
        'This map starts with a knife round to decide the sides.': 'Este mapa começa com um round faca para decidir os lados.',
        'A pause starts at the next freeze time.': 'A pausa começa no próximo freeze time.',
        'Match over. Restart plays this map again from 0:0.': 'Partida encerrada. Reiniciar joga este mapa de novo, de 0:0.',
        'Stop server': 'Desligar servidor', 'Stop the server in the middle of the match? Everyone is disconnected.': 'Desligar o servidor no meio da partida? Todos serão desconectados.',
        'The map takes ~30s to load. Its messages are in Controls, under Console.': 'O mapa leva ~30s para carregar. As mensagens ficam em Controles, no Console.',
        'Restart match': 'Reiniciar partida', 'Cancel': 'Cancelar', 'Overview': 'Visão geral', 'Controls': 'Controles', 'Rounds': 'Rounds',
        'Series': 'Série', 'Counter-Terrorists': 'Contra-Terroristas', 'Terrorists': 'Terroristas', 'Player': 'Jogador', 'Presets': 'Predefinições',
        'LAN party (match)': 'LAN party (partida)', 'Nades practice': 'Treino de granadas', 'Warmup deathmatch': 'Deathmatch de aquecimento',
        'Warmup': 'Aquecimento', 'Start warmup': 'Iniciar aquecimento', 'End warmup': 'Encerrar aquecimento', 'Pause timer': 'Pausar timer',
        '60 min warmup': 'Aquecimento de 60 min', 'Bots': 'Bots', 'Add bot': 'Adicionar bot', 'Kick all bots': 'Expulsar todos os bots',
        'Freeze bots': 'Congelar bots', 'Training': 'Treino', 'needs cheats': 'precisa de cheats',
        'Infinite ammo': 'Munição infinita',
        'Console': 'Console',
        'Buying': 'Compras', 'Free armor and helmet': 'Colete e capacete grátis', 'Match rules': 'Regras da partida', 'Overtime': 'Prorrogação (OT)',
        'Friendly fire': 'Fogo amigo', 'Auto balance teams': 'Equilibrar times sozinho', 'Voice between teams': 'Voz entre os times', 'Dead players can talk': 'Mortos podem falar',
        'Swap teams': 'Trocar os lados', 'Scramble teams': 'Embaralhar times',
        'This restarts the match: score, money and stats go back to zero. Continue?': 'Isso reinicia a partida: placar, dinheiro e estatísticas voltam a zero. Continuar?',
        'Add CT bot': 'Adicionar bot CT', 'Add T bot': 'Adicionar bot T', 'Bots do not shoot': 'Bots não atiram', 'Bots crouch': 'Bots agachados', 'Bots copy you': 'Bots imitam você',
        'Bunny hop': 'Bunny hop', 'Hold jump to keep hopping, with no speed limit': 'Segure o pulo para continuar pulando, sem limite de velocidade',
        'Health regeneration': 'Regeneração de vida', 'CT respawn': 'CT renasce', 'T respawn': 'T renasce', 'Rounds never end': 'Rounds não acabam',
        'Any server command, e.g. changelevel de_nuke': 'Qualquer comando do servidor, ex.: changelevel de_nuke', 'Send': 'Enviar',
        'Current mode:': 'Modo atual:', 'Normal match': 'Partida normal', 'Custom': 'Personalizado', 'Cheats': 'Cheats',
        'Free buy (warmup only)': 'Compra grátis (só no aquecimento)', 'Buy anywhere': 'Comprar em qualquer lugar', 'Bullet impacts': 'Impactos de bala',
        'Nade preview': 'Prévia de granada', 'Nade trail': 'Rastro de granada', 'Bots frozen': 'Bots congelados',
        'No cheats or practice settings are on.': 'Nenhum cheat ou comando de treino ligado.',
        'These are on during a live match!': 'Estão ligados com a partida valendo!',
        'Before a real match, click "LAN party (match)" in Controls, then end the warmup.': 'Antes da partida valendo, clique em "LAN party (partida)" em Controles e só depois encerre o aquecimento.',
        'Could not read the server settings.': 'Não foi possível ler as configurações do servidor.',
        'Restore a round': 'Restaurar um round',
        'Goes back to the start of a round, with the score and money everyone had. Use it after a crash or a mistake.': 'Volta ao início de um round, com o placar e o dinheiro que todos tinham. Use depois de uma queda ou de um erro.',
        'Waiting for the map': 'Aguardando o mapa', 'Live': 'Ao vivo', 'Nothing counts until the warmup ends': 'Nada conta até o aquecimento acabar',
        'Knife round over': 'Round faca encerrado', 'Loading the map...': 'Carregando o mapa...',
        'Pauses at the next freeze time (mp_pause_match)': 'Pausa no próximo freeze time (mp_pause_match)',
        'mp_restartgame 1: score, money and stats go back to zero': 'mp_restartgame 1: placar, dinheiro e estatísticas voltam a zero',
        'Knives only, one round: the winners choose their starting side here': 'Só faca, um round: os vencedores escolhem o lado inicial aqui',
        'Knives only, one round: the winners choose their starting side in this app': 'Só faca, um round: os vencedores escolhem o lado inicial neste app',
        'Restore points start after the warmup: CS2 does not save rounds during warmup.': 'Os pontos de restauração começam depois do aquecimento: o CS2 não salva rounds no aquecimento.',
        'CS2 wrote no round backups for this match, so there is nothing to restore.': 'O CS2 não gravou backups de round nesta partida, então não há o que restaurar.',
        'No finished veto. Run one in the Veto tab: you ban and pick for both teams, friends follow it on their page, and the series shows up here.': 'Nenhum veto finalizado. Faça um na aba Veto: você bane e escolhe pelos dois times, os amigos acompanham na página deles e a série aparece aqui.',
        'Open the veto': 'Abrir o veto', 'Who won?': 'Quem venceu?', 'Load on server': 'Carregar no servidor', 'Loading...': 'Carregando...', 'Failed': 'Falhou',
        'Set result': 'Definir resultado', 'Fix': 'Corrigir', 'Set or fix the result by hand': 'Definir ou corrigir o resultado à mão',
        'Sets the team names and changes the server to this map': 'Define os nomes dos times e muda o servidor para este mapa',
        'Up next': 'Próximo', 'Playing': 'Jogando', 'Not needed': 'Não precisa', 'Decider': 'Decisivo', 'Drawn': 'Sorteado',
        'Starting… knives only, no money.': 'Iniciando… só faca, sem dinheiro.',
        'In progress: when it ends the server pauses and the winners choose their side here.': 'Em andamento: quando acabar, o servidor pausa e os vencedores escolhem o lado aqui.',
        'The server is paused. Ask the winners, then confirm.': 'O servidor está pausado. Pergunte aos vencedores e confirme.',
        'They choose': 'Eles escolhem', 'Confirm · start the match': 'Confirmar · começar a partida', 'Back to warmup with the normal settings': 'Volta ao aquecimento com as configurações normais',
        'Pausing at freeze time': 'Pausando no freeze time', 'Resumed': 'Retomado', 'Restarting': 'Reiniciando', 'Command executed successfully': 'Comando executado',
        'Backend not reachable': 'Backend indisponível', 'Command failed': 'O comando falhou', 'Done': 'Pronto',
        'Could not save the result': 'Não foi possível salvar o resultado',

        // ---------- public page tab / share ----------
        'The public page is off: ports 80 and 3001 are both used by other programs.': 'A página pública está desligada: as portas 80 e 3001 estão em uso por outros programas.',
        'What everyone on your network sees at': 'O que todos na sua rede veem em',
        "Off by default: a TV in the room would show everyone's health and money": 'Desligado por padrão: uma TV na sala mostraria a vida e o dinheiro de todos',
        'Live radar': 'Radar ao vivo', 'Waiting for radar data from the server…': 'Esperando os dados do radar do servidor…', 'Smaller radar': 'Diminuir radar', 'Bigger radar': 'Aumentar radar', 'Collapse': 'Recolher', 'Expand': 'Expandir', 'Upper': 'Superior', 'Lower': 'Inferior',
        'Show health & money': 'Mostrar vida e dinheiro', 'Show live radar': 'Mostrar radar ao vivo',
        "Off by default: a TV in the room would show where everyone is": 'Desligado por padrão: uma TV na sala mostraria onde cada um está',
        'Public page: live radar shown.': 'Página pública: radar ao vivo visível.', 'Public page: live radar hidden.': 'Página pública: radar ao vivo oculto.', 'Reload the page': 'Recarregar a página', 'Reload': 'Recarregar',
        'Open in browser ↗': 'Abrir no navegador ↗', 'Share': 'Compartilhar', 'Close': 'Fechar',
        'Anyone on your network opens this address on a phone, PC or TV:': 'Qualquer pessoa na sua rede abre este endereço no celular, PC ou TV:',
        'Join': 'Entrar', 'button, live scoreboard, stats and the map veto. Read-only: it cannot control the server.': 'botão, placar ao vivo, estatísticas e o veto de mapas. Só leitura: não controla o servidor.',
        'Open in browser': 'Abrir no navegador', 'QR code of the public page': 'QR code da página pública', 'Scan with a phone camera': 'Escaneie com a câmera do celular',
        'Invite message': 'Mensagem de convite', 'Edit it if you like, then paste it in your group chat.': 'Edite se quiser e cole no grupo.',
        'Copy message': 'Copiar mensagem', 'WhatsApp': 'WhatsApp',
        'Internet mode: the message uses your public IP for the game. The page link only works on your network unless port 80 is forwarded too. Port 27015 (TCP+UDP) must be forwarded.': 'Modo internet: a mensagem usa seu IP público para o jogo. O link da página só funciona na sua rede, a menos que a porta 80 também seja redirecionada. A porta 27015 (TCP+UDP) precisa ser redirecionada.',
        'Also works:': 'Também funciona:', 'Show this address and its QR code': 'Mostrar este endereço e o QR code', 'Copied!': 'Copiado!', 'Select & copy': 'Selecione e copie',
        "Let's play CS2!": 'Bora jogar CS2!', 'In CS2, open the console (~), paste this and press Enter:': 'No CS2, abra o console (~), cole isto e aperte Enter:',
        'Your public IP could not be found: add the connect command to the message yourself.': 'Não foi possível descobrir seu IP público: coloque você mesmo o comando connect na mensagem.', 'Public page: health and money shown.': 'Página pública: vida e dinheiro visíveis.',
        'Public page: health and money hidden.': 'Página pública: vida e dinheiro ocultos.', 'Could not save the option': 'Não foi possível salvar a opção',

        // ---------- veto (panel) ----------
        'Ban and pick the maps here for both teams. Everyone follows it live on the public page (Veto tab); when it ends, the series loads map after map on the server.': 'Bana e escolha os mapas aqui pelos dois times. Todos acompanham ao vivo na página pública (aba Veto); ao final, a série carrega um mapa após o outro no servidor.',
        'Starting a new veto replaces the current one and its series results.': 'Começar um novo veto substitui o atual e os resultados da série.',
        'Team 1': 'Time 1', 'Team 2': 'Time 2', 'How': 'Como', 'Ban & pick': 'Ban e pick',
        'Random draw': 'Sorteio', 'Map pool': 'Pool de mapas', 'Other map, e.g. de_debris': 'Outro mapa, ex.: de_debris', 'Add map': 'Adicionar mapa',
        'Start veto': 'Começar veto', 'Draw maps': 'Sortear mapas', 'Veto log': 'Histórico do veto', 'Back to the veto': 'Voltar ao veto', 'New veto': 'Novo veto',
        'Clear series': 'Limpar série', 'Cancel veto': 'Cancelar veto', 'Click again to confirm': 'Clique de novo para confirmar', 'In the pool': 'No pool',
        'Out': 'Fora', 'Pick at most 12 maps.': 'Escolha no máximo 12 mapas.', 'On turn': 'Na vez', 'Waiting': 'Aguardando', 'Veto finished': 'Veto finalizado',
        'Who won the last map?': 'Quem venceu o último mapa?', 'Set its result below to move the series on.': 'Defina o resultado abaixo para a série seguir.',
        'Ask the team, then choose below.': 'Pergunte ao time e escolha abaixo.', 'Start CT': 'Começar CT', 'Start T': 'Começar T',
        'Click to ban': 'Clique para banir', 'Click to pick': 'Clique para escolher', 'Nothing yet.': 'Nada ainda.', 'Veto cleared.': 'Veto apagado.',
        'Maps drawn for the series.': 'Mapas sorteados para a série.', 'Veto started.': 'Veto iniciado.',
        'Load it from the series below (or from Live match → Series); after each game over the next map loads by itself.': 'Carregue pela série abaixo (ou em Partida ao vivo → Série); depois de cada fim de mapa, o próximo carrega sozinho.',
        'Map names look like de_cache: letters, digits and _.': 'Nomes de mapa são como de_cache: letras, números e _.',
        'Request failed': 'A requisição falhou',

        // ---------- matches ----------
        'Every match is saved round by round, with its demo. The match being played is under': 'Cada partida é salva round a round, com a demo. A partida em andamento fica em',
        '; here you can restore any round of an older one (start the server on the same map first).': '; aqui você pode restaurar qualquer round de uma antiga (ligue o servidor no mesmo mapa antes).',
        'Player name...': 'Nome do jogador...', 'All maps': 'Todos os mapas', 'Period': 'Período', 'Any date': 'Qualquer data', 'Today': 'Hoje',
        'Last 7 days': 'Últimos 7 dias', 'Last 30 days': 'Últimos 30 dias', 'Custom...': 'Personalizado...', 'From': 'De', 'to': 'até', 'To': 'Até',
        'Only with demo': 'Só com demo', 'Show test demos': 'Mostrar demos de teste', 'Clear': 'Limpar', 'Loading matches...': 'Carregando partidas...',
        'Other demos': 'Outras demos',
        'Warmup, deathmatch or matches without round backups. Test demos (under 3 min, or under 5 MB when the recording was cut) are hidden unless': 'Aquecimento, deathmatch ou partidas sem backups de round. Demos de teste (menos de 3 min, ou menos de 5 MB quando a gravação foi cortada) ficam ocultas, a menos que',
        'is on.': 'esteja ligado.', 'Restore': 'Restaurar', 'Delete': 'Apagar', 'Delete match, keep demo': 'Apagar partida, manter demo',
        'interrupted (crash or long pause)': 'interrompida (queda ou pausa longa)', 'Bots only (CS2 does not save bot stats)': 'Só bots (o CS2 não salva estatísticas de bots)',
        'Restoring a backup resumes the match at the start of that round, with the money and score players had.': 'Restaurar um backup retoma a partida no início daquele round, com o dinheiro e o placar que os jogadores tinham.',
        'CS2 wrote no round backups for this match, so the stats come from the server log and there is nothing to restore.': 'O CS2 não gravou backups de round nesta partida, então as estatísticas vêm do log do servidor e não há o que restaurar.',
        'This match is being played: delete what was saved so far? It will not be saved again.': 'Esta partida está em andamento: apagar o que foi salvo até agora? Ela não será salva de novo.',
        'Delete this match from the history? This cannot be undone.': 'Apagar esta partida do histórico? Não dá para desfazer.',
        'The recording was not closed: the server stopped or crashed (or is still recording). It still plays up to that point.': 'A gravação não foi fechada: o servidor parou ou caiu (ou ainda está gravando). Ela toca até esse ponto.',
        'This was a real match: show it with the matches (short demos are hidden as tests by default)': 'Esta foi uma partida de verdade: mostrar junto das partidas (demos curtas ficam ocultas como teste por padrão)',
        'Public': 'Pública', 'Show this match on the public page: Matches tab and Stats': 'Mostrar esta partida na página pública: aba Partidas e Estatísticas',
        'Turn on Public to show a match on the public page: in its Matches tab and in Stats.': 'Ligue Pública para mostrar uma partida na página pública: na aba Partidas e nas Estatísticas.',
        'Match shown on the public page.': 'Partida visível na página pública.', 'Match hidden from the public page.': 'Partida oculta da página pública.',
        'Matches the host made public. Click one for the details and the demo.': 'Partidas que o host tornou públicas. Clique em uma para ver os detalhes e a demo.',
        'No public matches yet.': 'Nenhuma partida pública ainda.', 'Could not load the matches. Retrying...': 'Não foi possível carregar as partidas. Tentando de novo...',
        'No matches yet.': 'Nenhuma partida ainda.', 'No demo for this match': 'Sem demo para esta partida', 'TEST': 'TESTE', 'CUT': 'CORTADA',

        // ---------- health ----------
        'CS2 server': 'Servidor CS2', 'checking...': 'verificando...', 'Plugins': 'Plugins', 'Skins': 'Skins', 'Checks': 'Verificações',
        'Re-check': 'Verificar de novo', 'Fix everything': 'Corrigir tudo', 'Install / update / repair': 'Instalar / atualizar / reparar',
        'Installs or updates the CS2 dedicated server (steamcmd), MetaMod, CounterStrikeSharp and PixelSkins, patches gameinfo.gi and copies the server cfgs. Run it after every CS2 update or whenever something breaks. Stops the server if it is running.': 'Instala ou atualiza o servidor dedicado do CS2 (steamcmd), MetaMod, CounterStrikeSharp e PixelSkins, ajusta o gameinfo.gi e copia as cfgs do servidor. Rode depois de cada atualização do CS2 ou quando algo quebrar. Desliga o servidor se estiver ligado.',
        'Also update the CS2 server (steamcmd validate, 10-30 min)': 'Atualizar também o servidor CS2 (steamcmd validate, 10-30 min)',
        'SETUP / UPDATE': 'INSTALAR / ATUALIZAR', 'Idle': 'Parado', 'not installed': 'não instalado', 'not installed by the app yet': 'ainda não instalado pelo app',
        'ON': 'LIGADO', 'OFF': 'DESLIGADO', 'Fixing...': 'Corrigindo...', 'Nothing to fix.': 'Nada para corrigir.',
        'Some items need your click (admin prompt or a setting): see the Doctor list.': 'Alguns itens precisam do seu clique (prompt de administrador ou uma configuração): veja a lista.',
        'CS2 server version': 'Versão do servidor CS2', 'Disk space': 'Espaço em disco', 'FACEIT Anti-Cheat': 'FACEIT Anti-Cheat', 'Legacy plugins': 'Plugins antigos',
        'Plugin compatibility': 'Compatibilidade dos plugins', 'RCON password': 'Senha RCON', 'Steam token': 'Token Steam', 'Windows Firewall': 'Firewall do Windows', 'steamcmd (32-bit libraries)': 'steamcmd (bibliotecas 32 bits)', 'Install lib32gcc-s1 (admin)': 'Instalar lib32gcc-s1 (admin)', 'steamcmd needs the 32-bit libgcc (Debian/Ubuntu: lib32gcc-s1) to install and update the CS2 server.': 'O steamcmd precisa da libgcc de 32 bits (Debian/Ubuntu: lib32gcc-s1) para instalar e atualizar o servidor CS2.', '32-bit libraries installed.': 'Bibliotecas de 32 bits instaladas.', 'Installed.': 'Instalado.', 'steamcmd is a 32-bit program and the 32-bit libraries are missing. Install them (Debian/Ubuntu: sudo apt install lib32gcc-s1 lib32stdc++6, or the fix in Health & updates) and run Setup again.': 'O steamcmd é um programa de 32 bits e faltam as bibliotecas de 32 bits. Instale (Debian/Ubuntu: sudo apt install lib32gcc-s1 lib32stdc++6, ou a correção em Saúde e atualizações) e rode o Setup de novo.', 'Use a full path, e.g. /home/you/cs2server': 'Use um caminho completo, ex.: /home/voce/cs2server',
        'Skins on the internet': 'Skins na internet', 'Friends page': 'Página pública', 'gameinfo.gi': 'gameinfo.gi', 'CounterStrikeSharp guidelines': 'Regras do CounterStrikeSharp',
        'Allow cs2.exe (admin)': 'Liberar cs2.exe (admin)', 'Allow on LAN (admin)': 'Liberar na LAN (admin)', 'Apply': 'Aplicar', 'Disable them': 'Desativar',
        'Fix core.json': 'Corrigir core.json', 'Fix gameinfo.gi': 'Corrigir gameinfo.gi', 'Install (~70 GB)': 'Instalar (~70 GB)', 'Install plugins': 'Instalar plugins',
        'Remove it': 'Remover', 'Run without plugins': 'Rodar sem plugins', 'Stop FACEIT (admin)': 'Fechar FACEIT (admin)', 'Turn plugins on': 'Ligar plugins',
        'Turn skins off': 'Desligar skins', 'Update CS2 server': 'Atualizar servidor CS2', 'Update plugins': 'Atualizar plugins', 'Up to date.': 'Atualizado.',
        'New plugin releases': 'Versões novas dos plugins', 'The verified versions are the newest ones.': 'As versões verificadas são as mais novas.', 'Could not check every plugin (offline?).': 'Não foi possível consultar todos os plugins (sem internet?).',
        'Could not ask Steam (offline?).': 'Não foi possível consultar a Steam (sem internet?).', 'Could not read free space.': 'Não foi possível ler o espaço livre.',
        'FACEIT is running and blocks the dedicated server ("Access denied").': 'O FACEIT está aberto e bloqueia o servidor dedicado ("Access denied").',
        'Internet mode without a Steam token: players outside your LAN will be rejected. Add it in Settings.': 'Modo internet sem token Steam: jogadores fora da sua LAN serão recusados. Adicione em Configurações.',
        'MetaMod / CounterStrikeSharp not installed by the app yet.': 'MetaMod / CounterStrikeSharp ainda não instalados pelo app.',
        'No inbound rule for the server cs2.exe: friends may not be able to connect.': 'Sem regra de entrada para o cs2.exe: os amigos podem não conseguir conectar.',
        'Plugins are OFF: the server runs vanilla (no skins).': 'Plugins DESLIGADOS: o servidor roda vanilla (sem skins).',
        'Skins break Valve server guidelines: in internet mode your Steam token may be banned.': 'Skins quebram as regras de servidor da Valve: no modo internet seu token Steam pode ser banido.',
        'cs2.exe is allowed.': 'cs2.exe está liberado.', 'Not running.': 'Não está rodando.', 'Managed by the app.': 'Gerenciado pelo app.',

        // ---------- settings ----------
        'Server': 'Servidor', 'Server name': 'Nome do servidor', 'Server folder': 'Pasta do servidor', 'Needs 80 GB free.': 'Precisa de 80 GB livres.',
        'Skins (PixelSkins,': 'Skins (PixelSkins,', 'in chat)': 'no chat)',
        "Skins break Valve's server guidelines. Fine on LAN; in internet mode Valve may ban your Steam token. Applied on the next start.": 'Skins quebram as regras de servidor da Valve. Sem problema na LAN; no modo internet a Valve pode banir seu token Steam. Vale a partir do próximo início.',
        'Plugins (MetaMod + CounterStrikeSharp)': 'Plugins (MetaMod + CounterStrikeSharp)',
        'Turn off on CS2 patch day if the server crashes or plugins fail to load: the server runs vanilla (no skins) until the plugins catch up.': 'Desligue em dia de atualização do CS2 se o servidor cair ou os plugins não carregarem: o servidor roda vanilla (sem skins) até os plugins se atualizarem.',
        'Event mode': 'Modo evento',
        'Public scoreboard, stats and series results are delayed; use Live match for real-time host controls. The veto is always run from this app.': 'Placar público, estatísticas e resultados da série ficam atrasados; use Partida ao vivo para os controles em tempo real. O veto é sempre feito neste app.',
        'Spectator delay (seconds, 15–300)': 'Atraso para espectadores (segundos, 15–300)', 'Recoverable setup backups (0 disables cleanup)': 'Backups recuperáveis da instalação (0 desativa a limpeza)',
        'Backup budget (MB)': 'Limite dos backups (MB)',
        'Keeps the newest snapshot. In-progress, legacy/unmarked backups and folders with extra user files are never automatically deleted.': 'Mantém o snapshot mais recente. Backups em andamento, antigos/sem marcação e pastas com arquivos extras nunca são apagados automaticamente.',
        'Game Server Login Token': 'Game Server Login Token', '32 characters - empty keeps the current one': '32 caracteres - vazio mantém o atual',
        'Internet mode': 'Modo internet',
        'Server password': 'Senha do servidor',
        'Empty: anyone can join': 'Vazio: qualquer um entra',
        'Friends need it to join in internet mode; the invite message includes it. Letters, digits, ".", "_" and "-". LAN mode never asks for it. Saving changes it right away; players already in the server stay.': 'Os amigos precisam dela para entrar no modo internet; a mensagem de convite já inclui. Letras, números, ".", "_" e "-". O modo LAN nunca pede senha. Ao salvar, muda na hora; quem já está no servidor continua.',
        'No server password: anyone on the internet can join.': 'Servidor sem senha: qualquer pessoa da internet pode entrar.',
        'Friends need the server password to join.': 'Os amigos precisam da senha do servidor para entrar.',
        'Set a password': 'Definir senha',
        'Change password': 'Trocar senha',
        'Friends need the password to join.': 'Os amigos precisam da senha para entrar.',
        'No server password: anyone on the internet can join. Set one in Settings.': 'Servidor sem senha: qualquer pessoa da internet pode entrar. Defina uma em Configurações.',
        'Server password changed on the running server.': 'Senha trocada no servidor ligado.',
        'The server did not answer: the new password applies on the next start.': 'O servidor não respondeu: a nova senha vale na próxima vez que ele ligar.',
        'This server has a password. Ask the host and type it here.': 'Este servidor tem senha. Peça ao host e digite aqui.',
        'Added to the Join button and to the command above.': 'Incluída no botão Entrar e no comando acima.', 'Only letters, digits, ".", "_" and "-".': 'Só letras, números, ".", "_" e "-".',
        'Needed only for internet mode. Each host uses their own token (App ID 730):': 'Só é necessário no modo internet. Cada host usa o próprio token (App ID 730):',
        '. Stored encrypted on this PC only.': '. Guardado criptografado só neste PC.', 'Remove token': 'Remover token', 'App': 'App',
        'Run the setup wizard again': 'Rodar o assistente de configuração de novo', 'Check for app updates': 'Procurar atualizações do app', 'SAVE SETTINGS': 'SALVAR CONFIGURAÇÕES',
        'Remote admin password': 'Senha de admin remoto', '(unchanged)': '(sem alteração)',
        'Opens this panel from other PCs (the gear on the public page). At least 8 characters. Leave blank to keep the current one.': 'Abre este painel de outros PCs (a engrenagem na página pública). Pelo menos 8 caracteres. Deixe em branco para manter a atual.',
        '(on ✔)': '(ligado ✔)', '(off: only this PC)': '(desligado: só este PC)', 'Turn off remote admin': 'Desligar o admin remoto', 'Remote admin password: at least 8 characters.': 'Senha de admin remoto: pelo menos 8 caracteres.',
        'Log out': 'Sair', 'Host settings': 'Configurações do host',
        'Enter the admin password to open the control panel.': 'Digite a senha de admin para abrir o painel de controle.',
        'Password': 'Senha', 'Enter': 'Entrar', 'Wrong password.': 'Senha errada.', 'Could not log in.': 'Não foi possível entrar.',
        'Could not reach the host.': 'Não foi possível falar com o host.', '← Back to the scoreboard': '← Voltar ao placar',
        'Too many attempts. Wait a few minutes.': 'Tentativas demais. Espere alguns minutos.', 'Remote admin is off. Set a password on the host PC: Settings, Remote admin password.': 'O admin remoto está desligado. Defina uma senha no PC do host: Configurações, Senha de admin remoto.',
        'Settings · PixelLan Host': 'Configurações · PixelLan Host',
        'Language': 'Idioma', 'Also the default of the public page (each visitor can switch it in its footer).': 'Também é o padrão da página pública (cada visitante pode trocar no rodapé).', 'Settings saved.': 'Configurações salvas.', 'Could not save settings': 'Não foi possível salvar as configurações',
        '(not set)': '(não definido)', '(saved ✔)': '(salvo ✔)', 'Remove the saved Steam token?': 'Remover o token Steam salvo?',

        // ---------- wizard ----------
        'Welcome to PixelLan Host': 'Bem-vindo ao PixelLan Host', 'This app runs a Counter-Strike 2 server on': 'Este app roda um servidor de Counter-Strike 2 neste',
        'this PC': 'PC', 'for you and your friends: LAN or internet, with skins (optional), and it updates and repairs itself.': 'para você e seus amigos: LAN ou internet, com skins (opcional), e se atualiza e se repara sozinho.',
        'The CS2 dedicated server is about': 'O servidor dedicado do CS2 tem cerca de', '(downloaded once from Steam).': '(baixado uma vez da Steam).',
        'FACEIT Anti-Cheat must be closed while hosting.': 'O FACEIT Anti-Cheat precisa estar fechado enquanto você hospeda.',
        'Takes 2 minutes to configure. Everything can be changed later in': 'Leva 2 minutos para configurar. Tudo pode ser mudado depois em',
        'Where to install the server?': 'Onde instalar o servidor?', 'Browse...': 'Procurar...', 'Checking free space...': 'Verificando espaço livre...',
        'Your server': 'Seu servidor', 'Server name (what friends see)': 'Nome do servidor (o que os amigos veem)', 'Who will play?': 'Quem vai jogar?',
        ': everyone on the same network (home, LAN party).': ': todos na mesma rede (casa, LAN party).',
        ': friends join from their homes (needs a Steam token and port 27015 forwarded on the router).': ': os amigos entram de casa (precisa de token Steam e da porta 27015 redirecionada no roteador).',
        'Fine on LAN.': 'Sem problema na LAN.', 'Steam server token': 'Token de servidor Steam', 'Only needed for': 'Só é necessário no modo',
        'internet': 'internet', 'mode. On LAN you can skip this.': '. Na LAN você pode pular.', '(log in with your Steam account).': '(entre com sua conta Steam).',
        'App ID:': 'App ID:', 'Create': 'Create', 'Paste the': 'Cole o', 'Login Token': 'Login Token', '(32 characters) below.': '(32 caracteres) abaixo.',
        'Login token (optional)': 'Login token (opcional)', 'Stored encrypted on this PC only. Each host uses their own token.': 'Guardado criptografado só neste PC. Cada host usa o próprio token.',
        'Ready': 'Pronto', 'Back': 'Voltar', 'Finish without installing': 'Concluir sem instalar', 'Next': 'Avançar', 'FINISH': 'CONCLUIR', 'INSTALL NOW': 'INSTALAR AGORA',
        'Skins OFF: your server follows Valve guidelines.': 'Skins DESLIGADAS: seu servidor segue as regras da Valve.',
        'Warning: skins break Valve server guidelines. On the internet Valve may ban your Steam token. Safer: skins OFF for internet.': 'Atenção: skins quebram as regras de servidor da Valve. Na internet a Valve pode banir seu token Steam. Mais seguro: skins DESLIGADAS na internet.',
        'INSTALL NOW downloads the CS2 server (~70 GB, needs 80 GB free) and the plugins. It can take a while: progress shows in the Setup tab and you can keep using the PC.': 'INSTALAR AGORA baixa o servidor CS2 (~70 GB, precisa de 80 GB livres) e os plugins. Pode demorar: o progresso aparece na aba de instalação e você pode continuar usando o PC.',
        'Use a full path, e.g. C:\\cs2server or /home/you/cs2server': 'Use um caminho completo, ex.: C:\\cs2server ou /home/voce/cs2server', 'The token has 32 characters (0-9, A-F).': 'O token tem 32 caracteres (0-9, A-F).',
        ': without a token, players outside your network are rejected.': ': sem token, jogadores fora da sua rede são recusados.', 'You chose': 'Você escolheu',

        // ---------- friends' page ----------
        'Checking server...': 'Verificando o servidor...', 'Scoreboard': 'Placar', 'Stats': 'Estatísticas',
        'Join server': 'Entrar no servidor', 'Copy': 'Copiar', 'Same network as the host? Use': 'Na mesma rede do host? Use', 'instead.': 'no lugar.',
        "Could not find the host's public IP: this address only works on the host's network.": 'Não foi possível descobrir o IP público do host: este endereço só funciona na rede do host.',
        'Opens Steam and CS2 on this device. No Steam here? Paste the command in the CS2 console (~).': 'Abre a Steam e o CS2 neste aparelho. Sem Steam aqui? Cole o comando no console do CS2 (~).',
        'Waiting for the server...': 'Aguardando o servidor...', 'Bomb planted': 'Bomba plantada', 'Round history': 'Histórico de rounds',
        'The scoreboard shows up here when the server is running.': 'O placar aparece aqui quando o servidor estiver ligado.', 'Rating': 'Rating', 'Kill feed': 'Kill feed',
        'Local estimate inspired by HLTV Rating 3.0': 'Estimativa local inspirada no Rating 3.0 da HLTV',
        'No kills yet': 'Nenhum abate ainda', 'Top fragger': 'Top fragger', 'Matches the host made public.': 'Partidas que o host tornou públicas.', 'Show bots': 'Mostrar bots',
        'Hours played': 'Horas jogadas', 'All time': 'Sempre', '7 days': '7 dias', '30 days': '30 dias', 'Dates...': 'Datas...', 'All': 'Todas', 'Last': 'Última', 'Last 5': 'Últimas 5', 'Last 10': 'Últimas 10', 'Choose...': 'Escolher...', 'Clear filters': 'Limpar filtros', 'No matches in this period.': 'Nenhuma partida neste período.', 'No matches with these filters.': 'Nenhuma partida com esses filtros.',
        'Leaderboard': 'Ranking', 'Click a player for details. Click a column to sort.': 'Clique em um jogador para detalhes. Clique em uma coluna para ordenar.',
        'Form': 'Forma', 'Win%': 'Vit%', 'Entry': 'Entry', 'Clutch': 'Clutch', 'Records': 'Recordes', 'Maps': 'Mapas', 'Round wins by side': 'Rounds vencidos por lado',
        'Weapons': 'Armas', 'Kills, all players': 'Abates, todos os jogadores', 'Match history': 'Histórico de partidas',
        "ADR, HS%, rating, entry kills and clutches come from the server log, recorded by the host's app during each match. Matches known only from round backups count kills, deaths and assists. Rating 1.0: HLTV formula. Rating 3.0: local estimate inspired by HLTV, only for matches recorded since this version.": 'ADR, HS%, rating, entry kills e clutches vêm do log do servidor, gravado pelo app do host em cada partida. Partidas conhecidas só por backups de round contam abates, mortes e assistências. Rating 1.0: fórmula da HLTV. Rating 3.0: estimativa local inspirada na HLTV, só para partidas gravadas a partir desta versão.',
        'The host runs the veto in the app; follow it here live.': 'O host faz o veto no app; acompanhe aqui ao vivo.', 'No veto yet.': 'Nenhum veto ainda.',
        'When the host starts one in the app, the bans, picks and sides show up here as they happen.': 'Quando o host começar um no app, os bans, picks e lados aparecem aqui na hora.',
        'Connecting...': 'Conectando...', 'Connected': 'Conectado', 'Reconnecting...': 'Reconectando...', 'Waiting for the host...': 'Aguardando o host...',
        'Good luck, have fun!': 'Boa sorte, divirta-se!', 'Final': 'Final', 'Knives only': 'Só faca', 'Choosing side': 'Escolhendo lado',
        'The process is running; waiting for the map to answer. This page updates by itself.': 'O processo está rodando; aguardando o mapa responder. Esta página se atualiza sozinha.',
        'Nobody connected yet: be the first!': 'Ninguém ainda: seja o primeiro!',
        'competitive': 'competitivo', 'casual': 'casual', 'wingman': 'wingman', 'deathmatch': 'deathmatch', 'Unavailable': 'Indisponível', 'Offline': 'Desligado', 'Online': 'Online',
        'No public matches yet. Stats show up here when the host makes a match public.': 'Nenhuma partida pública ainda. As estatísticas aparecem aqui quando o host tornar uma partida pública.',
        'Only bots played so far. Tick "Show bots" to see them.': 'Até agora só bots jogaram. Marque "Mostrar bots" para vê-los.', 'Kills / round': 'Abates / round',
        'Known from round backups only: no ADR, headshots or round details.': 'Conhecida só por backups de round: sem ADR, headshots ou detalhes dos rounds.',
        'Kills': 'Abates', 'Headshots': 'Headshots', 'Assists': 'Assistências', 'Aces': 'Aces', 'Clutches': 'Clutches', 'Bombs': 'Bombas', 'MVPs': 'MVPs',
        'Highlights': 'Destaques', 'Multi-kills': 'Multi-kills', 'Record': 'Recorde', 'Knife': 'Faca', 'World': 'Mundo', 'HS': 'HS',
        'unfinished': 'não terminada', 'Deaths': 'Mortes',
        'elimination': 'eliminação', 'bomb exploded': 'bomba explodiu', 'bomb defused': 'bomba desarmada', 'time ran out': 'tempo esgotado',
        'Stats open when the host app is running.': 'As estatísticas abrem quando o app do host está rodando.',

        // ---------- server answers shown in the panel ----------
        'Another server operation is in progress.': 'Outra operação do servidor está em andamento.', 'Server is already running.': 'O servidor já está ligado.',
        'Server is not running.': 'O servidor não está ligado.', 'Server stopped.': 'Servidor desligado.', 'Setup started.': 'Instalação iniciada.',
        'Setup is already running.': 'A instalação já está rodando.', 'Setup did not leave the server ready. Open the Doctor.': 'A instalação não deixou o servidor pronto. Abra a aba Saúde.',
        'Stop the server first.': 'Desligue o servidor antes.', 'Stop this instance before changing its folder.': 'Desligue esta instância antes de mudar a pasta.',
        'Wait for Setup to finish.': 'Espere a instalação terminar.', 'Wait for the server operation to finish.': 'Espere a operação do servidor terminar.',
        'Start the server first (on the same map as the match).': 'Ligue o servidor antes (no mesmo mapa da partida).', 'Change the server to the archived match map first.': 'Mude o servidor para o mapa da partida arquivada antes.',
        'Backup not found': 'Backup não encontrado', 'Demo deleted.': 'Demo apagada.', 'Demo not found': 'Demo não encontrada', 'Match not found': 'Partida não encontrada',
        'The demo could not be removed (the server may still be recording it).': 'Não foi possível remover a demo (o servidor pode ainda estar gravando).',
        'Clear the current veto before changing its server folder.': 'Apague o veto atual antes de mudar a pasta do servidor.',
        'The friends page is off, so there is no veto.': 'A página pública está desligada, então não há veto.', 'Map not found in the series.': 'Mapa não encontrado na série.',
        'No veto in progress.': 'Nenhum veto em andamento.', 'The veto is over.': 'O veto acabou.', 'That map is not available.': 'Esse mapa não está disponível.',
        'Choose BO1, BO3, BO5 or BO7.': 'Escolha BO1, BO3, BO5 ou BO7.',
        'Choose BO1, BO3, BO5, BO7 or Selected.': 'Escolha BO1, BO3, BO5, BO7 ou Selecionados.', 'Choose the maps to play.': 'Escolha os mapas para jogar.',
        'In order works with Selected only.': '"Na ordem" só funciona com Selecionados.', 'Selected': 'Selecionados', 'In order': 'Na ordem',
        'Start series': 'Começar série', 'Series started.': 'Série iniciada.',
        'Every selected map is played, whatever the score': 'Todos os mapas selecionados são jogados, seja qual for o placar',
        'The order you selected the maps in; a knife round decides the sides': 'Na ordem em que você selecionou os mapas; um round faca decide os lados', 'Choose CT, T or knife.': 'Escolha CT, T ou faca.',
        'Knife round starting: knives only, the winners pick their side here.': 'Round faca começando: só faca, os vencedores escolhem o lado aqui.',
        'Knife round cancelled: back to warmup.': 'Round faca cancelado: de volta ao aquecimento.', 'Live match tracking is off.': 'O acompanhamento da partida está desligado.',
        'No knife round is waiting for a choice.': 'Nenhum round faca aguardando escolha.', 'Choose stay or switch.': 'Escolha ficar ou trocar.',
        'Which team won the knife round?': 'Qual time venceu o round faca?', 'A knife round is already running.': 'Já há um round faca em andamento.',
        'The server has no map loaded yet.': 'O servidor ainda não carregou um mapa.', 'No command provided': 'Nenhum comando informado',
        'Wrong RCON password. Restart the server so it picks up the password from the app settings.': 'Senha RCON errada. Reinicie o servidor para ele pegar a senha das configurações do app.',
        'Invalid game mode.': 'Modo de jogo inválido.', 'Invalid map.': 'Mapa inválido.', 'Winner must be 0, 1 or "clear".': 'O vencedor deve ser 0, 1 ou "clear".',
    };

    // Texts with variable parts. {x} matches anything; captured values are translated too when they are known texts.
    const PATTERNS = [
        // home / status
        ['{map} · {mode} · {n} players', '{map} · {mode} · {n} jogadores'], ['{map} · {mode} · {n} player', '{map} · {mode} · {n} jogador'],
        ['Upper · {n}', 'Superior · {n}'], ['Lower · {n}', 'Inferior · {n}'],
        ['{n} player', '{n} jogador'], ['{n} players', '{n} jogadores'], ['{n} players · {b} bots', '{n} jogadores · {b} bots'], ['{n} player · {b} bots', '{n} jogador · {b} bots'],
        ['Live · round {n}', 'Ao vivo · round {n}'], ['Round {n}', 'Round {n}'], ['{n} ms', '{n} ms'],
        ['All {n} checks passed.', 'Todas as {n} verificações passaram.'], ['{e} problem(s), {w} warning(s).', '{e} problema(s), {w} aviso(s).'],
        ['{n} problem', '{n} problema'], ['{n} problems', '{n} problemas'], ['{n} warning', '{n} aviso'], ['{n} warnings', '{n} avisos'],
        ['Newer releases are out: {v}. Not verified with PixelLan yet: the app offers them once they are.', 'Saíram versões novas: {v}. Ainda não verificadas com o PixelLan: o app oferece assim que forem.'],
        ['Failed: {e}', 'Falhou: {e}'], ['{label}: confirm the administrator prompt.', '{label}: confirme o pedido de permissão de administrador.'],
        ['Join + live scoreboard: {url}', 'Entrar + placar ao vivo: {url}'], ['Or paste in the CS2 console (~): {cmd}', 'Ou cole no console do CS2 (~): {cmd}'],
        ['Server starting on {map} ({mode}, {net}).', 'Servidor iniciando em {map} ({mode}, {net}).'], ['Server starting on {map} ({mode}, {net}, no plugins).', 'Servidor iniciando em {map} ({mode}, {net}, sem plugins).'],
        ['Changing to {map}.', 'Mudando para {map}.'], ['Changing to {map} ({team} starts CT).', 'Mudando para {map} ({team} começa CT).'],
        ['Round {n} restored. Players keep their score and money from that round.', 'Round {n} restaurado. Os jogadores mantêm o placar e o dinheiro daquele round.'],
        ['Installed: {v} ({d}).', 'Instalado: {v} ({d}).'], ['Not installed in {dir}.', 'Não instalado em {dir}.'], ['Port {n}', 'Porta {n}'],
        ['Reachable from the LAN on port {n}.', 'Acessível pela LAN na porta {n}.'],
        ['Windows Firewall may block port {n}: friends could not open the join page / scoreboard.', 'O Firewall do Windows pode bloquear a porta {n}: os amigos não conseguiriam abrir a página pública.'],
        ['Outdated: Steam requires {v}. Players with an updated game cannot join.', 'Desatualizado: a Steam exige {v}. Jogadores com o jogo atualizado não conseguem entrar.'],
        ['{list} crash with current CS2.', '{list} quebram com o CS2 atual.'],
        ['Plugin versions (from GitHub, verified {d}): {v}', 'Versões dos plugins (do GitHub, verificadas em {d}): {v}'],
        ['Plugin versions (bundled with the app, verified {d}): {v}', 'Versões dos plugins (incluídas no app, verificadas em {d}): {v}'],
        ['{d} for CS2 {v}', '{d} para o CS2 {v}'],
        // live match / series
        ['Live match · {map}', 'Partida ao vivo · {map}'], ['{team} · CT', '{team} · CT'], ['{team} · T', '{team} · T'],
        ['{team} wins the series', '{team} vence a série'], ['{f} · first to {n}', '{f} · quem fizer {n} primeiro'], ['first to {n}', 'quem fizer {n} primeiro'],
        ['{team} starts CT', '{team} começa CT'], ['{team} starts CT (knife)', '{team} começa CT (faca)'], ['knife round for sides', 'round faca para os lados'], ['side to be chosen', 'lado a definir'],
        ['Decider · {side}', 'Decisivo · {side}'], ['{team} pick · {side}', 'pick de {team} · {side}'], ['{team} pick', 'pick de {team}'],
        ['{team} won', '{team} venceu'], ['{a} – {b} · set by host', '{a} – {b} · definido pelo host'],
        ['Ended {a}–{b} (CT–T): sides came from a knife round', 'Terminou {a}–{b} (CT–T): os lados vieram de um round faca'],
        ['{team} wins the {f}', '{team} vence a {f}'], ['Up next: Map {n} · {map}', 'Próximo: Mapa {n} · {map}'], ['Playing Map {n} · {map}', 'Jogando Mapa {n} · {map}'],
        ['{side} won the knife round', '{side} venceu o round faca'], ['Who was on {side}?', 'Quem estava de {side}?'], ['Stay {side}', 'Ficar {side}'], ['Switch to {side}', 'Trocar para {side}'],
        ['{team} starts {s1}, {other} starts {s2}. The match restarts from 0:0.', '{team} começa {s1}, {other} começa {s2}. A partida reinicia do 0:0.'],
        ['The {side} team starts {s}. The match restarts from 0:0.', 'O time {side} começa {s}. A partida reinicia do 0:0.'],
        ['{ct} starts CT, {t} starts T. Match restarting.', '{ct} começa CT, {t} começa T. Partida reiniciando.'],
        ['Winners stay. Match restarting.', 'Os vencedores ficam. Partida reiniciando.'], ['Winners switch. Match restarting.', 'Os vencedores trocam. Partida reiniciando.'],
        ['Round {n}: {side} ({reason})', 'Round {n}: {side} ({reason})'], ['Series: result recorded for {map} ({s}).', 'Série: resultado registrado para {map} ({s}).'],
        // veto
        ['{f} drawn at random from {n} maps. Everyone sees it on the public page (Veto tab).', '{f} sorteada entre {n} mapas. Todos veem na página pública (aba Veto).'],
        ['{f} from {n} maps. You ban and pick for both teams; everyone follows it live on the public page (Veto tab).', '{f} com {n} mapas. Você bane e escolhe pelos dois times; todos acompanham ao vivo na página pública (aba Veto).'],
        ['{f} needs at least {n} map.', '{f} precisa de pelo menos {n} mapa.'], ['{f} needs at least {n} maps.', '{f} precisa de pelo menos {n} mapas.'],
        ['Draws {need} of {n} maps, their order and the starting sides.', 'Sorteia {need} de {n} mapas, a ordem e os lados iniciais.'],
        ['Draws {need} of {n} map, their order and the starting sides.', 'Sorteia {need} de {n} mapa, a ordem e os lados iniciais.'],
        ['{n} maps, no bans: the picks set the order, then each team gets a side choice.', '{n} mapas, sem bans: os picks definem a ordem e depois cada time escolhe um lado.'],
        ['{n} map, no bans: then each team gets a side choice.', '{n} mapa, sem bans: depois cada time escolhe um lado.'],
        ['{b} bans, {p} picks, 1 decider. The team that did not pick a map chooses its side.', '{b} bans, {p} picks, 1 decisivo. O time que não escolheu o mapa escolhe o lado.'],
        ['{b} bans, {p} pick, 1 decider. The team that did not pick a map chooses its side.', '{b} bans, {p} pick, 1 decisivo. O time que não escolheu o mapa escolhe o lado.'],
        ['{b} ban, {p} picks, 1 decider. The team that did not pick a map chooses its side.', '{b} ban, {p} picks, 1 decisivo. O time que não escolheu o mapa escolhe o lado.'],
        ['{b} ban, {p} pick, 1 decider. The team that did not pick a map chooses its side.', '{b} ban, {p} pick, 1 decisivo. O time que não escolheu o mapa escolhe o lado.'],
        ['{b} bans, {p} picks, the map left is played. The team that did not pick a map chooses its side.', '{b} bans, {p} picks, joga-se o mapa que sobrar. O time que não escolheu o mapa escolhe o lado.'],
        ['{b} ban, {p} picks, the map left is played. The team that did not pick a map chooses its side.', '{b} ban, {p} picks, joga-se o mapa que sobrar. O time que não escolheu o mapa escolhe o lado.'],
        ['{n} map won', '{n} mapa vencido'], ['{n} maps won', '{n} mapas vencidos'],
        ['{a} – {b}. Start a new veto for the next one.', '{a} – {b}. Comece um novo veto para a próxima.'],
        ['Map {n} · {map} is next', 'Mapa {n} · {map} é o próximo'], ['Start on {map}', 'Começar em {map}'], ['Use {map}', 'Usar {map}'],
        ['Start the server on {map}: the team names are set on load, and the next maps load by themselves at each game over.', 'Ligue o servidor em {map}: os nomes dos times entram ao carregar, e os próximos mapas carregam sozinhos a cada fim de mapa.'],
        ['{team} bans a map', '{team} bane um mapa'], ['{team} picks a map', '{team} escolhe um mapa'], ['{team} chooses a side on {map}', '{team} escolhe um lado em {map}'],
        ['Ask the team, then click the map to ban.', 'Pergunte ao time e clique no mapa para banir.'], ['Ask the team, then click the map to pick.', 'Pergunte ao time e clique no mapa para escolher.'],
        ['Banned by {team}', 'Banido por {team}'], ['Map {n} · {team} pick', 'Mapa {n} · pick de {team}'], ['Map {n} · decider', 'Mapa {n} · decisivo'], ['Map {n} · drawn', 'Mapa {n} · sorteado'],
        ['Map {n}: {map} drawn · {side}', 'Mapa {n}: {map} sorteado · {side}'], ['Map {n}', 'Mapa {n}'],
        ['Map {n} · in order', 'Mapa {n} · na ordem'], ['In order · {side}', 'Na ordem · {side}'], ['Drawn · {side}', 'Sorteado · {side}'],
        ['Map {n}: {map} · knife round', 'Mapa {n}: {map} · round faca'], ['Map {n}: {map} · {side}', 'Mapa {n}: {map} · {side}'],
        ['{team} won more maps', '{team} venceu mais mapas'], ['All maps played · tie {a} – {b}', 'Todos os mapas jogados · empate {a} – {b}'],
        ['Selected · {a} of {b} played', 'Selecionados · {a} de {b} jogados'], ['{a} of {b} played', '{a} de {b} jogados'],
        ['{n} selected maps, played in order whatever the score. Everyone sees it on the public page (Veto tab).', '{n} mapas selecionados, jogados na ordem, seja qual for o placar. Todos veem na página pública (aba Veto).'],
        ['{n} selected maps, played in order whatever the score.', '{n} mapas selecionados, jogados na ordem, seja qual for o placar.'],
        ['{n} map, played in the order you selected them (click a map off and on to move it to the end). Every map is played whatever the score; a knife round decides the sides on each.', '{n} mapa, jogado na ordem em que você selecionou (desmarque e marque um mapa para mandá-lo para o fim). Todo mapa é jogado, seja qual for o placar; um round faca decide os lados em cada um.'],
        ['{n} maps, played in the order you selected them (click a map off and on to move it to the end). Every map is played whatever the score; a knife round decides the sides on each.', '{n} mapas, jogados na ordem em que você selecionou (desmarque e marque um mapa para mandá-lo para o fim). Todo mapa é jogado, seja qual for o placar; um round faca decide os lados em cada um.'],
        ['All {n} maps in a random order, with random starting sides. Every map is played whatever the score.', 'Todos os {n} mapas em ordem sorteada, com lados iniciais sorteados. Todo mapa é jogado, seja qual for o placar.'],
        ['All {n} map in a random order, with random starting sides. Every map is played whatever the score.', '{n} mapa, com lado inicial sorteado. É jogado seja qual for o placar.'],
        ['All {n} maps, no bans: the picks set the order, then each team gets a side choice. Every map is played whatever the score.', 'Todos os {n} mapas, sem bans: os picks definem a ordem, depois cada time escolhe um lado. Todo mapa é jogado, seja qual for o placar.'],
        ['All {n} map, no bans: then each team gets a side choice. Every map is played whatever the score.', '{n} mapa, sem bans: um time escolhe o lado. É jogado seja qual for o placar.'],
        ['goes to a knife round on {map}', 'vai para o round faca em {map}'], ['starts {side} on {map}', 'começa {side} em {map}'],
        ['banned {map}', 'baniu {map}'], ['picked {map}', 'escolheu {map}'], ['Ban {map}', 'Banir {map}'], ['Pick {map}', 'Escolher {map}'],
        ['{a} {x} – {y} {b} · {f} · Map {n}: {map} is next', '{a} {x} – {y} {b} · {f} · Mapa {n}: {map} é o próximo'],
        [' · {f} · Map {n}: {map} is next', ' · {f} · Mapa {n}: {map} é o próximo'],
        ['{f} needs at least {n} map{s}.', '{f} precisa de pelo menos {n} mapa{s}.'],
        // matches
        ['{n} of {t} matches', '{n} de {t} partidas'], ['{n} matches', '{n} partidas'], ['Rounds ({n})', 'Rounds ({n})'], ['Show all {n} demos', 'Mostrar as {n} demos'],
        ['{n} test demo(s) hidden', '{n} demo(s) de teste oculta(s)'], ['Delete match + demo ({s})', 'Apagar partida + demo ({s})'],
        ['Delete the demo file ({s})? This cannot be undone.', 'Apagar o arquivo da demo ({s})? Não dá para desfazer.'], ['Delete this demo ({s})? This cannot be undone.', 'Apagar esta demo ({s})? Não dá para desfazer.'],
        ['Download demo · {d}', 'Baixar demo · {d}'], ['Download · {d}', 'Baixar · {d}'], ['Demo {t} · {d}', 'Demo {t} · {d}'],
        ['{d} · {n} rounds · {m} min', '{d} · {n} rounds · {m} min'], ['Round {n} · saved here when the round ends', 'Round {n} · salvo aqui quando o round acabar'],
        [' · no restore points', ' · sem pontos de restauração'], [' · restore points R{a}-R{b} only', ' · pontos de restauração só de R{a} a R{b}'],
        ['The server must be running on {map}. The current round is replaced for everyone.', 'O servidor precisa estar ligado em {map}. O round atual é substituído para todos.'],
        // friends' page
        ['Connected · {n}s spectator delay', 'Conectado · atraso de {n}s para espectadores'], ['{side} won the knife', '{side} venceu a faca'], ['Bomb planted · {site}', 'Bomba plantada · {site}'],
        ['Stats are unavailable: {e}', 'Estatísticas indisponíveis: {e}'], ['{n} public match. Updated {t}.', '{n} partida pública. Atualizado às {t}.'],
        ['Showing {n} of {m} matches. Updated {t}.', 'Mostrando {n} de {m} partidas. Atualizado às {t}.'],
        ['{n} public matches. Updated {t}.', '{n} partidas públicas. Atualizado às {t}.'], ['{p} planted · {d} defused', '{p} plantadas · {d} desarmadas'],
        ['{k} kills · {map}', '{k} abates · {map}'], ['{k} · {hs}% HS', '{k} · {hs}% HS'], ['{n} match · {r} rounds avg', '{n} partida · média de {r} rounds'],
        ['{n} matches · {r} rounds avg', '{n} partidas · média de {r} rounds'], ['{a} starts CT · {b} starts T', '{a} começa CT · {b} começa T'],
        ['{a} starts CT · {b} starts T (knife)', '{a} começa CT · {b} começa T (faca)'], ['Played {a}–{b} (CT–T)', 'Jogado {a}–{b} (CT–T)'], ['{team} won {a}–{b}', '{team} venceu {a}–{b}'],
        ['{f} drawn at random from {n} maps.', '{f} sorteada entre {n} mapas.'], ['{f} from {n} maps. The host bans and picks in the app; it updates here live.', '{f} com {n} mapas. O host bane e escolhe no app; atualiza aqui ao vivo.'],
        ['Drawn · {side}', 'Sorteado · {side}'], ['Decider · {side}', 'Decisivo · {side}'], ['{team} wins', '{team} vence'], ['{a} vs {b} · {f}', '{a} vs {b} · {f}'],
        ['Live scoreboard, only on my home network: {u}', 'Placar ao vivo, só na rede da minha casa: {u}'], ['Join + live scoreboard: {u}', 'Entrar + placar ao vivo: {u}'],
        ['Or paste in the CS2 console (~): {c}', 'Ou cole no console do CS2 (~): {c}'],
        ['Knife round for sides', 'Round faca para os lados'], ['Side to be chosen', 'Lado a definir'],
    ];

    const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Most specific first (more fixed text), so "{n} map won" wins over "{team} won".
    const compiled = PATTERNS.map(([en, pt]) => [en.trim(), pt.trim()]).sort((a, b) => b[0].replace(/\{\w+\}/g, '').length - a[0].replace(/\{\w+\}/g, '').length).map(([en, pt]) => {
        const names = [];
        const source = en.split(/(\{\w+\})/).map((part) => {
            const m = part.match(/^\{(\w+)\}$/);
            if (!m) return escape(part);
            names.push(m[1]);
            return '(.+?)';
        }).join('');
        return { re: new RegExp(`^${source}$`), names, pt };
    });

    const HOST_STORE = 'lanhost-lang-host';
    const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
    const write = (key, v) => { try { localStorage.setItem(key, v); } catch { /* private mode */ } };
    // An explicit choice (STORE) wins; else the host's default as last seen (HOST_STORE); else English.
    const norm = (v) => (v === 'pt-BR' ? 'pt-BR' : v === 'en' ? 'en' : null);
    let lang = norm(read(STORE)) ?? norm(read(HOST_STORE)) ?? 'en';

    /** Translates one English text (keeps the surrounding whitespace). English in → English out when lang is 'en'. */
    function t(text, depth = 0) {
        if (lang !== 'pt-BR' || typeof text !== 'string' || !/[A-Za-z]/.test(text) || depth > 3) return text;
        const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
        const core = m[2].replace(/\s+/g, ' ');
        let out = EXACT[core];
        if (out === undefined) {
            for (const c of compiled) {
                const r = core.match(c.re);
                if (!r) continue;
                out = c.pt.replace(/\{(\w+)\}/g, (_, k) => {
                    const v = r[c.names.indexOf(k) + 1] ?? '';
                    return t(v, depth + 1);
                });
                break;
            }
        }
        return out === undefined ? text : m[1] + out + m[3];
    }

    // Field hints only: the same words as data (a team called "Team A") are not translated.
    const ATTR_ONLY = { 'Team A': 'Time A', 'Team B': 'Time B' };

    // Never translated: user content (player/team names), commands, logs, form fields.
    const SKIP = 'script,style,code,textarea,input,.n,.who,.team-name,td.name,.pname,.terminal-log,.share-url,.public-url,[data-no-i18n]';
    const ATTRS = ['title', 'placeholder', 'aria-label', 'alt', 'data-title'];

    // What this file wrote, per node/attribute: our own output is never translated again (the observer sees
    // that write too; "Ban e pick" would otherwise match "{team} pick" and turn into "pick de Ban e").
    const wroteText = new WeakMap();
    const wroteAttr = new WeakMap();
    function textNode(node) {
        const parent = node.parentElement;
        if (!parent || parent.closest(SKIP) || wroteText.get(node) === node.data) return;
        const next = t(node.data);
        if (next !== node.data) {
            wroteText.set(node, next);
            node.data = next;
        }
    }
    function attrs(elem) {
        if (elem.closest && elem.closest('[data-no-i18n]')) return;
        for (const a of ATTRS) {
            const v = elem.getAttribute && elem.getAttribute(a);
            if (!v) continue;
            const mine = wroteAttr.get(elem);
            if (mine && mine[a] === v) continue;
            const next = lang === 'pt-BR' && ATTR_ONLY[v] ? ATTR_ONLY[v] : t(v);
            if (next !== v) {
                wroteAttr.set(elem, { ...(mine ?? {}), [a]: next });
                elem.setAttribute(a, next);
            }
        }
    }
    function walk(root) {
        if (root.nodeType === 3) return textNode(root);
        if (root.nodeType !== 1) return;
        attrs(root);
        const it = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
        for (let n = it.nextNode(); n; n = it.nextNode()) {
            if (n.nodeType === 3) textNode(n);
            else attrs(n);
        }
    }

    let observer = null;
    function start() {
        if (lang !== 'pt-BR' || observer) return;
        document.documentElement.lang = 'pt-BR';
        observer = new MutationObserver((mutations) => {
            for (const m of mutations) {
                if (m.type === 'childList') m.addedNodes.forEach(walk);
                else if (m.type === 'characterData') textNode(m.target);
                else if (m.type === 'attributes') attrs(m.target);
            }
        });
        observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
        if (document.body) walk(document.body);
        document.title = t(document.title);
        // Native dialogs get the translated text too.
        const { confirm: c, alert: a, prompt: p } = window;
        window.confirm = (msg) => c.call(window, t(String(msg)));
        window.alert = (msg) => a.call(window, t(String(msg)));
        window.prompt = (msg, def) => p.call(window, t(String(msg)), def);
    }

    /** Explicit choice; reloads the page when it changes the language (the reload brings the English texts back). */
    function setLang(next) {
        next = norm(next) ?? 'en';
        write(STORE, next);
        if (next !== lang) location.reload();
    }
    /** The host's default (friends' page): followed unless this browser made its own choice. */
    function setHostDefault(next) {
        next = norm(next) ?? 'en';
        write(HOST_STORE, next);
        if (!norm(read(STORE)) && next !== lang) location.reload();
    }

    window.I18N = { t, setLang, setHostDefault, start, lang: () => lang, locale: () => (lang === 'pt-BR' ? 'pt-BR' : 'en-US') };
    start();
})();
