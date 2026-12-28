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

test('비밀 키는 거부하고 값은 메시지에 넣지 않는다', () => {
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_secret_abc123'
  expect(() => load()()).toThrow('비밀 키')
  expect(() => load()()).not.toThrow('abc123')
})

test('공개 키면 클라이언트를 한 번만 만든다', () => {
  const client = load()
  expect(client()).toBe(client())
})
