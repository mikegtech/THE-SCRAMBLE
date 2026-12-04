import { GenerateEmbedUrlForRegisteredUserCommand, QuickSightClient } from '@aws-sdk/client-quicksight'
import { getOperator } from './identity'

const headers = { 'Cache-Control': 'private, no-store' }

export function workspaceOrigin() {
  const configured = process.env.SCRAMBLE_APP_ORIGIN ?? 'http://localhost:4340'
  const parsed = new URL(configured)
  if (parsed.origin !== configured || (parsed.protocol !== 'https:' &&
    !(parsed.protocol === 'http:' && parsed.hostname === 'localhost'))) {
    throw new Error('Invalid workspace origin')
  }
  return parsed.origin
}

export function nativeQuickUrl() {
  const region = process.env.AWS_REGION ?? 'us-east-1'
  const agent = process.env.SCRAMBLE_QUICK_AGENT_ID
  if (!agent) return 'https://quicksight.aws.amazon.com/'
  const url = new URL('/sn/start/agents', `https://${region}.quicksight.aws.amazon.com`)
  url.searchParams.set('view', agent)
  return url.toString()
}

export async function openQuick(request: Request) {
  const origin = workspaceOrigin()
  if (request.headers.get('origin') !== origin) return Response.json({ error: 'Origin rejected.' }, { status: 403, headers })
  const operator = getOperator(request)
  if (!operator) return Response.json({ error: 'Sign in to open Quick Chat.' }, { status: 401, headers })

  const agentId = process.env.SCRAMBLE_QUICK_AGENT_ID
  const region = process.env.AWS_REGION ?? 'us-east-1'
  const arn = operator.quickUserArn
  const match = /^arn:aws:quicksight:([a-z0-9-]+):(\d{12}):user\/.+$/.exec(arn)
  if (!agentId || match?.[1] !== region) {
    return Response.json({ error: 'Quick Chat isn’t configured for this operator.' }, { status: 503, headers })
  }

  const quick = new QuickSightClient({ region, maxAttempts: 1 })
  try {
    const result = await quick.send(new GenerateEmbedUrlForRegisteredUserCommand({
      AwsAccountId: match[2],
      UserArn: arn,
      ExperienceConfiguration: { QuickChat: {} },
      AllowedDomains: [origin],
      SessionLifetimeInMinutes: 30,
    }), { abortSignal: request.signal })
    if (result.EmbedUrl && getOperator(request)?.subject === operator.subject) {
      return Response.json({ url: result.EmbedUrl, agentId }, { headers })
    }
  } catch (error) {
    console.warn('Quick embed request failed', error instanceof Error ? error.name : 'UnknownError')
  } finally {
    quick.destroy()
  }
  return Response.json({ error: 'Quick Chat couldn’t open. Use native Quick to continue.' }, { status: 503, headers })
}
