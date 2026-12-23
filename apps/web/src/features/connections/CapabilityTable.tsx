import {capabilityNames} from './api.ts';
const states:Record<string,string>={VERIFIED:'확인됨',UNVERIFIED:'확인 못 함',UNSUPPORTED:'지원 안 함'},levels:Record<string,string>={DIRECT:'직접',ISOLATED:'격리',OBSERVED_ONLY:'관찰만',UNVERIFIED:'확인 못 함'};
/** 저장된 능력 보고를 그대로 보여 준다. 판정은 보고한 사람의 것이고 서버가 확인한 결과가 아니다. */
export function CapabilityTable({items}:{items:{code:string;submittedMeasurementState:string;requestedControlLevel:string;evidenceRefs:unknown[]}[]}){
 return <table aria-label="저장된 6능력 판정"><thead><tr><th>능력</th><th>보고된 판정</th><th>통제 방식</th><th>근거</th></tr></thead><tbody>{items.map(v=><tr key={v.code}><td>{(capabilityNames as Record<string,string>)[v.code]??v.code}</td><td>{states[v.submittedMeasurementState]??v.submittedMeasurementState}</td><td>{levels[v.requestedControlLevel]??v.requestedControlLevel}</td><td>{v.evidenceRefs.length}건</td></tr>)}</tbody></table>;
}
