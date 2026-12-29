import { Pressable, StyleSheet, View } from 'react-native'
import { AppText } from '@/components/app-text'
import type { Story } from '@/lib/news'
import { speechText, type useSpeech } from '@/lib/speech'
import { useTheme } from '@/lib/theme'

interface Props { speech: ReturnType<typeof useSpeech>; stories: Story[]; label: string; background: 'surface' | 'fill' }

// 기호 뒤의 \uFE0E는 iPhone이 그림 이모지로 바꾸지 않게 한다.
export function ListenBar({ speech, stories, label, background }: Props) {
  const { supported, speaking, failed, play, next, stop } = speech
  if (!supported || !stories.some((story) => speechText(story).length > 0)) return null
  return (
    <View>
      <View style={styles.row}>
        {speaking ? (
          <>
            <BarButton background={background} label="정지" text={'■\uFE0E 정지'} onPress={stop} />
            {speaking.position < speaking.total && (
              <BarButton background={background} label="다음 소식 듣기" text={'다음 ▶\uFE0E'} onPress={next} />
            )}
            {speaking.total > 1 && (
              <AppText color="secondary" style={styles.count}>{`${speaking.position}/${speaking.total}`}</AppText>
            )}
          </>
        ) : (
          <BarButton background={background} label={label} text={`▶\uFE0E ${label}`} onPress={() => play(stories)} />
        )}
      </View>
      {failed && (
        <AppText accessibilityRole="alert" color="warning" style={styles.failed}>소리를 내지 못했습니다. 다시 눌러 주세요</AppText>
      )}
    </View>
  )
}

function BarButton({ background, label, text, onPress }: {
  background: Props['background']; label: string; text: string; onPress: () => void
}) {
  const theme = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: pressed ? theme.pressed : theme[background] }]}
    >
      <AppText color="accent" style={styles.text}>{text}</AppText>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  button: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center', borderRadius: 12, borderCurve: 'continuous' },
  text: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
  count: { fontSize: 15, lineHeight: 21, marginLeft: 4, fontVariant: ['tabular-nums'] },
  failed: { fontSize: 13, lineHeight: 18, marginTop: 6 },
})
