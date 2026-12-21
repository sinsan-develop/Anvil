# Anvil 디자인 프로필

PMO 공통 제품 디자인 표준(`D:/Project/PMO/docs/PRODUCT_DESIGN_STANDARD.md`)을 따른다. 이 문서는 Anvil에서 정한 값과 쓰는 방법만 적는다.

## 프로젝트 디자인 프로필

| 항목 | 값 |
|---|---|
| 제품 유형 | mixed (관리 화면 중심, 데스크톱·모바일 함께 지원) |
| 기본 밀도 | compact |
| 기본 font stack | `"Pretendard Variable",Pretendard,"Noto Sans KR","Apple SD Gothic Neo","Malgun Gothic","Segoe UI",sans-serif` |
| mono font stack | `"Cascadia Mono","SFMono-Regular",Consolas,"Liberation Mono",monospace` |
| 기준 viewport | 1920×1080 |
| 필수 responsive viewport | 1440×900, 430×844, 360×800 |
| primary / accent 색상 | `#2469b3` / `#80aeda` |
| 테마 지원 범위 | 어두운 테마만 지원 (P01 승인 시안의 남색 화면) |
| navigation 구조 | 왼쪽 메뉴 200px, 650px 이하에서는 위쪽 접이식 메뉴 |
| 공통 component 위치 | `apps/web/src/shell`, 색·글자·간격 값은 `apps/web/src/styles/tokens.css` |
| 정적 시안 위치 | `docs/design/assets` |
| 클릭형 시안 위치 | `docs/design/prototypes` |
| 접근성 목표와 검증 도구 | WCAG 2.2 AA. 색 대비 `tests/unit/UI00/contrast.test.ts`, 도움말과 탭 `tests/unit/UI00/help-tip.test.ts`, 실제 브라우저 확인 |
| PMO 공통 표준과 다른 항목 | 없음 |

## 화면 배치

- 페이지 전체는 스크롤하지 않는다. 제목은 고정하고 `.page-body` 안에서만 스크롤한다.
- 나란히 놓는 작업 창은 창마다 따로 스크롤한다. 1100px 이하에서는 한 줄로 쌓는다.
- 한 화면에 들어가지 않는 작업은 `PaneTabs`로 나눈다. 숨긴 탭도 화면에서 제거하지 않으므로 입력과 선택이 남는다.

## 설명은 ⓘ 풍선 도움말

- 설명문을 본문에 늘어놓지 않는다. 제목이나 항목 옆에 `Help`를 둔다.
- PC는 마우스를 올리거나 키보드 초점을 옮기면, 터치 기기는 누르면 열린다. Esc나 바깥 누르기로 닫힌다.
- 제목이 없는 자리에는 `showLabel`로 "설명" 글자를 함께 보인다.
- 다음은 풍선에 넣지 않고 본문에 둔다: 오류, 현재 상태, 빈 목록 안내, 지금 해야 할 행동, 한 번만 보이는 비밀 안내, 동의 문구.
- 글자 `ⓘ`나 `title` 속성으로 도움말을 만들지 않는다. 터치와 키보드에서 읽을 수 없다.

## 색과 상태

- 색은 의미 이름(`--color-…`)으로만 쓴다. 화면 코드에 색 값을 직접 적지 않는다.
- 상태는 색만으로 구분하지 않고 짧은 낱말을 함께 쓴다.
- 사용할 수 없는 버튼은 점선 테두리와 흐린 글자로 보인다.
