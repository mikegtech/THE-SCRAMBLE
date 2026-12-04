import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { initialStatus, type SessionStatus } from '../contract'
import { QuickPanel } from '../workshop/QuickPanel'
import { WorkshopScreen } from '../workshop/WorkshopScreen'

export const Route = createFileRoute('/')({ component: Workshop })

interface WorkspaceView {
  status: SessionStatus
  live: boolean
  quickUrl?: string
  snapshotUrl?: string
}

function Workshop() {
  const [state, setState] = useState<WorkspaceView>({ status: initialStatus, live: false })
  const [identity, setIdentity] = useState<{ authenticated: boolean; configured?: boolean } | null>(null)
  const [advancing, setAdvancing] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    const options = { signal: controller.signal, cache: 'no-store' } as const
    async function readBoot(path: string, errorMessage: string) {
      let response = await fetch(path, options)
      if (response.status === 429) {
        await new Promise(resolve => setTimeout(resolve, 400))
        response = await fetch(path, options)
      }
      if (!response.ok) throw new Error(errorMessage)
      return response.json()
    }
    void Promise.allSettled([
      readBoot('/api/auth/session', 'Sign-in check failed'),
      readBoot('/api/workshop', 'Workshop read failed'),
    ]).then(([session, workshop]) => {
      if (controller.signal.aborted) return
      if (session.status === 'fulfilled') setIdentity(session.value)
      else setIdentity({ authenticated: false })
      if (workshop.status === 'fulfilled') setState(workshop.value)
      else setError('The workshop record is unavailable. Showing the starting snapshot.')
    })
    return () => controller.abort()
  }, [])

  async function advance() {
    if (!identity?.authenticated || advancing || state.status.demoTime === '16:06') return
    setError('')
    setAdvancing(true)
    try {
      const response = await fetch('/api/workshop', { method: 'POST' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      setState(result)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Clock update could not be confirmed.')
    } finally {
      setAdvancing(false)
    }
  }

  async function signOut() {
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' })
      if (!response.ok) throw new Error('Sign-out failed')
      const result = await response.json()
      window.location.assign(result.signOutUrl ?? '/')
    } catch {
      setError('Sign-out could not be confirmed.')
    }
  }

  const signedIn = Boolean(identity?.authenticated)
  const identityContent = <>
    {state.snapshotUrl && <a className="scramble-identity" href={state.snapshotUrl}>Snapshot demo</a>}
    {signedIn
      ? <button className="scramble-identity" type="button" onClick={() => void signOut()}>Sign out</button>
      : identity && <a className="scramble-identity" href="/api/auth/login">Operator sign-in</a>}
  </>

  return <WorkshopScreen
    status={state.status}
    isSignedIn={signedIn}
    isAdvancing={advancing}
    onAdvance={() => void advance()}
    statusLabel={state.live ? 'Live workshop record' : 'Workshop snapshot'}
    error={error}
    identityContent={identityContent}
    chatContent={open => <QuickPanel open={open} signedIn={signedIn} status={state.status} live={state.live} quickUrl={state.quickUrl} />}
  />
}
