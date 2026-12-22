# 시험 실행 방법

## 통합시험 (`tests/integration`)

일회용 PostgreSQL에서 파일마다 새 DB로 실행한다. 개발 DB에는 연결하지 않는다.

```bash
scripts/run-integration-tests.sh up
TMO=150 scripts/run-integration-tests.sh run <결과폴더> tests/integration/FN01/draft-create.test.ts …
scripts/run-integration-tests.sh down
```

- 자료를 만드는 시험은 `support/disposable-db.ts`의 `requireDisposableDb`로 일회용 DB인지 먼저 확인한다.
- 프로젝트는 `createQaProject`로 실제 생성 경로를 거쳐 만든다. 회원·제어권을 직접 INSERT하면 DB가 거절한다.
- 완료된 명령과 이력은 지울 수 없다. 자료 정리는 DB를 버리는 것으로 끝낸다.
- 같은 명령을 동시에 보내는 검사는 `singleFlight`로 정해진 응답만 허용하고, 다시 보내면 원 결과가 나오는지도 확인한다.

### 이 스크립트로 실행하지 않는 시험

아래 시험은 정해진 대상과 유효 시간을 환경변수로 받지 않으면 일부러 실패한다. 실행하지 않았다면 통과가 아니라 **미실행**으로 기록한다.

| 이유 | 시험 |
|---|---|
| 별도 격리 DB·승인 값 필요 | FN01/baseline-isolated, FN01/draft-storage, FN02/application-assignment-race-isolated, FN02/application-read, FN02/empty-application-{canonical,compatibility,workflow}-isolated, FN02/method-application-registration-isolated, FN03/screen-region-edit, FN03/stage-document-list, FN05/context-sql-candidate, FN09/assignment-content-isolated, FN09/assignment-drafts, FN11/policy-editors-isolated, FN12/result-submission-isolated |
| 정해진 파일 폴더·호스트 필요 | FN01/draft-artifact-files, FN01/draft-artifact-synthetic(실제 파일 항목 1개), FN06/codex-handshake-0161, FN08/receipt-inbox, FN16/installation-resource-posix-native |
| Windows 전용 | FN06/windows-https-registration, FN06/windows-https-resources, FN06/windows-protected-store, FN08/windows-ownership |

## 단위시험 (`tests/unit`)

여러 파일을 한꺼번에 돌릴 때는 동시 실행 수를 제한하는 스크립트를 쓴다. 아주 느린 파일은 시험 항목별로 나눠 돌린다.

```bash
JOBS=3 node scripts/run-unit-tests.mjs <결과폴더> $(git ls-files 'tests/unit/UI05/*.test.ts')
```

화면 반영을 기다릴 때는 정해진 횟수가 아니라 조건과 시간 상한(10초)으로 기다린다. 횟수로 기다리면 서버가 바쁠 때 결과가 흔들린다.
