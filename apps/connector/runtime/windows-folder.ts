import {join} from 'node:path';

type Env=Record<string,string|undefined>;
/** Windows가 알려 주는 자기 폴더. C 드라이브가 아닐 수 있다. */
export function windowsFolder(env:Env=process.env):string{const v=env.SystemRoot;if(typeof v!=='string'||!/^[A-Za-z]:\\[^/:*?"<>|;]*[^/:*?"<>|;\\]$/.test(v))throw Error('WINDOWS_FOLDER_UNKNOWN');return v;}
export const programFiles=(env:Env=process.env):string=>env.ProgramFiles||join(windowsFolder(env).slice(0,3),'Program Files');
