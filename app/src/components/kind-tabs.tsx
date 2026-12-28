import { Pressable, StyleSheet, View } from 'react-native'
import { AppText } from '@/components/app-text'
import type { Kind } from '@/lib/news'
import { useTheme } from '@/lib/theme'
import { KIND_NAME } from '@/lib/view-model'

const KINDS: Kind[] = ['news', 'info']

export function KindTabs({ value, onChange }: { value: Kind; onChange: (kind: Kind) => void }) {
  const theme = useTheme()
  return (
    <View accessibilityRole="tablist" style={[styles.track, { backgroundColor: theme.track }]}>
      {KINDS.map((kind) => {
        const selected = kind === value
        return (
          <Pressable
            key={kind}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            aria-selected={selected}
            onPress={() => onChange(kind)}
            style={[styles.tab, selected && { backgroundColor: theme.selected }]}
          >
            <AppText color={selected ? undefined : 'secondary'} style={styles.label}>{KIND_NAME[kind]}</AppText>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  // 카드와 폭을 맞춘다. 목록 머리글은 좌우 32, 카드는 16이다.
  track: { flexDirection: 'row', marginHorizontal: -16, padding: 2, borderRadius: 12, borderCurve: 'continuous' },
  tab: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 10, borderCurve: 'continuous' },
  label: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
})
