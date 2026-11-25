import { Injectable } from '@nestjs/common'
import type { z } from 'zod'
import { AppError } from '../common/http/app-error.js'
import type { matchListSchema, matchSchema } from '../contracts/generator/matches.schemas.js'
import { INTAKE_MAX_ITEMS, intakeItemSchema, type RunWithItems } from '../contracts/sources.schemas.js'
import type {
    applicationDetailSchema,
    applicationListSchema,
    queueImportResultSchema,
} from '../contracts/tracker/pool.schemas.js'
import { UpstreamClient } from '../upstream/upstream.client.js'
import type { ApplicationView, QueueFile, RunMatch } from './pool.schemas.js'

type Detail = z.infer<typeof applicationDetailSchema>
type Match = z.infer<typeof matchSchema>
type Matches = z.infer<typeof matchListSchema>
type Applications = z.infer<typeof applicationListSchema>
type ImportResult = z.infer<typeof queueImportResultSchema>

/**
 * The pool as the screens see it: applications of tailor-api-tracker with the
 * matches of tailor-api-generator, and the import of the owner's queue sheet
 * (links to tailor-api-sources, rows to the tracker). Only joins and the order
 * of calls; every rule lives in the service that owns the data.
 */
@Injectable()
export class PoolService {
    constructor(private readonly upstream: UpstreamClient) {}

    async application(id: string, authorization: string | undefined): Promise<ApplicationView> {
        const detail = await this.upstream.json<Detail>('tracker', {
            path: `/applications/${id}`,
            authorization,
        })
        const vacancyId = detail.application.vacancyId
        if (!vacancyId)
            return {
                ...detail,
                match: null,
                matchUnderWay: null,
                unavailable: [],
            }
        try {
            const { items } = await this.upstream.json<Matches>('generator', {
                path: '/matches',
                query: {
                    vacancyId,
                    limit: '10',
                },
                authorization,
            })
            return {
                ...detail,
                match: items.find(item => item.status === 'succeeded') ?? null,
                matchUnderWay: items.find(item => item.status === 'queued' || item.status === 'running') ?? null,
                unavailable: [],
            }
        } catch {
            return {
                ...detail,
                match: null,
                matchUnderWay: null,
                unavailable: [
                    'generator',
                ],
            }
        }
    }

    /** A match of the application's vacancy with the person's current profile. */
    async match(id: string, input: RunMatch, authorization: string | undefined): Promise<Match> {
        const detail = await this.upstream.json<Detail>('tracker', {
            path: `/applications/${id}`,
            authorization,
        })
        const { vacancyId } = detail.application
        if (!vacancyId)
            throw new AppError('CONFLICT', 'The application has no vacancy yet: its link is still being read or parsed')
        return this.upstream.json<Match>('generator', {
            method: 'POST',
            path: '/matches',
            body: {
                vacancyId,
                applicationId: id,
                force: input.force,
            },
            authorization,
        })
    }

    /**
     * The queue sheet into the pool: the links go to intake (up to 200 per
     * run), then every row goes to the tracker with the raw item its link
     * became. With `intake: 'new'` a row the pool already has a raw item or a
     * vacancy for keeps it and its link is not read again.
     */
    async importQueue(file: QueueFile, authorization: string | undefined) {
        const known = file.intake === 'new' ? await this.knownRefs(authorization) : new Map<string, string | null>()
        const refused: {
            number: number
            reason: string
        }[] = []
        const toSend: {
            number: number
            url: string
        }[] = []
        let kept = 0
        for (const row of file.rows) {
            const url = row.url?.trim()
            if (!url) continue
            if (known.has(`queue:${row.number}`)) {
                kept += 1
                continue
            }
            if (
                !intakeItemSchema.safeParse({
                    url,
                }).success
            ) {
                refused.push({
                    number: row.number,
                    reason: 'not an http(s) link intake can read',
                })
                continue
            }
            toSend.push({
                number: row.number,
                url,
            })
        }
        const rawOf = new Map<number, string>()
        const runIds: string[] = []
        for (let start = 0; start < toSend.length; start += INTAKE_MAX_ITEMS) {
            const batch = toSend.slice(start, start + INTAKE_MAX_ITEMS)
            const run = await this.upstream.json<RunWithItems>('sources', {
                method: 'POST',
                path: '/intake',
                body: {
                    items: batch.map(row => ({
                        url: row.url,
                    })),
                },
                authorization,
            })
            runIds.push(run.run.id)
            run.items.forEach((item, index) => {
                const row = batch[index]
                if (row) rawOf.set(row.number, item.id)
            })
        }
        const refusedOf = new Map(
            refused.map(item => [
                item.number,
                item.reason,
            ]),
        )
        const pool = await this.upstream.json<ImportResult>('tracker', {
            method: 'POST',
            path: '/applications/imports/queue',
            body: {
                source: [
                    file.source ?? 'queue',
                    file.exportedAt,
                ]
                    .filter(Boolean)
                    .join(' '),
                rows: file.rows.map(row => {
                    const { intake: _intake, ...rest } = row as typeof row & {
                        intake?: unknown
                    }
                    return {
                        ...rest,
                        rawId: rawOf.get(row.number) ?? null,
                        intakeError: refusedOf.get(row.number) ?? null,
                    }
                }),
            },
            authorization,
            timeoutMs: 25_000,
        })
        return {
            intake: {
                runIds,
                sent: toSend.length,
                kept,
                refused,
            },
            pool,
        }
    }

    /** Import keys of the pool that already have a raw item or a vacancy. */
    private async knownRefs(authorization: string | undefined) {
        const known = new Map<string, string | null>()
        let cursor: string | undefined
        for (let page = 0; page < 20; page += 1) {
            const list = await this.upstream.json<Applications>('tracker', {
                path: '/applications',
                query: {
                    sameAs: 'true',
                    sort: 'newest',
                    limit: '200',
                    cursor,
                },
                authorization,
            })
            for (const item of list.items)
                if (item.externalRef && (item.rawId || item.vacancyId)) known.set(item.externalRef, item.vacancyId)
            if (!list.nextCursor) break
            cursor = list.nextCursor
        }
        return known
    }
}
