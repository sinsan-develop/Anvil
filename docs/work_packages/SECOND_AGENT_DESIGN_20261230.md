# 두 번째 Agent 연결 설계안 (2026-12-30)

- **판정**: 설계안이다. 코드, DB, 설치, 로그인은 하나도 바꾸지 않았다. 두 번째 Agent는 지금도 1단계 범위 밖이다.
- **판단 이유**: 후보 다섯 가지 중 **Google Antigravity**가 가장 맞다. 약관이 다른 화면에서 실행하는 것을 허용하고, 무료로 시작할 수 있고, 실행 전 승인과 Windows 격리를 지원한다. 단, 로그인을 Anvil 전용으로 나누는 방법이 공식 문서에 없다.
- **조치**: 구현 전에 짧은 실제 확인(§6)을 먼저 하기를 권한다. 결정할 것은 §7에 있다.

## 1. 화면과 사용 흐름

눌러볼 수 있는 시안: [index.html](../design/prototypes/second-agent/index.html). 실제로 연결하거나 저장하지 않는다.

![시안 네 화면](../design/prototypes/second-agent/screens.png)

| 하고 싶은 일 | 신산님이 하는 것 | Anvil이 하는 것 |
|---|---|---|
| **Agent 추가** (처음 한 번) | "추가"를 누르고, PC에 열린 창에서 로그인 | 설치, 로그인 확인, 폴더 밖을 막는지 확인 |
| **임무 맡기기** | "맡길 Agent"를 고르고 지금처럼 진행 | 고른 Agent로 실행하고 결과와 증거에 이름을 적음 |
| **다른 Agent로 이어받기** | 이어받을 Agent를 고르고 여섯 항목을 판정 | 이전 Agent의 프로세스가 0개인지 확인하고, 저장된 기록을 새 Agent에게 전달 |
| **쓸 수 없을 때** | 화면이 알려 준 단추 하나를 누름 | 이유를 보여 줌. 자동으로 다른 Agent로 바꾸지 않음 |

- 추가하지 않으면 지금 화면 그대로다. "맡길 Agent" 칸은 Agent가 두 개일 때만 나온다.
- 기본값은 직전에 쓴 Agent다. 이해 확인, 승인, 합격 판정의 순서는 바뀌지 않는다.
- 동시에 일하는 Agent는 지금처럼 프로젝트마다 하나다.

## 2. 후보 비교

공식 문서만 근거로 했다(2026-12-30). 추천을 좌우하는 항목은 원문을 한 번 더 확인했다. OpenCode와 Codex 로컬 모델 칸은 한 번만 조사했다. 직접 실행해 보지는 않았다.

| | Antigravity (권장) | GitHub Copilot | Claude Code | OpenCode + 로컬 모델 | Codex + 로컬 모델 |
|---|---|---|---|---|---|
| 내 로그인으로 Anvil에서 실행 | **약관이 허용** | 공식 문서가 지원 | **분명하지 않음.** 제품에는 API 키를 권함 | 로그인 없음 | 로그인 없음 |
| 추가 결제 없이 시작 | 됨. 주간 한도, 수치 비공개 | 됨. 한도 수치 비공개 | 구독 또는 API 키 필요 | 됨 | 됨 |
| 실행 전 승인을 Anvil이 답함 | 됨 | 됨 | 됨 | 됨. 기본값이 거의 모두 허용 | 지금 방식 |
| Windows에서 폴더 밖 차단 | 됨. 기본 꺼짐 | 됨. 이 PC의 Windows 버전은 문서에 없어 확인 필요 | **안 됨** | 없음 | 됨 |
| Anvil 전용 로그인 | **방법 없음** | 설정만 분리, 로그인은 공용 | 됨 | 해당 없음 | 해당 없음 |
| 자료 사용 | 제품 개선에 쓰이고 직원이 볼 수 있음. 설정으로 변경 | 거부하지 않으면 학습에 쓰일 수 있음 | 개인 구독은 설정에 따름. API는 기본 학습 안 함 | 모델은 PC 안에서만 | 모델은 PC 안에서만 |
| 가장 큰 걸림돌 | 로그인이 이 PC의 다른 Antigravity와 섞임 | 무료 한도, 격리 조건 | 격리 없음 | PC 성능 | 새 Agent가 아니라 모델만 바뀜 |

- **2순위는 Copilot**이다. Antigravity가 §6의 확인을 통과하지 못하면 이쪽으로 바꾼다.
- Claude Code를 뺀 이유는 2026-12-26 결정 때와 같다. 약관이 분명한 길은 API 키 결제다. 이번에 Windows 격리가 없다는 점도 확인했다.
- 로컬 모델은 이 PC의 노트북용 그래픽 카드로는 부족할 것으로 본다. 추정이며 재지 않았다.

## 3. 비용

| 선택 | 매달 | 넘으면 |
|---|---|---|
| **Antigravity 무료 (권장)** | 0원 | 결제되지 않고 한도가 찰 때까지 기다림 |
| Antigravity Pro | $19.99(검색 요약, 원문 미확인) | 추가 사용을 끄면 기다림 |
| Copilot 무료 / Pro | 0원 / $10 | Pro는 크레딧을 다 쓰면 기다리거나 추가 결제 |
| Claude API | 쓴 만큼. 100만 토큰당 입력/출력 Opus 5.6 $4/$20, Sonnet 5.6 $2/$10 | 한도 설정 가능 |

시작은 0원으로 하고 추가 결제 단추는 두지 않는다. 무료 한도로 임무를 몇 개 할 수 있는지는 공개되지 않아 써 봐야 안다.

## 4. 기존 기능 영향

**바뀌지 않는 것**: Codex 연결, 로그인, 저장된 기록, 주소, 권한. 임무 순서, 증거 확인, 중지, 이어받기 판정도 그대로 쓴다. 이어받기는 지금도 저장된 기록만으로 글을 만들므로 다른 Agent에게 넘길 수 있다.

**새로 만드는 것**: Antigravity를 켜고 끄고 대화하는 부분, 승인 요청 변환, 설치와 로그인 확인, 폴더 밖 차단 확인. Codex용 코드는 고치지 않고 옆에 둔다.

**넓히는 것**

| 곳 | 지금 | 바꿀 것 | DB 변경 |
|---|---|---|---|
| Agent 이름 형식 | `CODEX`만 | 하나 추가 | 없음 |
| 서버의 실행 설정 | 하나 | 여러 개 | 없음 |
| 화면의 "Codex" 글자 | 고정 | 실제 Agent 이름. 옛 기록은 Codex | 없음 |
| 이어서 하기(여러 임무) | Agent 정보 없음 | 첫 버전에서는 Codex만 | 나중에 필요 |

**가장 어려운 곳**: 지금은 PC 연결 하나에 파일 작업용 Agent가 하나로 고정된다. 폴더 차단 확인도 그 Agent의 것만 인정한다. 그래서 고르는 칸만 추가해서는 파일 작업을 바꿔 맡길 수 없다. 연결 하나가 Agent마다 따로 확인 결과를 갖게 해야 한다. DB의 기존 검사가 이것을 허용하는지는 아직 모른다. 막혀 있으면 DB 변경 승인이 필요하다.

**지킬 것**
- Codex의 이름, 버전 값, 실행 도우미 파일을 바꾸지 않는다. 바꾸면 기존 PC를 다시 연결해야 한다.
- 이미 설치된 옛 연결 프로그램은 모르는 항목이 오면 멈춘다. 새 항목은 새 프로그램에만 보낸다.
- 폴더 밖 차단은 켰다고 믿지 않고 매번 확인한다. Antigravity는 지원하지 않는 Windows에서 이 옵션을 켜도 효과가 없다고 문서에 적혀 있다.
- 승인을 모두 건너뛰는 옵션은 쓰지 않는다. 신산님이 평소 설정한 허용 규칙이 있으면 묻지 않고 실행될 수 있으므로, 그 규칙이 적용되지 않는지도 확인한다.
- 로그인 정보를 Anvil이 읽거나 옮기지 않는다. 약관도 금지한다.

근거: `contracts/runtime/writer-connector-v1.ts:6`, `apps/server/modules/executions/writer-authority-source.ts:51,90,93,141`, `apps/connector/runtime/writer-agent.ts:40,46`, `apps/server/modules/executions/mission-takeover.ts:10`, `apps/connector/runtime/writer-https.ts:50`.

## 5. 만드는 순서

1. **실제 확인**(§6). 제품은 바꾸지 않는다.
2. **읽기 전용**: Agent 추가와 이해 확인만.
3. **파일 작업**: 승인, 증거, 중지, 합격.
4. **이어받기**: Codex → Antigravity, Antigravity → Codex 양쪽.

각 단계가 끝날 때마다 Codex로 같은 임무를 다시 해서 기존 기능이 그대로인지 본다.

## 6. 먼저 확인할 것

이 PC에는 Antigravity가 이미 있고(1.5.23), 도움말에 대화 연결(`acp`)과 격리(`--sandbox`) 기능이 있다. Windows 버전도 문서의 조건보다 새것이다. 도움말만 열어 봤고 로그인이나 임무는 실행하지 않았다.

| 확인 | 안 되면 |
|---|---|
| 작업 폴더 밖의 파일을 읽거나 쓰지 못하는가 | **쓰지 않는다.** Copilot으로 |
| 파일 변경과 명령을 실행 전에 모두 물어보는가 | **쓰지 않는다.** Copilot으로 |
| 평소 쓰는 설정과 허용 규칙이 섞이지 않는가 | 결정 2로 |
| 중지하면 프로세스가 0개가 되는가 | 쓰지 않는다 |
| 특정 버전으로 고정할 수 있는가 | 버전이 바뀌면 멈추게 한다 |

이 확인에는 Google 로그인이 한 번 필요할 수 있어 신산님이 돌아오신 뒤에 한다. 합성 자료만 쓴다.

## 7. 신산님이 결정할 것

| | 결정 | 권장 | 이유 |
|---|---|---|---|
| 1 | 어떤 Agent로 할까 | **Antigravity 무료** | 추가 결제 0, 약관이 분명함 |
| 2 | 로그인이 이 PC의 다른 Antigravity와 공유되어도 될까 | **된다** | "Anvil 전용 로그인" 원칙의 예외가 된다. 안 된다면 별도 Windows 계정이 필요해 훨씬 복잡해진다 |
| 3 | 자료가 Google의 제품 개선에 쓰여도 될까 | **설정을 끈 뒤에만 실제 자료 사용** | 설정이 계정에 저장되어 평소 쓰는 Antigravity에도 적용된다 |
| 4 | 언제 할까 | **IX08이 끝난 뒤** | 1단계 확인이 먼저다 |
| 5 | DB 변경이 필요하면 | 그때 따로 승인 | 지금은 필요한지 모른다 |

## 8. 확인하지 못한 것

- 실제 실행 결과 전부. 특히 승인 요청에 바뀔 내용(diff)이 들어 있는지, 정해진 형식으로 답하게 할 수 있는지.
- 무료 한도로 할 수 있는 작업량.
- 연결 하나에 Agent별 차단 확인을 함께 둘 수 있는지(DB).

## 9. 출처

[Antigravity 약관](https://antigravity.google/terms) · [ACP](https://antigravity.google/docs/ide/extensions/acp) · [격리](https://antigravity.google/docs/cli/sandbox) · [요금제](https://antigravity.google/docs/plans) · [Copilot 요금제](https://docs.github.com/en/copilot/get-started/plans) · [Copilot 격리](https://docs.github.com/en/copilot/how-tos/cloud-and-local-sandboxes/configuring-local-sandbox-settings) · [Copilot 자료 사용](https://docs.github.com/en/copilot/how-tos/manage-your-account/manage-policies) · [Claude Code 약관](https://code.claude.com/docs/en/legal-and-compliance) · [Claude Code 설치 조건](https://code.claude.com/docs/en/setup) · [Claude 요금](https://platform.claude.com/docs/en/about-claude/pricing) · [OpenCode 권한](https://opencode.ai/docs/permissions/) · [Ollama](https://docs.ollama.com/context-length)
