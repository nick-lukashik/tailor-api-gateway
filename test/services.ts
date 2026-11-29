import { createServer, type IncomingHttpHeaders } from 'node:http'

export type ServiceCall = {
    method: string
    /** The path with its query. */
    url: string
    headers: IncomingHttpHeaders
    body: unknown
}

export type ServiceReply = {
    status?: number
    headers?: Record<string, string>
    /** JSON unless a Buffer. */
    body?: unknown
}

/**
 * A stand-in for a service behind the gateway: `on(method, path, reply)`
 * answers a path under `/api/v1` (the query is not part of the key), every
 * other one is the contract's 404; `calls` records what was asked.
 */
export async function startService() {
    const routes = new Map<string, (call: ServiceCall) => ServiceReply>()
    const calls: ServiceCall[] = []
    const server = createServer(async (request, response) => {
        if (request.url === '/health/live') {
            response.end('{}')
            return
        }
        const chunks: Buffer[] = []
        for await (const chunk of request) chunks.push(chunk as Buffer)
        const text = Buffer.concat(chunks).toString('utf8')
        let body: unknown
        try {
            body = text ? JSON.parse(text) : undefined
        } catch {
            body = text
        }
        const call: ServiceCall = {
            method: request.method ?? 'GET',
            url: request.url ?? '/',
            headers: request.headers,
            body,
        }
        calls.push(call)
        const path = call.url.split('?')[0] ?? ''
        const reply = routes.get(`${call.method} ${path}`)?.(call) ?? {
            status: 404,
            body: {
                code: 'NOT_FOUND',
                message: 'Not found',
                requestId: String(request.headers['x-request-id'] ?? ''),
            },
        }
        response.statusCode = reply.status ?? 200
        for (const [name, value] of Object.entries(reply.headers ?? {})) response.setHeader(name, value)
        if (Buffer.isBuffer(reply.body)) {
            response.end(reply.body)
            return
        }
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify(reply.body ?? {}))
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('no address')
    const url = `http://127.0.0.1:${address.port}`
    let closed = false

    return {
        url,
        calls,
        /** Answers `<METHOD> /api/v1<path>` from now on. */
        on: (method: string, path: string, reply: ServiceReply | ((call: ServiceCall) => ServiceReply)) => {
            routes.set(`${method} /api/v1${path}`, typeof reply === 'function' ? reply : () => reply)
        },
        reset: () => {
            routes.clear()
            calls.length = 0
        },
        /** The service goes down for the rest of the file. */
        stop: async () => {
            if (closed) return
            closed = true
            await new Promise<void>(resolve => {
                server.closeAllConnections()
                server.close(() => resolve())
            })
        },
    }
}
export type FakeService = Awaited<ReturnType<typeof startService>>
