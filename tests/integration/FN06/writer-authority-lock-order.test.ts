import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {openAdmin,openWriterQa} from '../support/writer-journey.ts';

// 화면 요청은 로그인을 먼저 잠그고 프로젝트를 잠근다. PC가 반대로 잠그면 둘이 서로를 기다리다 한쪽이 실패한다.
test('PC의 관측 보고는 화면이 쓰는 로그인을 기다리는 동안 프로젝트를 잡고 있지 않는다',{timeout:60_000},async()=>{
 const w=await openWriterQa(),admin=await openAdmin();try{
  await w.ok(w.establish(null));const {requests}=await w.poll(),db=await w.qa.pool.connect();
  const whileScreenHolds=async(pc:()=>Promise<{statusCode:number;body:string}>)=>{
   let sent;await db.query('BEGIN');try{
    const {rows}=await db.query('SELECT s.id FROM anvil.auth_sessions s JOIN anvil.users u ON u.id=s.user_id JOIN anvil.clients c ON c.id=s.client_id AND c.user_id=s.user_id WHERE s.user_id=$1 AND s.client_id=$2 FOR UPDATE OF u,s,c',[w.qa.user,w.qa.own.clientId]);assert.ok(rows.length);
    sent=Promise.resolve(pc());let waiting=0;for(let n=0;n<60&&!waiting;n++){await wait(25);waiting=Number((await admin.query("SELECT count(*) n FROM pg_locks WHERE NOT granted")).rows[0].n);}
    assert.ok(waiting,'PC 요청이 로그인을 기다려야 한다');await db.query('SELECT id FROM anvil.projects WHERE id=$1 FOR UPDATE NOWAIT',[w.qa.projectId]);
   }finally{await db.query('ROLLBACK');}
   const r=await sent!;assert.equal(r.statusCode,200,r.body);
  };
  try{for(const e of requests)await whileScreenHolds(()=>w.post('writer-observations',w.observation(e)) as any);}finally{db.release();}
  assert.equal((await w.poll()).head.snapshot.phase,'EMPTY_AT');
 }finally{await admin.end();await w.qa.close();}
});
