import { createFileRoute } from '@tanstack/react-router'
import { finishSignIn } from '../server/identity'

export const Route = createFileRoute('/api/auth/callback')({
  server: { handlers: { GET: ({ request }) => finishSignIn(request) } },
})
