import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import server from '../../dist/server/server.js'

const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

export async function handler(event) {
  const method = event.requestContext?.http?.method
  if (!method) return { statusCode: 400, body: 'Bad request' }
  const origin = process.env.SCRAMBLE_APP_ORIGIN
  const url = new URL(origin)
  url.pathname = event.rawPath
  url.search = event.rawQueryString ?? ''
  if (url.pathname.startsWith('/assets/') && (method === 'GET' || method === 'HEAD')) {
    const name = basename(url.pathname)
    if (url.pathname !== '/assets/' + name) return { statusCode: 404, body: 'Not found' }
    try {
      const contents = await readFile(new URL('./assets/' + name, import.meta.url))
      return {
        statusCode: 200,
        headers: { 'content-type': contentTypes[extname(name)] ?? 'application/octet-stream', 'cache-control': 'public, max-age=31536000, immutable' },
        body: method === 'HEAD' ? '' : contents.toString('base64'),
        isBase64Encoded: true,
      }
    } catch {
      return { statusCode: 404, body: 'Not found' }
    }
  }
  const headers = new Headers(event.headers)
  if (event.cookies?.length) headers.set('cookie', event.cookies.join('; '))
  const body = event.body && method !== 'GET' && method !== 'HEAD'
    ? Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8')
    : undefined
  const response = await server.fetch(new Request(url, { method, headers, body }))
  let output = Buffer.from(await response.arrayBuffer())
  // Keep the initial document and its assets within a single demo instance's
  // request budget. Vite's preload links only affect fetch ordering.
  if (response.headers.get('content-type')?.includes('text/html')) {
    let html = output.toString('utf8').replace(/<link rel="modulepreload"[^>]*>/g, '')
    for (const link of html.matchAll(/<link rel="stylesheet" href="\/assets\/([A-Za-z0-9_-]+\.css)"[^>]*>/g)) {
      const [, name] = link
      const css = await readFile(new URL('./assets/' + name, import.meta.url), 'utf8')
      html = html.replace(link[0], () => `<style>${css}</style>`)
    }
    output = Buffer.from(html)
  }
  return {
    statusCode: response.status,
    headers: Object.fromEntries([...response.headers].filter(([key]) => key !== 'set-cookie' && key !== 'content-length')),
    cookies: response.headers.getSetCookie(),
    body: output.toString('base64'),
    isBase64Encoded: true,
  }
}
