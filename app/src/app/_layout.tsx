import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useTheme } from '@/lib/theme'

export default function RootLayout() {
  const theme = useTheme()
  const screen = (background: string) => ({
    headerStyle: { backgroundColor: background },
    contentStyle: { backgroundColor: background },
  })
  return (
    <>
      <StatusBar style="auto" />
      <Stack
        screenOptions={{
          headerShadowVisible: false,
          headerTintColor: theme.accent,
          headerTitleStyle: { color: theme.text },
        }}
      >
        <Stack.Screen name="index" options={{ title: 'AI 뉴스', ...screen(theme.background) }} />
        <Stack.Screen name="story/[id]" options={{ title: '', ...screen(theme.page) }} />
      </Stack>
    </>
  )
}
