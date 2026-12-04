import { useCallback, useEffect, useRef, useState } from 'react'
import { firstQuestion, followUpQuestion, type SessionStatus } from '../contract'
import './quick-panel.css'

type Connection = 'idle' | 'opening' | 'frame' | 'ready' | 'unconfirmed' | 'error'
const nativeQuick = 'https://quicksight.aws.amazon.com/'

export function QuickPanel({ open, signedIn, status, live, quickUrl }: {
  open: boolean
  signedIn: boolean
  status: SessionStatus
  live: boolean
  quickUrl?: string
}) {
  const mount = useRef<HTMLDivElement>(null)
  const attempt = useRef<AbortController | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const [connection, setConnection] = useState<Connection>('idle')
  const [announcement, setAnnouncement] = useState('')
  const [showPreview, setShowPreview] = useState(false)
  const question = status.demoTime === '16:03' ? firstQuestion : followUpQuestion

  useEffect(() => () => {
    attempt.current?.abort()
    window.clearTimeout(timer.current)
  }, [])

  const openChat = useCallback(async () => {
    const container = mount.current
    if (!signedIn || !container || attempt.current) return
    const request = new AbortController()
    attempt.current = request
    let frameLoaded = false
    let loaded = false
    setConnection('opening')
    try {
      const response = await fetch('/api/quick', { method: 'POST', signal: request.signal })
      const data: { url?: string; agentId?: string } = await response.json()
      if (!response.ok || !data.url || !data.agentId) throw new Error('No embed session')
      const { createEmbeddingContext } = await import('amazon-quicksight-embedding-sdk')
      if (request.signal.aborted) return
      const sdk = await createEmbeddingContext()
      if (request.signal.aborted) return
      const active = () => !request.signal.aborted && container.isConnected
      timer.current = window.setTimeout(() => {
        if (active() && !loaded) setConnection(frameLoaded ? 'unconfirmed' : 'error')
      }, 30_000)
      await sdk.embedQuickChat({
        url: data.url,
        container,
        width: '100%',
        height: '100%',
        framePermissions: { clipboardRead: false, clipboardWrite: false },
        onChange(event) {
          if (!active()) return
          if (event.eventName === 'FRAME_LOADED') {
            frameLoaded = true
            container.dataset.quickFrame = 'loaded'
            if (!loaded) setConnection('frame')
          }
          if ('eventLevel' in event && event.eventLevel === 'ERROR') {
            window.clearTimeout(timer.current)
            setConnection('error')
          }
        },
      }, {
        agentOptions: { fixedAgentId: data.agentId },
        promptOptions: { showPromptArea: true, allowFileAttachments: false, showWebSearch: false, showChatHistory: true },
        onMessage(event) {
          if (!active()) return
          if (event.eventName === 'CONTENT_LOADED') {
            loaded = true
            window.clearTimeout(timer.current)
            container.dataset.quickReady = 'true'
            setConnection('ready')
          }
          if (event.eventName === 'ERROR_OCCURRED') {
            window.clearTimeout(timer.current)
            setConnection('error')
          }
        },
      })
    } catch {
      window.clearTimeout(timer.current)
      if (!request.signal.aborted) setConnection('error')
    }
  }, [signedIn])

  useEffect(() => {
    if (open) void openChat()
  }, [open, openChat])

  async function copyQuestion() {
    try {
      await navigator.clipboard.writeText(question)
      setAnnouncement('Question copied.')
    } catch {
      setAnnouncement('Select the question text to copy it.')
    }
  }

  return (
    <section className="scramble-quick" aria-label="Scramble Desk">
      <div className="scramble-quick-toolbar">
        <p><strong>Scramble Desk</strong><span>Amazon Quick · Standby policy SB-01</span></p>
        {!signedIn && <a href="/api/auth/login">Sign in to open Quick Chat</a>}
      </div>
      {connection !== 'idle' && connection !== 'ready' && <p className="scramble-quick-state" role="status">
        {connection === 'opening' && 'Connecting to Amazon Quick…'}
        {connection === 'frame' && 'Quick Chat is loading.'}
        {connection === 'unconfirmed' && 'The frame loaded. If the embedded reply fails, continue in native Quick.'}
        {connection === 'error' && 'The embed could not connect. Continue in native Quick.'}
      </p>}
      <div className="scramble-quick-frame" ref={mount} hidden={connection === 'idle'} aria-label="Embedded Amazon Quick Chat" />
      <div className="scramble-question">
        <span>Suggested question</span>
        <p>{question}</p>
        <div>
          <button type="button" onClick={() => void copyQuestion()}>Copy question</button>
          <a href={quickUrl ?? nativeQuick} target="scramble-quick" rel="noopener">Open in Quick</a>
          {!live && <button type="button" onClick={() => setShowPreview(value => !value)}
            aria-expanded={showPreview}>Policy preview</button>}
        </div>
        <p role="status" className="scramble-copy-status">{announcement}</p>
      </div>
      {!live && showPreview && <section className="scramble-policy-preview" aria-label="Snapshot policy preview">
        <strong>Snapshot policy preview</strong>
        <p>{status.activeHolds
          ? 'Wait. At 4:03 PM all 18 empty seats are still reserved. Policy SB-01 releases unclaimed reservations at 4:05 PM.'
          : 'At 4:06 PM the 18 unclaimed holds have expired. Policy SB-01 allows up to 18 standby attendees to enter in line order.'}</p>
        <small>Deterministic preview from the workshop snapshot.</small>
      </section>}
    </section>
  )
}
