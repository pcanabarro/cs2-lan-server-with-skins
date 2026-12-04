import dgram from 'node:dgram';
import { describe, expect, it } from 'vitest';
import { queryA2S } from '../src/core/a2s.js';

describe('A2S local query', () => {
  it('responds to a Valve challenge before reading info', async () => {
    const server = dgram.createSocket('udp4');
    server.bind(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
    const port = server.address().port;
    let challenged = false;
    const challenge = Buffer.from([1, 2, 3, 4]);
    server.on('message', (packet, remote) => {
      if (!challenged) { challenged = true; server.send(Buffer.concat([Buffer.from('ffffffff41', 'hex'), challenge]), remote.port, remote.address); }
      else {
        expect(packet.subarray(-4)).toEqual(challenge);
        const info = Buffer.concat([Buffer.from([255, 255, 255, 255, 0x49, 17]), Buffer.from('Fixture\0de_nuke\0csgo\0CS2\0'), Buffer.from([218, 2, 2, 10, 0, 100, 119, 0, 1])]);
        server.send(info, remote.port, remote.address);
      }
    });
    try { expect(await queryA2S(port)).toMatchObject({ map: 'de_nuke', players: 2 }); }
    finally { server.close(); }
  });
  it('times out cleanly when no info response arrives', async () => {
    const server = dgram.createSocket('udp4'); server.bind(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    try { await expect(queryA2S(server.address().port, 25)).rejects.toThrow(/timed out/); }
    finally { server.close(); }
  });
});
