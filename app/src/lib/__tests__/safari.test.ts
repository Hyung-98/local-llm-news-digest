import { safariUrl } from '@/lib/safari'

test('iPhone 홈 화면 앱에서만 Safari로 여는 주소를 만든다', () => {
  expect(safariUrl('https://example.com/a?b=1', { standalone: true })).toBe('x-safari-https://example.com/a?b=1')
  expect(safariUrl('http://example.com', { standalone: true })).toBe('x-safari-http://example.com')
  expect(safariUrl('https://example.com', { standalone: false })).toBeNull()
  expect(safariUrl('https://example.com', {})).toBeNull()
  expect(safariUrl('https://example.com', undefined)).toBeNull()
})

test('웹 주소가 아니면 만들지 않는다', () => {
  expect(safariUrl('javascript:alert(1)', { standalone: true })).toBeNull()
})
