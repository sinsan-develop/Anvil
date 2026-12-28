import { Help } from '../../shell/Help.ts';
import { NumberInput } from '../../shell/NumberInput.ts';
import { useId, useState } from 'react';
import type { MethodologyEdge, MethodologyGraph } from '../../../../../contracts/methodologies.ts';
import { ConditionEditor } from './ConditionEditor.tsx';

export function GraphRelationsEditor({ graph, onChange }: { graph: MethodologyGraph; onChange: (graph: MethodologyGraph) => void }) {
  const id = useId(), [selectedIndex, setSelectedIndex] = useState(0);
  const edgeIndex = Math.min(selectedIndex, Math.max(0, graph.edges.length - 1)), edge = graph.edges[edgeIndex];
  function patchEdge(patch: Partial<MethodologyEdge>) { if (edge) onChange({ ...graph, edges: graph.edges.map((value, index) => index === edgeIndex ? { ...value, ...patch } : value) }); }
  function add() {
    const edgeId = 'E-' + crypto.randomUUID().slice(0, 8);
    onChange({ ...graph, edges: [...graph.edges, { edgeId, fromNodeId: graph.entryNodeId || graph.nodes[0]?.nodeId || '', toNodeId: graph.nodes.at(-1)?.nodeId ?? '', kind: 'SEQUENCE', condition: null, reason: '' }] }); setSelectedIndex(graph.edges.length);
  }
  function kind(value: MethodologyEdge['kind']) {
    if (!edge) return;
    const next = { ...edge, kind: value };
    if (value === 'REWORK') next.retryPolicy ??= { maxAttempts: 3, counting: 'SAME_FAILURE_FINGERPRINT', onExhausted: 'USER_DECISION' };
    else delete next.retryPolicy;
    onChange({ ...graph, edges: graph.edges.map((item, index) => index === edgeIndex ? next : item) });
  }
  function missingNode(value: string) {
    return value && !graph.nodes.some(node => node.nodeId === value) ? <option value={value} disabled>없는 단계: {value}</option> : null;
  }
  return <details open><summary>단계 연결·시작/종료·재작업</summary>
    <label htmlFor={id + '-entry'}>시작 단계</label><select id={id + '-entry'} value={graph.entryNodeId} onChange={event => onChange({ ...graph, entryNodeId: event.target.value })}><option value="">미지정</option>{missingNode(graph.entryNodeId)}{graph.nodes.map(node => <option key={node.nodeId} value={node.nodeId}>{node.name || node.nodeId}</option>)}</select>
    <div>{graph.nodes.map(node => <label key={node.nodeId}><input type="checkbox" checked={graph.terminalNodeIds.includes(node.nodeId)} onChange={event => onChange({ ...graph, terminalNodeIds: event.target.checked ? [...graph.terminalNodeIds, node.nodeId] : graph.terminalNodeIds.filter(value => value !== node.nodeId) })} />{node.name || node.nodeId} 종료 단계</label>)}</div>
    <ul aria-label="보완할 종료 참조">{graph.terminalNodeIds.map((nodeId, index) => {
      const issue = nodeId === '' ? '빈 ID' : !graph.nodes.some(node => node.nodeId === nodeId) ? '없는 단계' : graph.terminalNodeIds.indexOf(nodeId) !== index ? '중복 ID' : null;
      return issue ? <li key={index}>종료 참조 {index + 1}: <span>{nodeId === '' ? '(빈 ID)' : nodeId}</span> · {issue} <button type="button" aria-label={`종료 참조 ${index + 1} 제거`} onClick={() => onChange({ ...graph, terminalNodeIds: graph.terminalNodeIds.filter((_, itemIndex) => itemIndex !== index) })}>이 종료 참조 제거</button></li> : null;
    })}</ul>
    <button disabled={!graph.nodes.length} onClick={add}>단계 연결 추가</button>
    {graph.edges.length ? <><label htmlFor={id + '-edge'}>편집할 연결</label><select id={id + '-edge'} value={edgeIndex} onChange={event => setSelectedIndex(Number(event.target.value))}>{graph.edges.map((value, index) => <option key={index} value={index}>{value.edgeId}: {value.fromNodeId} → {value.toNodeId}</option>)}</select></> : <p>연결이 없습니다. 단계가 여러 개면 필요한 순서·조건을 연결하세요.</p>}
    {edge ? <div className="graph-fields"><label htmlFor={id + '-from'}>연결 출발 단계</label><select id={id + '-from'} value={edge.fromNodeId} onChange={event => patchEdge({ fromNodeId: event.target.value })}><option value="">미지정</option>{missingNode(edge.fromNodeId)}{graph.nodes.map(node => <option key={node.nodeId} value={node.nodeId}>{node.name || node.nodeId}</option>)}</select>
      <label htmlFor={id + '-to'}>연결 도착 단계</label><select id={id + '-to'} value={edge.toNodeId} onChange={event => patchEdge({ toNodeId: event.target.value })}><option value="">미지정</option>{missingNode(edge.toNodeId)}{graph.nodes.map(node => <option key={node.nodeId} value={node.nodeId}>{node.name || node.nodeId}</option>)}</select>
      <label htmlFor={id + '-kind'}>연결 유형</label><select id={id + '-kind'} value={edge.kind} onChange={event => kind(event.target.value as MethodologyEdge['kind'])}><option value="SEQUENCE">순서</option><option value="BRANCH">조건 분기</option><option value="JOIN">합류 연결</option><option value="REWORK">재작업·반복</option></select>
      <label htmlFor={id + '-reason'}>연결 이유</label><textarea id={id + '-reason'} value={edge.reason} onChange={event => patchEdge({ reason: event.target.value })} />
      <ConditionEditor nodes={graph.nodes} value={edge.condition} label="연결 조건" onChange={condition => patchEdge({ condition })} />
      {edge.kind === 'REWORK' && edge.retryPolicy ? <><label htmlFor={id + '-attempts'}>같은 실패의 최대 재작업 횟수</label><NumberInput id={id + '-attempts'} min={1} step={1} value={edge.retryPolicy.maxAttempts} accept={value => Number.isSafeInteger(value) && value > 0} onChange={maxAttempts => { if (edge.retryPolicy) patchEdge({ retryPolicy: { ...edge.retryPolicy, maxAttempts } }); }} /><p className="meta">동일 실패 지문 기준 <Help>초과하면 사용자 판단. 실제 호출/시간/비용의 한도 정책은 별도 연결해야 합니다.</Help></p></> : null}
      <button onClick={() => { if (confirm('이 초안의 선택 연결만 뺄까요? 기존 저장 버전은 유지합니다.')) { onChange({ ...graph, edges: graph.edges.filter((_, index) => index !== edgeIndex) }); setSelectedIndex(Math.max(0, Math.min(edgeIndex, graph.edges.length - 2))); } }}>이 초안의 연결 제거</button>
    </div> : null}
  </details>;
}
