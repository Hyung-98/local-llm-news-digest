# AI 뉴스

AI 매체 9곳의 새 글을 한국어 3줄로 요약해 매일 아침 5분 안에 훑어보는 개인용 앱이다.
글은 **뉴스**와 **정보글** 탭으로 나뉜다. 로그인, 푸시 알림, 개인화 추천은 없다.

## 하루 흐름

1. 매일 05:30(한국 시간)에 Supabase가 매체 9곳의 새 글을 모은다.
2. Mac이 켜져 있으면 매시 0분과 30분에 Ollama가 글을 분류하고 요약한다. 자고 있었다면 깨어난 뒤에 한다.
3. 앱은 최근 7일의 소식을 보여준다. 누르면 3줄 요약과 원문 링크가 나온다.

요약은 내 Mac에서 하므로 LLM API 키와 사용료가 없다.

## 매체와 분류

| 매체 | 분류 |
| --- | --- |
| TechCrunch, MIT Technology Review, The Decoder, MarkTechPost | 글마다 판정 |
| OpenAI, Google DeepMind, Mistral (공식 블로그) | 글마다 판정 |
| Hugging Face, Simon Willison | 항상 정보글 |

- 뉴스는 새로 일어난 일이다. 출시, 투자, 정책, 사고, 연구 발표가 들어간다.
- 정보글은 사용법, 해설, 비교, 의견, 고객 사례다. 확실하지 않은 글은 매체의 기본 분류(위 7곳은 뉴스)를 따른다.
- 여러 매체가 같은 일을 다루면 한 소식으로 묶고 원문 링크를 모두 보여준다. 뉴스와 정보글은 서로 묶지 않는다.
- 하루에 뉴스 15건, 정보글 5건까지 요약한다. 넘으면 오래된 글부터 건너뛰며, 건너뛴 글은 앱에 나오지 않는다.
- 새로 추가한 매체는 첫 수집 때 48시간 안에 나온 글만 요약한다.

자세한 이유는 [설계 문서](docs/superpowers/specs/2026-12-28-news-info-split-design.md)에 있다.

## 폴더

| 폴더 | 하는 일 |
| --- | --- |
| `supabase/` | 매일 05:30(한국 시간)에 새 글을 모아 DB에 저장한다 |
| `worker/` | 내 Mac에서 Ollama로 분류하고 요약한다. 설치는 [worker/README.md](worker/README.md) |
| `app/` | Expo 앱. 목록, 상세, 원문 이동 |
| `docs/` | 설계, 계획, [결정과 남은 일](docs/decisions.md) |

## 앱 실행

`app/.env.example`을 `app/.env`로 복사하고 Supabase 주소와 공개 키(`sb_publishable_`)를 넣는다. 비밀 키는 넣지 않는다.

```sh
cd app && npm install && npx expo start
```

## iPhone에서 쓰기

앱의 웹 버전을 Vercel에 올리고 홈 화면에 추가해 쓴다. 설정은 `app/vercel.json`에 있다.

1. Vercel에서 이 저장소를 가져오고 Root Directory를 `app`으로 정한다.
2. 환경 변수 `EXPO_PUBLIC_SUPABASE_URL`과 `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`를 넣고 배포한다. 값을 바꾸면 다시 배포해야 반영된다.
3. iPhone의 Safari로 배포 주소를 열고 공유 → 홈 화면에 추가를 누른다.

`main`에 push하면 앱은 자동으로 다시 배포된다. 주소를 아는 사람은 요약을 볼 수 있다. 검색 엔진에는 나오지 않게 요청해 두었다.

## 코드를 바꾼 뒤

`main`에 push해서 자동으로 바뀌는 것은 앱뿐이다. 나머지는 바꾼 폴더에 따라 직접 반영한다.

| 바꾼 곳 | 할 일 |
| --- | --- |
| `app/` | 없음. Vercel이 배포한다 |
| `worker/`, `supabase/functions/_shared/` | Mac에서 `git pull && npm install`. 다음 자동 실행부터 쓴다 |
| `supabase/functions/` | `collect` 함수를 다시 배포한다 |
| `supabase/migrations/` | DB에 적용한다. 새 열을 쓰는 앱보다 **먼저** 해야 한다 |

## 매체 추가

1. `supabase/functions/_shared/feeds.ts`의 `Source`와 `FEEDS`에 넣는다. RSS와 Atom을 읽을 수 있다. 날짜만 찍는 매체는 `DATE_ONLY`에도 넣는다.
2. `worker/src/classify.ts`의 `DEFAULT_KIND`에 기본 분류를 넣는다. 정보글만 올리는 매체는 `FIXED`에도 넣는다.
3. `worker/src/dedupe.ts`의 `PUBLISHER`에 이름을 넣는다. 자기 소식만 올리는 회사 블로그일 때만 한다.
4. `app/src/lib/news.ts`의 `Source`와 `app/src/lib/view-model.ts`의 `SOURCE_NAME`에 넣는다.
5. `articles_source_check`에 새 매체를 더하는 migration을 만든다.
6. Mac에서 `npm run try-split -- <모델>`로 분류와 요약을 확인한다.
7. migration → `main`에 push → Mac에서 `git pull` → `collect` 배포 순서로 적용한다.

## 테스트

```sh
npm test && npm run typecheck
```

```sh
cd app && npx jest && npx tsc --noEmit
```

## 문제가 생기면

| 증상 | 확인할 것 |
| --- | --- |
| "아직 수집 전"이 계속 보인다 | Vault의 `project_url`(끝에 `/` 없음)과 `secret_key`(이름이 `default`인 비밀 키). 응답 코드는 아래 SQL로 본다 |
| "수집이 멈췄습니다" | 무료 프로젝트는 7일간 활동이 적으면 멈출 수 있다. 대시보드에서 다시 켠다 |
| "일부 매체를 읽지 못했습니다" | Edge Function `collect`의 로그. 다음 날 자동으로 다시 읽는다 |
| "컴퓨터와 Ollama가 켜져 있는지 확인하세요" | Mac, Ollama, `worker/worker.log` |
| 매체에는 있는 글이 앱에 없다 | 하루 한도를 넘었거나 다른 소식에 묶였을 수 있다. 소식을 열어 원문 링크를 본다 |
| "요약 실패" | [worker/README.md](worker/README.md)의 재시도 SQL |

```sql
select id, status_code, error_msg, created from net._http_response order by id desc limit 5;
```

비밀 키를 바꾸면 Vault의 `secret_key`와 Mac의 `.env` 두 곳을 모두 고친다.
