import {
  DeleteItemCommand, DynamoDBClient, GetItemCommand, PutItemCommand,
  type AttributeValue,
} from '@aws-sdk/client-dynamodb'

export type LoginRecord = {
  kind: 'oauth'
  state: string
  nonce: string
  verifier: string
  expiresAt: number
}

export type SessionRecord = {
  kind: 'operator'
  subject: string
  expiresAt: number
}

type AuthRecord = LoginRecord | SessionRecord

const localRecords = new Map<string, AuthRecord>()
let dynamo: DynamoDBClient | undefined

function client() {
  return dynamo ??= new DynamoDBClient({ region: process.env.AWS_REGION ?? 'us-east-1', maxAttempts: 1 })
}

export function epochSeconds() {
  return Math.floor(Date.now() / 1000)
}

function decode(item: Record<string, AttributeValue> | undefined): AuthRecord | undefined {
  if (!item?.payload?.S || !item.expiresAt?.N) return
  const expiresAt = Number(item.expiresAt.N)
  if (!Number.isSafeInteger(expiresAt)) return
  const payload = JSON.parse(item.payload.S)
  if (!payload || typeof payload !== 'object') return
  if (payload.kind === 'oauth' && typeof payload.state === 'string'
    && typeof payload.nonce === 'string' && typeof payload.verifier === 'string') {
    return { kind: 'oauth', state: payload.state, nonce: payload.nonce, verifier: payload.verifier, expiresAt }
  }
  if (payload.kind === 'operator' && typeof payload.subject === 'string') {
    return { kind: 'operator', subject: payload.subject, expiresAt }
  }
}

export async function writeAuthRecord(id: string, record: AuthRecord) {
  const table = process.env.SCRAMBLE_SESSION_TABLE
  if (!table) {
    const now = epochSeconds()
    for (const [key, entry] of localRecords) {
      if (entry.expiresAt <= now) localRecords.delete(key)
    }
    localRecords.set(id, record)
    return
  }

  const { expiresAt, ...payload } = record
  await client().send(new PutItemCommand({
    TableName: table,
    Item: {
      sessionId: { S: id },
      expiresAt: { N: String(expiresAt) },
      payload: { S: JSON.stringify(payload) },
    },
    ConditionExpression: 'attribute_not_exists(sessionId)',
  }))
}

export async function readAuthRecord(id: string, consume = false) {
  const table = process.env.SCRAMBLE_SESSION_TABLE
  let record: AuthRecord | undefined
  if (!table) {
    record = localRecords.get(id)
    if (consume) localRecords.delete(id)
  } else {
    const key = { TableName: table, Key: { sessionId: { S: id } } }
    const item = consume
      ? (await client().send(new DeleteItemCommand({ ...key, ReturnValues: 'ALL_OLD' }))).Attributes
      : (await client().send(new GetItemCommand({ ...key, ConsistentRead: true }))).Item
    record = decode(item)
  }
  if (record && record.expiresAt > epochSeconds()) return record
}

export async function deleteAuthRecord(id: string) {
  const table = process.env.SCRAMBLE_SESSION_TABLE
  if (!table) {
    localRecords.delete(id)
    return
  }

  await client().send(new DeleteItemCommand({ TableName: table, Key: { sessionId: { S: id } } }))
}
