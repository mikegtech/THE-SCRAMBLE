import { createServer, request as requestHttp } from 'node:http'
import { request as requestHttps } from 'node:https'

const proxyKeyHeader = 'x-scramble-proxy-key'
const excludedHeaders = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade', proxyKeyHeader,
])

function forwardedHeaders(headers) {
  const connection = new Set(headers.connection?.toLowerCase().split(',').map(value => value.trim()))
  return Object.fromEntries(Object.entries(headers).filter(([name]) =>
    !excludedHeaders.has(name) && !connection.has(name)))
}

function upstreamOrigin(value) {
  try {
    const url = new URL(value)
    const local = url.protocol === 'http:' && url.hostname === '127.0.0.1'
    if ((url.protocol === 'https:' || local) && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password) {
      return url
    }
  } catch {
    return undefined
  }
}

function sendMessage(response, code, message) {
  response.writeHead(code, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
  response.end(message)
}

function publicLocation(value, requestUrl) {
  const location = URL.parse(value, requestUrl)
  if (location?.origin === requestUrl.origin && /^(?:https?:)?\/\//i.test(value) && !location.pathname.startsWith('//')) {
    return `${location.pathname}${location.search}${location.hash}`
  }
  return value
}

const upstream = upstreamOrigin(process.env.SCRAMBLE_UPSTREAM_ORIGIN)
const proxyKey = process.env.SCRAMBLE_PROXY_KEY

createServer((incoming, outgoing) => {
  if (!upstream || !proxyKey) {
    return sendMessage(outgoing, 503, 'Workspace unavailable.')
  }

  // An origin-form request path may select a route but cannot select a destination host.
  const path = incoming.url?.split('?', 1)[0]
  const url = URL.parse(incoming.url, upstream)
  if (!path?.startsWith('/') || path.startsWith('//') || path.includes('\\') || url?.origin !== upstream.origin || url?.pathname !== path) {
    return sendMessage(outgoing, 400, 'Bad request.')
  }
  const api = path === '/api' || path.startsWith('/api/')
  const asset = path.startsWith('/assets/')
  if (path !== '/' && !api && !asset) {
    return sendMessage(outgoing, 404, 'Not found.')
  }
  if (!['GET', 'HEAD'].includes(incoming.method) && !(api && incoming.method === 'POST')) {
    outgoing.setHeader('allow', api ? 'GET, HEAD, POST' : 'GET, HEAD')
    return sendMessage(outgoing, 405, 'Method not allowed.')
  }

  const headers = forwardedHeaders(incoming.headers)
  for (const name of ['host', 'forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-port', 'x-forwarded-proto']) {
    delete headers[name]
  }
  headers[proxyKeyHeader] = proxyKey
  const sendRequest = upstream.protocol === 'https:' ? requestHttps : requestHttp
  const request = sendRequest(url, { method: incoming.method, headers }, response => {
    const responseHeaders = forwardedHeaders(response.headers)
    if (!asset) responseHeaders['cache-control'] = 'no-store'
    if (responseHeaders.location) responseHeaders.location = publicLocation(responseHeaders.location, url)
    // Node retains upstream Set-Cookie headers as an array and emits each separately.
    outgoing.writeHead(response.statusCode, responseHeaders)
    response.once('error', () => outgoing.destroy())
    response.pipe(outgoing)
  })

  request.setTimeout(25_000, () => request.destroy())
  request.once('error', () => {
    if (outgoing.headersSent) outgoing.destroy()
    else sendMessage(outgoing, 502, 'Workspace upstream unavailable.')
  })
  incoming.once('error', () => request.destroy())
  outgoing.once('close', () => {
    if (!outgoing.writableFinished) request.destroy()
  })
  incoming.pipe(request)
}).listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '127.0.0.1')
