import { getClient } from '../supabase'

const load = () => {
  let client!: typeof getClient
  jest.isolateModules(() => {
    client = require('../supabase').getClient
  })
  return client
}

beforeEach(() => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test'
})

test.each(['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY'])('%s가 없으면 변수 이름을 알려준다', (name) => {
  process.env[name] = ''
  expect(() => load()()).toThrow(`환경 변수 ${name}`)
})

const errorOf = (run: () => unknown): Error => {
  try {
    run()
  } catch (error) {
    return error as Error
  }
  throw new Error('오류가 나지 않았다')
}

test.each(['sb_secret_abc123', 'eyJabc123.role.sig', 'abc123', ' sb_publishabl_abc123'])(
  '공개 키가 아니면(%s) 거부하고 값은 메시지에 넣지 않는다',
  (key) => {
    process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = key
    const { message } = errorOf(load())
    expect(message).toContain('공개 키(sb_publishable_…)만')
    expect(message).not.toContain('abc123')
  },
)

test('주소가 올바르지 않으면 변수 이름을 알리고 값은 넣지 않는다', () => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'project.abc123'
  const { message } = errorOf(load())
  expect(message).toContain('EXPO_PUBLIC_SUPABASE_URL')
  expect(message).toContain('https://')
  expect(message).not.toContain('abc123')
})

test.each([
  ['EXPO_PUBLIC_SUPABASE_URL', ''], ['EXPO_PUBLIC_SUPABASE_URL', 'x'], ['EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'x'],
])('설정 오류는 SetupError다 (%s=%p)', (name, value) => {
  process.env[name] = value
  jest.isolateModules(() => {
    const module = require('../supabase') as typeof import('../supabase')
    expect(errorOf(module.getClient)).toBeInstanceOf(module.SetupError)
  })
})

test('공개 키면 클라이언트를 한 번만 만든다', () => {
  const client = load()
  expect(client()).toBe(client())
})
