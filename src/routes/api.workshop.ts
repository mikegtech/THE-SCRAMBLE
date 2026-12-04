import { createFileRoute } from '@tanstack/react-router'
import { readWorkshop, advanceWorkshop, workshopUsesAws } from '../server/workshop'
import { getOperator } from '../server/identity'
import { nativeQuickUrl, workspaceOrigin } from '../server/quick'

const headers = { 'Cache-Control': 'no-store' }

export const Route = createFileRoute('/api/workshop')({
  server: { handlers: {
    GET: async ({ request }) => {
      try {
        const operator = getOperator(request)
        return Response.json({
          status: await readWorkshop(),
          live: workshopUsesAws(),
          quickUrl: operator ? nativeQuickUrl() : undefined,
        }, { headers })
      } catch {
        return Response.json({ error: 'The workshop record could not be read.' }, { status: 503, headers })
      }
    },
    POST: async ({ request }) => {
      if (request.headers.get('origin') !== workspaceOrigin()) {
        return Response.json({ error: 'Origin rejected.' }, { status: 403, headers })
      }
      if (!getOperator(request)) {
        return Response.json({ error: 'Sign in to advance the demo clock.' }, { status: 401, headers })
      }
      try {
        return Response.json({ status: await advanceWorkshop(), live: workshopUsesAws(), quickUrl: nativeQuickUrl() }, { headers })
      } catch {
        return Response.json({ error: 'Clock update could not be confirmed. Refresh to read current status.' }, { status: 503, headers })
      }
    },
  } },
})
