import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { firstQuestion, followUpQuestion, initialStatus, type SessionStatus } from '../src/contract'
import { WorkshopScreen } from '../src/workshop/WorkshopScreen'
import '../src/workshop/quick-panel.css'

function SnapshotDemo() {
  const [status, setStatus] = useState<SessionStatus>(initialStatus)
  const [copyStatus, setCopyStatus] = useState('')
  const question = status.activeHolds ? firstQuestion : followUpQuestion

  function advance() {
    setStatus({ ...initialStatus, activeHolds: 0, availableSeats: 18, demoTime: '16:06' })
    setCopyStatus('')
  }

  function reset() {
    setStatus(initialStatus)
    setCopyStatus('')
  }

  async function copyQuestion() {
    try {
      await navigator.clipboard.writeText(question)
      setCopyStatus('Question copied.')
    } catch {
      setCopyStatus('Select the question text to copy it.')
    }
  }

  return <WorkshopScreen
    status={status}
    // This preview enables the in-memory clock control and has no sign-in or server actions.
    isSignedIn
    isAdvancing={false}
    onAdvance={advance}
    statusLabel="Snapshot demo"
    identityContent={<button className="scramble-identity" type="button" onClick={reset}>Reset demo</button>}
    chatContent={() => <section className="scramble-quick" aria-label="Snapshot policy preview">
      <div className="scramble-quick-toolbar">
        <p><strong>Snapshot policy preview</strong><span>Synthetic workshop record · Standby policy SB-01</span></p>
      </div>
      <div className="scramble-question">
        <span>Suggested question</span>
        <p>{question}</p>
        <div><button type="button" onClick={() => void copyQuestion()}>Copy question</button></div>
        <p className="scramble-copy-status" role="status">{copyStatus}</p>
      </div>
      <div className="scramble-policy-preview">
        <strong>Policy SB-01</strong>
        <p>{status.activeHolds
          ? 'Wait. At 4:03 PM all 18 empty seats are still reserved. Unclaimed reservations release at 4:05 PM.'
          : 'At 4:06 PM the 18 unclaimed holds have expired. Up to 18 standby attendees can enter in line order.'}</p>
        <small>Deterministic answer from the workshop snapshot.</small>
      </div>
    </section>}
  />
}

const root = document.getElementById('root')
if (root) createRoot(root).render(<SnapshotDemo />)
