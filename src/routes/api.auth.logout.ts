import { createFileRoute } from '@tanstack/react-router'
import { endSession } from '../server/identity'

export const Route = createFileRoute('/api/auth/logout')({
  server: { handlers: { POST: ({ request }) => endSession(request) } },
})
