import { useEffect, useState } from 'react'
import { AppState, RefreshControl, SectionList, StyleSheet, View } from 'react-native'
import { useRouter } from 'expo-router'
import { AppText } from '@/components/app-text'
import { FullScreenMessage, LoadError, Loading } from '@/components/load-state'
import { StatusBanner } from '@/components/status-banner'
import { StoryCard } from '@/components/story-card'
import { fetchHome } from '@/lib/news'
import { useTheme } from '@/lib/theme'
import { useLoad } from '@/lib/use-load'
import { banners, groupByDay, headerLabel, todayCount } from '@/lib/view-model'

async function loadHome() {
  const now = new Date()
  return { ...(await fetchHome(now)), now }
}

export default function HomeScreen() {
  const router = useRouter()
  const theme = useTheme()
  const { data, error, loading, reload } = useLoad(loadHome)
  // 앱으로 돌아와 저절로 불러올 때는 새로고침 표시를 띄우지 않는다.
  const [requested, setRequested] = useState(false)

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return
      setRequested(false)
      reload()
    })
    return () => subscription.remove()
  }, [reload])

  const refresh = () => {
    setRequested(true)
    reload()
  }

  if (!data) {
    if (!error || loading) return <Loading />
    return <FullScreenMessage><LoadError centered error={error} onRetry={refresh} /></FullScreenMessage>
  }

  const { stories, status, now } = data
  const today = todayCount(stories, now)
  const notices = banners(status, today, now)
  return (
    <SectionList
      testID="home-list"
      sections={groupByDay(stories, now)}
      keyExtractor={(story) => String(story.id)}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
      stickySectionHeadersEnabled={false}
      refreshControl={
        <RefreshControl refreshing={requested && loading} onRefresh={refresh} tintColor={theme.secondary} />
      }
      ListHeaderComponent={
        <View style={styles.header}>
          <AppText color="secondary" style={styles.updated}>{headerLabel(status, today, now)}</AppText>
          {error && <LoadError error={error} onRetry={refresh} />}
          {notices.map((banner) => <StatusBanner key={banner.kind} banner={banner} />)}
        </View>
      }
      ListEmptyComponent={
        notices.length === 0 ? <AppText color="secondary" style={styles.empty}>표시할 소식이 없습니다</AppText> : undefined
      }
      renderSectionHeader={({ section }) => (
        <AppText accessibilityRole="header" style={styles.day}>{section.title}</AppText>
      )}
      renderItem={({ item, index, section }) => (
        <StoryCard
          story={item}
          now={now}
          first={index === 0}
          last={index === section.data.length - 1}
          onPress={() => router.push({ pathname: '/story/[id]', params: { id: String(item.id) } })}
        />
      )}
    />
  )
}

const styles = StyleSheet.create({
  content: { paddingBottom: 32 },
  header: { paddingHorizontal: 32, paddingTop: 4, gap: 8 },
  updated: { fontSize: 13, lineHeight: 18 },
  day: { fontSize: 20, lineHeight: 26, fontWeight: '700', paddingHorizontal: 32, paddingTop: 24, paddingBottom: 8 },
  empty: { fontSize: 15, lineHeight: 21, paddingHorizontal: 32, paddingTop: 24 },
})
