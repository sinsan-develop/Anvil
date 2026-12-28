# C0 변경 대상 — 실제 Agent 연결 준비

- 작성: 2026-12-23 Main 어울. 상태: **1·2단계 승인·완료(2026-12-23), 3단계(재시작)는 신산님이 직접**. 결과는 §12·§13에 있다.
- 상위 문서: [C단계 설계안](STAGE_C_REAL_AGENT_DESIGN_20261223.md) §3 C0, §5, §6, §7.
- 기준: branch `codex/anvil-r1-app-j3` commit `b5bd9a64e`, 개발 DB `anvil_v3_development` 읽기 조회(2026-12-23).

## 1. 요약

C0은 세 가지만 한다. 실제 Agent를 켜거나 실행하지 않는다.

| 번호 | 할 일 | 바뀌는 곳 |
|---|---|---|
| ① | 권한 오류가 "승인 거절"로 보이지 않게 한다 | DB 함수 43개, 서버 3개 파일, 화면 4개 파일 |
| ② | `prepareNativeBoundary` 승인 요청의 baselineRefs 모순을 푼다 | DB 함수 1개 |
| ③ | 실행 부품을 설정으로만 켤 수 있게 한다(기본 꺼짐) | 서버 2개 파일 |

DB 표·열·정책은 바꾸지 않고, 앱 역할의 권한도 늘리지 않는다. 옮기거나 고칠 저장 자료도 없다.

## 2. ① 권한 오류 표시

### 2.1 무엇이 문제인가

오류가 세 곳에서 차례로 가려진다.

1. 검사 함수가 모든 오류를 "아니오"로 바꾼다.
2. 그 함수를 부르는 저장 검사 일부가 다시 모든 오류를 "승인·확인 필요" 거절로 바꾼다.
3. 서버는 남은 오류를 모두 `STORAGE_FAILED`("자료를 처리하지 못했습니다") 하나로 보낸다.

1번만 고치면 2번에서 다시 가려지므로 함께 고쳐야 한다.

### 2.2 구별 방법

- DB의 실제 권한 오류와 우리가 의도한 거절은 같은 오류 번호(42501)를 쓴다. 번호만으로는 구별할 수 없다.
- 의도한 거절의 문구는 예외 없이 `APPROVAL_REQUEST_COMMAND_REQUIRED` 같은 **대문자 이름**이다. 개발 DB 함수 전체에서 이 형식을 벗어난 42501 거절은 0건이었다.
- 서버에서는 DB가 함께 주는 오류 위치로도 확인한다. 실제 권한 오류는 `aclcheck_error`, 의도한 거절은 `exec_stmt_raise`로 온다. 다시 올린 오류에도 원래 값이 유지되는 것을 개발 DB의 읽기 전용 트랜잭션에서 확인했다.

### 2.3 DB — 새 파일 `db/migrations/0127_authorization_error_visibility.sql.pending`

함수마다 오류 처리 부분에만 두 줄을 넣는다. 검사 조건은 한 글자도 바꾸지 않는다.

```sql
-- 검사 함수 30개
WHEN insufficient_privilege THEN IF SQLERRM ~ '^[A-Z][A-Z0-9_]+$' THEN RETURN false; END IF; RAISE;
WHEN undefined_function OR undefined_table OR undefined_column THEN RAISE;
WHEN OTHERS THEN RETURN false;   -- 기존 줄 그대로
```

- 의도한 거절과 잘못된 입력은 지금처럼 "아니오"다. 권한 누락과 없는 함수·표·열만 오류로 올라간다.
- `synthetic_grant_deadline`은 `false` 대신 기존처럼 `NULL`을 돌려준다.
- 저장 검사 13개도 같은 규칙이다. 의도한 거절이면 지금의 거절 문구를 그대로 쓰고, 권한 누락만 그대로 올린다.
- 적용할 때 함수마다 아래 md5를 대조한다. 하나라도 다르면 전체를 취소한다(0125와 같은 방식).
- 44개 함수 모두 호출자 권한으로 실행되는 함수이고, 이 속성은 바꾸지 않는다.

**검사 함수 30개** — C단계 경로에 있고, 앱 권한으로 실행되며, 표를 직접 읽는 것만 골랐다.

| 구분 | 함수 | 현재 본문 md5 |
|---|---|---|
| 승인 공통 | `one_time_consumption_command_before_membership` | `806332644d19c2ad23b50de4913c177b` |
| 승인 공통 | `one_time_consumption_command_before_source` | `efd94a39eaa527d10c0b55ee62eee7da` |
| 승인 공통 | `connection_candidate_approval_target_before_membership` | `337816e03074b942d6db282ffc3cb716` |
| 연결(C2) | `fn06_capability_complete` | `67c848f126a386d793b53980bdb9b1fc` |
| 연결(C2) | `fn06_definition_report_complete` | `f75af23dbf4b37acfa172c06051536a7` |
| 맥락·이해 확인·시작(C3) | `fn05_context_approval_execution_valid` | `040d4b9ed8e0f0bff6f0a75e557d358b` |
| 맥락·이해 확인·시작(C3) | `context_preparation_manifest_valid` | `26bd47a95dae64bf4a04c7ae450abc1c` |
| 맥락·이해 확인·시작(C3) | `fn08_start_material_complete` | `b3d8a9f79eae6f0d7cba510b815a64be` |
| 맥락·이해 확인·시작(C3) | `fn09_prepare_approval_execution_valid` | `af985b3454e3eba46a49b56e47f14741` |
| 맥락·이해 확인·시작(C3) | `fn09_responsible_approval_execution_valid` | `635673b6b4879a919fad07c7b138a3f2` |
| 맥락·이해 확인·시작(C3) | `fn09_understanding_approval_valid` | `7a95a15277de2284488fa21a94c8c713` |
| 맥락·이해 확인·시작(C3) | `fn09_understanding_candidate_valid` | `edd87d3581a2d8586c0594c48abce19b` |
| 맥락·이해 확인·시작(C3) | `check_initial_execution_graph_pre0083` | `a6ccfe45f23096047a0b8282654e544d` |
| 맥락·이해 확인·시작(C3) | `execution_queue_authorized_pre0083` | `fc566c39aef061e3cb1bc79a68a2ab2f` |
| 맥락·이해 확인·시작(C3) | `material_registration_complete_send_0062` | `eb652da82e06f4930d95d9d08da2a665` |
| 맥락·이해 확인·시작(C3) | `synthetic_material_binding_complete` | `0217898e4c0c118d37c47def295f6eef` |
| 맥락·이해 확인·시작(C3) | `normal_initial_graph` | `d4de9a25c519a3d94a899f2bed9194be` |
| 맥락·이해 확인·시작(C3) | `normal_queue_authorized` | `e3beb036f21bf0a6aa3a6dc8f0b41d03` |
| 맥락·이해 확인·시작(C3) | `normal_start_material_complete` | `c1562046ac77102e4bafd7715e9dd5a7` |
| 지시·중지(C4) | `normal_instruction_authorized` | `bf2f77d8d8a56841dc98500361efe731` |
| 지시·중지(C4) | `normal_instruction_graph` | `374c18d488e1fa2722b7aaa69c863e9a` |
| 지시·중지(C4) | `normal_instruction_permit_receipt_valid` | `4edbda997b823a35c399adcf85d1823f` |
| 지시·중지(C4) | `normal_stop_graph` | `f88b69ed6ca9ad6e4a261a8982916b02` |
| 지시·중지(C4) | `check_stop_command_pre0098` | `bf19b140623d5ad62f280590351e95f1` |
| 지시·중지(C4) | `check_execution_grant_revocation` | `006420d9afc65006d30b31ff0719d2e1` |
| 지시·중지(C4) | `synthetic_grant_deadline` | `b4860581bcd892884039b95ed67d1d86` |
| 재작업(C5) | `result_rework_plan_current` | `25f05d4af42f230d8e38cebfa6e9c057` |
| 한도·재개(C6) | `check_recovery_grant` | `3fb04165371df8caf1c71911f7a8146c` |
| 한도·재개(C6) | `fn10_limit_policy_approval_execution_valid` | `bccb51dd0b76e9dddaaf5f9e9d722e2a` |
| 한도·재개(C6) | `fn10_stage_start_approval_execution_valid` | `3f217afb81e0eecb909f536a288ba308` |

**저장 검사 13개** — 위 함수를 부르고 오류를 다시 거절로 바꾸는 트리거 함수다.

| 함수 | 현재 본문 md5 |
|---|---|
| `guard_execution_acknowledgement` | `12272a48da9d9e4de86fcbca60dc3729` |
| `guard_execution_challenge` | `341dffeedb5d3030d3db0e6efccc4079` |
| `guard_execution_observation` | `b0cd36a3c6ba7a9a6e3b9b72545affbe` |
| `guard_execution_observation_result` | `54231417aaf7800af26cdb97ef1dddc8` |
| `guard_execution_start_permit` | `61fa2020d1f4fb3622179edb3999250f` |
| `guard_initial_execution_row` | `5713c74ba243f5c7593f2b108a8ea759` |
| `guard_instruction_permit` | `66b7eca5ed8078d17362a3e68ea15743` |
| `guard_normal_execution_observation` | `9358595b45ca219b91f1178834940c8e` |
| `guard_normal_instruction_permit` | `2e5be01e3819bc6547b6d85ed1d0cb85` |
| `guard_provider_session_claim` | `807151f0853292983c290c82fce3847d` |
| `guard_synthetic_credential_reservation` | `c38c30f640f859d4485390ece07f1aa0` |
| `guard_synthetic_execution_receipt` | `a5d4a99f98288e87cffe4f0e51ea42fe` |
| `guard_understanding_review` | `17e44ab95f28c97f1e11a1dd56e4c8ca` |

### 2.4 서버

| 파일 | 변경 |
|---|---|
| `apps/server/http/db-failure.ts` (신규) | DB 오류를 "권한·구성 오류"와 "그 밖의 오류"로 나누는 함수 하나. 의도한 거절은 권한 오류로 세지 않는다 |
| `apps/server/app.ts` | 공통 오류 처리에서 권한·구성 오류를 `AUTHORIZATION_CHECK_FAILED`(503)로 보낸다. 로그에는 요청 번호와 함수 이름만 남기고 SQL·값·사용자 정보는 남기지 않는다 |
| `apps/server/modules/executions/native-preparation-routes.ts` | 자체 오류 처리에 같은 코드를 추가한다. 지금은 `NATIVE_SOURCE_UNAVAILABLE`로 뭉뚱그린다 |

거절 이력은 4xx만 기록하므로 권한 오류가 "사용자가 거절함"으로 이력에 남지 않는다. 이 동작은 바꾸지 않는다.

### 2.5 화면

| 파일 | 변경 |
|---|---|
| `apps/web/src/api/errors.ts` | "승인이 거절된 것이 아닙니다. 시스템이 권한을 확인하지 못해 저장하지 않았습니다. 관리자의 점검이 필요합니다." 추가 |
| `apps/web/src/features/decisions/ApprovalsPage.tsx` | 이 코드일 때 "시스템 점검 필요"를 거절과 다른 색으로 표시 |
| `apps/web/src/features/connections/native-boundary-preparation-api.ts` | 서버의 새 코드를 읽는다. 작성 상태는 지금처럼 "확인 안 됨"으로 보존한다 |
| `apps/web/src/features/connections/NativeBoundaryPreparationPanel.tsx` | 코드만 보이던 자리에 위 문구를 함께 표시 |

나머지 화면은 공통 문구만 바뀌고 색은 그대로다. 다시 보내기 규칙은 바꾸지 않는다.

## 3. ② baselineRefs 모순

새 파일 `db/migrations/0128_native_boundary_baseline_ref.sql.pending`에서 `guard_one_time_approval_request`(현재 md5 `1049544cf9f4c694fefbe446a7363389`)의 조건 하나만 바꾼다.

| 작업 | 지금 | 변경 뒤 |
|---|---|---|
| `activateDesignChange` | 현재 활성 기준과 일치 | 그대로 |
| `prepareNativeBoundary` | 빈 목록만 허용 | `[targetRef]`와 정확히 일치해야 함 |
| 그 밖의 모든 작업 | 빈 목록만 허용 | 그대로 |

요청 뒤의 단계도 코드로 대조했다. 승인 사용 검사(`one_time_consumption_command_before_source`)와 최종 저장 검사(`native_preparation_authority_complete`)는 이미 "대상 1개"를 요구하므로 모순은 요청 저장 한 곳이다. 실제 요청으로는 아직 재현하지 않았고 C0 시험에서 확인한다.

이 수정만으로 도구 경계 준비가 열리지는 않는다. 쓰기 권한 표는 C2까지 잠겨 있다.

## 4. ③ 실행 부품 연결부

| 파일 | 변경 |
|---|---|
| `apps/server/execution-parts.ts` (신규) | 설정 파일 하나를 엄격하게 읽는다. 없거나 `enabled:false`면 부품 없음 |
| `apps/server/main.ts` | 선택 환경변수 `ANVIL_EXECUTION_CONFIG`가 있을 때만 위 파일을 읽어 `buildApp`에 넘긴다 |

- 환경변수가 없으면 `buildApp` 호출이 지금과 같다. systemd 설정은 C0에서 바꾸지 않는다.
- `enabled:true`여도 C0에는 켤 부품이 없다. 이때 앱은 `EXECUTION_PARTS_NOT_READY`로 시작을 거절한다. 일부만 켜진 채 도는 상태를 막기 위해서다.
- 화면의 "실행 부품 사용" 설정은 실제로 켤 부품이 생기는 C2에서 만든다.

## 5. 함께 바뀌는 등록·시험 파일

| 파일 | 변경 |
|---|---|
| `scripts/setup-wsl-development.ts`, `tests/integration/support/definition-journey.ts`, `tests/unit/IX01/current-schema-baseline.test.ts` | 새 DB 파일 2개 등록 |
| `tests/integration/FN06/authorization-error-visibility.test.ts` (신규) | ①의 DB·서버 시험 |
| `tests/integration/FN06/approval-check-privileges.test.ts` | ②의 요청→승인→사용 시험 추가 |
| `tests/unit/P03/execution-parts.test.ts`, `tests/unit/FN06/db-failure.test.ts` (신규) | ③과 오류 분류 시험 |
| `tests/unit/UI08`, `tests/unit/UI11`의 기존 승인·도구 경계 시험 | 새 문구와 상태 보존 확인 |

## 6. 완료 기준

1. 43개 함수 모두에 새 처리가 들어갔는지 정의로 확인한다. 일회용 DB에서 권한을 일부러 뺀 시험은 §2.3의 구분마다 하나 이상, 저장 검사는 트리거를 거쳐 실행한다. 모두 권한 오류로 올라가고 서버는 `AUTHORIZATION_CHECK_FAILED`를 보내야 한다.
2. 의도한 거절, 잘못된 입력, 만료·다른 프로젝트·이미 쓴 승인은 결과와 문구가 지금과 같다.
3. 어떤 권한 오류도 허용으로 바뀌지 않고, 실패한 저장은 남지 않는다.
4. ②는 요청→승인→사용이 끝까지 통과하고 0개·2개·다른 대상·예전 버전·다른 프로젝트는 거절된다. 쓰기 권한 표는 일회용 DB에서만 연다.
5. 설정이 없을 때 앱의 주소 목록과 응답이 변경 전과 같다.
6. 단위·통합 시험을 변경 전과 비교해 새 실패가 0건이다. typecheck와 웹 빌드가 통과한다.

## 7. 조사에서 찾은 숨은 결함 1건 — C0에서는 고치지 않음

`normal_initial_graph`와 `normal_start_material_complete`는 `project_storage_reservations` 표를 읽지만 앱 역할에는 그 권한이 없다. 지금은 오류가 "아니오"로 가려진다. 실제 Agent의 첫 시작은 **C3에서 이 지점에 막힐 것으로 보인다**. 코드와 권한 대조로 찾았고 실행으로 재현하지는 않았다.

- 이 함수들은 시작·지시·중지 경로의 대상 함수 7개에 걸쳐 있다.
- C0에서는 이 결함이 "시스템 점검 필요"로 드러나는지까지만 확인한다.
- 수정은 0125처럼 좁은 확인 함수로 C3의 첫 작업에 넣는다. 그때 실제 시작 흐름으로 끝까지 시험할 수 있다.

## 8. 이번에 제외한 것

- 같은 유형의 나머지 검사 함수 202개. 이 가운데 앱 권한으로 실행되고 표를 직접 읽는 25개는 백업·설치·기준선·인계·문서 원본용이라 해당 업무 때 고친다. 나머지는 형식만 보거나 소유자 권한으로 실행된다.
- 실제 Agent 연결의 수신 경로(`native-first-receive`). 결과를 "확인 안 됨"으로 보존하는 규칙이 있어 C2에서 함께 다룬다.
- 닫아 둔 기능 2개, 실행 부품 구현, 중지·승인 화면.

## 9. 기존 기능에 미치는 영향

- 로그인·문서·지식·승인의 정상 동작과 의도한 거절은 그대로다.
- 숨어 있던 권한 누락이 있으면 같은 실패가 "시스템 점검 필요"로 보인다. 43개의 정적 대조에서 찾은 누락은 §7의 1건이며, 지금 개발 앱에서는 실행 부품이 꺼져 있어 쓰지 않는 경로다.
- 다른 조건으로 통과할 수 있던 검사가 권한 오류에서 멈출 가능성은 있다. 완료 기준 6의 전후 비교로 확인한다.

## 10. 되돌리기

- DB: 두 파일은 서로 독립이다. 함수 본문을 이전 것으로 되돌리는 새 파일을 적용한다. 저장 자료는 영향받지 않는다.
- 서버·화면: 해당 commit을 되돌리고 다시 빌드·재시작한다.

## 11. 승인 단위

| 단계 | 내용 | 지금 요청 |
|---|---|---|
| 1 | §2~§5의 코드·SQL·시험 작성, WSL 일회용 DB 시험, 작업 branch commit·push | 승인·완료 |
| 2 | 개발 DB에 0127·0128 적용, 웹 빌드 | 승인·완료 |
| 3 | `anvil-dev` 재시작 | 신산님이 직접 |

## 12. 1단계 결과 (2026-12-23)

**계획과 달라진 점**

| 계획 | 실제 | 이유 |
|---|---|---|
| `definition-journey.ts` 등록 변경 | 바꾸지 않음 | 이 파일에는 앞 번호의 등록 항목도 없어 더할 곳이 없다 |
| 실행 부품을 `buildApp`에 전달 | 시작할 때 설정만 확인 | C0에는 전달할 부품이 없다. 켜기 설정이면 시작을 거절한다 |
| 화면 파일 목록 | `FailureLine.ts`와 `app.css` 한 줄 추가 | 승인 거절과 시스템 점검을 색으로도 구별한다 |
| 권한 오류는 모두 새 문구로 표시 | 문서 원본 연결 화면은 "결과 확인 안 됨" 유지 | 문서 모듈이 DB 오류를 자체 규칙으로 바꾼다. DB 검사는 권한 오류를 올리지만 화면에는 새 문구가 나오지 않는다. 고치려면 승인 범위 밖의 파일이 필요하다 |

**확인한 결과**

- 새 통합시험 6건: 변경 전 DB에서 새 동작을 확인하는 부분이 실패하고, 변경 후 모두 통과했다.
- 개발 DB와 비교: 함수 1,184개 중 의도한 44개의 본문만 다르다. 실행 주체·소유자·함수 권한·표 233개의 권한은 같다.
- 통합시험 63개 파일: 새 실패 0. 변경 전부터 실패하던 25개는 그대로다. 이 중 `trust-registration`은 단독 실행에서 통과했다.
- 단위시험 1,228개 파일: 1,226개 통과. 나머지 2개(`execution-start-origin-routes` 10분 초과, `environment-configuration-ui` 1건 실패)는 단독 실행에서 변경 전·후 모두 통과했다. 뒤의 것은 부하 중 변경 전 코드도 10회 중 5회 실패했다.
- 타입 검사와 웹 빌드(격리 복제본) 통과.

**확인하지 못한 것**: 실제 브라우저 화면, 개발 DB 적용 뒤 동작. 재시작 뒤 확인한다.

## 13. 2단계 결과 (2026-12-23)

- 개발 DB에 0127·0128을 한 트랜잭션으로 적용했다. 원장 157 → 159, 마지막 `0128_native_boundary_baseline_ref`.
- 적용 전후 대조: 의도한 함수 44개의 본문만 바뀌었다. 표·권한·트리거·정책은 같고, 행 수는 적용 기록 2행만 늘었다.
- 웹 빌드 통과. 개발 앱이 새 화면 파일을 200으로 내보낸다. 서버는 재시작 전이라 이전 코드로 돈다.
- 백업: WSL `~/backups/anvil_v3_development-before-0127-20261223.dump`. 목차만 읽어 봤고 복원 시험은 하지 않았다.
