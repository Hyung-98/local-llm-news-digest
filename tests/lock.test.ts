import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { acquireLock } from '../worker/src/lock.ts'

const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid

describe('acquireLock', () => {
  let dir: string
  let path: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'lock-'))
    path = join(dir, '.lock')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  test('두 번째 실행은 null, 해제 후에는 다시 얻는다', () => {
    const release = acquireLock(path)!
    expect(readFileSync(path, 'utf8')).toBe(String(process.pid))
    expect(acquireLock(path)).toBeNull()
    release()
    expect(readdirSync(dir)).toEqual([])
    expect(acquireLock(path)).toBeTypeOf('function')
  })

  test.each([
    ['종료된 프로세스가 남긴', () => String(deadPid())],
    ['비어 있는', () => ''],
    ['알 수 없는 내용의', () => 'abc'],
    ['PID가 0인', () => '0'],
  ])('%s 잠금은 무시한다', (_, content) => {
    writeFileSync(path, content())
    expect(acquireLock(path)).toBeTypeOf('function')
    expect(readdirSync(dir)).toEqual(['.lock'])
    expect(readFileSync(path, 'utf8')).toBe(String(process.pid))
  })

  test('다른 실행이 낡은 잠금을 넘겨받는 중이면 null', () => {
    writeFileSync(path, String(deadPid()))
    writeFileSync(`${path}.takeover`, String(process.pid))
    expect(acquireLock(path)).toBeNull()
    expect(existsSync(`${path}.takeover`)).toBe(true)
  })

  test('넘겨받다 죽은 흔적은 지우고 다음 실행에서 얻는다', () => {
    writeFileSync(path, String(deadPid()))
    writeFileSync(`${path}.takeover`, String(deadPid()))
    expect(acquireLock(path)).toBeNull()
    expect(acquireLock(path)).toBeTypeOf('function')
  })

  test('해제는 다른 실행의 잠금을 지우지 않는다', () => {
    const release = acquireLock(path)!
    writeFileSync(path, '1')
    release()
    expect(readFileSync(path, 'utf8')).toBe('1')
  })

  const BOOT = Date.parse('2026-12-28T00:00:00Z')
  const writtenAt = (file: string, at: number) => {
    writeFileSync(file, String(process.pid))
    utimesSync(file, new Date(at), new Date(at))
  }

  test('부팅 전에 만든 잠금은 같은 PID가 살아 있어도 무시한다', () => {
    writtenAt(path, BOOT - 60_000)
    expect(acquireLock(path, BOOT)).toBeTypeOf('function')
    expect(readdirSync(dir)).toEqual(['.lock'])
  })

  test.each([
    ['부팅 직후', BOOT + 3_000],
    ['부팅 시각 계산 오차 안', BOOT - 3_000],
  ])('%s에 만든 잠금은 유효하다', (_, at) => {
    writtenAt(path, at)
    expect(acquireLock(path, BOOT)).toBeNull()
  })

  test('부팅 전에 남은 넘겨받기 흔적도 무시한다', () => {
    writtenAt(path, BOOT - 60_000)
    writtenAt(`${path}.takeover`, BOOT - 60_000)
    expect(acquireLock(path, BOOT)).toBeNull()
    expect(acquireLock(path, BOOT)).toBeTypeOf('function')
  })
})
