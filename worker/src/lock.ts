import { linkSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { uptime } from 'node:os'

// 부팅 시각은 현재 시각과 uptime으로 계산해서 몇 초 어긋날 수 있다.
const BOOT_TOLERANCE_MS = 10_000

// 내용이 채워진 파일을 한 번에 만든다. 'wx'로 바로 쓰면 빈 파일이 잠깐 보여 낡은 잠금으로 오해받는다.
function create(path: string): boolean {
  const temp = `${path}.${process.pid}`
  writeFileSync(temp, String(process.pid))
  try {
    linkSync(temp, path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw error
  } finally {
    rmSync(temp, { force: true })
  }
}

function owner(path: string): number | null {
  try {
    const text = readFileSync(path, 'utf8').trim()
    return /^[1-9]\d*$/.test(text) ? Number(text) : null
  } catch {
    return null
  }
}

function isRunning(pid: number | null): boolean {
  if (pid === null) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

// 재부팅 뒤에는 다른 프로세스가 같은 PID를 쓸 수 있어, 부팅 전에 만든 파일은 버린다.
function isHeld(path: string, bootTime: number): boolean {
  if (!isRunning(owner(path))) return false
  try {
    return statSync(path).mtimeMs >= bootTime - BOOT_TOLERANCE_MS
  } catch {
    return false
  }
}

// 낡은 잠금을 지우는 권한은 한 번에 한 실행만 갖는다. 그냥 지우면 남이 방금 만든 잠금을 지울 수 있다.
function takeOver(path: string, bootTime: number): boolean {
  const guard = `${path}.takeover`
  if (!create(guard)) {
    if (!isHeld(guard, bootTime)) rmSync(guard, { force: true })
    return false
  }
  try {
    if (isHeld(path, bootTime)) return false
    rmSync(path, { force: true })
    return create(path)
  } finally {
    rmSync(guard, { force: true })
  }
}

export function acquireLock(path: string, bootTime = Date.now() - uptime() * 1000): (() => void) | null {
  if (!create(path) && !takeOver(path, bootTime)) return null
  return () => {
    if (owner(path) === process.pid) rmSync(path, { force: true })
  }
}
