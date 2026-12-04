import { createFileRoute } from '@tanstack/react-router'
import { readSession } from '../server/identity'

export const Route = createFileRoute('/api/auth/session')({
  server: { handlers: { GET: ({ request }) => readSession(request) } },
})
