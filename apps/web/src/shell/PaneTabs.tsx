import { useId, useState, type ReactNode } from 'react';

export interface PaneTab { id: string; label: string; content: ReactNode }
/** 한 화면에 다 들어가지 않는 작업을 나눈다. 숨긴 구역도 그대로 두어 입력·선택·진행 상태를 유지한다. */
export function PaneTabs({ label, tabs }: { label: string; tabs: PaneTab[] }) {
  const base = useId();
  const [chosen, setChosen] = useState<string | null>(null);
  const active = tabs.some(tab => tab.id === chosen) ? chosen : tabs[0]?.id;
  return <div className="pane-tabs">
    <div className="pane-tab-list" role="group" aria-label={label}>
      {tabs.map(tab => <button key={tab.id} type="button" aria-pressed={tab.id === active} aria-controls={base + tab.id} onClick={() => setChosen(tab.id)}>{tab.label}</button>)}
    </div>
    {tabs.map(tab => <div key={tab.id} className="pane-tab-panel" id={base + tab.id} hidden={tab.id !== active}>{tab.content}</div>)}
  </div>;
}
