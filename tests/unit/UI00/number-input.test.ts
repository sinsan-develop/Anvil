import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { stepNumberEdit, type NumberEdit } from '../../../apps/web/src/shell/NumberInput.ts';

const positive = (value: number) => Number.isSafeInteger(value) && value > 0;
function field(start: number, accept?: (value: number) => boolean) {
  let value = start, edit: NumberEdit | null = null;
  const run = (event: Parameters<typeof stepNumberEdit>[1]) => { const next = stepNumberEdit(edit, event, value, accept); edit = next.edit; if (next.emit !== null) value = next.emit; };
  return { type: (...texts: string[]) => texts.forEach(text => run({ type: 'change', text })), blur: () => run({ type: 'blur' }), shown: () => edit?.text ?? String(value), value: () => value };
}

test('숫자를 모두 지우고 새 값을 입력하면 그 값만 남는다', () => {
  const x = field(240);
  x.type('24', '2', ''); assert.equal(x.shown(), '');
  x.type('2', '20', '200'); x.blur();
  assert.equal(x.value(), 200); assert.equal(x.shown(), '200');
});

test('빈칸이나 쓸 수 없는 값으로 떠나면 입력 전 값으로 되돌린다', () => {
  const x = field(240); x.type('24', '2', ''); x.blur();
  assert.equal(x.value(), 240); assert.equal(x.shown(), '240');
  const attempts = field(3, positive); attempts.type('', '0'); assert.equal(attempts.shown(), '0'); assert.equal(attempts.value(), 3); attempts.blur();
  assert.equal(attempts.shown(), '3');
  attempts.type('', '5'); attempts.blur(); assert.equal(attempts.value(), 5);
});

test('음수를 입력할 수 있다', () => { const x = field(0); x.type('', '-5', '-50'); x.blur(); assert.equal(x.value(), -50); });

test('본문 칸은 넓은 흐름도에 밀려 화면보다 넓어지지 않는다', () => {
  const css = readFileSync(new URL('../../../apps/web/src/styles/app.css', import.meta.url), 'utf8');
  assert.match(/\.main-frame\{([^}]*)\}/.exec(css)![1]!, /grid-template-columns:minmax\(0,1fr\)/);
});
