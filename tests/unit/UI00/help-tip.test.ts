import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const compiler = await createServer({ configFile: fileURLToPath(new URL('../../../apps/web/vite.config.ts', import.meta.url)), server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }, logLevel: 'silent' });
after(async () => { await compiler.close(); });
const { Help } = await compiler.ssrLoadModule('/src/shell/Help.ts');
const { PaneTabs } = await compiler.ssrLoadModule('/src/shell/PaneTabs.tsx');

test('풍선 도움말은 이름 있는 버튼과 연결된 tooltip으로 설명을 제공한다', () => {
  const html = renderToStaticMarkup(h(Help, null, '설명 본문'));
  const id = /aria-describedby="([^"]+)"/.exec(html)?.[1];
  assert(id);
  assert.match(html, /<button type="button"[^>]*aria-label="설명"/);
  assert(html.includes(`id="${id}" role="tooltip" popover="auto"`), html);
  assert.match(html, />설명 본문<\/span>/);
  assert(!html.includes('ⓘ'));
});

test('제목이 없는 자리의 도움말은 보이는 이름을 쓴다', () => {
  const html = renderToStaticMarkup(h(Help, { showLabel: true, children: '본문' }));
  assert(!html.includes('aria-label'));
  assert.match(html, /<\/svg>설명<\/button>/);
});

test('탭은 숨긴 구역의 내용도 유지하고 첫 구역만 표시한다', () => {
  const html = renderToStaticMarkup(h(PaneTabs, { label: '작업', tabs: [{ id: 'a', label: '가', content: '첫째' }, { id: 'b', label: '나', content: h('input', { defaultValue: '입력값' }) }] }));
  assert.equal(html.match(/aria-pressed="true"/g)?.length, 1);
  assert.equal(html.match(/hidden=""/g)?.length, 1);
  assert(html.includes('첫째') && html.includes('입력값'));
});

test('화면 코드에 글자 ⓘ 아이콘과 title 설명을 다시 쓰지 않는다', () => {
  const root = new URL('../../../apps/web/src/', import.meta.url);
  for (const name of readdirSync(root, { recursive: true }) as string[])
    if (/\.tsx?$/.test(name)) assert(!/>\s*ⓘ\s*</.test(readFileSync(new URL(name, root), 'utf8')), name);
});
