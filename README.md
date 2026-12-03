# muse-ai-gw — 멀티-AI 웹 게이트웨이 (뮤즈판)

여러 AI 웹 앱(Gemini · ChatGPT · Claude)에 **같은 계약**으로 질문하고, 답변을 Markdown 파일로 받는 게이트웨이입니다. 뮤즈가 자기 판단만으로 풀기 어려운 문제에서 **보조 두뇌**로 외부 모델을 부르는 통로로 설계했습니다 — 부르는 쪽(뮤즈)이 호출·검증·기록을 책임지고, 답변은 파일로 남아 검수할 수 있습니다.

1호 어댑터는 **Gemini `4 Neon` · `높음`**: 프롬프트를 보내기 **직전에** 모드를 읽어 확인하고, 다르면 메뉴로 재설정한 뒤 다시 읽어 확인합니다. 확인되지 않으면 **보내지 않고** `mode_unconfirmed`로 끝납니다. 엉뚱한 모델의 답변을 맞는 모델의 답변으로 기록하는 것이 답변 없음보다 나쁘기 때문입니다.

이 프로젝트는 피클의 `pickle-ai-gw` **설계를 차용해 뮤즈 환경에 맞게 신규 구현**한 것입니다(코드 복사 아님). 차이점은 아래 "피클판과의 차이"에 정리했습니다.

```
/workspace/muse-ai-gw
├── bin/muse-ai-gw         실행 런처(셸) — PATH 밖에서도 node를 찾는다
├── bin/muse-ai-gw.mjs     프로세스 엔트리
├── lib/
│   ├── contract.mjs       판정 코드 · 종료 코드 · 판정줄/JSON 출력
│   ├── lock.mjs           프로필당 1회 실행 파일 락 (O_EXCL · PID 검증 · 고아 락 회수)
│   ├── daemon.mjs         뮤즈 울트라 raw-CDP 데몬 소켓 클라이언트 (자동 기동 안 함)
│   ├── compat.mjs         데몬 사양 계약 검사 (daemon-contract.json ↔ 실제 데몬)
│   ├── daemon-contract.json  게이트웨이가 실제로 쓰는 데몬 표면만 계약으로 명시
│   ├── mode.mjs           모드 라벨 파싱/비교 (순수 함수)
│   ├── dom2md.mjs         응답 DOM 트리 → Markdown 변환 (순수 함수 + 직렬화 소스)
│   └── cli.mjs            ask / providers / doctor
├── adapters/
│   ├── base.mjs           5단계 표준 인터페이스 + 공통 실행기
│   ├── gemini.mjs         1호 완전 구현
│   ├── gemini-page.mjs    페이지 안에서 실행되는 자기완결 함수들
│   ├── chatgpt.mjs        2호 스켈레톤 (unsupported_yet + 예상 셀렉터 주석)
│   ├── claude.mjs         3호 스켈레톤
│   └── index.mjs          프로바이더 레지스트리
├── tests/                 브라우저 없이 전체 검증 (node --test, 순수 함수·락·계약·인자)
├── tools/live-check.sh    실브라우저 왕복 1회 검증 (데몬이 떠 있을 때만)
└── out/                   기본 산출물 디렉터리 (MUSE_AI_GW_OUT_DIR로 변경 가능)
```

## 빠른 사용

```bash
cd ~/workspace/muse-ai-gw

./bin/muse-ai-gw providers
./bin/muse-ai-gw doctor                    # 데몬/소켓/계약/락/어댑터 점검

./bin/muse-ai-gw ask -p "질문"              # out/<시각>-gemini.md 저장, 판정줄 출력
./bin/muse-ai-gw ask -f prompt.md -o answer.md --timeout 300
./bin/muse-ai-gw ask -p "질문" --json       # 기계용 JSON
./bin/muse-ai-gw ask -p "질문" --stdout     # 답변 본문 stdout, 판정줄 stderr
./bin/muse-ai-gw ask --provider chatgpt -p x   # unsupported_yet (스켈레톤)
```

주요 옵션: `--provider gemini|chatgpt|claude`, `--model 4-neon|4-hydrogen`, `--reasoning high|standard|low|auto`,
`-p/--prompt`, `-f/--prompt-file`(`-` = stdin), `-o/--out`, `--json`, `--stdout`,
`--state-dir`(기본: 울트라 state dir), `--timeout <초>`(기본 180), `--keep-alive`, `--new-chat`,
`--keep-chat`(실행이 만든 대화를 지우지 않음 — 기본은 종료 시 자동 삭제), `--lock-dir`, `--space`.

복구 사다리 (2026-12-03, 피클 5차 G3): 앱 오류 카드가 오면 새 대화 같은 모드 1회 →
사고 수준 낮음 1회 → 모델 4 Hydrogen(낮음 고정) 1회 순으로 자동 복구하고, 빈 생성도
낮음 1회로 복구한다. 판정 줄에 `recovered·tries·fallback`이 붙는다. 전송 유실
(response_timeout)은 복구 대상이 아니다(보류된 reask 계열). 끄려면
`AI_GW_NO_RECOVER=1`, 폴백만 끄려면 `AI_GW_NO_FALLBACK=1`.
대화 정리 (G5): 실행 시작 시점의 대화는 절대 지우지 않고, 그 실행이 새로 만든
대화만 종료 시 지운다. 실패해도 ask 판정·종료 코드는 유지되고 `cleanup=`으로만
표기된다. pill이 사고 수준 표기를 생략하면 '낮음'으로 읽되 메뉴 확인을 거친다 (G4).

환경 변수: `MUSE_AI_GW_STATE_DIR`, `MUSE_AI_GW_OUT_DIR`, `MUSE_AI_GW_LOCK_DIR`,
`MUSE_AI_GW_POLL_MS`(기본 700), `MUSE_AI_GW_STABLE_MS`(기본 1500), `MUSE_AI_GW_NODE`.

## 판정과 종료 코드

판정 표기는 뮤즈 울트라 스택의 관례를 따릅니다 — 텍스트는 run.sh의 `%%CHAIN%%` 줄과 같은 모양의 최종 한 줄(`%%GW%% status=ok|fail code=<status|-> ... elapsed_s=<초>`), `--json`은 vault-login.mjs와 같은 `{ok, status}` 모양(status는 snake_case)입니다. 종료 코드는 chain.sh / vault-match의 의미 체계를 압축해 씁니다: 0 성공 · 2 인자 오류 · 3 다른 경로로 하강 · 4 다른 실행이 점유 · 5 vault-login 핸드오프 · 그 외 실패는 1(status 문자열이 상세를 담습니다).

| status | 뜻 | next_action | exit |
|---|---|---|---|
| `ok` | 답변 저장 완료 | — | 0 |
| `bad_args` | 인자/프롬프트 문제 | fix_args | 2 |
| `unsupported_yet` | 스켈레톤 어댑터 — 다른 경로로 하강할 것 | use_another_route | 3 |
| `profile_locked` | 같은 프로필+프로바이더를 다른 실행이 점유 | retry_later | 4 |
| `auth_required` | 로그인 필요/세션 만료 | **vault-login** (아래) | 5 |
| `mode_unconfirmed` | 요청한 모델·사고수준을 확정 못 함 | check_mode_manually | 1 |
| `timeout` | 시간 안에 완료 못 됨 (부분 답변은 `*.partial.md`로 보존) | raise_timeout_or_read_partial | 1 |
| `unreachable` | 데몬 없음·연결 끊김·페이지 도달 불가 | start_daemon / check_network_or_proxy | 1 |
| `script_failed` | 페이지 스크립트/어댑터 실패 | inspect_detail | 1 |
| `empty_response` | 응답은 있으나 본문이 빔 | retry | 1 |
| `app_error` | 앱이 자기 오류 카드를 답변으로 반환 (답변 미수신 — 같은 질문을 새 대화로 최대 2회 자동 재질문한 뒤의 최종 실패) | retry | 1 |
| `daemon_incompat` | 데몬은 up이나 표면이 계약과 다름 | align_daemon_contract | 1 |
| `internal_error` | 분류되지 않은 오류 | inspect_detail | 1 |

판정줄 예:

```
%%GW%% status=ok code=- provider=gemini model=4-neon reasoning=high elapsed_s=8 mode="4 Neon · 높음" attempts=1 turns=1 chars=5321 out=.../out/20261130-160012-gemini.md
%%GW%% status=fail code=mode_unconfirmed provider=gemini model=4-neon reasoning=high elapsed_s=5 reason=mode_not_applied next_action=check_mode_manually
%%GW%% status=fail code=auth_required provider=gemini reason=login_required next_action=vault-login
%%GW%% status=fail code=unreachable provider=gemini reason=page_unreachable next_action=check_network_or_proxy
```

### auth_required와 vault-login

인증은 뮤즈 울트라의 **영속 프로필 + agent-vault**를 전제합니다. 게이트웨이 자체는 비밀번호를 읽지도, 입력하지도 않습니다. 세션이 없으면 `auth_required`(exit 5 — chain의 볼트 라우팅과 같은 번호)와 함께 `next_action=vault-login`을 돌려주므로, 호출자는 `meta-muse-ultra/vault-login.mjs`(agent-vault 항목 `google-osh3772`)로 해당 프로필에 로그인한 뒤 다시 부르면 됩니다.

### 데몬 사양 계약 (daemon_incompat)

`lib/daemon-contract.json`에는 게이트웨이가 **실제로 호출하는 표면만** 들어 있습니다 — 스크립트 러너 파라미터 `taskSpace`, space의 `newPage/page/finish`, page의 `cdp/evaluate/goto/press/armFetch`. `doctor`와 `ask` 앞단이 프로브 스크립트로 실측합니다: 전역·space 메서드는 페이지 없이 확인하고, page 메서드는 Chrome이 떠 있을 때만 임시 페이지로 확인합니다(떠 있지 않으면 `unverified`로 남기고 막지 않습니다). 어긋나면 `daemon_incompat`와 함께 `missing=`에 무엇이 없는지 남습니다.

주의: `taskSpace`는 데몬 전역이 아니라 스크립트 러너의 **파라미터**입니다. 프로브는 bare name의 `typeof`로 확인합니다(`globalThis`로 찾으면 없는 것으로 오판합니다 — 실측으로 잡은 버그).

## 실행 순서 (왜 이 순서인가)

```
락 → 데몬 상태 → 계약 검사 → checkAuth → (동의 배너 1회 처리) → ensureModelAndReasoning
   → submitPrompt(삽입 검증 → 전송 관찰) → waitForCompletion → extractMarkdown → 파일 저장
```

- **락**: 프로필+프로바이더당 실행 하나. 락은 브라우저 state dir **밖**(`<gateway>/.run/locks/`)에 만들어 프로필을 건드리지 않습니다. 소유 PID가 죽은 락은 회수하고, 반쯤 쓰인 락은 유예 후 회수합니다.
- **모드 고정**: 알약(pill) 라벨을 먼저 읽습니다. 버전 없는 라벨(`Neon`)만으로는 확정하지 않고 메뉴를 열어 `selected` 행(모델 행 `심층 분석 / 4 Neon`, 사고수준 행 `높음`)으로 확인합니다. 다르면 행을 눌러 재설정하고 **다시 읽어** 확인합니다(최대 3회).
- **동의 배너**: 모드를 읽기 전에 배너 안의 `확인`/`동의` 버튼을 정확히 한 번 누르고 결과를 `detail.consent`에 남깁니다. `취소`/`닫기`/`설정`만 있으면 **누르지 않고** `reason=no_accept`로 보고합니다.
- **삽입 검증**: 프롬프트는 편집기에 포커스한 뒤 CDP `Input.insertText`로 1,800자 청크로 넣고, 편집기 내용과 비교합니다(공백 정규화, 길이 97~103%, 끝 30자 일치). 불일치면 비우고 한 번만 재삽입하고, 그래도 틀리면 **전송하지 않고** `script_failed/prompt_insert_mismatch`.
- **전송 관찰**: 전송 후 턴 수 증가·편집기 비움·중지 버튼 중 하나가 보여야 성공입니다. 아무 일도 없으면 `script_failed/send_not_observed` — **재전송하지 않습니다**(중복 질문 방지).
- **완료 판정**: 중지 버튼 소멸 **그리고** 본문 길이가 `MUSE_AI_GW_STABLE_MS`(기본 1.5s) 동안 불변. 시간 초과면 `timeout` + `*.partial.md` 보존.
- **추출**: 복사 버튼/클립보드 대신 응답 DOM을 JSON 트리로 직렬화해 Node에서 Markdown으로 변환합니다(제목·문단·중첩 목록·코드 펜스·표·인용·링크·강조). 변환 규칙은 브라우저 없이 테스트됩니다.
- **페이지 로드 게이트**: 모든 외부 로드는 데몬의 Fetch 게이트(`armFetch`)에 Gemini 앱 호스트 허용목록을 걸고 시작합니다. 허용목록 밖 요청과 (gstatic 제외) 이미지/미디어는 차단합니다 — 필터 없는 로드는 하지 않습니다.

## 운영 (프로덕션)

**muse-ai-gw는 Chrome과 데몬의 수명주기를 관리하지 않습니다.** 데몬이 없으면 `unreachable/daemon_down`으로 즉시 끝납니다(게이트웨이가 몰래 Chrome을 띄우지 않는 것이 의도된 경계입니다). 데몬 기동은 울트라 쪽(`run.sh warm` 등 감독 경로)으로 하세요.

```bash
./bin/muse-ai-gw doctor   # daemon=down이면 울트라 쪽에서 먼저 기동
```

동시성: (프로필, 프로바이더)당 1실행. 다른 프로바이더는 서로 막지 않지만, 같은 Chrome 프로필의 탭을 공유하므로 모델/대화가 섞이지 않게 운용하세요.

## 테스트

```bash
bash tests/run-tests.sh    # 오프라인 전체 (브라우저·네트워크·데몬 불필요)
```

구성: `mode`(라벨 파싱/비교/메뉴 확인), `dom2md`(변환 규칙 + 직렬화 왕복), `lock`(경합/죽은 PID/반쯤 쓰인 락/프로필 격리), `contract`(판정줄/JSON/종료 코드), `compat`(계약 판정: 정상/메서드 누락/Chrome down 시 unverified), `args`(CLI 인자 오류 → bad_args).

라이브 왕복은 데몬이 떠 있고 프로필에 Google 세션이 살아 있을 때만 의미가 있습니다:

```bash
tools/live-check.sh        # doctor + ask 1회
```

## 피클판과의 차이 (설계 차용, 코드 신규)

| 항목 | pickle-ai-gw | muse-ai-gw |
|---|---|---|
| 브리지 | 피클 울트라 데몬 소켓 프로토콜(taskSpace/acquirePage) | 뮤즈 울트라 **raw-CDP 데몬** 소켓에 직접 접속, named space + page 라벨로 단계별 오케스트레이션 |
| 데몬 계약 | 데몬이 쓰는 표면 전반 | 게이트웨이가 **실제로 쓰는 표면만** 계약 (러너 파라미터 `taskSpace` 포함) |
| 인증 | 프로필에서 사람이 한 번 로그인 | 영속 프로필 + **agent-vault 연동 전제**, auth_required의 next_action이 `vault-login` 경로를 제시 |
| 락 키 | state-dir 해시 (프로필당) | state-dir + 프로바이더 (프로바이더 간 병렬 허용) |
| 상주 전제 | 컨테이너 1회성 실행 + RLIMIT_NPROC 방어 | **VM 상주** — 데몬은 울트라 감독 하에 상시 구동, 게이트웨이는 붙기만 함 |
| 로드 게이트 | 해당 없음 | 모든 로드에 Fetch 게이트 + 앱 호스트 허용목록 (울트라 --fp 원칙의 게이트웨이 적용) |
| 네트워크 오류 분류 | F-NET (데몬 없음 중심) | `chrome-error://` 도달 불가를 **unreachable/page_unreachable**로 별도 분류 |
| 판정 표기 | `F-*` 코드 + 종료 코드 10~18 분산, `status=F-* ... ms=` 줄 | 뮤즈 스택 관례로 교체: `%%GW%% status=ok|fail code=<snake_case|->` 최종줄(%%CHAIN%%와 같은 모양), JSON은 vault-login식 `{ok, status}`, 종료 코드는 chain/vault-match 의미 체계(0·2·3·4·5·1), doctor는 doctor.sh식 PASS/FAIL/SKIP |

검증 계약의 **실질**(모드 확정 전 미전송, 삽입 검증, 전송 관찰, 안정 기반 완료 판정, 실행마다 단일 판정 + next_action 제시, 락, 계약 검사, DOM→Markdown 추출)은 피클판 설계를 차용했고, 판정 **표기**는 위 표대로 뮤즈 관례로 바꿨습니다. 코드는 전부 이 레포에서 새로 썼습니다.

## 보안 · 격리

- 게이트웨이는 **비밀값을 읽지 않습니다**: 비밀번호/쿠키/토큰을 조회·저장·출력하지 않고, 인증은 울트라 프로필/agent-vault가 담당합니다.
- 실행 중 만드는 파일은 `out/*.md`(0600), `*.partial.md`(0600), 락(0600)뿐입니다.
- 자식 프로세스로 Chrome을 띄우지 않습니다.
