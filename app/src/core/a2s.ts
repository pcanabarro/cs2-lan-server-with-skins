import dgram from 'node:dgram';

export interface A2SInfo { name: string; map: string; players: number; maxPlayers: number; bots: number }

export function parseA2SInfo(packet: Buffer): A2SInfo {
  if (packet.length < 6 || packet.readInt32LE(0) !== -1 || packet[4] !== 0x49) throw new Error('Invalid A2S_INFO packet.');
  let pos = 6;
  const string = () => {
    const end = packet.indexOf(0, pos);
    if (end < 0) throw new Error('Truncated A2S string.');
    const value = packet.toString('utf8', pos, end); pos = end + 1; return value;
  };
  const name = string(); const map = string(); string(); string();
  if (pos + 9 > packet.length) throw new Error('Truncated A2S player data.');
  pos += 2; // app id
  const players = packet[pos++]; const maxPlayers = packet[pos++]; const bots = packet[pos];
  return { name, map, players, maxPlayers, bots };
}

/** Local instance only. Supports Valve's challenge; malformed/split responses fail to RCON fallback. */
export function queryA2S(port = 27015, timeoutMs = 1500): Promise<A2SInfo> {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || timeoutMs <= 0) return Promise.reject(new Error('Invalid A2S target.'));
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const query = Buffer.concat([Buffer.from('ffffffff54', 'hex'), Buffer.from('Source Engine Query\0')]);
    let settled = false; let challenged = false;
    const finish = (err: Error | null, info?: A2SInfo) => {
      if (settled) return; settled = true; clearTimeout(timer);
      try { socket.close(); } catch { /* A synchronous send error can precede socket binding. */ }
      if (err) reject(err); else resolve(info!);
    };
    const timer = setTimeout(() => finish(new Error('A2S timed out.')), timeoutMs);
    socket.on('error', (err) => finish(err));
    socket.on('message', (packet, remote) => {
      if (remote.address !== '127.0.0.1' || remote.port !== port) return;
      if (packet.length === 9 && packet.readInt32LE(0) === -1 && packet[4] === 0x41 && !challenged) {
        challenged = true;
        socket.send(Buffer.concat([query, packet.subarray(5)]), port, '127.0.0.1', (err) => { if (err) finish(err); });
        return;
      }
      try { finish(null, parseA2SInfo(packet)); } catch (err) { finish(err as Error); }
    });
    socket.send(query, port, '127.0.0.1', (err) => { if (err) finish(err); });
  });
}
