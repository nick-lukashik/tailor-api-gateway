import { z } from 'zod'
import type { components as Generator } from '../contracts/generator.js'
import type { UpstreamClient } from '../upstream/upstream.client.js'

/** How far a part of an application is: `ready`, being made (`running`), not made (`none`), or `failed`. */
export const readinessStates = [
    'ready',
    'running',
    'none',
    'failed',
] as const

const state = z.enum(readinessStates)

/** What is made for an application (tailor-api-generator): the match, the CV, the form answers, the letters. */
export const readinessSchema = z
    .object({
        match: state,
        cv: state,
        /** The form answers of the materials (made in one pack with the letters: the same state today). */
        answers: state,
        /** The cover letter and the messages of the materials. */
        letters: state,
    })
    .meta({
        id: 'Readiness',
    })
export type Readiness = z.infer<typeof readinessSchema>

/** Built by older rules than today's (D-175): a prompt or format version older than the current one. */
export const staleSchema = z
    .object({
        /** The vacancy's parse is older than the parser's current prompt or format, or a newer parse exists. */
        vacancy: z.boolean(),
        match: z.boolean(),
        cv: z.boolean(),
        materials: z.boolean(),
    })
    .meta({
        id: 'Stale',
    })
export type Stale = z.infer<typeof staleSchema>

/**
 * What this service reads of the generator's answer: the parts' states and
 * the stale flags, which rebuild decides by. Other fields pass unchecked.
 */
const readinessAnswerSchema = z.object({
    items: z.array(
        z.looseObject({
            applicationId: z.uuid(),
            match: state,
            cv: state,
            answers: state,
            letters: state,
            stale: staleSchema,
        }),
    ),
})

/** The generator's readiness route takes at most this many application ids. */
export const READINESS_MAX_IDS = 200

export type ReadinessOf = Map<
    string,
    {
        readiness: Readiness
        stale: Stale
    }
>

/**
 * The readiness and the stale flags of the person's applications, by
 * application id, from tailor-api-generator's internal route (its service
 * token; `userId` is the verified caller's). Undefined when a call fails or
 * answers something else: the caller names the generator in `unavailable`.
 */
export async function readinessOf(
    upstream: UpstreamClient,
    userId: string,
    ids: string[],
): Promise<ReadinessOf | undefined> {
    const unique = [
        ...new Set(ids),
    ]
    const result: ReadinessOf = new Map()
    if (unique.length === 0) return result
    const batches: string[][] = []
    for (let start = 0; start < unique.length; start += READINESS_MAX_IDS)
        batches.push(unique.slice(start, start + READINESS_MAX_IDS))
    try {
        const pages = await Promise.all(
            batches.map(async batch =>
                readinessAnswerSchema.parse(
                    await upstream.generatorInternal<Generator['schemas']['Readiness']>(
                        '/internal/applications/readiness',
                        {
                            userId,
                            applicationIds: batch,
                        },
                    ),
                ),
            ),
        )
        for (const page of pages)
            for (const item of page.items)
                result.set(item.applicationId, {
                    readiness: {
                        match: item.match,
                        cv: item.cv,
                        answers: item.answers,
                        letters: item.letters,
                    },
                    stale: item.stale,
                })
        return result
    } catch {
        return undefined
    }
}
