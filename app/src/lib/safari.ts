// iPhone 홈 화면에 추가한 웹 앱에서는 원문이 앱 안의 간이 화면에 열려 Safari의 번역 메뉴를 쓸 수 없다.
// 이때만 Safari로 바로 여는 주소를 돌려준다. x-safari-는 Apple이 공식 문서로 안내하지 않는 방식이다.
export function safariUrl(url: string, nav: unknown = globalThis.navigator): string | null {
  const standalone = (nav as { standalone?: boolean } | undefined)?.standalone === true
  return standalone && /^https?:\/\//i.test(url) ? `x-safari-${url}` : null
}
