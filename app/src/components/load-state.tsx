import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { AppText } from '@/components/app-text'
import { SetupError } from '@/lib/supabase'
import { useTheme } from '@/lib/theme'

export function Loading() {
  const theme = useTheme()
  return (
    <View style={styles.screen}>
      <ActivityIndicator accessible accessibilityLabel="소식을 불러오는 중" color={theme.secondary} />
    </View>
  )
}

interface LoadErrorProps { error: Error; onRetry: () => void; centered?: boolean }

export function LoadError({ error, onRetry, centered = false }: LoadErrorProps) {
  const align = centered && styles.centeredText
  return (
    <View style={{ alignItems: centered ? 'center' : 'flex-start' }}>
      <AppText accessibilityRole="alert" style={[styles.message, align]}>불러오지 못했습니다</AppText>
      {/* 설정 오류는 다시 시도해도 풀리지 않으므로 배포용에서도 이유를 보여준다. */}
      {(__DEV__ || error instanceof SetupError) && <AppText color="secondary" style={[styles.detail, align]}>{error.message}</AppText>}
      <Pressable accessibilityRole="button" onPress={onRetry} style={({ pressed }) => [styles.retry, pressed && styles.pressed]}>
        <AppText color="accent" style={styles.retryText}>다시 시도</AppText>
      </Pressable>
    </View>
  )
}

export function FullScreenMessage({ children }: { children: React.ReactNode }) {
  const { bottom } = useSafeAreaInsets()
  return (
    <ScrollView
      alwaysBounceVertical={false}
      contentContainerStyle={[styles.fullScreen, { paddingBottom: 32 + bottom }]}
    >
      {children}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  fullScreen: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  message: { fontSize: 17, lineHeight: 24 },
  detail: { fontSize: 13, lineHeight: 18, marginTop: 4 },
  centeredText: { textAlign: 'center' },
  retry: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  retryText: { fontSize: 17, lineHeight: 24, fontWeight: '600' },
  pressed: { opacity: 0.5 },
})
