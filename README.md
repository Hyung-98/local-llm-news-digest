# AI 뉴스

AI 매체 9곳의 글을 뉴스와 정보글로 나누고 한국어 3줄로 요약해 보여주는 개인용 앱이다.
매체와 나누는 기준은 [설계 문서](docs/superpowers/specs/2026-12-28-news-info-split-design.md)에 있다.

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

`main`에 push하면 자동으로 다시 배포된다. 주소를 아는 사람은 요약을 볼 수 있다. 검색 엔진에는 나오지 않게 요청해 두었다.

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
| "요약 실패" | [worker/README.md](worker/README.md)의 재시도 SQL |

```sql
select id, status_code, error_msg, created from net._http_response order by id desc limit 5;
```

비밀 키를 바꾸면 Vault의 `secret_key`와 Mac의 `.env` 두 곳을 모두 고친다.
