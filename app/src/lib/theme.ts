import { useColorScheme } from 'react-native'

// 글자색은 모든 배경에서 대비 4.5:1 이상이다.
const light = {
  background: '#F2F2F7', // 목록 바탕
  surface: '#FFFFFF', // 목록 바탕 위의 카드
  page: '#FFFFFF', // 상세 바탕
  fill: '#F2F2F7', // 상세 바탕 위의 버튼
  pressed: '#E5E5EA',
  separator: '#D1D1D6',
  text: '#1C1C1E',
  secondary: '#5F5F66',
  accent: '#0A5BD3',
  warning: '#A34400',
}

export type Theme = typeof light

const dark: Theme = {
  background: '#000000',
  surface: '#1C1C1E',
  page: '#000000',
  fill: '#1C1C1E',
  pressed: '#2C2C2E',
  separator: '#38383A',
  text: '#F2F2F7',
  secondary: '#A1A1A8',
  accent: '#5AA9FF',
  warning: '#FFB340',
}

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light
}
