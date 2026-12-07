// 위협 하나에 대해 AI 조치 칸에서 받은 마지막 답. AI 조치 칸과 탐지 경로 그래프(조치 지점 표시)가 같이 읽는다
import { useMemo } from 'react'
import { useConversations, type ConversationTurn } from '../assistant/conversationStore'

/** 지금 대화부터, 없으면 이전 대화에서 찾는다 */
export function lastRemediation(conversations: readonly { id: string; turns: readonly ConversationTurn[] }[], findingId: string) {
  for (const conversation of conversations) {
    const turn = [...conversation.turns].reverse().find(item => item.task === 'remediation' && item.contextFocus.findingId === findingId && item.answer && !item.error)
    if (turn) return { conversationId: conversation.id, turn }
  }
  return undefined
}

export function useLastRemediation(findingId: string) {
  const { current, archived } = useConversations()
  return useMemo(() => lastRemediation([current, ...archived], findingId), [current, archived, findingId])
}
