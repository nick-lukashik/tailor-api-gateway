import type { z } from 'zod'
import type { cvSummaryListSchema } from '../contracts/generator/cvs.schemas.js'
import type { UpstreamClient } from '../upstream/upstream.client.js'

type CvSummaries = z.infer<typeof cvSummaryListSchema>

/** The generator's `/cvs/newest` takes at most this many application ids. */
export const NEWEST_CVS_MAX_IDS = 100

/**
 * The newest CV of each application, by application id, in calls of at most
 * 100 ids (a page of the pool has up to 200). Undefined when any call fails:
 * the caller names the generator in `unavailable`.
 */
export async function newestCvs(
    upstream: UpstreamClient,
    ids: string[],
    authorization: string | undefined,
): Promise<Map<string, CvSummaries['items'][number]> | undefined> {
    const batches: string[][] = []
    for (let start = 0; start < ids.length; start += NEWEST_CVS_MAX_IDS)
        batches.push(ids.slice(start, start + NEWEST_CVS_MAX_IDS))
    try {
        const pages = await Promise.all(
            batches.map(batch =>
                upstream.json<CvSummaries>('generator', {
                    path: '/cvs/newest',
                    query: {
                        applicationIds: batch.join(','),
                    },
                    authorization,
                }),
            ),
        )
        return new Map(
            pages.flatMap(page =>
                page.items.map(
                    item =>
                        [
                            item.applicationId,
                            item,
                        ] as const,
                ),
            ),
        )
    } catch {
        return undefined
    }
}
