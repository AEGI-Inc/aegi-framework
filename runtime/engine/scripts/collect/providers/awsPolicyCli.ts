import { awsPolicyFor, awsTrustPolicyFor, defaultAwsServices, allAwsServices } from './awsScope'

function parseArgs(argv: string[]): { services?: string[]; trust?: string; externalId?: string } {
  let services: string[] | undefined
  let trust: string | undefined
  let externalId: string | undefined
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--services' && i + 1 < argv.length) {
      services = argv[++i].split(',').map(s => s.trim()).filter(Boolean)
    } else if (a.startsWith('--services=')) {
      services = a.slice('--services='.length).split(',').map(s => s.trim()).filter(Boolean)
    } else if (a === '--trust' && i + 1 < argv.length) {
      trust = argv[++i]
    } else if (a.startsWith('--trust=')) {
      trust = a.slice('--trust='.length)
    } else if (a === '--external-id' && i + 1 < argv.length) {
      externalId = argv[++i]
    } else if (a.startsWith('--external-id=')) {
      externalId = a.slice('--external-id='.length)
    }
  }
  return { services, trust, externalId }
}

const { services, trust, externalId } = parseArgs(process.argv.slice(2))
const known = new Set(allAwsServices() as string[])
const expanded = services?.includes('all') ? allAwsServices() : services
const unknown = (expanded ?? []).filter(s => !known.has(s))
if (unknown.length > 0) {
  console.error(`unknown AWS service bundle: ${unknown.join(', ')} (use: ${[...known].join(', ')}, all)`)
  process.exit(1)
}
const selected = expanded ?? defaultAwsServices()
const permissionPolicy = awsPolicyFor(selected)

if (trust) {
  console.log(JSON.stringify({
    permissionPolicy,
    trustPolicy: awsTrustPolicyFor(trust, externalId),
  }, null, 2))
} else {
  console.log(JSON.stringify(permissionPolicy, null, 2))
}
