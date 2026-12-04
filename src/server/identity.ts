import { createHash, randomBytes } from 'node:crypto'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { deleteAuthRecord, epochSeconds, readAuthRecord, writeAuthRecord } from './identity-store.ts'

export interface Operator {
  subject: string
  quickUserArn: string
}

const jwks = new Map<string, ReturnType<typeof createRemoteJWKSet>>()
const loginCookie = 'scramble_login'
const sessionCookie = 'scramble_session'
const loginSeconds = 300
const sessionSeconds = 3600
const callbackPath = '/api/auth/callback'

export function matchedWorkspaceOrigin(request: Request, fallbackOrigin?: string) {
  const { origin, protocol, hostname } = new URL(request.url)
  const primary = process.env.SCRAMBLE_APP_ORIGIN ?? fallbackOrigin
  if (origin !== primary && origin !== process.env.SCRAMBLE_PROXY_ORIGIN) return
  if (protocol === 'https:' || (protocol === 'http:' && hostname === 'localhost')) return origin
}

function readConfig(request: Request) {
  const origin = matchedWorkspaceOrigin(request)
  const {
    SCRAMBLE_COGNITO_ISSUER: issuer,
    SCRAMBLE_COGNITO_LOGIN_ORIGIN: loginOrigin,
    SCRAMBLE_COGNITO_CLIENT_ID: clientId,
    SCRAMBLE_OPERATOR_SUBJECT: allowedSubject,
    SCRAMBLE_QUICK_USER_ARN: quickUserArn,
  } = process.env
  if (!origin || !issuer || !loginOrigin || !clientId || !allowedSubject || !quickUserArn
    || !/^https:\/\/cognito-idp\.us-east-1\.amazonaws\.com\/us-east-1_[A-Za-z0-9]+$/.test(issuer)
    || !/^https:\/\/[a-z0-9-]+\.auth\.us-east-1\.amazoncognito\.com$/.test(loginOrigin)
    || !/^[a-z0-9]+$/.test(clientId)
    || !/^arn:aws:quicksight:us-east-1:\d{12}:user\/[^\s]+$/.test(quickUserArn)) return
  return { origin, issuer, loginOrigin, clientId, allowedSubject, quickUserArn }
}

function readCookie(request: Request, name: string) {
  const value = request.headers.get('cookie')?.split(';')
    .map(entry => entry.trim()).find(entry => entry.startsWith(name + '='))?.slice(name.length + 1)
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined
}

function cookie(origin: string, name: string, value: string, seconds: number) {
  const secure = origin.startsWith('https:') ? '; Secure' : ''
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure}`
}

function headers() {
  return new Headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
}

function redirect(to: string, ...cookies: string[]) {
  const responseHeaders = headers()
  responseHeaders.set('Location', to)
  for (const value of cookies) responseHeaders.append('Set-Cookie', value)
  return new Response(null, { status: 303, headers: responseHeaders })
}

function token() {
  return randomBytes(32).toString('base64url')
}

function recordKey(kind: 'oauth' | 'operator', origin: string, handle: string) {
  const hash = createHash('sha256').update(origin + '\0' + handle).digest('hex')
  return kind + '#' + hash
}

function unavailable() {
  return Response.json({ error: 'Cognito sign-in is unavailable.' }, { status: 503, headers: headers() })
}

export async function getOperator(request: Request): Promise<Operator | undefined> {
  const config = readConfig(request)
  const id = readCookie(request, sessionCookie)
  if (!config || !id) return
  const session = await readAuthRecord(recordKey('operator', config.origin, id))
  if (session?.kind === 'operator' && session.subject === config.allowedSubject) {
    return { subject: session.subject, quickUserArn: config.quickUserArn }
  }
}

export async function beginSignIn(request: Request) {
  const config = readConfig(request)
  if (!config) return unavailable()

  const previous = readCookie(request, loginCookie)
  const id = token()
  const login = { state: token(), nonce: token(), verifier: token(), expiresAt: epochSeconds() + loginSeconds }
  try {
    if (previous) await deleteAuthRecord(recordKey('oauth', config.origin, previous))
    await writeAuthRecord(recordKey('oauth', config.origin, id), { kind: 'oauth', ...login })
  } catch {
    return unavailable()
  }

  const url = new URL('/oauth2/authorize', config.loginOrigin)
  url.search = new URLSearchParams({
    client_id: config.clientId,
    response_type: 'code',
    redirect_uri: config.origin + callbackPath,
    scope: 'openid',
    state: login.state,
    nonce: login.nonce,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(login.verifier).digest('base64url'),
  }).toString()
  return redirect(url.href, cookie(config.origin, loginCookie, id, loginSeconds))
}

export async function finishSignIn(request: Request) {
  const config = readConfig(request)
  const url = new URL(request.url)
  if (!config) return unavailable()

  const id = readCookie(request, loginCookie)
  const clearAttempt = cookie(config.origin, loginCookie, '', 0)
  const failed = () => redirect('/?auth=failed', clearAttempt)
  const code = url.searchParams.get('code')
  if (!id) return failed()

  try {
    const login = await readAuthRecord(recordKey('oauth', config.origin, id), true)
    if (login?.kind !== 'oauth' || !code || url.searchParams.has('error')
      || url.searchParams.get('state') !== login.state) return failed()

    const response = await fetch(new URL('/oauth2/token', config.loginOrigin), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: config.clientId,
        redirect_uri: config.origin + callbackPath,
        code,
        code_verifier: login.verifier,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) return failed()
    const tokens: { id_token?: unknown } = await response.json()
    if (typeof tokens.id_token !== 'string') return failed()

    let keys = jwks.get(config.issuer)
    if (!keys) {
      keys = createRemoteJWKSet(new URL(config.issuer + '/.well-known/jwks.json'))
      jwks.set(config.issuer, keys)
    }
    const { payload } = await jwtVerify(tokens.id_token, keys, {
      issuer: config.issuer,
      audience: config.clientId,
      algorithms: ['RS256'],
      requiredClaims: ['sub', 'iat', 'exp'],
    })
    if (payload.token_use !== 'id' || payload.nonce !== login.nonce || payload.sub !== config.allowedSubject) {
      return failed()
    }

    const now = epochSeconds()
    const expiresAt = Math.min(payload.exp ?? 0, now + sessionSeconds)
    const seconds = expiresAt - now
    if (seconds <= 0) return failed()
    const previous = readCookie(request, sessionCookie)
    if (previous) await deleteAuthRecord(recordKey('operator', config.origin, previous))
    const sessionId = token()
    await writeAuthRecord(recordKey('operator', config.origin, sessionId), {
      kind: 'operator', subject: config.allowedSubject, expiresAt,
    })
    return redirect('/', clearAttempt, cookie(config.origin, sessionCookie, sessionId, seconds))
  } catch {
    return failed()
  }
}

export async function readSession(request: Request) {
  try {
    return Response.json({
      authenticated: Boolean(await getOperator(request)),
      configured: Boolean(readConfig(request)),
    }, { headers: headers() })
  } catch {
    return unavailable()
  }
}

export async function endSession(request: Request) {
  const config = readConfig(request)
  if (!config || request.headers.get('origin') !== config.origin) {
    return Response.json({ error: 'Sign-out requires the configured app origin.' }, {
      status: 403, headers: headers(),
    })
  }

  const id = readCookie(request, sessionCookie)
  try {
    if (id) await deleteAuthRecord(recordKey('operator', config.origin, id))
  } catch {
    return unavailable()
  }
  const responseHeaders = headers()
  responseHeaders.append('Set-Cookie', cookie(config.origin, sessionCookie, '', 0))
  const logout = new URL('/logout', config.loginOrigin)
  logout.search = new URLSearchParams({ client_id: config.clientId, logout_uri: config.origin + '/' }).toString()
  return Response.json({ authenticated: false, signOutUrl: logout.href }, { headers: responseHeaders })
}
