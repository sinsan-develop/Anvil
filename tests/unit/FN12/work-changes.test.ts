import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync} from 'node:crypto';
import {mkdirSync,mkdtempSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after,test} from 'node:test';
import {lineDiff,targetContents,withoutSecrets,workChangesOf} from '../../../apps/connector/runtime/work-changes.ts';
import {missionLimits,readMissionEvent,workChanges} from '../../../contracts/runtime/agent-mission-v1.ts';

const root=mkdtempSync(join(tmpdir(),'anvil-changes-'));after(()=>rmSync(root,{recursive:true,force:true}));let n=0;
const sha=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex');
/** 전과 후의 파일을 실제로 써서 비교한다. null이면 파일이 없다. */
async function compare(files:Record<string,[string|Buffer|null,string|Buffer|null]>,withheld=false){
 const cwd=join(root,String(n++)),paths=Object.keys(files);mkdirSync(join(cwd,'src'),{recursive:true});
 const put=(i:0|1)=>{for(const p of paths){const v=files[p]![i];if(v===null)rmSync(join(cwd,p),{force:true});else writeFileSync(join(cwd,p),v);}};
 put(0);const before=await targetContents(cwd,paths);put(1);const now=await targetContents(cwd,paths),v=workChangesOf(paths,before,now,withheld)!;
 assert.ok(workChanges(v));assert.ok(Buffer.byteLength(JSON.stringify(v))<=150_000);readMissionEvent({sequence:3,eventId:'00000000-0000-4000-8000-000000000001',kind:'CHANGES',at:new Date().toISOString(),payload:v});
 return new Map(v.files.map(f=>[f.path,f]));
}
const numbered=(count:number)=>Array.from({length:count},(_,i)=>`줄 ${i+1}`);
test('떨어진 두 곳을 고치면 바뀐 줄과 앞뒤 3줄만 나누어 보이고, 사이의 줄은 바뀐 것으로 보이지 않는다',()=>{
 const a=numbered(40),b=[...a];b[4]='고침';b.splice(29,1);const d=lineDiff(a.join('\n')+'\n',b.join('\n')+'\n');
 assert.equal(d,['@@ -2,7 +2,7 @@',' 줄 2',' 줄 3',' 줄 4','-줄 5','+고침',' 줄 6',' 줄 7',' 줄 8','@@ -27,7 +27,6 @@',' 줄 27',' 줄 28',' 줄 29','-줄 30',' 줄 31',' 줄 32',' 줄 33'].join('\n'));
});
test('가까운 변경은 한 덩이로 잇고, 처음과 끝, 빈 파일에서도 줄 번호가 맞는다',()=>{
 assert.equal(lineDiff('a\nb\nc\nd\n','x\nb\nc\ny\n'),'@@ -1,4 +1,4 @@\n-a\n+x\n b\n c\n-d\n+y');assert.equal(lineDiff('','a\nb\n'),'@@ -0,0 +1,2 @@\n+a\n+b');assert.equal(lineDiff('a\nb\n',''),'@@ -1,2 +0,0 @@\n-a\n-b');
 assert.equal(lineDiff('a','a\n'),'@@ -1,1 +1,1 @@\n-a\n\\ 파일 끝에 줄바꿈 없음\n+a');assert.equal(lineDiff('a\r\nb\r\n','a\nb\n'),'');assert.equal(lineDiff('a\n','a\n'),'');
});
test('아주 많이 바뀐 파일도 오래 걸리지 않고 지운 줄과 더한 줄을 모두 보인다',()=>{
 const a=Array.from({length:20_000},(_,i)=>'a'+i),b=Array.from({length:20_000},(_,i)=>'b'+i),t=performance.now(),d=lineDiff(a.join('\n'),b.join('\n'));assert.ok(performance.now()-t<5000);assert.equal(d.split('\n').filter(l=>/^-a/.test(l)).length,20_000);assert.equal(d.split('\n').filter(l=>/^\+b/.test(l)).length,20_000);
});
test('무작위로 바꾼 글에서 바뀐 줄을 되돌리면 원래 글이 된다',()=>{
 let seed=7;const rnd=(m:number)=>(seed=(seed*1103515245+12345)%2147483648)%m;
 for(let k=0;k<300;k++){const a=Array.from({length:rnd(30)},()=>'L'+rnd(6)),b=a.flatMap(l=>rnd(5)===0?[]:rnd(5)===0?[l,'N'+rnd(9)]:[l]),d=lineDiff(a.map(l=>l+'\n').join(''),b.map(l=>l+'\n').join('')),out:string[]=[];let at=0;
  for(const line of d?d.split('\n'):[]){const m=/^@@ -(\d+),(\d+) /.exec(line);if(m){const start=m[2]==='0'?Number(m[1]):Number(m[1])-1;while(at<start)out.push(a[at++]!);continue;}if(line[0]==='+'){out.push(line.slice(1));continue;}assert.equal(a[at],line.slice(1));if(line[0]===' ')out.push(a[at]!);at++;}
  while(at<a.length)out.push(a[at++]!);assert.deepEqual(out,b);}
});
test('파일마다 새로 생김·바뀜·지워짐·그대로를 구분하고, 내용을 남기지 못하면 이유를 남긴다',async()=>{
 const big='가'.repeat(400_000),v=await compare({'src/a.ts':['a\n','b\n'],'src/new.ts':[null,'n\n'],'src/old.ts':['o\n',null],'src/same.ts':['s\n','s\n'],'src/none.ts':[null,null],'src/bin':[Buffer.from([1,0,2]),Buffer.from([1,0,3])],'src/cp949':[Buffer.from([0xb0,0xa1]),'가'],'src/big.ts':[big,big+'1'],'src/eol.ts':['a\nb\n','a\r\nb\r\n']});
 assert.deepEqual(Object.fromEntries([...v].map(([p,f])=>[p,[f.change,f.omitted,f.diff===null]])),{'src/a.ts':['MODIFIED',null,false],'src/new.ts':['ADDED',null,false],'src/old.ts':['DELETED',null,false],'src/same.ts':['SAME',null,true],'src/none.ts':['SAME',null,true],'src/bin':['MODIFIED','NOT_TEXT',true],'src/cp949':['MODIFIED','NOT_TEXT',true],'src/big.ts':['MODIFIED','TOO_LARGE',true],'src/eol.ts':['MODIFIED','INVISIBLE',true]});
 assert.match(v.get('src/old.ts')!.diff!,/^-o$/m);
});
test('글과 함께 줄 끝이 바뀌면 그것도 적는다',async()=>{
 const v=await compare({'a':['a\r\nb\r\n','a\nB\n'],'b':['a\r\nb\r\n','a\r\nB\r\n']});assert.match(v.get('a')!.diff!,/^\\ 줄 끝 문자도 바뀜\n@@/);assert.match(v.get('b')!.diff!,/^@@/);
});
test('1MB의 나쁜 글에서도 비밀 검사가 오래 걸리지 않는다',async()=>{
 for(const unit of ['token=',' ','password:string','a','token="','"',':// :','API_KEY','=> password ']){const t=performance.now(),text=unit.repeat(Math.floor(900_000/unit.length));await compare({'a':['x\n',text]});assert.ok(performance.now()-t<4000,unit+' '+(performance.now()-t));}
});
test('빈 파일을 만들거나 지운 것도 바뀐 것으로 남는다',async()=>{
 const v=await compare({'a':[null,''],'b':['',null]});assert.deepEqual([...v.values()].map(f=>[f.change,f.omitted,f.diff]),[['ADDED',null,''],['DELETED',null,'']]);
});
test('합계 한도를 넘는 파일은 이유만 남기고, 뒤의 작은 파일은 담는다. 가장 나쁜 글자에도 DB 한도를 넘지 않는다',async()=>{
 const v=await compare({'a':['','x'.repeat(60_000)+'\n'],'b':['','y'.repeat(60_000)+'\n'],'c':['','z\n']});assert.deepEqual([...v.values()].map(f=>f.omitted),[null,'TOO_LARGE',null]);
 const bad=await compare({'a':['','\u0001'.repeat(30_000)+'\n'],'b':['','\u0001'.repeat(15_000)+'\n'],'c':['','\n'.repeat(40_000)]});assert.deepEqual([...bad.values()].map(f=>f.omitted),['TOO_LARGE',null,'TOO_LARGE']);assert.equal(missionLimits.changeBytes,100_000);
});
test('비밀번호나 키로 보이는 글이 전이나 후의 파일 어디에든 있으면 내용을 남기지 않는다',async()=>{
 const secrets=['-----BEGIN RSA PRIVATE '+'KEY-----\nabc\n','const a="sk-'+'proj-abcdefghijklmnop1234";\n','gh'+'p_abcdefghijklmnopqrstuvwxyz012345\n','Authorization: Bearer '+'abcdefghijklmnop.qrstuvwxyz\n','postgres://user:'+'hunter2pw@db/x\n','const config={password:"'+'hunter22"};\n','DB_PASSWORD='+'hunter22\n','api_key: '+'a1b2c3d4e5\n','비밀번호: "'+'hunter22"\n','"client_secret": "'+'abcd1234efgh"\n'];
 for(const secret of secrets){const far=numbered(50).join('\n')+'\n';
  for(const pair of [['x\n','x\n'+secret],[secret+'x\n','y\n'],[secret+far+'x\n',secret+far+'y\n']] as [string,string][]){const v=await compare({'src/a.ts':pair,'src/b.ts':['1\n','2\n']});assert.deepEqual([v.get('src/a.ts')!.omitted,v.get('src/a.ts')!.diff,v.get('src/b.ts')!.omitted],['SECRET',null,null],secret);}}
 const named=await compare({'.env':['A=1\n','A=2\n'],'src/server.pem':['a\n','b\n']});assert.deepEqual([...named.values()].map(f=>f.omitted),['SECRET','SECRET']);
});
test('자료형, 다른 언어, 설정 파일, 접속 글, 널리 쓰는 토큰의 모양도 막는다',async()=>{
 const p='hunter'+'22';
 for(const v of [`const password:string="${p}";`,`password: str = "${p}"`,`password := "${p}"`,`'password' => '${p}'`,`os.environ["API_KEY"]="a1b2c3d4e5f6"`,`      - DB_PASSWORD=${p}`,`ENV DB_PASSWORD=${p}`,`password: ${p} # db`,`DB_PASSWORD=${p} # db`,`DB_PASS=${p}`,`Server=db;User Id=sa;Password=${p};`,`password: "hunter two 22"`,`docker run -e DB_PASSWORD=${p} img`,`password="hunter`+`hunter"`,`{"dbPassword":"${p}"}`,`spring.datasource.password=${p}`,
  'sk_li'+'ve_abcdefghijklmnop12345678','//registry.npmjs.org/:_authToken=np'+'m_abcdefghijklmnopqrstuvwxyz0123456789','gl'+'pat-abcdefghijklmnopqrst','Authorization: Basic '+'dXNlcjpodW50ZXIyMg==',`redis://:${p}pw@host:6379`])assert.equal((await compare({'src/a.ts':['x\n','y\n'+v+'\n']})).get('src/a.ts')!.omitted,'SECRET',v);
 assert.equal((await compare({'.npmrc':['a\n','b\n']})).get('.npmrc')!.omitted,'SECRET');
});
test('비밀번호를 다루기만 하는 보통 코드는 막지 않는다',async()=>{
 for(const code of ['export interface Login{loginName:string;password:string}\n','const password=input.value;\n','  password: string;\n  token: string\n','if(!password)throw Error("PASSWORD_REQUIRED");\n','<input name="password" autoComplete="current-password"/>\n','const url=`https://${user}:${token}@host`;\n','process.env.API_KEY\n',"fetch(u,{credentials:'same-origin'});\n","{credentials:'include'}\n",'"js-tokens": "^4.0.0",\n','"tokenize": "^0.3.0"\n','{tokenType:"Bearer"}\n',"token_type_hint:'refresh_token'\n","{credentialScope:'REGISTRATION_STATUS_ONLY'}\n","register?'new-password' : 'current-password'\n",'{PASSWORD_REQUIRED:"비밀번호를적어주세요"}\n','max_tokens: 100000\n','this.token = parts[1]\n','password: "비밀번호를 적어 주세요"\n','const secret=sha256;\n','if(token==="abcdef12")\n','DB_PASSWORD=$PASSWORD1\n','DB_PASSWORD=${PASSWORD_1}\n','"token": "^1.2.3"\n','type="password" placeholder="abc12345"\n','token: token1,\n','see https://example.test/a:b@c\n'])assert.equal((await compare({'src/a.ts':['x\n',code]})).get('src/a.ts')!.omitted,null,code);
});
test('대화에 로그인 정보가 나타난 작업은 바뀐 파일의 내용을 모두 남기지 않는다',async()=>{
 const v=await compare({'a':['1\n','2\n'],'b':['1\n','1\n']},true);assert.deepEqual([...v.values()].map(f=>[f.change,f.omitted]),[['MODIFIED','SECRET'],['SAME',null]]);
});
test('읽은 내용의 해시는 증거의 해시와 같고, 작업 폴더 밖을 가리키면 읽지 않는다',async()=>{
 const cwd=join(root,'hash');mkdirSync(cwd);writeFileSync(join(cwd,'a'),'가\n');writeFileSync(join(cwd,'big'),'x'.repeat(1_200_000));assert.deepEqual((await targetContents(cwd,['a','big','없음'])).map(v=>v.hash),[sha('가\n'),sha('x'.repeat(1_200_000)),null]);
 const out=join(root,'out');mkdirSync(out);writeFileSync(join(out,'x'),'비밀');symlinkSync(out,join(cwd,'link'),'junction');await assert.rejects(targetContents(cwd,['link/x']),{message:'EVIDENCE_PATH_INVALID'});
});
test('계약은 모르는 칸, 빠진 이유, 한도를 넘는 내용을 거절한다',()=>{
 const f={path:'a.ts',change:'MODIFIED',diff:'@@ -1,1 +1,1 @@\n-a\n+b',omitted:null};assert.ok(workChanges({files:[f]}));
 for(const bad of [{files:[]},{files:[{...f,more:1}]},{files:[{...f,diff:null}]},{files:[{...f,omitted:'SECRET'}]},{files:[{...f,change:'SAME'}]},{files:[{...f,change:'기타'}]},{files:[{...f,path:'../a'}]},{files:[f,f]},{files:[{...f,diff:'x'.repeat(100_001)}]},{files:[{...f,diff:'a\0'}]}])assert.ok(!workChanges(bad),JSON.stringify(bad).slice(0,80));
});
test('앞에 다른 글자가 붙거나 뒤에 환경 이름이 붙은 비밀번호와 키도 막고, 비슷한 보통 이름은 막지 않는다',async()=>{
 const p='hunter'+'22',kept=async(v:string)=>(await compare({'src/a.ts':['x\n','y\n'+v+'\n']})).get('src/a.ts')!.omitted;
 for(const v of [`export PGPASSWORD="${p}"`,`PGPASSWORD=${p}`,`mysqlpwd: ${p}`,`DefaultEndpointsProtocol=https;AccountName=a;AccountKey=${p}abc==;`,`DB_PASSWORD_PROD=${p}`,`API_KEY_STAGING="${p}"`,`SMTP_PASSWORD=Ab1(xyz${p}`,`export SMTP_PASSWORD=Ab1{xyz${p}`])assert.equal(await kept(v),'SECRET',v);
 for(const v of ['PASSWORD_FILE=/run/secrets/db1','TOKEN_TYPE_PROD=bearer1','const cwd="/home/app1";','API_KEY=getKey(1)','const passwordTest="case-1 ok";','ACCOUNT_NAME_PROD=shop01','DB_PASSWORD_PROD=${DB_PASSWORD_1}'])assert.equal(await kept(v),null,v);
});
test('검수 초안의 글에서 비밀값이 든 칸만 안내로 바꾸고, 나머지와 모양은 그대로 둔다',()=>{
 const p='hunter'+'22',note='비밀번호나 키로 보이는 글이 있어 내용을 남기지 않았습니다.',of=(evidence:string,reason='이유')=>JSON.stringify({access:{result:'FIX',reason,evidence},task:{result:'OK',reason:'좋음',evidence:'a.ts 1행'}});
 // 이름과 함께 적었을 때
 assert.deepEqual(JSON.parse(withoutSecrets(of(`src/c.ts 3행: password:"${p}"`),[])),JSON.parse(of(note)));
 // 파일에 든 값만 따로 적었을 때
 const file=[{path:'src/c.ts',text:`const config={password:"${p}"};\n`},{path:'.env',text:'ANY=zz'+'99plain\n'}];
 assert.deepEqual(JSON.parse(withoutSecrets(of('값 `'+p+'`가 코드에 있음','비밀번호 '+p),file)),JSON.parse(of(note,note)));assert.deepEqual(JSON.parse(withoutSecrets(of('zz'+'99plain'),file)),JSON.parse(of(note)));
 const clean=of('src/c.ts 3행에 비밀번호가 그대로 있음');assert.equal(withoutSecrets(clean,file),clean);assert.equal(withoutSecrets('형식이 다른 답 '+p,file),note);assert.equal(withoutSecrets('형식이 다른 답',file),'형식이 다른 답');
});
/** 그 파일을 검수한 초안의 근거 글이 가려지는지. */
const masked=(evidence:string,files:{path:string;text:string}[])=>(JSON.parse(withoutSecrets(JSON.stringify({task:{result:'FIX',reason:'이유',evidence}}),files)) as {task:{evidence:string}}).task.evidence!==evidence;
test('비밀 파일의 숫자 없는 비밀번호, 접속 주소의 비밀번호, 둘째 값, 개인키 본문은 값만 적어도 가린다',()=>{
 const url='postgres://app:samplepw22@db/x\nredis://:secondpw@h\n',key=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'}).toString(),body=key.split('\n')[1]!;
 for(const [path,text,said] of [['.env','DB_PASSWORD=samplewordsonly\n','값은 samplewordsonly임'],['.env','DB_PASSWORD="samplewordsonly" # 설명\n','samplewordsonly'],['.env','DB_PASSWORD=postgres\n','1행 DB_PASSWORD=postgres'],['.npmrc','//registry.npmjs.org/:_authToken=samplewordsonly\n','samplewordsonly'],['.netrc','machine h login u password samplewordsonly\n','samplewordsonly'],['.pgpass','db:5432:app:app:samplewordsonly\n','samplewordsonly'],['src/a.ts',url,'samplepw22가 있음'],['src/a.ts',url,'`secondpw`'],['src/a.ts',key,body]] as const)assert.equal(masked(said,[{path,text}]),true,path+' '+said);
});
test('자료형 낱말, 주소, 날짜, 설정 이름, 다른 낱말의 일부는 가리지 않고, 판정 칸은 바꾸지 않는다',()=>{
 const files=[{path:'src/a.ts',text:"z({token:'string',password:'required',apiKey:\"number\",refreshToken:'UNKNOWN'});const password='samplepw22';\n"},{path:'.env.example',text:'HOST=127.0.0.1\nS3_BUCKET=shop\nDAY=2027-01-02\nREGION=ap-northeast-2\nDB_PASSWORD=postgres\n'}];
 for(const text of ['string을 number로 바꿈','required 검사가 빠짐','127.0.0.1로 연결함','S3_BUCKET 설정을 읽음','2027-01-02에 맞춤','ap-northeast-2','postgres에 연결함','samplepw22x는 다른 이름'])assert.equal(masked(text,files),false,text);
 const v=JSON.stringify({task:{result:'UNKNOWN',reason:'이유',evidence:'없음'}});assert.equal(withoutSecrets(v,files),v);
});
test('계정 종류, 자료형, 대문자 상수 계산은 비밀로 보지 않는다',async()=>{
 for(const v of ["const a={accountKey:'savings'};","z({token:'string'});",'HAS_KEY=1<<10,','CACHE_KEY=items[0].id'])assert.equal((await compare({'src/a.ts':['x\n','y\n'+v+'\n']})).get('src/a.ts')!.omitted,null,v);
});
