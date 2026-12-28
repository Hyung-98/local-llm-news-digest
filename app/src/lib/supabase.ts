import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// 앱을 만들 때 넣은 EXPO_PUBLIC_ 값이 없거나 잘못됐다. 메시지에 값을 넣지 않는다.
export class SetupError extends Error {}

let client: SupabaseClient | undefined

function required(name: string, value: string | undefined): string {
  const trimmed = value?.trim()
  if (!trimmed) throw new SetupError(`환경 변수 ${name}이(가) 없습니다. app/.env 파일을 확인하세요.`)
  return trimmed
}

// 처음 쓸 때 만든다. 모듈을 읽다가 던지면 화면에서 오류를 보여줄 수 없다.
export function getClient(): SupabaseClient {
  if (client) return client
  // Expo는 process.env.EXPO_PUBLIC_… 를 그대로 적은 곳만 값으로 바꿔 넣는다.
  const url = required('EXPO_PUBLIC_SUPABASE_URL', process.env.EXPO_PUBLIC_SUPABASE_URL)
  const key = required('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY)
  if (!/^https?:\/\/\S+$/.test(url)) {
    throw new SetupError('EXPO_PUBLIC_SUPABASE_URL이 올바르지 않습니다. https://로 시작하는 프로젝트 주소를 넣으세요.')
  }
  if (!key.startsWith('sb_publishable_')) {
    throw new SetupError(
      'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY에는 공개 키(sb_publishable_…)만 넣을 수 있습니다. 비밀 키(sb_secret_…)나 예전 anon, service_role 키는 넣지 마세요.',
    )
  }
  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  return client
}
