import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common'
import type { ConfigType } from '@nestjs/config'
import type { Counter } from '@prometheus-io/client'
import { currentContext } from '../common/context/request-context.js'
import { HealthRegistry } from '../common/health/health.registry.js'
import { AppError, type ErrorCode, type ErrorDetail, errorStatus } from '../common/http/app-error.js'
import { REQUEST_ID_HEADER } from '../common/http/request-id.js'
import { Metrics } from '../common/metrics/metrics.js'
import { upstreamConfig } from '../config/config.js'

export const upstreams = [
    'profile',
    'sources',
    'parser',
    'catalog',
    'tracker',
    'generator',
] as const
export type Upstream = (typeof upstreams)[number]

/** One call to a service: below the 10 s request budget, so its failure answers, not the request timeout. */
export const UPSTREAM_TIMEOUT_MS = 8_000

export type UpstreamRequest = {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
    /** Under the service's `/api/v1`. */
    path: string
    query?: Record<string, string | undefined>
    /** JSON body. */
    body?: unknown
    /** A body passed on as it came (a multipart upload), with its own content type; instead of `body`. */
    raw?: {
        body: Buffer
        contentType: string
    }
    /** The caller's `Authorization` header, passed on as it came: every service checks the person itself. */
    authorization: string | undefined
    timeoutMs?: number
    signal?: AbortSignal
}

const statusCodes = new Map<number, ErrorCode>(
    (
        Object.entries(errorStatus) as [
            ErrorCode,
            number,
        ][]
    ).map(([code, status]) => [
        status,
        code,
    ]),
)

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The error a service answered with, as this service's own: the same status,
 * code, message and details (they share one error contract), with what the
 * service added to the body (`currentVersion` of a conflict) and `retry-after`.
 * A 5xx other than 503 and 504 is not the caller's to see: it becomes 503.
 */
export function upstreamError(service: Upstream, status: number, body: unknown, retryAfter: string | null): AppError {
    const retryAfterSec = retryAfter && /^\d{1,6}$/.test(retryAfter) ? Number(retryAfter) : undefined
    if (status >= 500 && status !== 503 && status !== 504)
        return new AppError('UNAVAILABLE', `tailor-api-${service} failed, retry later`)
    const code = statusCodes.get(status) ?? (status >= 500 ? 'UNAVAILABLE' : 'VALIDATION_FAILED')
    if (!isRecord(body) || typeof body.message !== 'string')
        return new AppError(
            code,
            status >= 500 ? `tailor-api-${service} is unavailable, retry later` : 'Request refused',
            undefined,
            {
                retryAfterSec,
            },
        )
    // Path, message and the machine-readable code of each issue; nothing else a service might add.
    const details = Array.isArray(body.details)
        ? body.details
              .filter(
                  (
                      detail,
                  ): detail is ErrorDetail & {
                      code?: unknown
                  } => isRecord(detail) && typeof detail.path === 'string' && typeof detail.message === 'string',
              )
              .map(
                  (detail): ErrorDetail => ({
                      path: detail.path,
                      message: detail.message,
                      ...(typeof detail.code === 'string'
                          ? {
                                code: detail.code,
                            }
                          : {}),
                  }),
              )
        : undefined
    const extra: Record<string, string | number | boolean | null> = {}
    for (const [key, value] of Object.entries(body)) {
        if (
            [
                'code',
                'message',
                'details',
                'requestId',
            ].includes(key)
        )
            continue
        if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
            extra[key] = value
    }
    return new AppError(code, body.message, details, {
        retryAfterSec,
        extra,
    })
}

/**
 * Calls of the services behind the gateway. The person's token and the
 * request id travel with every call; a service's error comes back as it is
 * (`upstreamError`); a service that does not answer in time or at all is a
 * 503 naming it.
 */
@Injectable()
export class UpstreamClient implements OnModuleInit {
    private readonly logger = new Logger(UpstreamClient.name)
    private readonly calls: Counter<'service' | 'outcome'>

    constructor(
        @Inject(upstreamConfig.KEY) private readonly config: ConfigType<typeof upstreamConfig>,
        private readonly health: HealthRegistry,
        metrics: Metrics,
    ) {
        this.calls = metrics.counter({
            name: 'gateway_upstream_calls_total',
            help: 'Calls of the services behind the gateway by service and outcome (ok, refused: a 4xx, failed: a 5xx, unreachable, timeout).',
            labelNames: [
                'service',
                'outcome',
            ],
        })
    }

    /** Readiness reports each service; none is required: the gateway answers what it can. */
    onModuleInit() {
        for (const service of upstreams)
            this.health.register(
                service,
                async () => {
                    const response = await fetch(`${this.config[service]}/health/live`, {
                        signal: AbortSignal.timeout(2_000),
                    })
                    if (!response.ok) throw new Error(`status ${response.status}`)
                },
                {
                    required: false,
                },
            )
    }

    /** The JSON a service answered with. Throws the service's error, or 503 when it cannot be asked. */
    async json<T>(service: Upstream, request: UpstreamRequest): Promise<T> {
        const response = await this.fetch(service, request, 'application/json')
        const body = (await response.json().catch(() => undefined)) as T | undefined
        if (body === undefined) {
            this.count(service, 'failed')
            throw new AppError('UNAVAILABLE', `tailor-api-${service} answered with something that is not JSON`)
        }
        return body
    }

    /** The response itself, for a body that is passed on as a stream (the PDF). */
    async raw(service: Upstream, request: UpstreamRequest, accept: string): Promise<Response> {
        return this.fetch(service, request, accept)
    }

    /** `GET /internal/*` of tailor-api-sources with its service token instead of the person's. */
    sourcesInternal<T>(path: string, signal?: AbortSignal): Promise<T> {
        return this.json<T>('sources', {
            path,
            authorization: `Bearer ${this.config.sourcesToken}`,
            signal,
        })
    }

    /**
     * `POST /internal/*` of tailor-api-generator with its service token. The
     * body names the person: only the verified caller's id may go into it.
     */
    /** `POST /internal/*` of tailor-api-parser with its service token: only for a vacancy of the caller's application. */
    parserInternal<T>(path: string): Promise<T> {
        return this.json<T>('parser', {
            method: 'POST',
            path,
            authorization: `Bearer ${this.config.parserToken}`,
        })
    }

    generatorInternal<T>(path: string, body: unknown): Promise<T> {
        return this.json<T>('generator', {
            method: 'POST',
            path,
            body,
            authorization: `Bearer ${this.config.generatorToken}`,
        })
    }

    private count(service: Upstream, outcome: string) {
        this.calls.inc({
            service,
            outcome,
        })
    }

    private async fetch(service: Upstream, request: UpstreamRequest, accept: string): Promise<Response> {
        const url = new URL(`${this.config[service]}/api/v1${request.path}`)
        for (const [name, value] of Object.entries(request.query ?? {}))
            if (value !== undefined) url.searchParams.set(name, value)
        const deadline = AbortSignal.timeout(request.timeoutMs ?? UPSTREAM_TIMEOUT_MS)
        const requestId = currentContext()?.correlationId
        let response: Response
        try {
            response = await fetch(url, {
                method: request.method ?? 'GET',
                headers: {
                    accept,
                    ...(request.authorization
                        ? {
                              authorization: request.authorization,
                          }
                        : {}),
                    ...(requestId
                        ? {
                              [REQUEST_ID_HEADER]: requestId,
                          }
                        : {}),
                    ...(request.raw
                        ? {
                              'content-type': request.raw.contentType,
                          }
                        : request.body === undefined
                          ? {}
                          : {
                                'content-type': 'application/json',
                            }),
                },
                ...(request.raw
                    ? {
                          body: new Uint8Array(request.raw.body),
                      }
                    : request.body === undefined
                      ? {}
                      : {
                            body: JSON.stringify(request.body),
                        }),
                signal: request.signal
                    ? AbortSignal.any([
                          deadline,
                          request.signal,
                      ])
                    : deadline,
            })
        } catch (error) {
            const outcome = deadline.aborted ? 'timeout' : 'unreachable'
            this.count(service, outcome)
            this.logger.warn(
                {
                    service,
                    outcome,
                    reason: error instanceof Error ? error.name : 'unknown',
                },
                'Service did not answer',
            )
            throw new AppError(
                'UNAVAILABLE',
                deadline.aborted
                    ? `tailor-api-${service} did not answer in time, retry later`
                    : `tailor-api-${service} is unavailable, retry later`,
            )
        }
        if (!response.ok) {
            this.count(service, response.status >= 500 ? 'failed' : 'refused')
            const body: unknown = await response.json().catch(() => undefined)
            throw upstreamError(service, response.status, body, response.headers.get('retry-after'))
        }
        this.count(service, 'ok')
        return response
    }
}
