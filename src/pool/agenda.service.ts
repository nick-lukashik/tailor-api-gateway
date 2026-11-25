import { Injectable } from '@nestjs/common'
import type { z } from 'zod'
import type { cvSummaryListSchema } from '../contracts/generator/cvs.schemas.js'
import type { rawListSchema } from '../contracts/sources.schemas.js'
import type { todaySchema } from '../contracts/tracker/agenda.schemas.js'
import type { applicationListSchema } from '../contracts/tracker/pool.schemas.js'
import { UpstreamClient } from '../upstream/upstream.client.js'
import type { NeedsText, TodayView } from './pool.schemas.js'

type Today = z.infer<typeof todaySchema>
type RawList = z.infer<typeof rawListSchema>
type Applications = z.infer<typeof applicationListSchema>
type CvSummaries = z.infer<typeof cvSummaryListSchema>
type Application = Applications['items'][number]

/**
 * The day and the links waiting for a text: the tracker's agenda joined with
 * the generator's newest CVs and the sources' `needs_text` items. Only joins;
 * the rules are the tracker's.
 */
@Injectable()
export class AgendaService {
    constructor(private readonly upstream: UpstreamClient) {}

    async today(query: Record<string, string>, authorization: string | undefined): Promise<TodayView> {
        const day = await this.upstream.json<Today>('tracker', {
            path: '/today',
            query,
            authorization,
        })
        const ids = day.apply.items.map(item => item.id)
        const [newest, waiting] = await Promise.all([
            ids.length
                ? this.upstream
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
                  },
            this.waiting(authorization).catch(() => undefined),
        ])
        const byApplication = new Map(
            (newest?.items ?? []).map(item => [
                item.applicationId,
                item,
            ]),
        )
        return {
            ...day,
            apply: {
                ...day.apply,
                items: day.apply.items.map(item => ({
                    ...item,
                    cv: byApplication.get(item.id) ?? null,
                })),
            },
            needsText: waiting ? waiting.items.length : null,
            unavailable: [
                ...(newest
                    ? []
                    : [
                          'generator' as const,
                      ]),
                ...(waiting
                    ? []
                    : [
                          'sources' as const,
                      ]),
            ],
        }
    }

    private waiting(authorization: string | undefined) {
        return this.upstream.json<RawList>('sources', {
            path: '/raw',
            query: {
                state: 'needs_text',
            },
            authorization,
        })
    }

    /**
     * The caller's links that could not be read, each with the application
     * waiting for it: those of the pool first, in the triage order, then the
     * rest, the most recently read first.
     */
    async needsText(authorization: string | undefined): Promise<NeedsText> {
        const raw = await this.waiting(authorization)
        const byRaw = new Map<string, Application>()
        let cursor: string | undefined
        for (let page = 0; page < 10; page += 1) {
            const list = await this.upstream.json<Applications>('tracker', {
                path: '/applications',
                query: {
                    waiting: 'true',
                    limit: '200',
                    cursor,
                },
                authorization,
            })
            for (const item of list.items) if (item.rawId) byRaw.set(item.rawId, item)
            if (!list.nextCursor) break
            cursor = list.nextCursor
        }
        const groups = [
            'A',
            'B',
            'C',
            'D',
        ]
        const rank = (application: Application | null) =>
            application
                ? [
                      application.group ? groups.indexOf(application.group) : groups.length,
                      application.priority ?? Number.MAX_SAFE_INTEGER,
                  ]
                : [
                      groups.length + 1,
                      0,
                  ]
        const items = raw.items.map((item, index) => ({
            raw: item,
            application: byRaw.get(item.id) ?? null,
            index,
        }))
        items.sort((a, b) => {
            const [ga = 0, pa = 0] = rank(a.application)
            const [gb = 0, pb = 0] = rank(b.application)
            return ga - gb || pa - pb || a.index - b.index
        })
        return {
            items: items.map(({ index: _index, ...item }) => item),
        }
    }
}
