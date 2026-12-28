import { createElement as h, useState } from 'react';

export interface NumberEdit { text: string; start: number }
export type NumberEditEvent = { type: 'change'; text: string } | { type: 'blur' };
const readNumber = (text: string, accept: (value: number) => boolean) => {
  const value = text.trim() === '' ? NaN : Number(text);
  return Number.isFinite(value) && accept(value) ? value : null;
};
/** 입력 중인 글자를 그대로 두고, 쓸 수 있는 숫자일 때만 값을 알린다. 못 쓰는 글자로 칸을 떠나면 입력 전 값으로 되돌린다. */
export function stepNumberEdit(edit: NumberEdit | null, event: NumberEditEvent, value: number, accept: (value: number) => boolean = () => true): { edit: NumberEdit | null; emit: number | null } {
  if (event.type === 'change') return { edit: { text: event.text, start: edit?.start ?? value }, emit: readNumber(event.text, accept) };
  const restore = edit && readNumber(edit.text, accept) === null && edit.start !== value;
  return { edit: null, emit: restore ? edit.start : null };
}

export function NumberInput({ value, onChange, accept, ...rest }: { value: number; onChange: (value: number) => void; accept?: (value: number) => boolean; id?: string; min?: number; step?: number }) {
  const [edit, setEdit] = useState<NumberEdit | null>(null);
  const apply = (event: NumberEditEvent) => {
    const next = stepNumberEdit(edit, event, value, accept);
    setEdit(next.edit); if (next.emit !== null) onChange(next.emit);
  };
  return h('input', { ...rest, type: 'number', value: edit?.text ?? value, onChange: event => apply({ type: 'change', text: event.target.value }), onBlur: () => apply({ type: 'blur' }) });
}
