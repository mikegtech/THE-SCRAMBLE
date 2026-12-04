import { useRef, useState, type MouseEvent, type ReactNode } from 'react'
import type { SessionStatus } from '../contract'
import './workshop.css'

interface WorkshopScreenProps {
  status: SessionStatus
  isSignedIn: boolean
  isAdvancing: boolean
  onAdvance: () => void
  chatContent: ReactNode
  identityContent?: ReactNode
  statusLabel?: string
  error?: string
}

function ChatGlyph() {
  return <span className="scramble-chat-glyph" aria-hidden="true" />
}

function WorkshopSeats({ status }: { status: SessionStatus }) {
  const seatsPerRow = 10
  const rowCount = Math.ceil(status.capacity / seatsPerRow)

  return (
    <div
      className="scramble-seat-map"
      role="img"
      aria-label={`${status.capacity} seats. ${status.checkedIn} checked in, ${status.activeHolds} held, ${status.availableSeats} available.`}
      data-testid="seat-map"
    >
      <div className="scramble-stage" aria-hidden="true"><span>Workshop stage</span></div>
      <div className="scramble-seat-grid" aria-hidden="true">
        {Array.from({ length: rowCount }, (_, row) => {
          const firstSeat = row * seatsPerRow
          return (
            <div className="scramble-seat-row" key={row}>
              <span className="scramble-row-name">{String.fromCharCode(65 + row)}</span>
              {Array.from({ length: Math.min(seatsPerRow, status.capacity - firstSeat) }, (_, column) => {
                const index = firstSeat + column
                const state = index < status.checkedIn ? 'checked-in'
                  : index < status.checkedIn + status.activeHolds ? 'held' : 'available'
                return <span className="scramble-seat" data-seat-state={state} key={column} />
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function WorkshopScreen({
  status, isSignedIn, isAdvancing, onAdvance, chatContent, identityContent, statusLabel, error,
}: WorkshopScreenProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const opener = useRef<HTMLButtonElement | null>(null)
  const main = useRef<HTMLElement>(null)
  const [chatOpen, setChatOpen] = useState(false)
  const hasAdvanced = status.demoTime === '16:06'
  const timeLabel = hasAdvanced ? '4:06 PM' : '4:03 PM'
  const availability = status.availableSeats === 0 ? 'Sold out' : `${status.availableSeats} available`

  function openChat(event: MouseEvent<HTMLButtonElement>) {
    const panel = dialog.current
    if (!panel || panel.open) return
    opener.current = event.currentTarget
    panel.showModal()
    setChatOpen(true)
    closeButton.current?.focus()
  }

  function restoreFocus() {
    setChatOpen(false)
    const trigger = opener.current
    opener.current = null
    trigger?.focus({ preventScroll: true })
    if (document.activeElement !== trigger) main.current?.focus({ preventScroll: true })
  }

  const chatTrigger = {
    type: 'button' as const,
    'aria-haspopup': 'dialog' as const,
    'aria-controls': 'scramble-chat',
    'aria-expanded': chatOpen,
    onClick: openChat,
  }

  return (
    <div className="scramble">
      <header className="scramble-header">
        <div className="scramble-header-inner">
          <div className="scramble-brand">
            <span className="scramble-brand-mark" aria-hidden="true"><i /><i /><i /><i /></span>
            <span>THE SCRAMBLE</span>
          </div>
          <div className="scramble-header-actions">
            {identityContent}
            <button className="scramble-desktop-chat" {...chatTrigger}><ChatGlyph /> Chat</button>
          </div>
        </div>
      </header>

      <main className="scramble-main" ref={main} tabIndex={-1}>
        <div className="scramble-heading">
          <div>
            <p className="scramble-location"><span aria-hidden="true" /> re:Invent · Las Vegas</p>
            <h1>Workshop floor</h1>
            <p>Workshop starts at 4:00 PM. Reservation holds release at 4:05 PM.</p>
          </div>
          <section className="scramble-clock" aria-label="Demo clock">
            <div className="scramble-clock-readout">
              <span>Demo clock</span>
              <time dateTime={status.demoTime} aria-live="polite">{timeLabel}</time>
            </div>
            <button type="button" disabled={!isSignedIn || isAdvancing || hasAdvanced} onClick={onAdvance}>
              {isAdvancing ? 'Advancing…' : hasAdvanced ? 'Clock advanced' : 'Advance to 4:06'}
            </button>
            {!isSignedIn && !hasAdvanced && <small>Sign in to advance the clock.</small>}
          </section>
        </div>

        {statusLabel && <p className="scramble-mode" role="status">{statusLabel}</p>}
        {error && <p className="scramble-error" role="alert">{error}</p>}

        <div className="scramble-layout">
          <section className="scramble-room" aria-labelledby="scramble-room-title">
            <div className="scramble-room-heading">
              <h2 id="scramble-room-title">Seating chart</h2>
              <span>{status.capacity} seats</span>
            </div>
            <div className="scramble-counts" aria-label="Occupancy counts">
              <p className="scramble-count" data-count="checked-in"><strong>{status.checkedIn}</strong><span>Checked in</span></p>
              <p className="scramble-count" data-count="held"><strong>{status.activeHolds}</strong><span>Held</span></p>
              <p className="scramble-count" data-count="available"><strong>{status.availableSeats}</strong><span>Available</span></p>
            </div>
            <WorkshopSeats status={status} />
            <ul className="scramble-legend" aria-label="Seat legend">
              <li><i data-legend="checked-in" aria-hidden="true" /> Checked in</li>
              <li><i data-legend="held" aria-hidden="true" /> Held reservation</li>
              <li><i data-legend="available" aria-hidden="true" /> Available to standby</li>
            </ul>
          </section>

          <aside className="scramble-desk" aria-labelledby="scramble-desk-title">
            <div className="scramble-desk-answer">
              <h2 id="scramble-desk-title">Standby desk</h2>
              <p className="scramble-availability" data-available={status.availableSeats > 0} aria-live="polite">
                <span aria-hidden="true" /> {availability}
              </p>
              <p>{status.activeHolds > 0
                ? `${status.activeHolds} empty seats are held for reservations.`
                : `${status.availableSeats} seats are available to the standby line.`}</p>
            </div>
            <div className="scramble-policy">
              <h3>Standby policy</h3>
              <ol>
                <li><time dateTime="16:00">4:00 PM</time><span>Workshop starts</span></li>
                <li><time dateTime="16:05">4:05 PM</time><span>Unclaimed reservations release</span></li>
              </ol>
            </div>
            <button className="scramble-workshop-chat" {...chatTrigger}>
              <ChatGlyph /> <span>Ask about this workshop</span><span className="scramble-arrow" aria-hidden="true">↗</span>
            </button>
          </aside>
        </div>
      </main>

      <nav className="scramble-mobile-nav" aria-label="Workshop navigation">
        <a href="#scramble-room-title"><span aria-hidden="true">▦</span> Workshop</a>
        <button {...chatTrigger}><ChatGlyph /> Chat</button>
      </nav>

      <dialog className="scramble-chat" id="scramble-chat" ref={dialog} aria-labelledby="scramble-chat-heading" onClose={restoreFocus}>
        <header className="scramble-chat-header">
          <div className="scramble-chat-title">
            <div className="scramble-chat-avatar"><ChatGlyph /></div>
            <h2 id="scramble-chat-heading">Scramble Desk</h2>
          </div>
          <button className="scramble-chat-close" ref={closeButton} type="button" onClick={() => dialog.current?.close()} aria-label="Close chat">
            <span aria-hidden="true">×</span>
          </button>
        </header>
        <div className="scramble-chat-context">
          <div><span>Workshop context</span><strong>{status.sessionId}</strong></div>
          <time dateTime={status.demoTime}>{timeLabel}</time>
        </div>
        <div className="scramble-chat-content">{chatContent}</div>
      </dialog>
    </div>
  )
}
