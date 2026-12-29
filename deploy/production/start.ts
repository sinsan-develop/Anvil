import { BlockList, isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { runDevelopmentServer } from '../../apps/server/main.ts';

/** 컨테이너는 켜질 때마다 주소가 바뀔 수 있다. 중계 서버(NPM)와 같은 망의 주소에서만 듣고, DB 망에서는 듣지 않는다. */
const [address = '', prefix = ''] = (process.env.ANVIL_PROXY ?? '').split('/');
const network = new BlockList();
if (isIPv4(address) && /^\d+$/.test(prefix)) network.addSubnet(address, Number(prefix));
const host = Object.values(networkInterfaces()).flatMap(list => list ?? []).find(item => item.family === 'IPv4' && network.check(item.address))?.address;
if (host) await runDevelopmentServer({ ...process.env, ANVIL_HOST: host });
else { console.error('ANVIL_START_FAILED: 중계 서버의 Docker 망에 연결되지 않았습니다'); process.exitCode = 1; }
