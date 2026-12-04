import { createFileRoute } from '@tanstack/react-router'
import { beginSignIn } from '../server/identity'

export const Route = createFileRoute('/api/auth/login')({
  server: { handlers: { GET: ({ request }) => beginSignIn(request) } },
})
