import { useRef, useState, type MouseEvent, type ReactNode } from 'react'
import type { SessionStatus } from '../contract'
import './workshop.css'

interface WorkshopScreenProps {
  status: SessionStatus
  isSignedIn: boolean
  isAdvancing: boolean
  onAdvance: () => void
  chatContent: (open: boolean) => ReactNode
  identityContent?: ReactNode
  statusLabel?: string
  error?: string
}

function ChatGlyph() {
  return <span className="scramble-chat-glyph" aria-hidden="true" />
}

function DeskMarks() {
  return <span className="scramble-desk-glyph" aria-hidden="true"><i /><i /><i /><i /></span>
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
      <div className="scramble-stage" aria-hidden="true">Stage</div>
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
              <span className="scramble-row-name">{String.fromCharCode(65 + row)}</span>
            </div>
          )
        })}
      </div>
      <div className="scramble-room-entry" aria-hidden="true">Entrance</div>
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
      <a className="scramble-skip" href="#scramble-main">Skip to workshop</a>
      <nav className="scramble-rail" aria-label="Activity bar">
        <a href="#scramble-main" aria-label="The Scramble home" className="scramble-brand-tile">
          <span className="scramble-brand-mark" aria-hidden="true">ϟ</span>
        </a>
        <div className="scramble-rail-actions">
          <a href="#scramble-main" className="scramble-rail-action" aria-current="page">
            <DeskMarks /> <span>Desk</span>
          </a>
          <a href="#scramble-policy" className="scramble-rail-action">
            <span className="scramble-book-glyph" aria-hidden="true" /> <span>Runbook</span>
          </a>
          <button className="scramble-rail-action" {...chatTrigger}><ChatGlyph /> <span>Chat</span></button>
        </div>
      </nav>

      <div className="scramble-app">
        <header className="scramble-header">
          <div className="scramble-header-inner">
            <div className="scramble-brand">
              <span className="scramble-mobile-mark scramble-brand-mark" aria-hidden="true">ϟ</span>
              <strong>The Scramble</strong>
              <span className="scramble-brand-area">Event operations</span>
            </div>
            <div className="scramble-header-actions">
              {statusLabel && <span className="scramble-mode" role="status">{statusLabel}</span>}
              {identityContent}
            </div>
          </div>
        </header>

        <main className="scramble-main" id="scramble-main" ref={main} tabIndex={-1}>
          <div className="scramble-heading">
            <div>
              <p className="scramble-breadcrumb">Operations <span aria-hidden="true">/</span> Workshop desk</p>
              <h1>Workshop desk</h1>
            </div>
            <button className="scramble-workshop-chat" {...chatTrigger}>
              <ChatGlyph /> <span>Ask about this workshop</span>
            </button>
          </div>

          {error && <p className="scramble-error" role="alert">{error}</p>}

          <section className="scramble-banner" aria-labelledby="scramble-workshop-name">
            <div>
              <p className="scramble-banner-label">re:Invent workshop</p>
              <h2 id="scramble-workshop-name">Building agents on AWS</h2>
              <p className="scramble-session-meta"><span>Las Vegas</span><span>Starts 4:00 PM PST</span></p>
            </div>
          </section>

          <div className="scramble-layout">
            <section className="scramble-room" aria-labelledby="scramble-room-title">
              <div className="scramble-panel-heading">
                <h2 id="scramble-room-title"><DeskMarks /> Seat map</h2>
                <p className="scramble-availability" data-available={status.availableSeats > 0} aria-live="polite">
                  <span aria-hidden="true" /> {availability}
                </p>
              </div>
              <WorkshopSeats status={status} />
              <ul className="scramble-legend" aria-label="Seat legend">
                <li><i data-legend="checked-in" aria-hidden="true" /> Checked in</li>
                <li><i data-legend="held" aria-hidden="true" /> Held reservation</li>
                <li><i data-legend="available" aria-hidden="true" /> Available to standby</li>
              </ul>
              <p className="scramble-seat-note">{status.activeHolds > 0
                ? `${status.activeHolds} empty seats are held for reservations.`
                : `${status.availableSeats} seats are available to the standby line.`}</p>
            </section>

            <aside className="scramble-side" aria-label="Attendance and time">
              <section className="scramble-attendance" aria-labelledby="scramble-attendance-title">
                <div className="scramble-panel-heading"><h2 id="scramble-attendance-title">Attendance</h2></div>
                <div className="scramble-attendance-main">
                  <p className="scramble-capacity"><strong>{status.checkedIn}</strong><span> / {status.capacity}</span></p>
                  <p>Attendees checked in</p>
                  <div className="scramble-capacity-bar" aria-hidden="true">
                    <span data-count="checked-in" style={{ flex: status.checkedIn }} />
                    {status.activeHolds > 0 && <span data-count="held" style={{ flex: status.activeHolds }} />}
                    {status.availableSeats > 0 && <span data-count="available" style={{ flex: status.availableSeats }} />}
                  </div>
                  <dl className="scramble-counts" aria-label="Occupancy counts">
                    <div><dt><i data-legend="held" aria-hidden="true" /> Held seats</dt><dd>{status.activeHolds}</dd></div>
                    <div><dt><i data-legend="available" aria-hidden="true" /> Available to standby</dt><dd>{status.availableSeats}</dd></div>
                  </dl>
                </div>
              </section>

              <section className="scramble-clock" aria-labelledby="scramble-clock-title">
                <h2 id="scramble-clock-title"><span className="scramble-clock-glyph" aria-hidden="true" /> Demo clock</h2>
                <time dateTime={status.demoTime} aria-live="polite">
                  <strong>{timeLabel.slice(0, -3)}</strong> <span>PM <small>PST</small></span>
                </time>
                <p>{hasAdvanced ? 'Unclaimed reservations have been released.' : 'Reservation holds expire at 4:05 PM.'}</p>
                <button type="button" disabled={!isSignedIn || isAdvancing || hasAdvanced} onClick={onAdvance}>
                  {isAdvancing ? 'Advancing…' : hasAdvanced ? 'Clock advanced' : 'Advance to 4:06'}
                </button>
                {!isSignedIn && !hasAdvanced && <small>Sign in to advance the clock.</small>}
              </section>
            </aside>
          </div>

          <section className="scramble-policy" id="scramble-policy" aria-labelledby="scramble-policy-title">
            <span className="scramble-policy-icon"><span className="scramble-book-glyph" aria-hidden="true" /></span>
            <div>
              <h2 id="scramble-policy-title">Standby release policy</h2>
              <p>Unclaimed reservations are held for five minutes after the workshop starts.</p>
            </div>
            <details>
              <summary>View runbook</summary>
              <p>SB-01. Release unclaimed reservations at 4:05 PM PST. Admit standby attendees in queue order, up to the number of available seats. Checked-in seats stay occupied.</p>
            </details>
          </section>
        </main>
      </div>

      <nav className="scramble-mobile-nav" aria-label="Workshop navigation">
        <a href="#scramble-room-title"><DeskMarks /> Desk</a>
        <a href="#scramble-policy"><span className="scramble-book-glyph" aria-hidden="true" /> Runbook</a>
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
          <div><span>Workshop</span><strong>{status.sessionId}</strong></div>
          <time dateTime={status.demoTime}>{timeLabel}</time>
        </div>
        <div className="scramble-chat-content">{chatContent(chatOpen)}</div>
      </dialog>
    </div>
  )
}
