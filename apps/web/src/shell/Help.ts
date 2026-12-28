import { createElement as h, useEffect, useId, useRef, type FocusEvent, type PointerEvent, type ReactNode } from 'react';

/**
 * 제목·항목 옆 ⓘ 풍선 도움말. PC는 마우스·키보드 초점, 터치는 누르기로 연다.
 * 닫기(Esc·바깥 누르기)는 브라우저의 popover가 처리한다. 상태나 오류 안내에는 쓰지 않는다.
 */
export function Help({ children, label = '설명', showLabel = false }: { children?: ReactNode; label?: string; showLabel?: boolean }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keep = () => { if (closing.current) clearTimeout(closing.current); closing.current = null; };
  const hide = () => { keep(); if (bubble.current?.matches(':popover-open')) bubble.current.hidePopover(); };
  // 풍선 안으로 마우스를 옮겨 읽을 수 있게 잠시 뒤에 닫는다.
  const leave = () => { keep(); closing.current = setTimeout(hide, 160); };
  const show = () => {
    keep();
    const box = bubble.current, anchor = trigger.current;
    if (!box?.showPopover || !anchor || box.matches(':popover-open')) return;
    box.showPopover();
    const gap = 8, a = anchor.getBoundingClientRect(), b = box.getBoundingClientRect();
    const below = a.bottom + gap + b.height <= innerHeight - gap;
    box.style.left = Math.max(gap, Math.min(a.left - 12, innerWidth - b.width - gap)) + 'px';
    box.style.top = Math.max(gap, below ? a.bottom + gap : a.top - gap - b.height) + 'px';
    // 본문이 움직이면 풍선이 엉뚱한 자리에 남지 않게 닫는다.
    addEventListener('scroll', event => { if (event.target !== box) hide(); }, { capture: true, once: true });
  };
  useEffect(() => keep, []);
  return h('span', { className: 'help-tip' },
    h('button', {
      ref: trigger, type: 'button', className: showLabel ? 'help-tip-trigger with-label' : 'help-tip-trigger',
      'aria-label': showLabel ? undefined : label, 'aria-describedby': id,
      onPointerEnter: (event: PointerEvent) => { if (event.pointerType === 'mouse') show(); },
      onPointerLeave: (event: PointerEvent) => { if (event.pointerType === 'mouse') leave(); },
      onFocus: (event: FocusEvent<HTMLButtonElement>) => { if (event.currentTarget.matches?.(':focus-visible')) show(); },
      onBlur: hide,
      onClick: show,
    }, h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true, focusable: false }, h('circle', { cx: 8, cy: 8, r: 6.75 }), h('path', { d: 'M8 7.25v3.75M8 4.75v.5' })), showLabel ? label : null),
    h('span', { ref: bubble, id, role: 'tooltip', popover: 'auto', className: 'help-tip-bubble', onPointerEnter: keep, onPointerLeave: leave }, children));
}
