# AI 뉴스

해외 AI 매체 9곳의 새 글을 한국어 3줄로 요약해, 매일 아침 5분 안에 훑어보는 개인용 앱이다.
요약은 클라우드 API가 아니라 **내 Mac에서 도는 로컬 LLM**이 한다.

| 뉴스 목록 | 3줄 요약과 원문 | 정보글 (어두운 모드) |
| :---: | :---: | :---: |
| <img src="docs/images/news.png" width="260" alt="뉴스 탭의 소식 목록"> | <img src="docs/images/story.png" width="260" alt="소식 하나의 3줄 요약과 원문 링크"> | <img src="docs/images/info-dark.png" width="260" alt="어두운 모드의 정보글 탭"> |

화면 속 소식은 모두 지어낸 예시다. 실제 앱은 다른 매체의 기사를 요약하므로 주소를 공개하지 않는다.

## 하는 일

- 매일 05:30(한국 시간)에 RSS와 Atom 피드 9개에서 새 글을 모은다.
- 새로 일어난 일은 **뉴스**, 사용법과 해설은 **정보글**로 나누고 서로 다른 지시문으로 요약한다.
- 여러 매체가 같은 일을 다루면 한 소식으로 묶고 원문 링크를 모두 보여준다.
- 하루에 뉴스 15건, 정보글 5건까지만 요약한다. 넘으면 오래된 글부터 건너뛴다.

로그인, 푸시 알림, 개인화 추천은 일부러 넣지 않았다.

## 구조

```mermaid
flowchart LR
  feeds["AI 매체 9곳<br/>RSS, Atom"]
  subgraph supabase["Supabase"]
    cron["pg_cron<br/>매일 05:30"] --> collect["Edge Function<br/>수집"]
    collect -->|"새 글을 대기로 저장"| db[("Postgres<br/>RLS")]
  end
  subgraph mac["내 Mac"]
    worker["Node.js worker<br/>30분마다"] <-->|"분류, 묶기, 요약"| ollama["Ollama<br/>gemma4:31b"]
  end
  app["Expo 앱<br/>iPhone 홈 화면"]
  feeds --> collect
  db <-->|"대기 글, 요약 (비밀 키)"| worker
  db -->|"읽기만 (공개 키)"| app
```

수집은 서버가, 요약은 Mac이 맡는다. 피드에는 최근 글만 남기 때문에 Mac이 꺼져 있어도 서버가 목록을 먼저 확보하고, Mac은 켜진 뒤에 밀린 글을 처리한다.

| 폴더 | 내용 |
| --- | --- |
| `app/` | Expo(React Native), TypeScript. 웹으로 빌드해 Vercel에 올린다 |
| `supabase/` | DB 구조와 권한, 수집 함수, 예약 |
| `worker/` | 본문 추출, 분류, 같은 소식 묶기, 요약 |
| `docs/` | [설계](docs/superpowers/specs/2026-12-28-ai-news-ko-design.md), [뉴스와 정보글 나누기](docs/superpowers/specs/2026-12-28-news-info-split-design.md), [결정과 남은 일](docs/decisions.md) |

## 로컬 LLM을 고른 이유

| | 로컬 LLM | 클라우드 API |
| --- | --- | --- |
| 비용 | 사용료 없음 | 이 정도 양이면 월 1달러 미만으로 추정 |
| 비밀 키 | LLM 키가 필요 없음 | 서버에 보관해야 함 |
| 실행 조건 | Mac이 켜져 있어야 함 | 언제나 가능 |
| 품질 | 내 컴퓨터에서 도는 모델에 한정됨 | 더 큰 모델을 고를 수 있음 |

비용만 보면 차이가 작다. 로컬 LLM이 실제로 쓸 만한지 직접 확인하고 싶었고, 하루 최대 20건을 아침 전에만 끝내면 되는 일이라 느려도 괜찮았다.
맞지 않으면 바꿀 수 있게 LLM 호출은 `worker/src/llm.ts` 한 곳에 모았다.

모델은 실제 기사 10건을 요약시키고 원문과 대조해 골랐다. MacBook Pro(M4 Pro, 48GB)에서 잰 값이다.

| 모델 | 기사 하나에 걸린 평균 시간 | 형식에 맞은 요약 |
| --- | ---: | ---: |
| gemma4:12b | 9.0초 | 10/10 |
| qwen3.8:27b | 16.9초 | 10/10 |
| **gemma4:31b** (사용 중) | 24.3초 | 10/10 |

## 로컬 LLM을 믿을 만하게 쓰려고 한 것

- **형식을 강제하고 검사한다.** 답을 JSON 구조로 제한하고 zod로 다시 확인한다. 세 번 실패하면 지어내지 않고 "요약 실패"와 원문 링크를 보여준다.
- **확실할 때만 믿는다.** 분류가 애매하면 매체의 기본 분류를 쓴다. 같은 소식인지 애매하면 묶지 않는다.
- **원문과 대조해 고쳤다.** "유출됐을 수 있다"를 확정된 일처럼 쓰거나 회사의 주장을 사실처럼 쓰는 오류를 찾아 지시문에 규칙을 넣었다.
- **판단할 근거를 준다.** OpenAI 글이 다른 회사 소식에 묶인 적이 있다. 모델이 본 앞 500자에 회사 이름이 없었다. 지시문 수정으로는 낫지 않았고, 발표한 곳과 본문을 더 보여주자 해결됐다.
- **모델 문제와 기사 문제를 나눈다.** Ollama가 꺼져 있으면 실패로 세지 않고 멈췄다가 다음에 이어서 한다.

요약이 틀릴 수 있으므로 모든 소식에 원문 링크를 둔다.

## 보안

- 앱에는 공개 키만 있고 읽기만 할 수 있다. 쓰기는 DB 권한과 RLS로 막고 테스트로 확인한다.
- 비밀 키는 Supabase Vault와 Mac의 `.env`에만 둔다.
- 기사 본문은 저장하지 않는다. 피드의 글도 요약하고 나면 지운다.

## 실행과 테스트

앱 실행, 배포, 매체 추가, 문제 해결은 [docs/operations.md](docs/operations.md)에, Mac의 요약 프로그램 설치는 [worker/README.md](worker/README.md)에 있다.

```sh
npm install && npm test && npm run typecheck
```

```sh
cd app && npm install && npx jest && npx tsc --noEmit
```

테스트에 쓰는 피드 파일은 모두 지어낸 글이다.
