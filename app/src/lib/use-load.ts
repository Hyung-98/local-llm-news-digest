import { useCallback, useEffect, useRef, useState } from 'react'

interface LoadState<T> { data: T | undefined; error: Error | null; loading: boolean }

// load는 렌더링마다 바뀌지 않는 함수여야 한다. 바뀌면 다시 불러온다.
export function useLoad<T>(load: () => Promise<T>): LoadState<T> & { reload: () => void } {
  const [state, setState] = useState<LoadState<T>>({ data: undefined, error: null, loading: true })
  // 마지막 요청의 결과만 반영한다. 화면이 사라질 때도 번호를 올려 늦은 응답을 버린다.
  const latest = useRef(0)

  const reload = useCallback(() => {
    const request = ++latest.current
    setState((s) => ({ ...s, loading: true }))
    load().then(
      (data) => {
        if (request === latest.current) setState({ data, error: null, loading: false })
      },
      (error: Error) => {
        if (request === latest.current) setState((s) => ({ ...s, error, loading: false }))
      },
    )
  }, [load])

  useEffect(() => {
    reload()
    return () => { latest.current++ }
  }, [reload])

  return { ...state, reload }
}
