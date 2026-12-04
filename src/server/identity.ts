import { createHash, randomBytes } from 'node:crypto'
import { createRemoteJWKSet, jwtVerify } from 'jose'

export interface Operator {
  subject: string
  quickUserArn: string
}

interface LoginRequest {
  state: string
  nonce: string
  verifier: string
  expiresAt: number
}

interface OperatorSession {
  operator: Operator
  expiresAt: number
}

// The demo runs in one persistent Node process. Cookies carry opaque handles.
const pending = new Map<string, LoginRequest>()
const sessions = new Map<string, OperatorSession>()
const jwks = new Map<string, ReturnType<typeof createRemoteJWKSet>>()
const loginCookie = 'scramble_login'
const sessionCookie = 'scramble_session'
const loginSeconds = 300
const sessionSeconds = 3600
const callbackPath = '/api/auth/callback'

function readConfig() {
  const {
    SCRAMBLE_APP_ORIGIN: origin,
    SCRAMBLE_COGNITO_ISSUER: issuer,
    SCRAMBLE_COGNITO_LOGIN_ORIGIN: loginOrigin,
    SCRAMBLE_COGNITO_CLIENT_ID: clientId,
    SCRAMBLE_OPERATOR_SUBJECT: allowedSubject,
    SCRAMBLE_QUICK_USER_ARN: quickUserArn,
  } = process.env
  if (!origin || !issuer || !loginOrigin || !clientId || !allowedSubject || !quickUserArn) return
  try {
    const url = new URL(origin)
    const validOrigin = url.origin === origin
      && (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost'))
    if (!validOrigin
      || !/^https:\/\/cognito-idp\.us-east-1\.amazonaws\.com\/us-east-1_[A-Za-z0-9]+$/.test(issuer)
      || !/^https:\/\/[a-z0-9-]+\.auth\.us-east-1\.amazoncognito\.com$/.test(loginOrigin)
      || !/^[a-z0-9]+$/.test(clientId)
      || !/^arn:aws:quicksight:us-east-1:\d{12}:user\/[^\s]+$/.test(quickUserArn)) return
  } catch {
    return
  }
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

function expireOld<T extends { expiresAt: number }>(entries: Map<string, T>, now: number) {
  for (const [id, entry] of entries) {
    if (entry.expiresAt <= now) entries.delete(id)
  }
}

function unavailable() {
  return Response.json({ error: 'Cognito sign-in is unavailable.' }, { status: 503, headers: headers() })
}

export function getOperator(request: Request): Operator | undefined {
  const config = readConfig()
  const id = readCookie(request, sessionCookie)
  if (!config || !id || new URL(request.url).origin !== config.origin) return
  const session = sessions.get(id)
  if (!session) return
  if (session.expiresAt <= Date.now()) {
    sessions.delete(id)
    return
  }
  return session.operator
}

export function beginSignIn(request: Request) {
  const config = readConfig()
  if (!config || new URL(request.url).origin !== config.origin) return unavailable()

  const now = Date.now()
  expireOld(pending, now)
  expireOld(sessions, now)
  const previous = readCookie(request, loginCookie)
  if (previous) pending.delete(previous)
  const id = token()
  const login = { state: token(), nonce: token(), verifier: token(), expiresAt: now + loginSeconds * 1000 }
  pending.set(id, login)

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
  const config = readConfig()
  const url = new URL(request.url)
  if (!config || url.origin !== config.origin) return unavailable()

  const id = readCookie(request, loginCookie)
  const login = id && pending.get(id)
  if (id) pending.delete(id)

  const clearAttempt = cookie(config.origin, loginCookie, '', 0)
  const failed = () => redirect('/?auth=failed', clearAttempt)
  const code = url.searchParams.get('code')
  if (!login || login.expiresAt <= Date.now() || !code
    || url.searchParams.has('error') || url.searchParams.get('state') !== login.state) return failed()

  try {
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

    const previous = readCookie(request, sessionCookie)
    if (previous) sessions.delete(previous)
    const sessionId = token()
    const expiresAt = Math.min((payload.exp ?? 0) * 1000, Date.now() + sessionSeconds * 1000)
    const seconds = Math.floor((expiresAt - Date.now()) / 1000)
    if (seconds <= 0) return failed()
    sessions.set(sessionId, { operator: { subject: payload.sub, quickUserArn: config.quickUserArn }, expiresAt })
    return redirect('/', clearAttempt, cookie(config.origin, sessionCookie, sessionId, seconds))
  } catch {
    return failed()
  }
}

export function readSession(request: Request) {
  return Response.json({
    authenticated: Boolean(getOperator(request)),
    configured: Boolean(readConfig()),
  }, { headers: headers() })
}

export function endSession(request: Request) {
  const config = readConfig()
  if (!config || new URL(request.url).origin !== config.origin
    || request.headers.get('origin') !== config.origin) {
    return Response.json({ error: 'Sign-out requires the configured app origin.' }, {
      status: 403, headers: headers(),
    })
  }

  const id = readCookie(request, sessionCookie)
  if (id) sessions.delete(id)
  const responseHeaders = headers()
  responseHeaders.append('Set-Cookie', cookie(config.origin, sessionCookie, '', 0))
  const logout = new URL('/logout', config.loginOrigin)
  logout.search = new URLSearchParams({ client_id: config.clientId, logout_uri: config.origin + '/' }).toString()
  return Response.json({ authenticated: false, signOutUrl: logout.href }, { headers: responseHeaders })
}
