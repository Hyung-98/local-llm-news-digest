import { createClient, type SupabaseClient } from '@supabase/supabase-js'

let client: SupabaseClient | undefined

function required(name: string, value: string | undefined): string {
  const trimmed = value?.trim()
  if (!trimmed) throw new Error(`환경 변수 ${name}이(가) 없습니다. app/.env 파일을 확인하세요.`)
  return trimmed
}

// 처음 쓸 때 만든다. 모듈을 읽다가 던지면 화면에서 오류를 보여줄 수 없다.
export function getClient(): SupabaseClient {
  if (client) return client
  // Expo는 process.env.EXPO_PUBLIC_… 를 그대로 적은 곳만 값으로 바꿔 넣는다.
  const url = required('EXPO_PUBLIC_SUPABASE_URL', process.env.EXPO_PUBLIC_SUPABASE_URL)
  const key = required('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY)
  if (key.startsWith('sb_secret_')) {
    throw new Error(
      'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY에 비밀 키(sb_secret_…)가 들어 있습니다. 앱에는 공개 키(sb_publishable_…)만 넣으세요.',
    )
  }
  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  return client
}
