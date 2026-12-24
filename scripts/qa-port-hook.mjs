// 격리 QA 환경에서만 쓴다. 제품 소스에 고정된 포트 3830을 읽는 순간에만 QA 포트로 바꾼다. 파일은 바꾸지 않는다.
// 사용: ANVIL_QA_PORT=3831 node --import ./scripts/qa-port-hook.mjs <파일>
import {registerHooks} from 'node:module';
const port=process.env.ANVIL_QA_PORT??'';
if(!/^\d{4,5}$/.test(port)||port==='3830')throw Error('ANVIL_QA_PORT_REQUIRED');
const fixed=/\/(apps\/server\/(config|main|modules\/access\/(config|setup))|apps\/connector\/runtime\/source-read-https|contracts\/(server-origin|runtime\/execution-observation-http-v1))\.ts$/;
registerHooks({load(url,context,next){const r=next(url,context);return fixed.test(url)?{...r,source:String(r.source).replaceAll('3830',port)}:r;}});
