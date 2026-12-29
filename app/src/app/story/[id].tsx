import { useCallback, useRef, useState } from 'react'
import { Platform, Pressable, ScrollView, StyleSheet, View, type PressableProps } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { AppText } from '@/components/app-text'
import { ListenBar } from '@/components/listen-bar'
import { FullScreenMessage, LoadError, Loading } from '@/components/load-state'
import { fetchStory, type Link, type Story } from '@/lib/news'
import { safariUrl } from '@/lib/safari'
import { useSpeech } from '@/lib/speech'
import { useTheme } from '@/lib/theme'
import { useLoad } from '@/lib/use-load'
import { basisLabel, metaLabel, SOURCE_NAME } from '@/lib/view-model'

export default function StoryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  // Number()는 '1e3'이나 '0x10'도 받아들이므로 숫자만 있는지 먼저 본다.
  if (!/^\d+$/.test(id)) return <NotFound />
  return <LoadedStory key={id} id={Number(id)} />
}

function NotFound() {
  return (
    <FullScreenMessage>
      <AppText style={styles.notFound}>소식을 찾을 수 없습니다</AppText>
    </FullScreenMessage>
  )
}

function LoadedStory({ id }: { id: number }) {
  const load = useCallback(() => fetchStory(id), [id])
  const { data: story, error, loading, now, reload } = useLoad(load)

  if (story === undefined) {
    if (!error || loading) return <Loading />
    return <FullScreenMessage><LoadError centered error={error} onRetry={reload} /></FullScreenMessage>
  }
  if (!story) return <NotFound />
  return <StoryDetail story={story} now={now} />
}

function StoryDetail({ story, now }: { story: Story; now: Date }) {
  const speech = useSpeech()
  const basis = basisLabel(story.basis)
  const meta = metaLabel(story.links, now)
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
      {meta ? <AppText color="secondary" style={styles.meta}>{meta}</AppText> : null}
      <AppText accessibilityRole="header" style={styles.title}>{story.titleKo}</AppText>
      {basis ? <AppText color="secondary" style={styles.basis}>{basis}</AppText> : null}
      <View style={styles.listen}>
        <ListenBar speech={speech} stories={[story]} label="듣기" background="fill" />
      </View>
      {story.lines.length > 0 && (
        <View style={styles.lines}>
          {story.lines.map((line, index) => (
            <View key={index} accessible accessibilityLabel={line} style={styles.line}>
              <AppText color="secondary" style={styles.lineText}>•</AppText>
              <AppText style={[styles.lineText, styles.lineBody]}>{line}</AppText>
            </View>
          ))}
        </View>
      )}
      <Originals links={story.links} heading={story.titleKo} />
    </ScrollView>
  )
}

function Originals({ links, heading }: { links: Link[]; heading: string }) {
  const theme = useTheme()
  const opening = useRef(false)
  const [failedUrl, setFailedUrl] = useState<string | null>(null)

  const open = async (url: string) => {
    // 브라우저가 떠 있을 때 또 열면 iOS가 거부하므로 연속으로 누른 것은 무시한다.
    if (opening.current) return
    opening.current = true
    setFailedUrl(null)
    try {
      await WebBrowser.openBrowserAsync(url)
    } catch {
      setFailedUrl(url)
    }
    opening.current = false
  }

  return (
    <View style={styles.originals}>
      {links.map((link) => {
        const safari = Platform.OS === 'web' ? safariUrl(link.url) : null
        return (
          <View key={link.url}>
            {/* 요약에 실패한 소식은 제목이 이미 원제다. */}
            {link.titleOriginal !== heading && (
              <>
                <AppText color="secondary" style={styles.meta}>원제</AppText>
                <AppText color="secondary" style={styles.original}>{link.titleOriginal}</AppText>
              </>
            )}
            <Pressable
              {...(Platform.OS === 'web' ? webLink(link.url) : { accessibilityRole: 'button', onPress: () => open(link.url) })}
              style={({ pressed }) => [styles.button, { backgroundColor: pressed ? theme.pressed : theme.fill }]}
            >
              <AppText color="accent" style={styles.buttonText}>{`${SOURCE_NAME[link.source]} 원문 보기`}</AppText>
            </Pressable>
            {safari && (
              <Pressable
                {...({ accessibilityRole: 'link', href: safari } as PressableProps)}
                accessibilityLabel={`${SOURCE_NAME[link.source]} 원문을 Safari에서 열기`}
                style={({ pressed }) => [styles.safari, pressed && { backgroundColor: theme.pressed }]}
              >
                <AppText color="accent" style={styles.safariText}>Safari에서 열기 (번역 가능)</AppText>
              </Pressable>
            )}
            {failedUrl === link.url && (
              <AppText accessibilityRole="alert" style={styles.openError}>원문을 열지 못했습니다</AppText>
            )}
          </View>
        )
      })}
    </View>
  )
}

// 웹에서는 진짜 링크로 만든다. window.open과 달리 팝업 차단에 걸리지 않고, 길게 눌러 공유할 수도 있다.
// href는 react-native-web만 아는 속성이라 React Native 타입에는 없다.
function webLink(href: string): PressableProps {
  return { accessibilityRole: 'link', href, hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' } } as PressableProps
}

const styles = StyleSheet.create({
  notFound: { fontSize: 17, lineHeight: 24, textAlign: 'center' },
  content: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 40 },
  meta: { fontSize: 13, lineHeight: 18 },
  title: { fontSize: 24, lineHeight: 32, fontWeight: '700', marginTop: 6 },
  basis: { fontSize: 15, lineHeight: 21, marginTop: 8 },
  listen: { marginTop: 12 },
  lines: { marginTop: 24, gap: 16 },
  line: { flexDirection: 'row', gap: 10 },
  lineText: { fontSize: 17, lineHeight: 27 },
  lineBody: { flex: 1 },
  originals: { marginTop: 36, gap: 24 },
  original: { fontSize: 15, lineHeight: 21, marginTop: 2 },
  button: {
    marginTop: 12, minHeight: 48, paddingVertical: 12, paddingHorizontal: 16,
    justifyContent: 'center', alignItems: 'center', borderRadius: 12, borderCurve: 'continuous',
  },
  buttonText: { fontSize: 17, lineHeight: 24, fontWeight: '600', textAlign: 'center' },
  safari: { marginTop: 4, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 12 },
  safariText: { fontSize: 15, lineHeight: 21, textAlign: 'center' },
  openError: { fontSize: 15, lineHeight: 21, marginTop: 8 },
})
