import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Socket } from 'node:net';
import { test } from 'node:test';
import { Pool } from 'pg';
import { watchDatabase } from '../../../apps/server/main.ts';

const message = (type: string, body: Buffer) => { const size = Buffer.alloc(4); size.writeInt32BE(body.length + 4); return Buffer.concat([Buffer.from(type), size, body]); };
const ready = Buffer.concat([message('R', Buffer.alloc(4)), message('Z', Buffer.from('I'))]);

test('작업 중인 DB 연결이 끊겨도 서버는 꺼지지 않고, 그 요청만 실패하고, 다음 연결은 된다', async t => {
  const sockets: Socket[] = [], server = createServer(socket => { sockets.push(socket); socket.on('error', () => {}); socket.once('data', () => socket.write(ready)); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const lines: unknown[] = [], uncaught: unknown[] = [], catching = (error: unknown) => uncaught.push(error);
  t.mock.method(console, 'error', (line: unknown) => { lines.push(line); });
  process.prependListener('uncaughtException', catching);
  const pool = new Pool({ host: '127.0.0.1', port: (server.address() as { port: number }).port, user: 'qa', database: 'qa' });
  try {
    watchDatabase(pool);
    const busy = await pool.connect(), idle = await pool.connect(); idle.release();
    const failed = assert.rejects(busy.query('SELECT 1'));
    for (const socket of sockets) socket.destroy();
    await failed; await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(uncaught, []); busy.release();
    const next = await pool.connect(); next.release();
    assert.equal(sockets.length, 3); assert.deepEqual(new Set(lines), new Set(['ANVIL_DATABASE_CONNECTION_UNAVAILABLE']));
  } finally { process.removeListener('uncaughtException', catching); for (const socket of sockets) socket.destroy(); await pool.end().catch(() => {}); server.close(); }
});
