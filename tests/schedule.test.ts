import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  rmSync, statSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { XMLParser, XMLValidator } from 'fast-xml-parser'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const SOURCE = fileURLToPath(new URL('../worker/schedule/', import.meta.url))
const ENV = 'SUPABASE_URL=https://example.supabase.co\nSUPABASE_SECRET_KEY=sb_secret_test\nOLLAMA_MODEL=test\n'

// 진짜처럼 bootstrap하면 등록되고 bootout하면 내려간다. FAIL에 적은 하위 명령은 실패한다.
const FAKE_LAUNCHCTL = `#!/bin/sh
echo "$@" >> "$FAKE_DIR/calls"
case " $FAIL " in *" $1 "*) exit 5 ;; esac
case "$1" in
  bootstrap) touch "$FAKE_DIR/loaded" ;;
  bootout) [ -f "$FAKE_DIR/loaded" ] && rm "$FAKE_DIR/loaded" ;;
  print) [ -f "$FAKE_DIR/loaded" ] ;;
esac
`

let base: string
let home: string
let root: string
let calls: string

function write(path: string, text: string, mode = 0o644) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  chmodSync(path, mode)
}

function makeRepo(at: string) {
  write(join(at, 'node_modules/tsx/package.json'), '{}')
  mkdirSync(join(at, 'worker/schedule'), { recursive: true })
  for (const name of ['install.sh', 'uninstall.sh']) {
    copyFileSync(join(SOURCE, name), join(at, 'worker/schedule', name))
  }
}

// uname과 launchctl을 가짜로 바꿔 Linux에서도 설치 흐름을 돌린다.
function script(name: string, args: string[] = [], at = root, FAIL = '') {
  const PATH = `${join(base, 'bin')}:${dirname(process.execPath)}:/usr/bin:/bin`
  return spawnSync('bash', [join(at, 'worker/schedule', name), ...args], {
    encoding: 'utf8',
    env: { PATH, HOME: home, FAKE_DIR: base, FAIL },
  })
}

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'schedule-')))
  home = join(base, 'home')
  root = join(base, 'my repo & <co>')
  calls = join(base, 'calls')
  write(join(base, 'bin/uname'), '#!/bin/sh\necho Darwin\n', 0o755)
  write(join(base, 'bin/launchctl'), FAKE_LAUNCHCTL, 0o755)
  write(join(base, 'bin/sleep'), '#!/bin/sh\n', 0o755)
  makeRepo(root)
})

afterEach(() => rmSync(base, { recursive: true, force: true }))

const plistPath = () => join(home, 'Library/LaunchAgents/local.ai-news-worker.plist')

describe('자동 실행 스크립트', () => {
  it('bash 문법 검사를 통과한다', () => {
    for (const name of ['install.sh', 'uninstall.sh']) execFileSync('bash', ['-n', join(SOURCE, name)])
  })

  it('공백, &, <가 있는 경로로도 올바른 plist를 만든다', () => {
    const { stdout, status } = script('install.sh', ['--print-plist'])
    expect(status).toBe(0)
    expect(XMLValidator.validate(stdout)).toBe(true)
    const xml = new XMLParser({ parseTagValue: false }).parse(stdout)
    expect(stdout).toContain('my repo &amp; &lt;co&gt;')
    expect(xml.plist.dict.string).toContain(root)
    expect(xml.plist.dict.string).toContain(join(root, 'worker/worker.log'))
    expect(xml.plist.dict.array[0].string).toEqual([
      expect.stringMatching(/^\/.*node$/), '--env-file=.env', '--import', 'tsx', 'worker/src/main.ts',
    ])
    expect(xml.plist.dict.array[1].dict.map((d: { integer: string }) => d.integer)).toEqual(['0', '30'])
  })

  it('.env에 빈 값이 있으면 이름만 알리고 설치하지 않는다', () => {
    write(join(root, '.env'), 'SUPABASE_URL=https://private.example\nSUPABASE_SECRET_KEY=\nOLLAMA_MODEL=""\n')
    const { stderr, stdout, status } = script('install.sh')
    expect(status).toBe(1)
    expect(stderr).toContain('SUPABASE_SECRET_KEY, OLLAMA_MODEL')
    expect(stderr + stdout).not.toContain('private.example')
    expect(existsSync(plistPath())).toBe(false)
    expect(existsSync(calls)).toBe(false)
  })

  it('.env가 없으면 알린다', () => {
    const { stderr, status } = script('install.sh')
    expect(status).toBe(1)
    expect(stderr).toContain('.env 파일이 없습니다')
  })

  it('두 번 설치해도 되고, 제거하면 plist가 사라진다', () => {
    write(join(root, '.env'), ENV)
    for (let i = 0; i < 2; i++) {
      const { stderr, status } = script('install.sh')
      expect(stderr).toBe('')
      expect(status).toBe(0)
    }
    expect(statSync(join(root, '.env')).mode & 0o777).toBe(0o600)
    expect(readFileSync(plistPath(), 'utf8')).toContain('local.ai-news-worker')
    const target = `gui/${process.getuid!()}`
    expect(readFileSync(calls, 'utf8').trim().split('\n').slice(-3)).toEqual([
      `bootout ${target}/local.ai-news-worker`,
      `enable ${target}/local.ai-news-worker`,
      `bootstrap ${target} ${plistPath()}`,
    ])

    expect(script('uninstall.sh').status).toBe(0)
    expect(existsSync(plistPath())).toBe(false)
  })

  it('등록된 적이 없어도 제거는 성공한다', () => {
    const { stdout, status } = script('uninstall.sh')
    expect(status).toBe(0)
    expect(stdout).toContain('제거했습니다')
  })

  it('launchd에서 내려가지 않으면 제거 실패를 알린다', () => {
    write(join(root, '.env'), ENV)
    script('install.sh')
    const { stdout, stderr, status } = script('uninstall.sh', [], root, 'bootout')
    expect(status).toBe(1)
    expect(stderr).toContain('제거 실패')
    expect(stdout).not.toContain('제거했습니다')
  })

  it('launchctl enable이 실패하면 한국어로 알린다', () => {
    write(join(root, '.env'), ENV)
    const { stderr, status } = script('install.sh', [], root, 'enable')
    expect(status).toBe(1)
    expect(stderr).toContain('설치 실패: ')
    expect(readFileSync(calls, 'utf8')).not.toContain('bootstrap')
  })

  it('보호되는 폴더에 있으면 경고한다', () => {
    const at = join(home, 'Documents/repo')
    makeRepo(at)
    write(join(at, '.env'), ENV)
    const { stderr, status } = script('install.sh', [], at)
    expect(status).toBe(0)
    expect(stderr).toContain('보호하는 폴더')
  })
})
