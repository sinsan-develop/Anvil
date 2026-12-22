import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignmentOperations, confirmedAssignment } from '../support/assignment-journey.ts';
import { openDefinitionQa } from '../support/definition-journey.ts';

test('등록된 연결 정의로 책임 세션을 예약하고 같은 세션을 이어 쓰며 실행하지 않는다', async () => {
  const qa = await openDefinitionQa([...assignmentOperations, 'defineProjectRole', 'bindResponsibleSession', 'registerConnection', 'readConnectionDefinition']);
  try {
    const { save } = qa, { assignment, applicationRef, nodeId } = await confirmedAssignment(qa);
    const coordinator = await save('defineProjectRole', { kind: 'COORDINATOR', stageRef: null, parentRoleRef: null, reason: '총괄' }), role = await save('defineProjectRole', { kind: 'STAGE_OWNER', stageRef: { applicationRef, nodeId }, parentRoleRef: coordinator.ref, reason: '단계책임' });
    const connection = await qa.define(), reservation = { connectionKind: 'REGISTERED_DEFINITION', assignmentRef: assignment.ref, roleRef: role.ref, connectionRef: connection.ref, existingSessionBindingRef: null, reason: '예약' };
    const binding = await save('bindResponsibleSession', reservation);
    assert.equal(binding.snapshot.connectionReadiness, 'REGISTERED_DEFINITION_ONLY'); assert.equal(binding.snapshot.executionAuthorized, false); assert.equal(binding.snapshot.dispatchPerformed, false);
    const next = await save('bindResponsibleSession', { ...reservation, existingSessionBindingRef: binding.ref }, { targetId: binding.ref.id, expectedVersion: 1 });
    assert.equal(next.ref.version, 2); assert.deepEqual(next.snapshot.sessionRef, binding.snapshot.sessionRef);
    assert.deepEqual((await qa.read(`role-bindings/${next.ref.id}/versions/2`)).snapshot, next.snapshot);
  } finally { await qa.close(); }
});
