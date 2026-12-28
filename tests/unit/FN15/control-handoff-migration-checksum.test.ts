import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { controlAcceptanceChecksum, controlAcceptanceMigration } from '../../../apps/server/modules/control-handoff/control-acceptance.ts';

// 코드에 적힌 해시가 이관 파일과 다르면 실제 DB에서는 언제나 "연결 안 됨"이 된다. 가짜 DB 시험으로는 드러나지 않는다.
test('인계 코드가 확인하는 이관 해시는 실제 이관 파일과 같다', async () => {
  const hash = async (id: string) => createHash('sha256').update(await readFile(new URL(`../../../db/migrations/${id}.sql.pending`, import.meta.url))).digest('hex');
  assert.equal(await hash(controlAcceptanceMigration), controlAcceptanceChecksum);
  const source = await readFile(new URL('../../../apps/server/modules/control-handoff/control-handoff-pg.ts', import.meta.url), 'utf8');
  assert.equal(source.match(/migrationChecksum = '([a-f0-9]{64})'/)![1], await hash(source.match(/migrationId = '([a-z0-9_]+)'/)![1]!));
});
