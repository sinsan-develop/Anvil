import { get } from 'node:https';
import { readFileSync } from 'node:fs';
import {createHash,X509Certificate} from 'node:crypto';
import {types} from 'node:util';
import type {TLSSocket} from 'node:tls';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {assertRecoveryNativeExecution} from './development-recovery-entry.ts';

export function getDevelopmentTlsCaPath(recoveryTls=false):string {
  return recoveryTls?'D:/Project/Anvil/.av3-data/dev-tls-20261025-01/ca.cert.pem':'D:/Project/Anvil/.av3-data/dev-tls/ca.cert.pem';
}
export function assertDevelopmentTlsExecution(recoveryTls:boolean):void {
 if(recoveryTls)assertRecoveryNativeExecution();
}
/** Pure request options; a match is not admission or proof of the peer process. */
export function prepareRecoveryProcessProbe(caDer:Uint8Array,expectedSha256:string){
 try{
  if(!types.isUint8Array(caDer)||caDer.byteLength<1||caDer.byteLength>65536||
     typeof expectedSha256!=='string'||expectedSha256.length!==64||!/^[a-f0-9]+$/.test(expectedSha256))throw Error();
  const bytes=Buffer.from(caDer);
  if(createHash('sha256').update(bytes).digest('hex')!==expectedSha256)throw Error();
  const cert=new X509Certificate(bytes);
  if(!cert.ca||!cert.raw.equals(bytes))throw Error();
  return Object.freeze({
   hostname:'127.0.0.1',servername:'localhost',port:3830,path:'/api/v1/health',
   ca:cert.toString(),rejectUnauthorized:true as const,agent:false as const,timeout:2000,
  });
 }catch{throw Error('DEVELOPMENT_RECOVERY_CA_INVALID');}
}
export function assertDevelopmentProcessHealth(statusCode:number|undefined,body:string):void{
 try{
  if(statusCode!==200||body.length>4096)throw Error();
  const value=JSON.parse(body);
  if(value?.status!=='ok'||value?.scope!=='process')throw Error();
 }catch{throw Error('HEALTH_INVALID');}
}
type ProbeSocket=Pick<TLSSocket,'localAddress'|'localPort'|'remoteAddress'|'remotePort'|'remoteFamily'|'authorized'|'connecting'|'destroyed'>;
/** Validates socket facts for the owner-thread TCP check. It does not itself identify the peer process. */
export function readRecoveryProbeTuple(socket:ProbeSocket){
 const {localAddress,localPort,remoteAddress,remotePort,remoteFamily,authorized,connecting,destroyed}=socket;
 if(localAddress!=='127.0.0.1'||remoteAddress!=='127.0.0.1'||remoteFamily!=='IPv4'||remotePort!==3830||
    authorized!==true||connecting!==false||destroyed!==false||typeof localPort!=='number'||
    !Number.isInteger(localPort)||localPort<1||localPort>65535||localPort===remotePort)throw Error('DEVELOPMENT_RECOVERY_PROBE_TUPLE_INVALID');
 return Object.freeze({clientAddress:localAddress,clientPort:localPort,serverAddress:remoteAddress,serverPort:remotePort});
}
export function assertRecoveryProbeTupleUnchanged(original:ReturnType<typeof readRecoveryProbeTuple>,socket:ProbeSocket){
 const current=readRecoveryProbeTuple(socket);
 if(original.clientAddress!==current.clientAddress||original.clientPort!==current.clientPort||
    original.serverAddress!==current.serverAddress||original.serverPort!==current.serverPort)throw Error('DEVELOPMENT_RECOVERY_PROBE_TUPLE_INVALID');
 return current;
}
export async function checkDevelopmentHttps(args:string[]){
if(args.length>1||(args.length===1&&args[0]!=='--recovery-tls'))throw Error('DEVELOPMENT_HTTPS_ARGUMENT_INVALID');
 const recoveryTls=args[0]==='--recovery-tls';
 assertDevelopmentTlsExecution(recoveryTls);
 // The recovery path has no pathname fallback. Only the protected host may provide pinned CA bytes.
 if(recoveryTls)throw Error('DEVELOPMENT_TLS_RECOVERY_PROTECTION_UNVERIFIED');
 const ca = readFileSync(getDevelopmentTlsCaPath());
await new Promise<void>(resolve => {
  const request = get({ hostname: '127.0.0.1', port: 3830, path: '/api/v1/health', ca, rejectUnauthorized: true, agent: false }, response => {
    let body = '';
    response.on('data', part => {
      body += part;
      if (body.length > 4096) request.destroy(new Error('HEALTH_RESPONSE_TOO_LARGE'));
    });
    response.on('end', () => {
      try {
       assertDevelopmentProcessHealth(response.statusCode,body);
        console.log('DEVELOPMENT_HTTPS_PROBE_OK');
      } catch { process.exitCode = 1; }
      resolve();
    });
  });
  request.setTimeout(2000, () => request.destroy(new Error('LOCAL_TLS_TIMEOUT')));
  request.on('error', error => {
    process.exitCode = 'code' in error && error.code === 'ECONNREFUSED' ? 2 : 1;
    resolve();
  });
});
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await checkDevelopmentHttps(process.argv.slice(2));
