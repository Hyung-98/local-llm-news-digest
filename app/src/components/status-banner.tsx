import { StyleSheet } from 'react-native'
import { AppText } from '@/components/app-text'
import type { Banner } from '@/lib/view-model'

const COLOR = { stale: 'warning', feeds: 'warning', pending: 'text', empty: 'secondary' } as const

export function StatusBanner({ banner }: { banner: Banner }) {
  return (
    <AppText color={COLOR[banner.kind]} style={[styles.text, styles[banner.kind]]}>
      {banner.text}
    </AppText>
  )
}

const styles = StyleSheet.create({
  text: { fontSize: 15, lineHeight: 21 },
  stale: { fontWeight: '600' },
  feeds: { fontWeight: '600' },
  pending: { fontWeight: '500' },
  empty: {},
})
