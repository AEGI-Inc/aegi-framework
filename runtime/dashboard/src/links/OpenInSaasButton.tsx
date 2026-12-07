import { ExternalLink } from 'lucide-react'
import { openInSaasLabel, type SaasOpenLink } from './openInSaas'

/** 객체를 그 SaaS 화면에서 여는 단추. 새 탭으로 열고, 여는 쪽 창을 넘기지 않는다 */
export default function OpenInSaasButton({ link }: { link: SaasOpenLink }) {
  return (
    <a className="open-in-saas" href={link.url} target="_blank" rel="noopener noreferrer" title={link.url}>
      {openInSaasLabel(link)}
      <ExternalLink size={13} aria-hidden="true" />
    </a>
  )
}
