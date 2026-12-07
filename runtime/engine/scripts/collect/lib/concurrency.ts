/**
 * 항목마다 fn 을 부르되 한 번에 limit 개까지만 돌린다.
 * 하나가 실패하면 새 항목을 더 꺼내지 않고, 이미 보낸 것이 끝나기를 기다린 뒤 첫 오류를 던진다.
 * 기다리지 않고 던지면 호출 기록이 닫힌 뒤에도 남은 요청이 원본 쪽을 써서 기록과 쪽 수가 어긋난다.
 */
export async function mapLimit<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  let failed = false
  let firstError: unknown
  const worker = async () => {
    while (!failed && next < items.length) {
      const item = items[next++]!
      try {
        await fn(item)
      } catch (err) {
        if (!failed) firstError = err
        failed = true
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  if (failed) throw firstError
}
