import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// 소스 색 코드 기준 대비다. 실제 렌더링 대비(opacity·글꼴·겹침)는 브라우저 검수로 별도 확인한다.
const css = (name: string) => readFileSync(new URL('../../../apps/web/src/styles/' + name, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...(css('tokens.css') + '\n' + css('app.css')).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
  selectors: selector!.split(',').map(s => s.trim()),
  declarations: new Map(body!.split(';').map(d => d.split(':')).filter(p => p.length >= 2).map(([k, ...v]) => [k!.trim(), v.join(':').trim()])),
}));

function declaration(selector: string, property: string) {
  const values = rules.filter(r => r.selectors.includes(selector) && r.declarations.has(property)).map(r => r.declarations.get(property)!);
  assert.equal(values.length, 1, `${selector} { ${property} } 선언은 하나여야 합니다: ${values.join(' | ')}`);
  return values[0]!;
}
function color(value: string): string {
  const variable = /^var\((--[\w-]+)\)$/.exec(value.trim());
  if (variable) return color(declaration(':root', variable[1]!));
  assert.match(value.trim(), /^#[\da-f]{6}$/i, `해석할 수 없는 색: ${value}`);
  return value.trim();
}
const lineColor = (value: string) => color(value.trim().split(/\s+/).at(-1)!);
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function ratio(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const surfaces = Object.fromEntries(['--color-bg', '--color-bg-soft', '--color-surface', '--color-surface-alt'].map(name => [name, color(`var(${name})`)]));
const text = color(declaration(':root', 'color'));

test('본문·보조·링크·경고 글자와 버튼 글자는 4.5:1 이상이다', () => {
  const foregrounds = { text, muted: color('var(--color-text-muted)'), link: color(declaration('a', 'color')), accent: color('var(--color-accent)'), success: color('var(--color-success)'), warning: color('var(--color-warning)'), danger: color('var(--color-danger)') };
  for (const [fg, fgColor] of Object.entries(foregrounds))
    for (const [bg, bgColor] of Object.entries(surfaces))
      assert(ratio(fgColor, bgColor) >= 4.5, `${fg} ${fgColor} / ${bg} ${bgColor} = ${ratio(fgColor, bgColor).toFixed(2)}`);
  const buttons = { button: color(declaration('button', 'background')), hover: color(declaration('button:hover', 'background')), primary: color(declaration('.primary', 'background')), 'primary hover': color(declaration('.primary:hover', 'background')) };
  for (const [name, background] of Object.entries(buttons))
    assert(ratio(text, background) >= 4.5, `버튼 글자 / ${name} ${background} = ${ratio(text, background).toFixed(2)}`);
});

test('버튼·도움말 경계와 초점 표시는 배경에 대해 3:1 이상이다', () => {
  const boundaries = {
    'button border': lineColor(declaration('button', 'border')),
    '도움말 ⓘ 아이콘': color(declaration('.help-tip .help-tip-trigger', 'color')),
    '풍선 도움말 border': lineColor(declaration('.help-tip-bubble', 'border')),
    'button focus': lineColor(declaration('button:focus-visible', 'outline')),
    'summary focus': lineColor(declaration('summary:focus-visible', 'outline')),
  };
  for (const [name, value] of Object.entries(boundaries))
    for (const [bg, bgColor] of Object.entries(surfaces))
      assert(ratio(value, bgColor) >= 3, `${name} ${value} / ${bg} ${bgColor} = ${ratio(value, bgColor).toFixed(2)}`);
});

test('공통 입력 양식(.auth-form)의 입력·선택·여러 줄 입력 경계는 배경에 대해 3:1 이상이다', () => {
  const fields = rules.flatMap(r => r.selectors.filter(s => /^\.auth-form\s.*\b(input|select|textarea)\b/.test(s) && r.declarations.has('border')).map(s => [s, lineColor(r.declarations.get('border')!)] as const));
  for (const required of ['.auth-form input:not([type=checkbox])', '.auth-form textarea'])
    assert(fields.some(([s]) => s === required), `${required} 경계 규칙이 필요합니다`);
  for (const [selector, value] of fields)
    for (const [bg, bgColor] of Object.entries(surfaces))
      assert(ratio(value, bgColor) >= 3, `${selector} border ${value} / ${bg} ${bgColor} = ${ratio(value, bgColor).toFixed(2)}`);
});

test('공통 목록 도구줄 입력·선택과 링크 버튼 경계는 배경에 대해 3:1 이상이다', () => {
  for (const selector of ['.project-toolbar input', '.project-toolbar select', '.button-link']) {
    const value = lineColor(declaration(selector, 'border'));
    for (const [bg, bgColor] of Object.entries(surfaces))
      assert(ratio(value, bgColor) >= 3, `${selector} border ${value} / ${bg} ${bgColor} = ${ratio(value, bgColor).toFixed(2)}`);
  }
});

test('공통 focus-visible 표시 규칙은 select도 같은 outline으로 포함한다', () => {
  const shared = rules.filter(r => r.selectors.includes('button:focus-visible') && r.declarations.has('outline'));
  assert.equal(shared.length, 1, '공통 focus-visible 규칙은 하나여야 합니다');
  for (const selector of ['button:focus-visible', 'a:focus-visible', 'input:focus-visible', 'textarea:focus-visible', 'select:focus-visible', 'summary:focus-visible'])
    assert(shared[0]!.selectors.includes(selector), `${selector}가 공통 focus-visible 규칙에 없습니다`);
});
