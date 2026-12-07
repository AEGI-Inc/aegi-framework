import { useEffect, useMemo, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { MAX_RISK_ACTOR, MAX_RISK_REASON, RISK_LEVELS, type RiskLevel, type ThreatRisk, type ThreatRiskChange } from '../model/threatRisk'
import { MAX_SENSITIVITY_ACTOR, SENSITIVITY_KINDS, SENSITIVITY_LABEL, normalizeFlags, type ObjectSensitivity, type ObjectSensitivityChange, type SensitivityFlags, type SensitivityKind } from '../model/objectSensitivity'
import { loadActor, saveActor } from '../exceptions/store'
import { formatKst, utcTitle } from '../utils/time'
import ProviderLogo from '../ProviderLogo'
import { providerLogoId, providerName } from '../findings/providers'
import type { FixtureObject, Provider } from '../model/object'
import { openInSaasLabel, openInSaasLink } from '../links/openInSaas'
import RiskBadge from './RiskBadge'
import type { SensitivityTarget } from './sensitivityTargets'

/**
 * 위협 상세의 위험도 칸과 경로 객체 칸(2026-12-04 시안 B). 처리 칸 위에 나란히 두고 칸마다 저장한다.
 * 경로 객체가 없는 위협도 경로 객체 칸을 두고 「표시할 객체 없음」을 보인다(2026-12-07).
 * 경로 객체 이름은 그 SaaS 화면 링크가 있으면 링크로 보인다(objects 로 openInSaasLink 를 찾는다).
 */
export default function RiskPanels({ fingerprint, findingId, title, risk, onSaveRisk, targets, objects, sensitivity, onSaveSensitivity }: {
  fingerprint: string
  findingId: string
  title: string
  risk?: ThreatRisk
  onSaveRisk: (change: ThreatRiskChange) => Promise<boolean>
  targets: SensitivityTarget[]
  objects?: Map<string, FixtureObject>
  sensitivity: Map<string, ObjectSensitivity>
  onSaveSensitivity: (change: ObjectSensitivityChange) => Promise<boolean>
}) {
  return (
    <div className="rk-panels">
      <RiskEditor fingerprint={fingerprint} findingId={findingId} title={title} record={risk} onSave={onSaveRisk} />
      {targets.length > 0 ? (
        <SensitivityEditor targets={targets} objects={objects} records={sensitivity} onSave={onSaveSensitivity} />
      ) : (
        <section className="rk-card" aria-label="경로 객체">
          <h3>경로 객체</h3>
          <p className="rk-empty">표시할 객체 없음</p>
        </section>
      )}
    </div>
  )
}

function RiskEditor({ fingerprint, findingId, title, record, onSave }: {
  fingerprint: string
  findingId: string
  title: string
  record?: ThreatRisk
  onSave: (change: ThreatRiskChange) => Promise<boolean>
}) {
  const current: RiskLevel = record?.level ?? 'unset'
  const [level, setLevel] = useState<RiskLevel>(current)
  const [reason, setReason] = useState(record?.reason ?? '')
  const [actor, setActor] = useState(loadActor)
  const [busy, setBusy] = useState(false)
  const [showHistory, setShowHistory] = useState(false)

  // 다른 사람이 바꾼 기록을 받으면 칸을 그 값으로 맞춘다
  useEffect(() => {
    setLevel(record?.level ?? 'unset')
    setReason(record?.reason ?? '')
  }, [record?.updatedAt, record?.level, record?.reason])

  const changed = level !== current || reason.trim() !== (record?.reason ?? '')
  const needsReason = level !== 'unset'
  const ready = changed && actor.trim().length > 0 && (!needsReason || reason.trim().length > 0) && !busy

  const submit = async () => {
    if (!ready) return
    setBusy(true)
    saveActor(actor.trim())
    await onSave({ fingerprint, findingId, title, level, reason: reason.trim() || undefined, actor: actor.trim(), expectedUpdatedAt: record?.updatedAt })
    setBusy(false)
  }

  return (
    <section className="rk-card" aria-label="위험도">
      <h3>위험도</h3>
      <div className="rk-levels" role="radiogroup" aria-label="위험도">
        {RISK_LEVELS.map(value => (
          <label key={value} className={`rk-level ${level === value ? 'on' : ''}`}>
            <input type="radio" name={`rk-level-${fingerprint}`} value={value} checked={level === value} onChange={() => setLevel(value)} />
            <RiskBadge level={value} />
          </label>
        ))}
      </div>
      <label className="hd-field rk-reason">
        <span>이유{needsReason && <b aria-hidden="true">필수</b>}</span>
        <textarea id="rk-reason" rows={2} value={reason} maxLength={MAX_RISK_REASON} onChange={e => setReason(e.target.value)} aria-required={needsReason} />
      </label>
      <div className="rk-foot">
        <span className="rk-meta">
          {record && (
            <span title={utcTitle(record.updatedAt)}>{record.updatedBy ?? '처리자 없음'}, {formatKst(record.updatedAt)}</span>
          )}
          {record && record.history.length > 1 && (
            <button type="button" className="hd-history-toggle" aria-expanded={showHistory} onClick={() => setShowHistory(v => !v)}>
              이력 {record.history.length}건
            </button>
          )}
        </span>
        <label className="hd-field">
          <span>처리자<b aria-hidden="true">필수</b></span>
          <input id="rk-actor" value={actor} maxLength={MAX_RISK_ACTOR} onChange={e => setActor(e.target.value)} placeholder="이름" required aria-required="true" />
        </label>
        <button type="button" className="hd-save" disabled={!ready} onClick={submit}>{busy ? '저장 중' : '저장'}</button>
      </div>
      {showHistory && record && (
        <ol className="hd-history">
          {[...record.history].reverse().map((h, index) => (
            <li key={`${h.at}-${index}`}>
              <RiskBadge level={h.level} />
              <span title={utcTitle(h.at)}>{formatKst(h.at)}</span>
              <span>{h.actor ?? '처리자 없음'}</span>
              {h.reason && <span className="hd-history-note">{h.reason}</span>}
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

const NONE: SensitivityFlags = { personal: false, sensitive: false, uniqueId: false }
const flagsOf = (record?: ObjectSensitivity): SensitivityFlags =>
  record ? { personal: record.personal, sensitive: record.sensitive, uniqueId: record.uniqueId } : NONE
const sameFlags = (a: SensitivityFlags, b: SensitivityFlags) => SENSITIVITY_KINDS.every(kind => a[kind] === b[kind])

function SensitivityEditor({ targets, objects, records, onSave }: {
  targets: SensitivityTarget[]
  objects?: Map<string, FixtureObject>
  records: Map<string, ObjectSensitivity>
  onSave: (change: ObjectSensitivityChange) => Promise<boolean>
}) {
  // 메일함(mail:)처럼 그래프에 없는 키는 링크가 없다
  const links = useMemo(() => new Map(targets.map(t => {
    const obj = objects?.get(t.key)
    return [t.key, obj && objects ? openInSaasLink(obj, objects) : null] as const
  })), [targets, objects])
  const saved = useMemo(() => new Map(targets.map(t => [t.key, flagsOf(records.get(t.key))])), [targets, records])
  const [draft, setDraft] = useState<Map<string, SensitivityFlags>>(saved)
  const [actor, setActor] = useState(loadActor)
  const [busy, setBusy] = useState(false)

  // 저장된 값이 바뀌면(다른 사람이 바꾸거나 저장 뒤) 칸을 그 값으로 맞춘다
  const savedSignature = targets.map(t => `${t.key}:${records.get(t.key)?.updatedAt ?? ''}`).join('|')
  useEffect(() => setDraft(saved), [savedSignature]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (key: string, kind: SensitivityKind) => setDraft(prev => {
    const cur = prev.get(key) ?? NONE
    const on = !cur[kind]
    // 민감정보나 고유식별정보를 켜면 개인정보도 켜진다. 개인정보를 끄면 셋 다 꺼진다
    const next = kind === 'personal' && !on ? NONE : normalizeFlags({ ...cur, [kind]: on })
    return new Map(prev).set(key, next)
  })

  const changedTargets = targets.filter(t => !sameFlags(draft.get(t.key) ?? NONE, saved.get(t.key) ?? NONE))
  const ready = changedTargets.length > 0 && actor.trim().length > 0 && !busy

  const submit = async () => {
    if (!ready) return
    setBusy(true)
    saveActor(actor.trim())
    for (const t of changedTargets) {
      const ok = await onSave({ objectKey: t.key, name: t.name, provider: t.provider, ...(draft.get(t.key) ?? NONE), actor: actor.trim(), expectedUpdatedAt: records.get(t.key)?.updatedAt })
      if (!ok) break
    }
    setBusy(false)
  }

  const last = targets.map(t => records.get(t.key)).filter((r): r is ObjectSensitivity => !!r).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
  return (
    <section className="rk-card" aria-label="경로 객체">
      <h3>경로 객체</h3>
      <table className="rk-table">
        <thead>
          <tr>
            <th scope="col">객체</th>
            <th scope="col">위치</th>
            {SENSITIVITY_KINDS.map(kind => <th key={kind} scope="col" className="rk-check-col">{SENSITIVITY_LABEL[kind]}</th>)}
          </tr>
        </thead>
        <tbody>
          {targets.map(t => (
            <tr key={t.key} data-object-key={t.key}>
              <td>
                <span className="rk-obj">
                  {t.provider && (
                    <i className="rk-obj-logo" title={providerName(t.provider as Provider)}>
                      <ProviderLogo provider={providerLogoId(t.provider as Provider)} />
                    </i>
                  )}
                  {(() => {
                    const link = links.get(t.key)
                    if (!link) return <span>{t.name}</span>
                    const label = openInSaasLabel(link)
                    return (
                      <a className="rk-obj-link" href={link.url} target="_blank" rel="noopener noreferrer" title={label} aria-label={`${t.name}, ${label}`}>
                        {t.name}
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    )
                  })()}
                </span>
              </td>
              <td>{t.role}</td>
              {SENSITIVITY_KINDS.map(kind => (
                <td key={kind} className="rk-check-col">
                  <input type="checkbox" aria-label={`${t.name} ${SENSITIVITY_LABEL[kind]}`} checked={(draft.get(t.key) ?? NONE)[kind]} onChange={() => toggle(t.key, kind)} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="rk-foot">
        <span className="rk-meta">
          {last && <span title={utcTitle(last.updatedAt)}>{last.updatedBy ?? '처리자 없음'}, {formatKst(last.updatedAt)}</span>}
        </span>
        <label className="hd-field">
          <span>처리자<b aria-hidden="true">필수</b></span>
          <input id="sn-actor" value={actor} maxLength={MAX_SENSITIVITY_ACTOR} onChange={e => setActor(e.target.value)} placeholder="이름" required aria-required="true" />
        </label>
        <button type="button" className="hd-save" disabled={!ready} onClick={submit}>{busy ? '저장 중' : '저장'}</button>
      </div>
    </section>
  )
}
