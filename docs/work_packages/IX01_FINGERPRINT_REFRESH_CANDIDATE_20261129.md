# IX01 지문 재고정 후보 — 2026-11-29

상태: **입력 지문 확인 완료, 실행 후보 미동결**. 기준 `development/main` `e87811c9f`. 신산님 승인 범위는 새 후보 준비다. 기존 승인 및 [J3 실행 후보](IX01_ACTUAL_JOURNEY_J3_EXECUTION_CANDIDATE_20261104.md)는 이력으로 보존한다.

## 확인한 새 입력

| 경로 | 기존 바이트 수 | 현재 바이트 수 | 현재 SHA-256 |
|---|---:|---:|---|
| `contracts/canonical.ts` | 2986 | 3245 | `c8c67330117f3246d9e789e6870640e3b25df38b5ca4c756bbf64a9443ae338f` |
| `scripts/qa-ix01-subnet-observation-host.ts` | 13836 / 14481 (프로필별) | 14607 | `6777d2a382a539fc4b6c831d85a0ee2d5c12b2159d9667c221302f8097f3b173` |
| `scripts/qa-ix01-subnet-observation-payload.ts` | 7230 | 8168 | `d921b0c8c38e921dad1a75c44e5f7c04ffc27a73254dbac06c716d69bc15b107` |
| `scripts/qa-ix01-subnet-projection.ts` | 7376 | 8000 | `b74a85415fe484956ef204f565cdee3a13522ceee595419a5f038cffad35024c` |
| `tests/integration/IX01/methodology-design-plan-knowledge-source.test.ts` | 35067 | 39589 | `fe44cd02b2225c524c2abe16a906171d972d79b25964610105a2a9a6905132d4` |

관측·비동기 프로필에서 서로 다른 시점의 호스트 바이트를 고정하고 있으므로, 현재 해시를 일괄 대입해 같은 동작이라고 판정할 수 없다. J3는 기존 시험 지문 `31ef540312f4741253205ade066d634942659ee40d47a56646a00d6f50e638f4`와 현재 원문이 다르다. 두 검증 묶음을 각각 검토한다.

## 후보를 동결하기 위한 검증

1. Subnet: 프로필별 입력과 호출 계약을 검토하고 고정 빌드 도구로 출력 바이트를 재산출한다. 번들·carrier·stdin에 연결된 지문과 크기를 함께 대조하고, 현재 바이트 수용과 구형·변조·교차 프로필 거절을 단위 시험으로 확인한다.
2. J3: 통합 시험 원문 차이를 기존 130개 기준선과 승인된 실행 범위에 대조한다. 새 후보의 controller/source/helper 지문을 한 묶음으로 검증하며, 이전 지문을 대체하거나 이전 실행 승인을 승계하지 않는다.

## 번들 출력 대조

과거 커밋의 Git blob에서 일치하는 입력을 찾아 원래 builder와 출력 지문 검사를 그대로 실행했다. 네 프로필 모두 과거 출력 지문을 재현했다. 현재 `e87811c9` Git LF 입력은 메모리에서만 후보 입력 지문으로 바꾸고, 기대 출력값 비교를 제외한 나머지 guard를 유지해 Rolldown 1.2.14로 재산출했다. 번들과 실행기 소스는 변경하지 않았으며 결과물을 실행하지 않았다.

| 프로필 | 과거 출력 크기 | 현재 후보 크기 | 현재 후보 SHA-256 |
|---|---:|---:|---|
| 관측 | 35390 | 37978 | `7a2a6a6dc1a8383bfce60e0e8b4e9aa69d5e56469ff6c6abf87fb688eb10fbc3` |
| 비동기 | 54294 | 54498 | `253eb4103f7268fb1c0f8199e7a7193771f4dfe198ef0be2ee6a36e6aeb83c7a` |
| 네이티브 | 59073 | 59187 | `eb60f7fd386a3e60175f4dbbdeb068a55f957d582de2340791ce5e2b829774f3` |
| 사전 점검 | 54437 | 54551 | `60ea7092d8742cf440fb5dd13844440fff97ad098837e5cff6cbe3197fcf86cb` |

네 프로필의 후보 출력은 각각 두 번 재현했다. 관측 후보는 `qa-ix01-subnet-observation-steps.ts`(1061바이트, SHA-256 `3734ff512890b69977b383f50acc7b4eda0d328a76cef89fc4ea8c975a6a4f1f`)로 이어지는 host·payload·projection의 세 import를 그래프에 추가했다. 메모리에서만 생성한 진입 모듈이 기존 단일 export `observeSubnetOnHost`를 보존한다. 모듈 순서는 steps → canonical → candidate → projection → payload → host → 생성 진입점이다. 관측 후보는 두 출력의 원바이트가 일치했으며 steps 누락, 같은 크기의 바이트 한 개 변조, 길이 불일치 입력을 모두 거절했다. 실행기에는 아직 새 그래프를 연결하지 않았다.

## Carrier 및 stdin 후보 결박

`prepareSubnetObservationCarrier`는 관측 프로필의 단일 export 번들을 직접 받지 않는다. stdin은 `observeSubnetNative`와 `collectSubnetRemoteCompletion`을 기대하므로, 네이티브 후보 `eb60f7fd…`(59187바이트)를 입력으로 사용했다. 메모리 복사본에만 새 네이티브 길이·지문과 그로부터 계산한 wrapper 지문을 고정한 뒤, 기존 입력 검사와 carrier 결박 계산을 사용했다.

| 합성 자료 | 크기 | SHA-256 |
|---|---:|---|
| wrapper | 3672 | `b96a07e1be1f4bd42c54324839c3f92292aa2cf48340bd86218516488b3a907b` |
| stdin | 83235 | `5553cee14e8147914650932a2532d0ccafbce346cde37cfd503be6f456612203` |
| 정규화 입력 | — | `a53155e619fc617e9da647c1992ef0ab68dbecc4b3ad1611b0efd4fb6525067e` |
| carrier 결박 | — | `38a768d4d7cb76a19cce4100eba7e2141eb25e5d519c4197571b91c30febf308` |

Node 단위 검사 3/3: 합성 입력의 재조립 동일성 및 결박 지문 대조, 기존 stdin 조립기의 새 번들 거절, 후보 조립기의 과거 지문·잘린 바이트·같은 길이 변조 거절. 위 입력과 carrier ID는 합성 자료이며 실제 승인·호스트 신원을 나타내지 않는다. 생성 stdin 프로그램과 carrier의 `run`은 실행하지 않았다.

## 로컬 호스트 두 단계 후보 결박

기준 `e87811c9`의 번들·stdin·사전 점검·로컬 호스트 모듈을 메모리에서만 새 후보 지문으로 연결했다. 사전 점검 `60ea7092…`와 네이티브 `eb60f7fd…`를 각각 별도 필드로 결박했다. 합성 fixture 기준 사전 점검 wrapper SHA-256 `1f3dbacf1c412aa8135da266e171d39e613cb4645c9b745d77af01c4e3c0a829`, stdin 76889바이트/SHA-256 `def90543cc15890bce52fe4ef45fe1e9cfbd294084d16fa3a39e78f8f08f27a3`, 두 단계 결박 SHA-256 `c5ed14e618c3de8fa95fbe5dd6f0615480d7990b5a6bbd588b140fda8452a5ba`.

기존 로컬 호스트 단위 시험 5건(메모리 fixture의 네이티브 지문만 갱신)과 후보 결박 시험 1건, 총 6/6 통과. 합성 이벤트로 사전 점검 종료 후에만 관측 요청을 조립하는 순서, 재사용·잘못된 종료·기한 만료 거절을 대조했다. 서로 뒤바뀐 번들, 잘린 번들, 같은 길이로 변조된 사전 점검도 거절했다. SSH나 생성된 stdin 프로그램을 실행하지 않았다.

## J3 원본과 현재 스키마 대조

- 과거 후보의 실행 Git `9e4f142a`에서 고정 입력 9/9의 크기와 SHA-256을 재현했다. 현재 `e87811c9`에서는 controller, schema-closure helper, SQL allowlist, 두 여정 helper 및 lockfile의 6개가 동일하다. 다른 세 입력은 위 표의 여정 시험과 `canonical.ts`, 그리고 `package.json`(976바이트, SHA-256 `281575a15bdfc1204c4df3390d260117a874d274281320016779c8207a8a345c`)이다.
- 기존 controller는 시험 35067바이트·`31ef5403…`과 원 ledger helper 1018바이트·`24ba5578…`를 검사한다. 현재 여정 시험은 39589바이트·`fe44cd02…`로 기존 검사를 통과할 수 없다. 기존 controller는 변경하지 않았다.
- 기존 J3 실행 계획의 SQL은 `a3a12bd3`에서 105/105의 Git 바이트 수·지문이 일치했다. 현재 스키마 소스 기준은 과거 105개와 후속 25개(`0099_document_stage_output_item`까지)이며, `e87811c9`에서 130/130의 고유 ID·경로·바이트 수·지문을 대조했다. `tests/unit/IX01/current-schema-baseline.test.ts` 7/7 PASS, skip 0. 130개 소스 대조는 과거 105개 실행 범위의 변경 승인이나 실제 적용 증거가 아니다.

## J3 후속 후보의 계약 차이

상태: **변경 범위 확인, 실행 입력 미동결.** 기존 후보·실행기·allowlist는 변경하지 않았다.

| 경계 | 대조 결과 |
|---|---|
| 자식 입력 | 기존과 현재 시험의 `readExecutionPlan` 및 DB 연결 전 검증 블록이 바이트 수준에서 같다. 정확한 14개 필드, 소스·SQL 지문, 적용 순서 지문, 소유 마커, 기한 대조를 유지한다. |
| 결과 진단 | 기존 `buildChildSourceBounds`는 과거 시험만 수용한다. 현재 시험은 `SOURCE`로 거절되며 새 후보는 줄/열 범위를 새 지문에 결박해야 한다. |
| 시험 동작 | `SYS-M02`·`SYS-M03`의 별도 프로젝트 적용과 재연결 후 조회를 추가했다. 문서 여정은 `prepareStageDocumentDraft`를 통해 `applicationRef + itemId`를 결박하고 저장 후에도 이를 확인한다. |
| 스키마 | 기존 105개에는 `0099_document_stage_output_item`이 없다. 105개 환경에서 시험이 성공하더라도 0099의 DB 가드 검증으로 볼 수 없다. 현재 시험의 실제 성공 여부는 미확인이다. |

메모리 Node 검증 3/3: 과거 시험 수용·현재 시험 거절, 자식 입력 및 DB 연결 전 검증 동일, 기존 105개에서 0099 제외 및 현재 문서 흐름·트리거 존재. 컨트롤러의 실행 함수·통합 시험·SQL을 호출하지 않았다.

기존 105개와 130개 기준의 후속 후보는 분리한다. 후속 후보의 SQL 순서·역할·원장 및 결과 진단 제한을 검증하고, 새 직접 소비 파일 `stage-document-draft.ts`·`references.ts`의 지문을 포함할 범위를 검토한다. 전체 입력 동결 및 실제 실행은 남아 있다.

## 130개 후속 후보의 순서·역할·원장

- **순서:** 기존 J3는 명시 105개, 2376141바이트와 기존 순서 지문을 유지한다. 후속 후보는 명시 105개에 0075~0099 25개를 이어 붙인 130개, 총 4004568바이트다. `JSON.stringify(순서대로 나열한 경로)`의 SHA-256은 `44d4e4f1133f03b99c7a86634682d56ff25485bcb014c65483bd691706414a12`다. 파일명 재정렬은 적용 순서를 대체하지 않는다.
- **실행 바이트 및 원장:** `current-schema-installation.ts`는 모든 입력과 실행 바이트를 효과 전에 확인하고, SQL 정착 후에만 해당 원본 행을 원장에 추가한다. 0076은 `0076_MOVE_COMMIT_TO_END_V1` 변환 입력(529020바이트, `f69ccce4ed9e87f8a70735201280842fe2d9a39decd5ca584dc3111c2522ceb6`)으로 전달하되 원장은 원본 지문 `a8dc4ccdf2a603888dfb993f22712cf74677db59104fc59be80e0442c6ba1ba9`을 사용한다. 미정착·불명에서 중단하며 마지막에 130개 `id/checksum` 집합을 검산한다. 집합 대조와 호출 순서 검증은 각각 별개다.
- **역할:** `qa-ix01-current-journey.ts`의 0095 보완은 두 worker 역할의 NOLOGIN/비특권을 확인한다. SETTLED에는 migrator의 임시 `worker_owner` ADMIN membership 한 개가 필요하며 REVOKED에는 없어야 한다. 기존 R9 회수에 `worker_owner` 회수를 같은 트랜잭션으로 추가하고, 이전 reader 회수와 migrator `NOCREATEROLE` 판정을 유지한다. 이 계약을 기존 105개 J3에 소급하지 않는다.
- **소스 검증:** `current-schema-installation.test.ts` 10/10, `current-journey-controller.test.ts`의 `0095` 범위 5/5. 둘 다 Node 단위 시험, skip 0. 실제 SQL 적용·역할 회수·DB 원장·J3 실행의 증거는 아니다.

### 후속 후보의 현재 Git 직접 입력

| 경로 | 바이트 | SHA-256 |
|---|---:|---|
| `tests/integration/IX01/methodology-design-plan-knowledge-source.test.ts` | 39589 | `fe44cd02b2225c524c2abe16a906171d972d79b25964610105a2a9a6905132d4` |
| `apps/web/src/features/design-trace/stage-document-draft.ts` | 6017 | `39bebdc4f09197a58687a4387f8e563cf7ed08235a14580c83babb86dd8165ee` |
| `contracts/references.ts` | 335 | `42bfcdd12103c7c7e57b46d64d7b3939266dfe814cd03d579172c95e967bd8a5` |
| `tests/integration/IX01/current-schema-baseline.ts` | 9378 | `6c574464a72cc64fb9f44476d1da6252a69fef2bce2157e95725a864b32d4f9c` |
| `tests/integration/IX01/current-schema-installation.ts` | 8051 | `8cfd7df086e5ef1b94027b735b84b4857ff94c11f537ee3138b2698ebff2e1b9` |
| `scripts/qa-ix01-current-journey.ts` | 64628 | `7edb32eec83874eda1df7be277747cdad2480cccbcc607bacbdf145673ec5e5c` |

### 실행기 입력 및 결과 진단 대조

- 130개 스키마를 사용하는 기존 `qa-ix01-current-journey.ts`는 `IX01_CURRENT_TC01` 계획과 순서가 고정된 소스 14개를 사용한다. `e87811c9`의 Git blob으로 계산한 `JSON.stringify([{path,sha256}, …])` SHA-256은 `933d40771c896202c9f9939d9e14a04e9857e4f68ec25eccba89ee3ac529eef1`이다. 이는 비교용 증거이며 승인 지문이 아니다.
- 그 실행기의 고정 자식은 `current-methodology-journey.test.ts`(`72c72feb…`)다. J3 여정 시험(`fe44cd02…`) 및 `stage-document-draft.ts`, `contracts/references.ts`는 이 14개 목록에 없다. TC01 실행기를 현재 상태 그대로 J3 후속 실행기로 사용할 수 없다.
- J3의 기존 결과 진단은 고정 시험 파일의 줄·열 범위와 단일 TAP 결과를 검산한다. TC01은 자식 종료 상태를 먼저 분류하고, 허용된 실패 단계만 현재 handoff 지문과 결박된 4096바이트 이하 진단으로 읽는다. 누락·형식 불일치·기한 초과는 기본 실패 상태로 남기며 성공이나 정리 허가로 바꾸지 않는다.
- `current-journey-controller.test.ts`의 CHILD·TC01·COPY 진단 범위 6/6 PASS(skip 0, exit 0, 합성). 후속 J3의 고정 자식 진입점·입력 목록과 결과 계약은 이식 범위를 확정하고 별도 소스/합성 검증한 뒤에만 동결한다.

직접 파일 표는 전체 의존성 봉인이 아니다. 기존 기록과 실행 코드에는 변경이 없다. 기준 실패 subnet 17건·J3 controller 6건은 이번에 재시험하지 않았다. 실제 DB·서비스·TLS 변경 및 J3 실행은 수행하지 않았다.

### 실행 입력 목록 초안 — 정적 파일과 런타임 입력 구분

`e87811c9`의 Git 원바이트에서 여정 자식, TC01 비교 실행기, 현재 스키마 설치기, R9 셸, 역사 SQL allowlist, package/lock을 출발점으로 조사했다. 타입 전용 참조를 제거하고 고정 상대 import, 리터럴 동적 import, `new URL(상대 경로, import.meta.url)`의 추적 파일을 재귀 수집했다. `path,bytes,sha256` 행의 정렬된 목록은 **395개, 4,956,492바이트**, SHA-256(`JSON.stringify(rows)`) `4220e32a17c392470d8a82d7a1b6a2262541f8eaf2f589d0aa8042b9feb4044f`. 상대 리터럴 미해결 0건이고 별도 읽기로 395/395 Git 원바이트 지문을 재검산했다. 전체 행은 로컬 OpenCode 임시 자료 `anvil-ix01-j3-static-inputs-e87811c9.json`에 있다. 이 목록은 읽기 조사이며 실행 경로에 넣지 않았다.

동결 전 필요한 대조:
- 최종 후속 컨트롤러를 작성한 뒤 출발점과 목록을 다시 계산한다. 현재 목록에는 비교용 TC01 경로가 있고 새 미커밋 후보 모듈은 없다. TypeScript 리터럴 조사에 잡히지 않는 가변 경로·조건부 파일 읽기도 따로 검산한다. TC01의 동적 `data:` import는 R9 고정 원문을 뽑는 경로이며 단순 모듈 목록만으로 계산 결과와 출처를 대신할 수 없다.
- SQL 130개 순서/바이트 및 0076 변환은 별도 결박으로 유지한다. `ajv`·`fastify`·`pg`와 전이 의존성은 고정 lock 검토와 실제 격리 설치본의 일치 검사가 필요하다. 이 확인으로 npm 설치나 다운로드를 실행하지 않았다.
- 대상 Linux의 Node/npm/Git/Docker 및 실제 대상 자원·소유 마커·권한·단발 실행 결박은 읽기 목록으로 확정할 수 없다. 이전 J3·TC01의 대상과 승인 값을 승계하지 않는다.

### 후속 J3 분리 검증 코드

동적 입력 검증도 같은 후보에 추가했다. R9 원본(35588바이트)을 고정 검증한 뒤 자동 진입문을 제외한 본문 33478바이트와 SHA-256 `1ee090f4e5e46c096cec8e5f4e82c35d09c3604893a68367181cc85cdec20f1b`를 확인한다. 본문은 평가하지 않는다. 고정 package/lock 검산 후 lock v3의 루트 외 146개 항목을 기존 registry·integrity·link 조건으로 확인한다. 현재 파일 SHA-256은 모듈 `1376bf14c58caec4d2d55bae0732d4a49524ebbf80dda14381d2352695c2bebf`, 단위 시험 `6b00827655536412097861598aec9f1d6800bb3aa61c4da03609dddae013d45d`다. Main 후보 7건과 스키마 7건, 14/14 PASS. 설치된 패키지·Linux 도구·DB 및 실제 J3에는 적용하지 않았다.

신규 `scripts/qa-ix01-j3-followup-candidate.ts`는 검토한 여정 시험과 6개 직접 입력 순서·바이트, 원본 SQL 130개를 검산한다. 실행 경로와 연결하지 않았다. 합성 URI로 제한한 TAP 진단은 고정 시험의 허용된 실패 코드와 범위 내 줄·열만 반환한다. 실제 J3 자식은 TC01 진단 파일을 발행하지 않으므로 그 형식을 승계하지 않았다. 신규 단위 4개와 스키마 단위 7개, Main 재검증 11/11. 모듈 SHA-256 `40043ba79dff23b70c8c281207a17e6b3f4ef3a05b85af26a9ad56366ca5de1c` 및 단위시험 `f7da75cc071141987f7b3efd03c07da3192e0a8b0a484e6b5646b3dc53fff048`. 실제 TAP 수집과 전체 의존성 검증 전에는 실행 후보를 동결하지 않는다.
