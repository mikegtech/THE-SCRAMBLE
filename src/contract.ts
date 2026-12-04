export const workshopId = 'reinvent-workshop'
export const sessionStart = '16:00'
export const holdReleaseTime = '16:05'
export const firstQuestion = 'There are 18 empty chairs. Can I let the standby line in?'
export const followUpQuestion = 'What about now?'

export interface SessionStatus {
  sessionId: string
  capacity: number
  checkedIn: number
  activeHolds: number
  availableSeats: number
  demoTime: '16:03' | '16:06'
  readReceipt?: string
}

export const initialStatus: SessionStatus = {
  sessionId: workshopId,
  capacity: 60,
  checkedIn: 42,
  activeHolds: 18,
  availableSeats: 0,
  demoTime: '16:03',
}
