# 요약 worker

내 Mac에서 대기 중인 기사를 뉴스와 정보글로 나누고 요약하는 프로그램이다.
macOS의 `launchd`(예약 실행 기능)로 자동 실행한다.

- 로그인할 때 한 번 실행한다.
- 이후 매시 0분과 30분에 실행한다.
- Mac이 잠자는 동안에는 실행하지 않는다.
- 놓친 실행은 깨어난 뒤에 한 번으로 합쳐 실행한다.
- 깨어나거나 로그인한 직후에는 Supabase 연결을 최대 2분, 이어서 Ollama를 최대 2분 기다린다. 그래도 안 되면 끝내고, 다음 0분이나 30분에 다시 시도한다.
- 아침 요약은 Mac을 깨우고 몇 분 뒤부터 한 건씩 보인다.

아래 명령은 모두 저장소 루트에서 실행한다.
저장소는 `~/dev` 같은 폴더에 두는 것이 좋다. 문서, 데스크탑, 다운로드, iCloud 폴더는 macOS가 자동 실행의 접근을 막을 수 있다.

## 1. 준비

Node 22.9 이상이 필요하다.

```sh
node --version
```

```sh
npm install
```

## 2. Ollama

Ollama는 LLM을 내 컴퓨터에서 돌리는 프로그램이다.
<https://ollama.com/download> 에서 받아 응용 프로그램 폴더에 넣고 실행한다. 실행 중이면 메뉴 막대에 아이콘이 보인다.

로그인할 때 자동으로 켜져야 한다. 시스템 설정 → 일반 → 로그인 항목에서 확인한다.

최신 버전을 쓴다. 오래된 버전은 생각 기능을 끄면 정해준 출력 형식을 무시했다.
업데이트가 있으면 메뉴 막대 아이콘에서 재시작해 적용한다.

```sh
ollama --version
```

## 3. 모델 고르기

지금은 `gemma4:26b`를 쓴다(M4 Pro, 메모리 48GB). 기사 10건 비교에서 요약 하나에 평균 4.5초가 걸렸다.
모델을 바꾸려면 `.env`의 `OLLAMA_MODEL`만 고친다. 다음 실행부터 적용되며, 자동 실행을 다시 설치할 필요는 없다.
바꿀 때만 아래 비교를 한다.

받아 둔 모델을 모두 비교한다. 클라우드 모델, 글을 쓰지 못하는 모델, 메모리에 비해 너무 큰 모델은 알아서 뺀다.
`caffeinate`는 도는 동안 Mac이 잠들지 않게 한다.

```sh
caffeinate -i npm run compare
```

일부만 비교하려면 이름을 띄어쓰기로 나열한다.

```sh
npm run compare -- <모델1> <모델2>
```

모델마다 실제 글 10건을 요약하고, 정답이 있는 분류와 묶기 12문제를 푼다.
표의 `외국 문자 섞임`은 한자나 가나 등이 들어간 요약 수이고, `GPU`가 100%보다 작으면 메모리가 모자란 모델이다.
결과는 모델 하나가 끝날 때마다 `compare-날짜-시간.md`에 저장된다. 끝에 붙은 원문과 요약을 대조해 고른다. 원문이 들어 있으므로 이 파일은 공개하지 않는다.

뉴스와 정보글을 잘 나누는지는 아래 명령으로 본다. 매체 9곳의 최근 글 25건을 분류하고 요약해 `split-날짜-시간.md`에 저장한다. DB는 건드리지 않는다.

```sh
npm run try-split -- <모델>
```

## 4. `.env` 채우기

이미 있는 `.env`는 덮어쓰지 않는다.

```sh
cp -n .env.example .env
```

```sh
open -e .env
```

| 이름 | 넣을 값 |
| --- | --- |
| `SUPABASE_URL` | Supabase 대시보드 → 프로젝트 → Project Settings → Data API의 Project URL |
| `SUPABASE_SECRET_KEY` | Project Settings → API Keys의 Secret key. `sb_secret_`로 시작한다 |
| `OLLAMA_URL` | 그대로 둔다 |
| `OLLAMA_MODEL` | 위에서 고른 모델 이름 |

비밀 키는 누구에게도 보내지 않는다. 채팅, git, 앱 코드에 넣지 않는다.

## 5. 설치

```sh
./worker/schedule/install.sh
```

설치하면 바로 한 번 실행한다. 여러 번 실행해도 된다.

아래 경우에는 다시 설치한다.

- Node를 업그레이드하거나 바꿨다. nvm, fnm, Homebrew의 Node 경로는 업그레이드하면 달라질 수 있다.
- 저장소 폴더를 옮겼다.

## 6. 확인

예약이 등록됐는지 본다. `last exit code`가 1이면 설정이나 Supabase에 문제가 있는 것이다.
0이어도 요약을 못 했을 수 있다. Ollama를 쓸 수 없을 때도 0으로 끝나므로 로그를 함께 본다.

```sh
launchctl print gui/$UID/local.ai-news-worker
```

로그를 본다. 실행할 때마다 결과가 남는다. `Ollama를 쓸 수 없어 중단`이 있으면 뒤에 적힌 이유를 확인한다. 요약이 막힌 기사는 번호, 매체, 원제와 함께 `처리 실패(2/3)`처럼 몇 번째 실패인지 남는다.

```sh
tail -n 20 worker/worker.log
```

로그는 조금씩 늘어난다. 비우려면 아래 명령을 쓴다.

```sh
: > worker/worker.log
```

## 7. 수동 실행

```sh
npm run worker
```

결과는 터미널에 나온다. 자동 실행과 겹치면 나중 것은 바로 끝난다.

## 8. 업데이트

```sh
git pull && npm install
```

다음 자동 실행부터 새 코드를 쓴다. 자동 실행을 다시 설치할 필요는 없다.

## 9. 실패한 기사 다시 시도

앱에 "요약 실패"로 보이는 기사는 저절로 다시 시도하지 않는다.
다시 시도하려면 Supabase 대시보드의 SQL Editor에서 아래 SQL을 실행한다. 앱에 보이는 최근 7일의 실패한 기사를 모두 대기로 돌린다.

```sql
begin;
update public.articles
  set status = 'pending', attempts = 0, story_id = null
  where status = 'failed'
    and collected_on >= (now() at time zone 'Asia/Seoul')::date - 6;
delete from public.stories s
  where s.basis = 'failed'
    and not exists (select 1 from public.articles a where a.story_id = s.id);
commit;
```

다음 실행에서 처리한다. 저장해 둔 피드 글은 이미 지워졌으므로 원문 페이지를 다시 읽는다. 페이지를 읽지 못하면 다시 "요약 실패"가 된다.

## 10. 제거

```sh
./worker/schedule/uninstall.sh
```

예약만 지운다. 저장소, `.env`, 로그는 남는다.
