import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { validateDevelopmentDbConfig } from '../../../apps/server/storage/development-config.ts';
import { openDefinitionQa } from '../support/definition-journey.ts';
import { requireDisposableDb } from '../support/disposable-db.ts';

const shared = ['commands', 'authorization_receipts', 'audit_events'];

test('손상된 연결 정의가 있으면 명령·영수증·감사 기록의 어떤 변경도 저장되지 않는다', async () => {
  const qa = await openDefinitionQa(['registerConnection', 'readConnectionDefinition']);
  const admin = new Pool({ ...validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_MIGRATOR_CONFIG!, 'utf8')), 'migrator'), max: 1 });
  try {
    await requireDisposableDb(admin);
    const { ref } = await qa.define();
    // 세 표에서 완결 검사 트리거만 남긴다. 불변 보호가 먼저 막으면 이 시험이 완결 검사를 확인하지 못한다.
    for (const table of shared) {
      await admin.query(`ALTER TABLE anvil.${table} DISABLE TRIGGER USER`);
      const kept = (await admin.query("SELECT t.tgname FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid WHERE t.tgrelid=('anvil.'||$1)::regclass AND p.proname IN('connection_definition_final','environment_configuration_final','environment_approval_final')", [table])).rows;
      assert.equal(kept.length, 3); for (const { tgname } of kept) await admin.query(`ALTER TABLE anvil.${table} ENABLE TRIGGER ${tgname}`);
    }
    const key = { commands: 'project_id', authorization_receipts: 'scope_id', audit_events: 'project_id' } as Record<string, string>;
    // 같은 값으로 고쳐 행 변경 사건만 만든다. 지연 검사는 COMMIT에서 실행된다.
    const update = (table: string) => admin.query(`UPDATE anvil.${table} SET ${key[table]}=${key[table]} WHERE ctid=(SELECT ctid FROM anvil.${table} WHERE ${key[table]}=$1 LIMIT 1)`, [qa.projectId]);
    const insert = () => admin.query("INSERT INTO anvil.audit_events(project_id,server_sequence,event_id,actor_ref,target_ref,outcome,reason_code,source_kind) SELECT project_id,(SELECT max(server_sequence)+1 FROM anvil.audit_events WHERE project_id=$1),gen_random_uuid(),actor_ref,target_ref,outcome,'QA_FINAL_CHECK',source_kind FROM anvil.audit_events WHERE project_id=$1 LIMIT 1", [qa.projectId]);
    const remove = () => admin.query("DELETE FROM anvil.audit_events WHERE project_id=$1 AND reason_code='QA_FINAL_CHECK'", [qa.projectId]);
    assert.equal((await insert()).rowCount, 1);
    for (const table of shared) assert.equal((await update(table)).rowCount, 1, table + ' 정상 상태');

    await admin.query('ALTER TABLE anvil.connection_definition_versions DISABLE TRIGGER USER');
    await admin.query('UPDATE anvil.connection_definition_versions SET canonical_bytes=canonical_bytes+1 WHERE project_id=$1 AND connection_id=$2', [qa.projectId, ref.id]);
    await admin.query('ALTER TABLE anvil.connection_definition_versions ENABLE TRIGGER USER');
    for (const table of shared) await assert.rejects(update(table), /CONNECTION_DEFINITION_INTEGRITY_FAILED/, table + ' UPDATE');
    await assert.rejects(insert(), /CONNECTION_DEFINITION_INTEGRITY_FAILED/, 'audit_events INSERT');
    await assert.rejects(remove(), /CONNECTION_DEFINITION_INTEGRITY_FAILED/, 'audit_events DELETE');
  } finally { await admin.end(); await qa.close(); }
});

test('세 표의 행 변경 하나마다 전체 검사는 한 번만 실행된다', async () => {
  const admin = new Pool({ ...validateDevelopmentDbConfig(JSON.parse(await readFile(process.env.ANVIL_MIGRATOR_CONFIG!, 'utf8')), 'migrator'), max: 1 });
  try {
    await requireDisposableDb(admin);
    // 호출을 세는 함수로 바꾼 뒤 되돌린다. 순번은 거절된 트랜잭션에서도 남는다.
    const original = (await admin.query("SELECT pg_get_functiondef('anvil.connection_definition_capacity(uuid)'::regprocedure) d")).rows[0].d as string;
    await admin.query('CREATE SEQUENCE anvil.qa_final_checks');
    await admin.query(original.replace(/\nBEGIN\n/, "\nBEGIN\n PERFORM pg_catalog.nextval('anvil.qa_final_checks');\n"));
    const qa = await openDefinitionQa(['registerConnection', 'readConnectionDefinition']);
    try {
      const count = async () => (await admin.query('SELECT CASE WHEN is_called THEN last_value ELSE 0 END::int n FROM anvil.qa_final_checks')).rows[0].n as number;
      await qa.define(); const before = await count(); await qa.define(); const calls = (await count()) - before;
      // 명령·영수증·감사 기록 1회씩과 연결 정의의 두 표 1회씩.
      assert.equal(calls, 5);
    } finally { await qa.close(); }
  } finally { await admin.end(); }
});
