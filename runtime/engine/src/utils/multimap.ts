/** 목록 뒤에 하나 더한다(복사 없이) */
export function addTo<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const l = m.get(k)
  if (l) l.push(v)
  else m.set(k, [v])
}
