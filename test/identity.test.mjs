import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { DeleteItemCommand, DynamoDBClient, GetItemCommand, PutItemCommand } from '@aws-sdk/client-dynamodb'
import { SignJWT, exportJWK, generateKeyPair } from 'jose'
import { beginSignIn, endSession, finishSignIn, getOperator, readSession } from '../src/server/identity.ts'

test('loopback Cognito PKCE binds a signed subject and nonce to a server-owned Quick mapping', async t => {
  await checkIdentity(t, false)
})

test('hosted Cognito consumes a shared DynamoDB transaction once and scopes the session to its origin', async t => {
  await checkIdentity(t, true)
})

async function checkIdentity(t, hosted) {
  const primary = hosted ? 'https://lambda.example.test' : 'http://localhost:4340'
  const origin = hosted ? 'https://proxy.example.test' : primary
  const issuer = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_' + (hosted ? 'hostedFixture' : 'localFixture')
  const loginOrigin = 'https://scramble-fixture.auth.us-east-1.amazoncognito.com'
  const clientId = 'scramblefixture'
  const subject = 'demo-operator'
  const quickUserArn = 'arn:aws:quicksight:us-east-1:000000000000:user/default/demo'
  const table = 'workshop-fixture'
  const config = {
    SCRAMBLE_APP_ORIGIN: primary,
    SCRAMBLE_PROXY_ORIGIN: hosted ? origin : undefined,
    SCRAMBLE_SESSION_TABLE: hosted ? table : undefined,
    SCRAMBLE_COGNITO_ISSUER: issuer,
    SCRAMBLE_COGNITO_LOGIN_ORIGIN: loginOrigin,
    SCRAMBLE_COGNITO_CLIENT_ID: clientId,
    SCRAMBLE_OPERATOR_SUBJECT: subject,
    SCRAMBLE_QUICK_USER_ARN: quickUserArn,
  }
  const before = Object.fromEntries(Object.keys(config).map(key => [key, process.env[key]]))
  const setEnv = values => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
  setEnv(config)
  t.after(() => setEnv(before))

  const records = new Map()
  if (hosted) {
    t.mock.method(DynamoDBClient.prototype, 'send', async command => {
      const { Item, Key, TableName, ConditionExpression, ConsistentRead, ReturnValues } = command.input
      assert.equal(TableName, table)
      const id = (Item ?? Key).sessionId.S
      assert.match(id, /^(oauth|operator)#[a-f0-9]{64}$/)
      if (command instanceof PutItemCommand) {
        assert.equal(ConditionExpression, 'attribute_not_exists(sessionId)')
        assert.ok(!records.has(id))
        const expiresAt = Number(Item.expiresAt.N)
        const now = Math.floor(Date.now() / 1000)
        assert.ok(Number.isSafeInteger(expiresAt) && expiresAt > now && expiresAt <= now + 3600)
        records.set(id, structuredClone(Item))
        return {}
      }
      if (command instanceof GetItemCommand) {
        assert.equal(ConsistentRead, true)
        return { Item: records.get(id) }
      }
      assert.ok(command instanceof DeleteItemCommand)
      const old = records.get(id)
      records.delete(id)
      if (id.startsWith('oauth#') && ReturnValues) assert.equal(ReturnValues, 'ALL_OLD')
      return ReturnValues === 'ALL_OLD' ? { Attributes: old } : {}
    })
  }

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

  async function authorizationRequest(stateOverride) {
    const start = await beginSignIn(new Request(origin + '/api/auth/login'))
    assert.equal(start.status, 303)
    issued = new URL(start.headers.get('location'))
    assert.equal(issued.searchParams.get('redirect_uri'), origin + '/api/auth/callback')
    assert.equal(issued.searchParams.get('code_challenge_method'), 'S256')
    const transaction = start.headers.get('set-cookie').split(';')[0]
    const callback = new URL('/api/auth/callback', origin)
    callback.searchParams.set('code', 'fixture-code')
    callback.searchParams.set('state', stateOverride ?? issued.searchParams.get('state'))
    return new Request(callback, { headers: { cookie: transaction } })
  }

  const forgedOrigin = new Request('https://unlisted.example.test/api/auth/login', {
    headers: { 'x-forwarded-host': new URL(origin).host, 'x-forwarded-proto': new URL(origin).protocol.slice(0, -1) },
  })
  assert.equal((await beginSignIn(forgedOrigin)).status, 503)
  const wrongState = await authorizationRequest('wrong-state')
  assert.equal((await finishSignIn(wrongState)).headers.get('location'), '/?auth=failed')
  assert.equal(exchanged, 0)
  for (const invalid of [
    { clientId: 'different-client' }, { issuer: loginOrigin }, { nonce: 'wrong-nonce' },
    { subject: 'other-user' }, { tokenUse: 'access' },
  ]) {
    changes = invalid
    const response = await finishSignIn(await authorizationRequest())
    assert.equal(response.headers.get('location'), '/?auth=failed')
    assert.ok(response.headers.getSetCookie().every(value => !value.startsWith('scramble_session=')))
  }

  changes = {}
  const request = await authorizationRequest()
  if (hosted) {
    const callbackAtPrimary = new Request(request.url.replace(origin, primary), { headers: request.headers })
    assert.equal((await finishSignIn(callbackAtPrimary)).headers.get('location'), '/?auth=failed')
  }
  const beforeExchange = exchanged
  const results = await Promise.all([finishSignIn(request), finishSignIn(request)])
  assert.deepEqual(results.map(result => result.headers.get('location')).sort(), ['/', '/?auth=failed'])
  assert.equal(exchanged, beforeExchange + 1)
  const response = results.find(result => result.headers.get('location') === '/')
  const header = response.headers.getSetCookie().find(value => value.startsWith('scramble_session='))
  assert.match(header, /HttpOnly; SameSite=Lax/)
  assert.doesNotMatch(header, /Domain=/i)
  if (hosted) assert.match(header, /; Secure/)
  const cookie = header.split(';')[0]
  const sessionRequest = new Request(origin + '/api/auth/session', { headers: { cookie } })
  assert.deepEqual(await getOperator(sessionRequest), { subject, quickUserArn })
  assert.deepEqual(await (await readSession(sessionRequest)).json(), { authenticated: true, configured: true })
  if (hosted) {
    const atPrimary = new Request(primary + '/api/auth/session', { headers: { cookie } })
    assert.equal(await getOperator(atPrimary), undefined)
    const saved = [...records.values()].find(record => record.sessionId.S.startsWith('operator#'))
    assert.ok(!JSON.stringify(saved).includes(cookie.split('=')[1]))
    const expiresAt = saved.expiresAt
    saved.expiresAt = { N: String(Math.floor(Date.now() / 1000) - 1) }
    assert.equal(await getOperator(sessionRequest), undefined)
    saved.expiresAt = expiresAt
  }
  const crossOrigin = await endSession(new Request(origin + '/api/auth/logout', {
    method: 'POST', headers: { cookie, origin: 'https://example.invalid' },
  }))
  assert.equal(crossOrigin.status, 403)
  assert.ok(await getOperator(sessionRequest))
  const signedOut = await endSession(new Request(origin + '/api/auth/logout', {
    method: 'POST', headers: { cookie, origin },
  }))
  assert.equal(signedOut.status, 200)
  assert.equal(await getOperator(sessionRequest), undefined)
}
