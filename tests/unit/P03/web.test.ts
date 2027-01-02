import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { buildApp } from '../../../apps/server/app.ts';

test('실제 build 화면·동일 origin 자산을 제공하며 API/임의파일로 fallback하지 않는다', async () => {
  const app = buildApp({}, new URL('../../../apps/web/dist/', import.meta.url));
  try {
    const html = await app.inject({ url: '/', headers: { accept: 'text/html' } });
    assert.equal(html.statusCode, 200);
    assert.match(html.headers['content-type'] ?? '', /text\/html/);
    assert.match(html.headers['content-security-policy'] ?? '', /connect-src 'self'/);
    const script = html.body.match(/src="(\/assets\/[^" ]+\.js)"/)?.[1];
    assert.ok(script);
    const js = await app.inject({ url: script });
    assert.equal(js.statusCode, 200);
    assert.match(js.headers['content-type'] ?? '', /javascript/);
    for (const url of ['/api/v1/missing', '/.git/config', '/assets/%2e%2e%2fpackage.json']) {
      assert.equal((await app.inject({ url })).statusCode, 404);
    }
  } finally { await app.close(); }
});

test('브라우저가 gzip을 받겠다고 할 때만 JS와 CSS를 압축하고 나머지 응답은 그대로 둔다', async () => {
  const root = await mkdtemp(join(tmpdir(), 'anvil-web-')), bytes = Buffer.from('한글 내용 '.repeat(500));
  await mkdir(join(root, 'assets')); await writeFile(join(root, 'index.html'), bytes);
  for (const name of ['a.js', 'a.css', 'a.woff2']) await writeFile(join(root, 'assets', name), bytes);
  const app = buildApp({}, pathToFileURL(root + '/')), get = (url: string, encoding?: string) => app.inject({ url, headers: encoding === undefined ? {} : { 'accept-encoding': encoding } });
  try {
    const both = await Promise.all([get('/assets/a.js', 'gzip, br'), get('/assets/a.js', 'gzip, br'), get('/assets/a.css', 'br, GZIP;q=0.5')]);
    for (const [i, r] of both.entries()) {
      assert.equal(r.statusCode, 200); assert.equal(r.headers['content-encoding'], 'gzip', String(i)); assert.equal(r.headers.vary, 'accept-encoding');
      assert.ok(r.rawPayload.length < bytes.length); assert.deepEqual(gunzipSync(r.rawPayload), bytes);
      assert.match(String(r.headers['content-type']), i < 2 ? /javascript/ : /text\/css/); assert.equal(r.headers['cache-control'], 'no-store'); assert.equal(r.headers['x-content-type-options'], 'nosniff');
    }
    for (const encoding of [undefined, '', 'br', '*', 'gzip;q=0', 'gzip; q=0.000', 'xgzip']) {
      const r = await get('/assets/a.js', encoding); assert.equal(r.headers['content-encoding'], undefined, String(encoding)); assert.equal(r.headers.vary, 'accept-encoding'); assert.deepEqual(r.rawPayload, bytes);
    }
    for (const url of ['/', '/assets/a.woff2', '/assets/none.js', '/api/v1/health']) assert.equal((await get(url, 'gzip')).headers['content-encoding'], undefined, url);
    assert.equal((await get('/assets/none.js', 'gzip')).statusCode, 404); assert.deepEqual((await get('/assets/a.woff2', 'gzip')).rawPayload, bytes);
  } finally { await app.close(); await rm(root, { recursive: true }); }
});
