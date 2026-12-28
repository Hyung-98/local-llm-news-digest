import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { acquireLock } from '../worker/src/lock.ts'

const removed: string[] = []
let onLink: ((target: string) => void) | null = null

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return {
    ...fs,
    linkSync: (from: string, to: string) => {
      onLink?.(to)
      fs.linkSync(from, to)
    },
    rmSync: (path: string, options?: object) => {
      removed.push(path)
      fs.rmSync(path, options)
    },
  }
})

let dir: string
let path: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lock-'))
  path = join(dir, '.lock')
  removed.length = 0
})
afterEach(() => {
  onLink = null
  rmSync(dir, { recursive: true, force: true })
})

test('확인하는 사이 잠금이 사라졌으면 지우지 않고 바로 만든다', () => {
  // 처음에는 남의 잠금이 있었지만, 넘겨받기를 시작할 때는 이미 풀린 상황
  let first = true
  onLink = (target) => {
    if (target !== path || !first) return
    first = false
    throw Object.assign(new Error('exists'), { code: 'EEXIST' })
  }
  expect(acquireLock(path)).toBeTypeOf('function')
  expect(removed).not.toContain(path)
  expect(readFileSync(path, 'utf8')).toBe(String(process.pid))
})

test('낡은 잠금은 지우고 만든다', () => {
  writeFileSync(path, 'abc')
  expect(acquireLock(path)).toBeTypeOf('function')
  expect(removed).toContain(path)
})
