// AI 조치 검사기 시험(2026-12-05). 표 형식, 경로 밖 대상, 업무 자동화 보호, 차단 인원, 굵은 글씨, 다시 쓰기와 줄 폐기
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkRemediation, dropRows, remediationFacts } from './remediationCheck'
import { createAssistantChat } from './chat'
import type { KgCall, KgFact, KgOutput } from '../../src/assistant/chatProtocol'

const fact = (id: string, label: string, data: Record<string, unknown>, kind = 'reference'): KgFact => ({ id, kind, ref: `threat:1:${id}`, label, data: { threat: 'threat:1', ...data } })
const FACTS: KgFact[] = [
  fact('T1-E1', '위협', { role: 'threat' }, 'finding'),
  fact('T1-E2', '조치 후보 1 구성원 제외', { role: 'candidate', action: 'remove-member', closes: 1, of: 3, closedText: '1명', ofText: '3명', verified: false, automation: false }, 'remediation'),
  fact('T1-E3', '조치 후보 2 호출 제한', { role: 'candidate', action: 'limit-callers', closes: 3, of: 3, closedText: '3명', ofText: '3명', verified: true, automation: true }, 'remediation'),
  fact('T1-E4', '업무 자동화 배포 워크플로', { role: 'automation', automation: true }),
  fact('T1-E5', '진입 1 소속', { role: 'step', kind: '소속', automation: false }),
  fact('T1-E6', '경로 1 실행 신원', { role: 'step', kind: '실행 신원', automation: true }),
  fact('T1-E7', '조치 후보 3 권한 축소', { role: 'candidate', action: 'reduce-grant', closes: null, of: 3, closedText: null, ofText: '3명', verified: false, automation: false }, 'remediation'),
]
const facts = new Map(FACTS.map(f => [f.id, f]))
const HEAD = '| 조치 | 대상 | 차단 인원 | 업무 영향 |\n|---|---|---|---|'
const ROW_OK = '| 구성원 제외 | 사용자 C [T1-E2] | 1명 / 3명 [T1-E2] | 없음 [T1-E4] |'
const ROW_AUTOMATION = '| 호출 제한 | 배포 워크플로 [T1-E3] | 3명 / 3명 [T1-E3] | 모름 |'
const REASON = '**선정 근거:** 사용자 C는 **채널 구성원**으로 접근합니다.'
const answer = (...rows: string[]) => `${HEAD}\n${rows.join('\n')}\n\n${REASON}\n\n**결론:** 사용자 C를 채널에서 빼면 됩니다.`

test('검사 통과: 경로 단계나 후보를 인용하고, 자동화 객체는 업무 영향 칸에서만 인용하고, 인원은 후보 값 그대로', () => {
  assert.deepEqual(checkRemediation(answer(ROW_OK), facts, true), { problems: [], badLines: [], noTable: false })
  // 재판정 값이 없는 후보는 미산정
  assert.deepEqual(checkRemediation(answer('| 권한 축소 | 문서 [T1-E7] | 미산정 [T1-E7] | 모름 |'), facts, true).problems, [])
})

test('업무 자동화에 걸린 후보나 단계를 조치 대상으로 쓴 줄은 막는다', () => {
  const check = checkRemediation(answer(ROW_OK, ROW_AUTOMATION), facts, true)
  assert.equal(check.badLines.length, 1)
  assert.equal(check.badLines[0], 3)
  assert.match(check.problems[0]!, /business automation/)
  // 업무 영향 칸이라도 자동화에 걸린 조치 후보를 인용하면 그 조치를 권한 셈
  assert.equal(checkRemediation(answer('| 구성원 제외 | 사용자 C [T1-E5] | 미산정 | 호출 제한과 같음 [T1-E3] |'), facts, true).badLines.length, 1)
  assert.equal(checkRemediation(answer('| 실행 신원 교체 | 봇 [T1-E6] | 미산정 | 모름 |'), facts, true).badLines.length, 1)
})

test('경로 밖 대상, 인용 없는 줄, 칸 수가 다른 줄은 막는다', () => {
  assert.match(checkRemediation(answer('| 계정 삭제 | 위협 전체 [T1-E1] | 미산정 | 모름 |'), facts, true).problems[0]!, /no path step/)
  assert.match(checkRemediation(answer('| 계정 삭제 | 사용자 D | 미산정 | 모름 |'), facts, true).problems[0]!, /no citation/)
  assert.match(checkRemediation(answer('| 구성원 제외 | 사용자 C [T1-E2] | 1명 / 3명 [T1-E2] |'), facts, true).problems[0]!, /3 cells/)
})

test('차단 인원은 인용한 후보의 재판정 값과 같아야 하고, 재판정 값이 없으면 숫자를 쓰지 않는다', () => {
  assert.match(checkRemediation(answer('| 구성원 제외 | 사용자 C [T1-E2] | 2명 / 3명 [T1-E2] | 없음 |'), facts, true).problems[0]!, /does not match/)
  // 전체 인원만 쓰고 차단 인원을 빠뜨려도 어긴 것
  assert.match(checkRemediation(answer('| 구성원 제외 | 사용자 C [T1-E2] | 3명 [T1-E2] | 없음 |'), facts, true).problems[0]!, /does not match/)
  assert.match(checkRemediation(answer('| 구성원 제외 | 사용자 C [T1-E5] | 2명 | 없음 |'), facts, true).problems[0]!, /without a rechecked/)
  assert.match(checkRemediation(answer('| 권한 축소 | 문서 [T1-E7] | 3명 [T1-E7] | 모름 |'), facts, true).problems[0]!, /without a rechecked/)
})

test('표 형식: 단추 질문은 정해진 네 칸 표가 있어야 하고, 이어서 묻는 질문은 표가 있을 때만 검사한다', () => {
  assert.match(checkRemediation('사용자 C를 빼세요. [T1-E2]\n\n**결론:** 빼세요.', facts, true).problems[0]!, /one Markdown table/)
  assert.match(checkRemediation('| 조치 | 대상 |\n|---|---|\n| 구성원 제외 | 사용자 C [T1-E2] |', facts, true).problems[0]!, /exactly the columns/)
  assert.deepEqual(checkRemediation('사용자 C를 빼세요. [T1-E2]', facts, false).problems, [])
  assert.equal(checkRemediation(answer(ROW_AUTOMATION), facts, false).badLines.length, 1)
  // 모두 자동화에 걸렸으면 표 없이 선정 근거 줄로 답해도 된다
  const guarded = new Map([['T1-E3', facts.get('T1-E3')!], ['T1-E6', facts.get('T1-E6')!]])
  assert.deepEqual(checkRemediation('**선정 근거:** 모든 조치가 **업무 자동화**에 연결되어 자동화 소유자가 결정해야 합니다. [T1-E3]', guarded, true).problems, [])
  // threat_remediation 을 읽지 않은 질문은 검사하지 않는다
  assert.deepEqual(checkRemediation(answer(ROW_AUTOMATION), new Map(), true), { problems: [], badLines: [], noTable: false })
  assert.equal(checkRemediation('사용자 C를 빼세요. [T1-E2]', facts, true).noTable, true)
})

test('굵은 글씨: 단추 질문 답은 대상, 업무 영향 칸이나 선정 근거 줄에 굵은 핵심 사실이 하나 이상 있어야 한다', () => {
  const plain = (...rows: string[]) => `${HEAD}\n${rows.join('\n')}\n\n**선정 근거:** 사용자 C는 채널 구성원으로 접근합니다.`
  const none = checkRemediation(plain(ROW_OK), facts, true)
  assert.match(none.problems[0]!, /no key fact is bold/)
  assert.deepEqual([none.badLines, none.noTable], [[], false])
  assert.deepEqual(checkRemediation(plain('| 구성원 제외 | **사용자 C** [T1-E2] | 1명 / 3명 [T1-E2] | 없음 |'), facts, true).problems, [])
  assert.deepEqual(checkRemediation(plain('| 구성원 제외 | 사용자 C [T1-E2] | 1명 / 3명 [T1-E2] | **배포 알림** 유지 |'), facts, true).problems, [])
  // 조치, 차단 인원 칸은 화면이 이미 굵게 보여 세지 않는다. 줄 이름과 결론도 세지 않는다
  assert.match(checkRemediation(`**결론입니다.**\n\n${plain('| **구성원 제외** | 사용자 C [T1-E2] | **1명 / 3명** [T1-E2] | 없음 |')}`, facts, true).problems[0]!, /no key fact is bold/)
  // 이어서 묻는 질문은 강제하지 않는다
  assert.deepEqual(checkRemediation(plain(ROW_OK), facts, false).problems, [])
  const guarded = new Map([['T1-E3', facts.get('T1-E3')!]])
  assert.match(checkRemediation('**선정 근거:** 자동화 소유자가 결정해야 합니다. [T1-E3]', guarded, true).problems[0]!, /no key fact is bold/)
})

test('줄 폐기: 어긴 줄만 빼고 선정 근거 줄 끝에 뺀 수를 적는다. 모두 빠지면 표를 통째로 뺀다', () => {
  const text = answer(ROW_OK, ROW_AUTOMATION)
  const dropped = dropRows(text, checkRemediation(text, facts, true).badLines)
  assert.ok(dropped.includes(ROW_OK))
  assert.ok(!dropped.includes('호출 제한'))
  assert.ok(dropped.includes(`${REASON} 규칙 위반으로 제외한 조치 1건.`))
  assert.ok(!dropped.includes('미확인'))
  const all = answer(ROW_AUTOMATION)
  const none = dropRows(all, checkRemediation(all, facts, true).badLines)
  assert.ok(!none.includes('|'))
  assert.ok(none.includes('**선정 근거:** 규칙 위반으로 제외한 조치 1건.'))
  const noReason = dropRows(`${HEAD}\n${ROW_OK}\n${ROW_AUTOMATION}`, [3])
  assert.match(noReason, /\*\*선정 근거:\*\* 규칙 위반으로 제외한 조치 1건\.$/)
  assert.equal(dropRows(text, []), text)
})

test('줄이 모두 빠지면 맨 위 결론도 바꾼다. 빠진 조치를 결론이 말하지 않는다', () => {
  const lead = '**사용자 C를 채널에서 제외하면 3명의 접근을 차단할 수 있습니다.** [T1-E3]'
  const moved = `${lead}\n\n${HEAD}\n${ROW_AUTOMATION}`
  const none = dropRows(moved, checkRemediation(moved, facts, true).badLines)
  assert.equal(none, '**적용 가능한 조치를 확정하지 못했습니다.**\n\n**선정 근거:** 규칙 위반으로 제외한 조치 1건.')
  // 빠진 조치를 설명하는 선정 근거는 뺀 수로 바꾼다. 결론에 밑줄(*...*)이 있어도 바꾼다
  const reasoned = `${lead.replace('채널에서', '*채널*에서')}\n\n${HEAD}\n${ROW_AUTOMATION}\n\n**선정 근거:** 호출 제한이 3명을 차단합니다.`
  const gone = dropRows(reasoned, checkRemediation(reasoned, facts, true).badLines)
  assert.equal(gone, '**적용 가능한 조치를 확정하지 못했습니다.**\n\n**선정 근거:** 규칙 위반으로 제외한 조치 1건.')
  // 한 줄이라도 남으면 결론은 그대로
  const some = `${lead}\n\n${HEAD}\n${ROW_OK}\n${ROW_AUTOMATION}`
  assert.equal(dropRows(some, checkRemediation(some, facts, true).badLines).split('\n')[0], lead)
})

const call: KgCall = { id: 'c1', type: 'function', function: { name: 'threat_remediation', arguments: JSON.stringify({ findingId: 'threat:1' }) } }
const output: KgOutput = { summary: '조치 근거', facts: FACTS, truncated: false }
const request = { question: '이 위협의 조치를 추천해 줘.', history: [], focus: { findingId: 'threat:1' }, rounds: [{ calls: [call], outputs: [output] }], task: 'remediation' }
const env = { AEGI_ASSISTANT_API_KEY: 'test', AEGI_ASSISTANT_MODEL: 'test-model' }
const replies = (answers: string[], seen: string[]) => async (_url: unknown, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body))
  seen.push(body.messages.map((m: { content: unknown }) => typeof m.content === 'string' ? m.content : '').join('\n'))
  return Response.json({ choices: [{ finish_reason: 'stop', message: { content: answers[Math.min(seen.length - 1, answers.length - 1)] } }] })
}

test('remediationFacts 는 threat_remediation 사실만 모은다', () => {
  assert.equal(remediationFacts(request.rounds as never).size, FACTS.length)
  assert.equal(remediationFacts([{ calls: [{ ...call, function: { name: 'findings', arguments: '{}' } }], outputs: [output] }] as never).size, 0)
})

test('AI 조치 질문은 조치 규칙을 붙이고, 어긴 표는 한 번 다시 쓰게 한다', async () => {
  const seen: string[] = []
  const step = await createAssistantChat(request, env, { fetch: replies([answer(ROW_OK, ROW_AUTOMATION), answer(ROW_OK)], seen) as typeof fetch })
  assert.equal(seen.length, 2)
  assert.match(seen[0]!, /AI remediation request for threat threat:1/)
  assert.match(seen[0]!, /Business automations keep running/)
  assert.match(seen[1]!, /broke these AI remediation rules: row 2 \(호출 제한\)/)
  assert.ok(step.answer!.startsWith('**사용자 C를 채널에서 빼면 됩니다.**'))
  assert.ok(!step.answer!.includes('호출 제한'))
  assert.ok(!step.answer!.includes('규칙 위반으로 제외한'))
})

test('굵은 글씨가 없는 답은 한 번 다시 쓰게 하고, 다시 써도 없으면 그 답을 그대로 둔다', async () => {
  const plain = answer(ROW_OK).replace(REASON, '**선정 근거:** 사용자 C는 채널 구성원으로 접근합니다.')
  const seen: string[] = []
  const bold = await createAssistantChat(request, env, { fetch: replies([plain, answer(ROW_OK)], seen) as typeof fetch })
  assert.equal(seen.length, 2)
  assert.match(seen[1]!, /no key fact is bold/)
  assert.ok(bold.answer!.includes('**채널 구성원**'))
  // 다시 쓴 답이 어긴 줄은 고치고 굵은 글씨만 빠뜨리면 다시 쓴 답을 쓴다. 앞 답으로 돌아가 줄을 버리지 않는다
  const fixed = await createAssistantChat(request, env, { fetch: replies([answer(ROW_OK, ROW_AUTOMATION).replace(REASON, '**선정 근거:** 이유'), plain], []) as typeof fetch })
  assert.ok(fixed.answer!.includes(ROW_OK))
  assert.ok(!fixed.answer!.includes('규칙 위반으로 제외한'))
})

test('다시 써도 어긴 줄은 그 줄만 빼고, 다시 쓴 답이 표를 잃으면 앞 답에서 뺀다', async () => {
  const again = await createAssistantChat(request, env, { fetch: replies([answer(ROW_OK, ROW_AUTOMATION)], []) as typeof fetch })
  assert.ok(again.answer!.includes(ROW_OK))
  assert.ok(!again.answer!.includes('호출 제한'))
  assert.match(again.answer!, /규칙 위반으로 제외한 조치 1건\./)
  const lost = await createAssistantChat(request, env, { fetch: replies([answer(ROW_OK, ROW_AUTOMATION), '사용자 C를 빼세요. [T1-E2]\n\n**결론:** 빼세요.'], []) as typeof fetch })
  assert.ok(lost.answer!.includes(ROW_OK))
  assert.match(lost.answer!, /규칙 위반으로 제외한 조치 1건\./)
})
