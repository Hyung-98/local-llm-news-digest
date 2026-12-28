import { Text, type TextProps } from 'react-native'
import { useTheme, type Theme } from '@/lib/theme'

interface Props extends TextProps { color?: keyof Theme }

export function AppText({ color = 'text', style, ...props }: Props) {
  const theme = useTheme()
  return <Text lineBreakStrategyIOS="hangul-word" {...props} style={[{ color: theme[color] }, style]} />
}
