import { useEffect, useState } from 'react'
import { AppState, Platform, Pressable, RefreshControl, SectionList, StyleSheet, View } from 'react-native'
import { useRouter } from 'expo-router'
import { AppText } from '@/components/app-text'
import { FullScreenMessage, LoadError, Loading } from '@/components/load-state'
import { KindTabs } from '@/components/kind-tabs'
import { ListenBar } from '@/components/listen-bar'
import { StatusBanner } from '@/components/status-banner'
import { StoryCard } from '@/components/story-card'
import { fetchHome, type Kind } from '@/lib/news'
import { useSpeech } from '@/lib/speech'
import { useTheme } from '@/lib/theme'
import { useLoad } from '@/lib/use-load'
import { banners, groupByDay, headerLabel, KIND_NAME, kstDate, todayCount } from '@/lib/view-model'

export default function HomeScreen() {
  const router = useRouter()
  const theme = useTheme()
  const { data, error, loading, now, reload } = useLoad(fetchHome)
  // 앱으로 돌아와 저절로 불러올 때는 새로고침 표시를 띄우지 않는다.
  const [requested, setRequested] = useState(false)
  const [kind, setKind] = useState<Kind>('news')
  const speech = useSpeech()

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

  const { status } = data
  const stories = data.stories.filter((story) => story.kind === kind)
  const today = todayCount(stories, now)
  const sections = groupByDay(stories, now)
  const todays = sections.flatMap((s) => s.data).filter((story) => story.collectedOn === kstDate(now))
  const changeKind = (next: Kind) => {
    if (next !== kind) speech.stop()
    setKind(next)
  }
  const notices = banners(status, today, now, kind)
  return (
    <SectionList
      testID="home-list"
      sections={sections}
      extraData={speech.speaking}
      keyExtractor={(story) => String(story.id)}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
      stickySectionHeadersEnabled={false}
      refreshControl={
        <RefreshControl refreshing={requested && loading} onRefresh={refresh} tintColor={theme.secondary} />
      }
      ListHeaderComponent={
        <View style={styles.header}>
          <KindTabs value={kind} onChange={changeKind} />
          <View style={styles.top}>
            <AppText color="secondary" style={styles.updated}>{headerLabel(status, today, now)}</AppText>
            {/* 웹에는 당겨서 새로고침이 없다. */}
            {Platform.OS === 'web' && (
              <Pressable
                accessibilityRole="button"
                disabled={loading}
                onPress={refresh}
                style={({ pressed }) => [styles.refresh, (pressed || loading) && styles.dimmed]}
              >
                <AppText color="accent" style={styles.refreshText}>새로고침</AppText>
              </Pressable>
            )}
          </View>
          <ListenBar speech={speech} stories={todays} label={`오늘 ${KIND_NAME[kind]} 듣기`} background="surface" />
          {error && <LoadError error={error} onRetry={refresh} />}
          {notices.map((banner) => <StatusBanner key={banner.kind} banner={banner} />)}
        </View>
      }
      ListEmptyComponent={
        notices.length === 0 ? <AppText color="secondary" style={styles.empty}>{`표시할 ${KIND_NAME[kind]}${kind === 'news' ? '가' : '이'} 없습니다`}</AppText> : undefined
      }
      renderSectionHeader={({ section }) => (
        <AppText accessibilityRole="header" style={styles.day}>{section.title}</AppText>
      )}
      renderItem={({ item, index, section }) => (
        <StoryCard
          story={item}
          now={now}
          speaking={speech.speaking?.id === item.id}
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
  top: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' },
  updated: { fontSize: 13, lineHeight: 18 },
  refresh: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  refreshText: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
  dimmed: { opacity: 0.5 },
  day: { fontSize: 20, lineHeight: 26, fontWeight: '700', paddingHorizontal: 32, paddingTop: 24, paddingBottom: 8 },
  empty: { fontSize: 15, lineHeight: 21, paddingHorizontal: 32, paddingTop: 24 },
})
