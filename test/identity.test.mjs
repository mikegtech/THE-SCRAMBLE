import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { SignJWT, exportJWK, generateKeyPair } from 'jose'
import { beginSignIn, endSession, finishSignIn, getOperator, readSession } from '../src/server/identity.ts'

test('Cognito PKCE binds the signed subject and nonce to a server-owned Quick mapping', async (t) => {
  const origin = 'http://localhost:4340'
  const issuer = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_demo'
  const loginOrigin = 'https://scramble-fixture.auth.us-east-1.amazoncognito.com'
  const clientId = 'scramblefixture'
  const subject = 'demo-operator'
  const quickUserArn = 'arn:aws:quicksight:us-east-1:000000000000:user/default/demo'
  const config = {
    SCRAMBLE_APP_ORIGIN: origin,
    SCRAMBLE_COGNITO_ISSUER: issuer,
    SCRAMBLE_COGNITO_LOGIN_ORIGIN: loginOrigin,
    SCRAMBLE_COGNITO_CLIENT_ID: clientId,
    SCRAMBLE_OPERATOR_SUBJECT: subject,
    SCRAMBLE_QUICK_USER_ARN: quickUserArn,
  }
  const before = Object.fromEntries(Object.keys(config).map(key => [key, process.env[key]]))
  Object.assign(process.env, config)
  t.after(() => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  const keys = await generateKeyPair('RS256', { extractable: true })
  const jwk = await exportJWK(keys.publicKey)
  let issued
  let changes = {}
  let exchanged = 0
  t.mock.method(globalThis, 'fetch', async (resource, options) => {
    const url = new URL(resource)
    if (url.href === issuer + '/.well-known/jwks.json') {
      return Response.json({ keys: [{ ...jwk, kid: 'fixture', alg: 'RS256' }] })
    }
    assert.equal(url.href, loginOrigin + '/oauth2/token')
    assert.equal(options.redirect, 'error')
    assert.equal(options.body.get('code'), 'fixture-code')
    assert.equal(options.body.get('redirect_uri'), origin + '/api/auth/callback')
    const verifier = options.body.get('code_verifier')
    assert.equal(createHash('sha256').update(verifier).digest('base64url'), issued.searchParams.get('code_challenge'))
    exchanged += 1
    const idToken = await new SignJWT({
      token_use: changes.tokenUse ?? 'id',
      nonce: changes.nonce ?? issued.searchParams.get('nonce'),
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'fixture' })
      .setIssuer(changes.issuer ?? issuer)
      .setAudience(changes.clientId ?? clientId)
      .setSubject(changes.subject ?? subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(keys.privateKey)
    return Response.json({ id_token: idToken })
  })

  async function authorize(stateOverride) {
    const start = beginSignIn(new Request(origin + '/api/auth/login'))
    assert.equal(start.status, 303)
    issued = new URL(start.headers.get('location'))
    assert.equal(issued.searchParams.get('code_challenge_method'), 'S256')
    const transaction = start.headers.get('set-cookie').split(';')[0]
    const callback = new URL('/api/auth/callback', origin)
    callback.searchParams.set('code', 'fixture-code')
    callback.searchParams.set('state', stateOverride ?? issued.searchParams.get('state'))
    const request = new Request(callback, { headers: { cookie: transaction } })
    return { response: await finishSignIn(request), request }
  }

  assert.equal((await authorize('wrong-state')).response.headers.get('location'), '/?auth=failed')
  assert.equal(exchanged, 0)
  for (const invalid of [
    { clientId: 'different-client' }, { issuer: loginOrigin }, { nonce: 'wrong-nonce' },
    { subject: 'other-user' }, { tokenUse: 'access' },
  ]) {
    changes = invalid
    const { response } = await authorize()
    assert.equal(response.headers.get('location'), '/?auth=failed')
    assert.ok(response.headers.getSetCookie().every(value => !value.startsWith('scramble_session=')))
  }

  changes = {}
  const { response, request } = await authorize()
  assert.equal(response.headers.get('location'), '/')
  assert.equal((await finishSignIn(request)).headers.get('location'), '/?auth=failed')
  const header = response.headers.getSetCookie().find(value => value.startsWith('scramble_session='))
  assert.match(header, /HttpOnly; SameSite=Lax/)
  const cookie = header.split(';')[0]
  const sessionRequest = new Request(origin + '/api/auth/session', { headers: { cookie } })
  assert.deepEqual(getOperator(sessionRequest), { subject, quickUserArn })
  assert.deepEqual(await readSession(sessionRequest).json(), { authenticated: true, configured: true })
  const crossOrigin = endSession(new Request(origin + '/api/auth/logout', {
    method: 'POST', headers: { cookie, origin: 'https://example.invalid' },
  }))
  assert.equal(crossOrigin.status, 403)
  assert.ok(getOperator(sessionRequest))
  const signedOut = endSession(new Request(origin + '/api/auth/logout', {
    method: 'POST', headers: { cookie, origin },
  }))
  assert.equal(signedOut.status, 200)
  assert.equal(getOperator(sessionRequest), undefined)
})
