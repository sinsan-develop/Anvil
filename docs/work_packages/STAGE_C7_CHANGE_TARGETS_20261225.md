# C7 문서와 실제 파일 연결 — 변경 대상 (2026-12-25)

기준: `STAGE_C_REAL_AGENT_DESIGN_20261223.md` §4.1. 목표는 "문서 소스 연결"을 PC가 실제로 읽은 파일에만 저장하게 하는 것이다.

## 1. 지금 상태
- 연결 저장(`linkDocumentSource`)의 화면·API·저장 검사는 있다. DB의 `source_content_no_link_insert`가 무조건 거절해 저장되지 않는다.
- 서버에는 관측을 주는 자리(`DocumentSourceObservationPort`)가 있고, 실제 앱은 아무것도 넣지 않는다.

## 2. 흐름
1. 사람이 화면에서 등록 환경과 파일 경로를 적고 "PC에서 읽기"를 누른다(`requestSourceFile`).
2. 연결된 PC가 서명된 왕복(`/api/v1/connector/source-files`)으로 요청을 받아 작업 폴더의 파일을 직접 읽고 크기·해시를 보낸다. 파일 내용은 보내지 않는다.
3. 서버는 서명·등록·요청 내용을 확인해 관측으로 저장한다. 관측은 받은 때부터 10분 동안만 쓸 수 있다.
4. 사람이 관측을 골라 연결을 저장한다. DB는 유효한 관측과 정확히 같은 행만 받는다.

## 3. 거절하는 것
다른 프로젝트·다른 등록·다른 로그인 기기의 관측, 작업 폴더가 아닌 폴더, 폴더 밖을 가리키는 링크, 읽는 동안 바뀐 파일, 50MB보다 큰 파일, 없는 파일, 기한이 지난 요청과 관측, 이미 연결에 쓴 관측.

## 4. 변경 대상
| 구분 | 파일 |
| --- | --- |
| 계약 | `contracts/runtime/source-file-v1.ts`(신규) |
| DB | `db/migrations/0137_source_files.sql.pending`(신규): 표 `source_file_requests`·`source_file_observations`·`source_file_uses`, 함수, 연결 저장 트리거 교체 |
| 서버 | `modules/documents/source-files.ts`·`source-file-routes.ts`(신규), `modules/documents/project-source-links.ts`, `modules/executions/agent-mission-routes.ts`·`project-writer-authority-routes.ts`, `app.ts`, `access/project-command.ts` |
| PC | `runtime/source-file-agent.ts`(신규), `writer-https.ts`, `connector.ts`, `security/secret-store.ts`, `native/ProtectedStore.cs`(새 왕복 서명 허용) |
| 화면 | `DocumentSourceLinks.tsx`, `source-file-read.ts`(신규), 권한 목록 `pc-connect.ts`·`policy-editor-profile.ts` |

## 5. 정한 것
- 0040의 `source_content_*` 표 4개는 계속 닫아 둔다. 새 표에도 앱 역할 권한을 주지 않는다.
- 트리거 이름은 그대로 두고 함수만 바꾼다. 되돌릴 때는 `CREATE TRIGGER source_content_no_link_insert ... EXECUTE FUNCTION anvil.source_content_unavailable()`로 다시 막는다.
- 파일 원문을 가져와 본문 제안을 만드는 것(`COLLECT_PROPOSAL`)은 이번 범위가 아니다. 지금처럼 원본이 없다고 거절한다.
- PC 등록 확인은 쓰기 권한과 같은 기준(`writer_registration_state`)을 쓴다. 다시 로그인하거나 권한 규칙을 바꿔도 PC를 다시 등록하지 않고 연결할 수 있다. 그래서 0137이 `document_source_current`도 바꾼다.
- 관측 시각은 서버가 서명된 보고를 받은 시각이다. PC 시계를 믿지 않는다.

## 6. 실제 실행 결과 (2026-12-25, 격리 QA + 실제 PC 프로그램)

- 화면에서 `README.md`와 `src/a.ts`를 PC가 읽게 하고 문서에 연결했다. 저장된 해시는 PC의 실제 파일과 같다(`src/a.ts` `9659cb9ed52d…`).
- 작업 폴더 밖 경로(`../`)는 PC에 보내기 전에 거절한다.
- 찾아 고친 것: 연결을 저장한 뒤 화면이 "결과 미확인"에 머물던 것, 연결 목록·관측 이력 조회가 실제 서버에서 항상 400이던 것. 둘 다 시험용 응답으로만 확인해 놓쳤다. 실제 서버를 거치는 시험을 더했다.
- 미검증: 기존 연결의 변경분 선택(`KEEP_SERVER`) 화면. 서버 동작은 통합시험으로 확인했다.
