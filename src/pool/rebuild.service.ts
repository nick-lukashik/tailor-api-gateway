import { Injectable } from '@nestjs/common'
import { AppError } from '../common/http/app-error.js'
import type { components as Catalog } from '../contracts/catalog.js'
import type { components as Tracker } from '../contracts/tracker.js'
import { UpstreamClient } from '../upstream/upstream.client.js'
import type { RebuildPart, RebuildResult } from './pool.schemas.js'
import { readinessOf } from './readiness.js'

type Applications = Tracker['schemas']['ApplicationList']
type VacancyCard = Catalog['schemas']['VacancyCard']
type Application = Applications['items'][number]

/** An application at one of these was sent: what it was sent with is never rebuilt (D-175). */
export const sentStatuses: readonly Application['status'][] = [
    'applied',
    'hr',
    'tech',
    'final',
    'offer',
    'rejected',
    'ghosted',
]

/** What each part is built from: a part waits while one of these is rebuilt in the same call. */
const builtFrom: Record<RebuildPart, readonly RebuildPart[]> = {
    vacancy: [],
    match: [
        'vacancy',
    ],
    cv: [
        'vacancy',
        'match',
    ],
    materials: [
        'vacancy',
        'cv',
    ],
}

const order: readonly RebuildPart[] = [
    'vacancy',
    'match',
    'cv',
    'materials',
]

/** Applications rebuilt at the same time: each takes a few calls in order. */
const CONCURRENCY = 5

/**
 * "Build anew by today's rules" for applications of the pool: which parts
 * are stale comes from the generator; the parts start through the routes
 * that make them (the parser's retry, the generator's matches, CVs and
 * packs), each with the person's token. Nothing is rebuilt by itself.
 */
@Injectable()
export class RebuildService {
    constructor(private readonly upstream: UpstreamClient) {}

    async rebuild(
        input: {
            applicationIds: string[]
            parts: RebuildPart[]
            onlyStale: boolean
        },
        userId: string,
        authorization: string | undefined,
    ): Promise<RebuildResult> {
        const ids = [
            ...new Set(input.applicationIds),
        ]
        const list = await this.upstream.json<Applications>('tracker', {
            path: '/applications',
            query: {
                ids: ids.join(','),
                sameAs: 'true',
                limit: '200',
            },
            authorization,
        })
        const byId = new Map(
            list.items.map(item => [
                item.id,
                item,
            ]),
        )
        if (ids.some(id => !byId.has(id))) throw new AppError('NOT_FOUND', 'Application not found')
        const ready = input.onlyStale ? await readinessOf(this.upstream, userId, ids) : new Map()
        if (!ready) throw new AppError('UNAVAILABLE', 'tailor-api-generator is unavailable, retry later')

        const result: RebuildResult = {
            started: [],
            later: [],
            skipped: [],
            failed: [],
        }
        const plans: {
            application: Application & {
                vacancyId: string
            }
            now: RebuildPart[]
        }[] = []
        for (const id of ids) {
            const application = byId.get(id) as Application
            if (sentStatuses.includes(application.status)) {
                result.skipped.push({
                    applicationId: id,
                    reason: 'sent',
                })
                continue
            }
            const { vacancyId } = application
            if (!vacancyId) {
                result.skipped.push({
                    applicationId: id,
                    reason: 'no_vacancy',
                })
                continue
            }
            const stale = ready.get(id)?.stale
            const wanted = order.filter(
                part => input.parts.includes(part) && (!input.onlyStale || stale?.[part] === true),
            )
            if (wanted.length === 0) {
                result.skipped.push({
                    applicationId: id,
                    reason: 'not_stale',
                })
                continue
            }
            const now = wanted.filter(part => !builtFrom[part].some(from => wanted.includes(from)))
            const later = wanted.filter(part => !now.includes(part))
            if (later.length)
                result.later.push({
                    applicationId: id,
                    parts: later,
                    after: now,
                })
            plans.push({
                application: {
                    ...application,
                    vacancyId,
                },
                now,
            })
        }

        for (let start = 0; start < plans.length; start += CONCURRENCY)
            await Promise.all(
                plans.slice(start, start + CONCURRENCY).map(async plan => {
                    const started: RebuildPart[] = []
                    for (const part of plan.now) {
                        const code = await this.start(part, plan.application, authorization)
                        if (code)
                            result.failed.push({
                                applicationId: plan.application.id,
                                part,
                                code,
                            })
                        else started.push(part)
                    }
                    if (started.length)
                        result.started.push({
                            applicationId: plan.application.id,
                            parts: started,
                        })
                }),
            )
        const position = new Map(
            ids.map((id, index) => [
                id,
                index,
            ]),
        )
        result.started.sort((a, b) => (position.get(a.applicationId) ?? 0) - (position.get(b.applicationId) ?? 0))
        return result
    }

    /** Starts one part; the error code of its service when it did not start, else undefined. */
    private async start(
        part: RebuildPart,
        application: Application & {
            vacancyId: string
        },
        authorization: string | undefined,
    ): Promise<string | undefined> {
        const body = {
            applicationId: application.id,
            vacancyId: application.vacancyId,
        }
        try {
            if (part === 'vacancy') {
                const card = await this.upstream.json<VacancyCard>('catalog', {
                    path: `/vacancies/${application.vacancyId}`,
                    authorization,
                })
                await this.upstream
                    .json('parser', {
                        method: 'POST',
                        path: '/parses/retry',
                        body: {
                            rawId: card.source.rawId,
                        },
                        authorization,
                    })
                    .catch((error: unknown) => {
                        // A parse of it already under way is the rebuild asked for.
                        if (!(error instanceof AppError && error.code === 'CONFLICT')) throw error
                    })
            } else if (part === 'match')
                await this.upstream.json('generator', {
                    method: 'POST',
                    path: '/matches',
                    body: {
                        ...body,
                        force: true,
                    },
                    authorization,
                })
            else
                await this.upstream.json('generator', {
                    method: 'POST',
                    path: part === 'cv' ? '/cvs' : '/packs',
                    body,
                    authorization,
                })
            return undefined
        } catch (error) {
            return error instanceof AppError ? error.code : 'UNAVAILABLE'
        }
    }
}
