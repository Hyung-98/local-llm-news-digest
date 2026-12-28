import { StyleSheet } from 'react-native'
import { AppText } from '@/components/app-text'
import type { Banner } from '@/lib/view-model'

const COLOR = { stale: 'warning', pending: 'accent', empty: 'secondary' } as const

export function StatusBanner({ banner }: { banner: Banner }) {
  return (
    <AppText color={COLOR[banner.kind]} style={[styles.text, banner.kind === 'stale' && styles.stale]}>
      {banner.text}
    </AppText>
  )
}

const styles = StyleSheet.create({
  text: { fontSize: 15, lineHeight: 21 },
  stale: { fontWeight: '600' },
})
