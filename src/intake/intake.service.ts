import { Injectable } from '@nestjs/common'
import type { z } from 'zod'
import { AppError } from '../common/http/app-error.js'
import type { byRawSchema } from '../contracts/catalog.schemas.js'
import type { parseListSchema } from '../contracts/parses.schemas.js'
import type { RawItem, RunWithItems } from '../contracts/sources.schemas.js'
import { UpstreamClient } from '../upstream/upstream.client.js'
import type { IntakeProgress } from './intake.schemas.js'
import { type IntakeItem, intakeItem } from './stage.js'

type Parses = z.infer<typeof parseListSchema>
type Links = z.infer<typeof byRawSchema>

/**
 * The intake as one screen sees it: the run and its items from
 * tailor-api-sources, the state of each item's parse from tailor-api-parser,
 * the vacancy it became from tailor-api-catalog. Only joins; every rule lives
 * in the service that owns the data.
 */
@Injectable()
export class IntakeService {
    constructor(private readonly upstream: UpstreamClient) {}

    /** What the parser and the catalog know about these raw items; a service that is down is named, not fatal. */
    async progress(run: RunWithItems, authorization: string | undefined): Promise<IntakeProgress> {
        const { items, unavailable } = await this.items(run.items, authorization)
        return {
            run: run.run,
            items,
            ...(run.skipped === undefined
                ? {}
                : {
                      skipped: run.skipped,
                  }),
            unavailable,
        }
    }

    async items(raws: RawItem[], authorization: string | undefined) {
        const withText = raws.filter(raw => raw.state === 'fetched').map(raw => raw.id)
        const rawIds = withText.join(',')
        const [parses, links] = withText.length
            ? await Promise.allSettled([
                  this.upstream.json<Parses>('parser', {
                      path: '/parses',
                      query: {
                          rawIds,
                      },
                      authorization,
                  }),
                  this.upstream.json<Links>('catalog', {
                      path: '/vacancies/by-raw',
                      query: {
                          rawIds,
                      },
                      authorization,
                  }),
              ])
            : []
        const unavailable: IntakeProgress['unavailable'] = []
        if (parses?.status === 'rejected') unavailable.push('parser')
        if (links?.status === 'rejected') unavailable.push('catalog')
        const parseOf = new Map(
            (parses?.status === 'fulfilled' ? parses.value.items : []).map(parse => [
                parse.rawId,
                parse,
            ]),
        )
        const linkOf = new Map(
            (links?.status === 'fulfilled' ? links.value.items : []).map(link => [
                link.rawId,
                link,
            ]),
        )
        return {
            items: raws.map(
                (raw): IntakeItem =>
                    intakeItem({
                        raw,
                        parse: parseOf.get(raw.id),
                        link: linkOf.get(raw.id),
                    }),
            ),
            unavailable,
        }
    }

    /** One item, by asking sources for it. */
    async item(rawId: string, authorization: string | undefined): Promise<IntakeItem> {
        const raws = await this.upstream.json<{
            items: RawItem[]
        }>('sources', {
            path: '/raw',
            query: {
                ids: rawId,
            },
            authorization,
        })
        const [raw] = raws.items
        if (!raw) throw new AppError('NOT_FOUND', 'Raw item not found')
        const { items } = await this.items(
            [
                raw,
            ],
            authorization,
        )
        const [item] = items
        if (!item) throw new AppError('NOT_FOUND', 'Raw item not found')
        return item
    }

    /**
     * One retry for the person, whatever stopped the item: a link that could
     * not be read is read again (sources), a failed parse is run again (parser).
     */
    async retry(rawId: string, authorization: string | undefined): Promise<IntakeItem> {
        const item = await this.item(rawId, authorization)
        if (item.stage === 'needs_text')
            await this.upstream.json('sources', {
                method: 'POST',
                path: `/raw/${rawId}/retry`,
                authorization,
            })
        else if (item.stage === 'failed')
            await this.upstream.json('parser', {
                method: 'POST',
                path: '/parses/retry',
                body: {
                    rawId,
                },
                authorization,
            })
        else throw new AppError('CONFLICT', 'Only an item that needs a text or whose parse failed can be retried')
        return this.item(rawId, authorization)
    }
}
