import { Injectable } from '@nestjs/common'
import type { z } from 'zod'
import { AppError } from '../common/http/app-error.js'
import type { cvListSchema, cvSchema, cvSummaryListSchema } from '../contracts/generator/cvs.schemas.js'
import type { matchListSchema, matchSchema } from '../contracts/generator/matches.schemas.js'
import type { packSchema } from '../contracts/generator/packs.schemas.js'
import type { savedAnswerSchema } from '../contracts/profile/profile-api.schemas.js'
import { INTAKE_MAX_ITEMS, intakeItemSchema, type RunWithItems } from '../contracts/sources.schemas.js'
import type {
    applicationDetailSchema,
    applicationListSchema,
    queueImportResultSchema,
} from '../contracts/tracker/pool.schemas.js'
import { UpstreamClient } from '../upstream/upstream.client.js'
import type { ApplicationView, KeepAnswer, PoolList, QueueFile, RunCv, RunMatch } from './pool.schemas.js'

type Detail = z.infer<typeof applicationDetailSchema>
type Match = z.infer<typeof matchSchema>
type Matches = z.infer<typeof matchListSchema>
type Cv = z.infer<typeof cvSchema>
type Cvs = z.infer<typeof cvListSchema>
type CvSummaries = z.infer<typeof cvSummaryListSchema>
type Pack = z.infer<typeof packSchema>
type SavedAnswer = z.infer<typeof savedAnswerSchema>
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

    /** The tracker's list with the newest CV of each row, in one call to the generator. */
    async list(query: Record<string, string>, authorization: string | undefined): Promise<PoolList> {
        const list = await this.upstream.json<Applications>('tracker', {
            path: '/applications',
            query,
            authorization,
        })
        const ids = list.items.map(item => item.id)
        const newest = ids.length
            ? await this.upstream
                  .json<CvSummaries>('generator', {
                      path: '/cvs/newest',
                      query: {
                          applicationIds: ids.slice(0, 100).join(','),
                      },
                      authorization,
                  })
                  .catch(() => undefined)
            : {
                  items: [],
              }
        const byApplication = new Map(
            (newest?.items ?? []).map(item => [
                item.applicationId,
                item,
            ]),
        )
        return {
            ...list,
            items: list.items.map(item => ({
                ...item,
                cv: byApplication.get(item.id) ?? null,
            })),
            unavailable: newest
                ? []
                : [
                      'generator',
                  ],
        }
    }

    async application(id: string, authorization: string | undefined): Promise<ApplicationView> {
        const detail = await this.upstream.json<Detail>('tracker', {
            path: `/applications/${id}`,
            authorization,
        })
        const vacancyId = detail.application.vacancyId
        const none = {
            match: null,
            matchUnderWay: null,
            cv: null,
            cvUnderWay: null,
        }
        if (!vacancyId)
            return {
                ...detail,
                ...none,
                unavailable: [],
            }
        // Each read on its own: a failed one leaves its fields null and names the generator in `unavailable`.
        const [matches, cvs] = await Promise.all([
            this.upstream
                .json<Matches>('generator', {
                    path: '/matches',
                    query: {
                        vacancyId,
                        limit: '10',
                    },
                    authorization,
                })
                .catch(() => undefined),
            this.upstream
                .json<Cvs>('generator', {
                    path: '/cvs',
                    query: {
                        applicationId: id,
                        limit: '10',
                    },
                    authorization,
                })
                .catch(() => undefined),
        ])
        const live = (status: string) =>
            [
                'queued',
                'composing',
                'checking',
                'rendering',
            ].includes(status)
        return {
            ...detail,
            match: matches?.items.find(item => item.status === 'succeeded') ?? null,
            matchUnderWay: matches?.items.find(item => item.status === 'queued' || item.status === 'running') ?? null,
            cv: cvs?.items.find(item => item.status === 'ready') ?? null,
            cvUnderWay: cvs?.items.find(item => live(item.status)) ?? null,
            unavailable:
                matches && cvs
                    ? []
                    : [
                          'generator',
                      ],
        }
    }

    /** A new version of the application's CV, from the match of its vacancy and the person's current profile. */
    async cv(id: string, input: RunCv, authorization: string | undefined): Promise<Cv> {
        const vacancyId = await this.vacancyOf(id, authorization)
        return this.upstream.json<Cv>('generator', {
            method: 'POST',
            path: '/cvs',
            body: {
                applicationId: id,
                vacancyId,
                matchId: input.matchId,
            },
            authorization,
        })
    }

    /** One CV version of the application; 404 when it is not this application's. */
    async cvVersion(id: string, cvId: string, authorization: string | undefined): Promise<Cv> {
        const cv = await this.upstream.json<Cv>('generator', {
            path: `/cvs/${encodeURIComponent(cvId)}`,
            authorization,
        })
        if (cv.applicationId !== id) throw new AppError('NOT_FOUND', 'CV not found')
        return cv
    }

    /** A new version of the application's pack. */
    async pack(id: string, authorization: string | undefined): Promise<Pack> {
        const vacancyId = await this.vacancyOf(id, authorization)
        return this.upstream.json<Pack>('generator', {
            method: 'POST',
            path: '/packs',
            body: {
                applicationId: id,
                vacancyId,
            },
            authorization,
        })
    }

    /** One pack of the application; 404 when it is another application's. */
    async packOf(id: string, packId: string, authorization: string | undefined): Promise<Pack> {
        const pack = await this.upstream.json<Pack>('generator', {
            path: `/packs/${encodeURIComponent(packId)}`,
            authorization,
        })
        if (pack.applicationId !== id) throw new AppError('NOT_FOUND', 'Pack not found')
        return pack
    }

    async editPack(id: string, packId: string, body: unknown, authorization: string | undefined): Promise<Pack> {
        await this.packOf(id, packId, authorization)
        return this.upstream.json<Pack>('generator', {
            method: 'PATCH',
            path: `/packs/${encodeURIComponent(packId)}`,
            body,
            authorization,
        })
    }

    /**
     * An answer of the pack (as the person edited it, else as made) into the
     * profile's answers bank: it replaces the bank answer it came from, else
     * it is added under its kind of question.
     */
    async keepAnswer(
        id: string,
        packId: string,
        key: string,
        input: KeepAnswer,
        authorization: string | undefined,
    ): Promise<SavedAnswer> {
        const pack = await this.packOf(id, packId, authorization)
        const answer = pack.content?.answers.find(item => item.key === key)
        if (!answer) throw new AppError('NOT_FOUND', 'Form field not found')
        if (!answer.answer.trim()) throw new AppError('CONFLICT', 'The answer is empty: write it first')
        const questionClass = input.questionClass ?? answer.questionClass
        if (!questionClass)
            throw new AppError('VALIDATION_FAILED', 'Name the kind of question', [
                {
                    path: 'questionClass',
                    message: 'required: Tailor did not recognise this question',
                },
            ])
        return this.upstream.json<SavedAnswer>('profile', {
            method: 'POST',
            path: '/profile/answers',
            body: {
                ...(answer.bankAnswerId
                    ? {
                          id: answer.bankAnswerId,
                      }
                    : {}),
                questionClass,
                locale: pack.content?.language ?? 'en',
                text: answer.answer.slice(0, 20_000),
                short: answer.label.slice(0, 1_000),
                tags: [
                    'form',
                ],
            },
            authorization,
        })
    }

    private async vacancyOf(id: string, authorization: string | undefined) {
        const detail = await this.upstream.json<Detail>('tracker', {
            path: `/applications/${id}`,
            authorization,
        })
        const { vacancyId } = detail.application
        if (!vacancyId)
            throw new AppError('CONFLICT', 'The application has no vacancy yet: its link is still being read or parsed')
        return vacancyId
    }

    /** A match of the application's vacancy with the person's current profile. */
    async match(id: string, input: RunMatch, authorization: string | undefined): Promise<Match> {
        const vacancyId = await this.vacancyOf(id, authorization)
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
