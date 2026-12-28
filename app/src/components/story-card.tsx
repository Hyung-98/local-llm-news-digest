import { Pressable, StyleSheet, View } from 'react-native'
import { AppText } from '@/components/app-text'
import type { Story } from '@/lib/news'
import { useTheme } from '@/lib/theme'
import { sourceLabel, timeLabel } from '@/lib/view-model'

interface Props { story: Story; now: Date; first: boolean; last: boolean; onPress: () => void }

export function StoryCard({ story, now, first, last, onPress }: Props) {
  const theme = useTheme()
  const summary = story.basis === 'failed' ? '요약 실패' : story.lines[0]
  const meta = [sourceLabel(story.links), timeLabel(story.links[0], now)].filter(Boolean).join(' · ')
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: pressed ? theme.pressed : theme.surface },
        first && styles.first,
        last && styles.last,
      ]}
    >
      <AppText numberOfLines={2} style={styles.title}>{story.titleKo}</AppText>
      {summary ? <AppText color="secondary" numberOfLines={2} style={styles.summary}>{summary}</AppText> : null}
      {meta ? <AppText color="secondary" style={styles.meta}>{meta}</AppText> : null}
      {!last && <View style={[styles.separator, { backgroundColor: theme.separator }]} />}
    </Pressable>
  )
}

const RADIUS = 12

const styles = StyleSheet.create({
  card: { marginHorizontal: 16, padding: 16, minHeight: 44 },
  first: { borderTopLeftRadius: RADIUS, borderTopRightRadius: RADIUS, borderCurve: 'continuous' },
  last: { borderBottomLeftRadius: RADIUS, borderBottomRightRadius: RADIUS, borderCurve: 'continuous' },
  title: { fontSize: 17, lineHeight: 23, fontWeight: '600' },
  summary: { fontSize: 15, lineHeight: 21, marginTop: 5 },
  meta: { fontSize: 13, lineHeight: 18, marginTop: 8 },
  separator: { position: 'absolute', left: 16, right: 0, bottom: 0, height: StyleSheet.hairlineWidth },
})
