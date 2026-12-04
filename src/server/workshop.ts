import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda'
import { initialStatus, workshopId, type SessionStatus } from '../contract'

const client = new LambdaClient({ region: process.env.AWS_REGION ?? 'us-east-1', maxAttempts: 2 })
let localTime = initialStatus.demoTime

export function workshopUsesAws(): boolean {
  return Boolean(process.env.SCRAMBLE_WORKSHOP_FUNCTION_NAME)
}

function project(demoTime: SessionStatus['demoTime']): SessionStatus {
  const activeHolds = demoTime === '16:03' ? initialStatus.activeHolds : 0
  return {
    ...initialStatus,
    activeHolds,
    availableSeats: initialStatus.capacity - initialStatus.checkedIn - activeHolds,
    demoTime,
  }
}

async function workshopStatus(action: 'read' | 'advance'): Promise<SessionStatus> {
  const functionName = process.env.SCRAMBLE_WORKSHOP_FUNCTION_NAME
  if (!functionName) {
    if (action === 'advance') localTime = '16:06'
    return project(localTime)
  }

  const response = await client.send(new InvokeCommand({
    FunctionName: functionName,
    Payload: Buffer.from(JSON.stringify({ action, sessionId: workshopId })),
  }), { abortSignal: AbortSignal.timeout(12_000) })

  if (response.FunctionError || !response.Payload) throw new Error('Workshop status is unavailable')
  const payload: Partial<SessionStatus> = JSON.parse(Buffer.from(response.Payload).toString('utf8'))
  const { demoTime } = payload
  if (payload.sessionId !== workshopId || (demoTime !== '16:03' && demoTime !== '16:06') ||
    typeof payload.capacity !== 'number' || typeof payload.checkedIn !== 'number' ||
    typeof payload.activeHolds !== 'number' || typeof payload.availableSeats !== 'number') {
    throw new Error('Unexpected workshop status')
  }
  return {
    sessionId: payload.sessionId,
    capacity: payload.capacity,
    checkedIn: payload.checkedIn,
    activeHolds: payload.activeHolds,
    availableSeats: payload.availableSeats,
    demoTime,
  }
}

export function readWorkshop(): Promise<SessionStatus> {
  return workshopStatus('read')
}

export function advanceWorkshop(): Promise<SessionStatus> {
  return workshopStatus('advance')
}
