import { createFileRoute } from '@tanstack/react-router'
import { openQuick } from '../server/quick'

export const Route = createFileRoute('/api/quick')({
  server: { handlers: { POST: ({ request }) => openQuick(request) } },
})
