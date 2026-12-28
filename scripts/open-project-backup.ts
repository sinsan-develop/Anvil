// 백업 파일을 다른 곳에서 검사하고 푼다. 서버·DB·로그인·Agent가 필요 없다.
// 사용: node scripts/open-project-backup.ts <백업.zip> <새 폴더>
import {open} from 'node:fs/promises';
import {resolve} from 'node:path';
import {BackupFileError,checkBackup} from '../apps/server/modules/backups/project-backup-file.ts';
const [zip,folder]=process.argv.slice(2);
if(!zip||!folder){console.error('사용: node scripts/open-project-backup.ts <백업.zip> <새 폴더>');process.exit(2);}
const file=await open(resolve(zip),'r');
try{const r=await checkBackup(file,{folder:resolve(folder)});console.log(`프로젝트: ${r.manifest.projectName}\n만든 때: ${r.manifest.createdAt}\n확인 값: ${r.manifestHash}\n기록 ${r.rows}개, 원본 ${r.manifest.files.length}개, 문서 ${r.documents.length}판, 확인한 연결 ${r.checkedLinks}개. 이상 없음\n넣지 않은 원본 ${r.manifest.skippedFiles.length}개`);}
catch(error){if(!(error instanceof BackupFileError))throw error;console.error('백업에 문제가 있습니다: '+error.code);process.exitCode=1;}
finally{await file.close();}
