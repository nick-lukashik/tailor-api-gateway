import { z } from 'zod'
import type { components as Generator } from '../contracts/generator.js'
import type { components as Sources } from '../contracts/sources.js'
import type { components as Tracker } from '../contracts/tracker.js'
import { derived, upstream, upstreamSchema } from '../openapi/upstream.js'
import { type Readiness, readinessSchema, type Stale, staleSchema } from './readiness.js'

type Application = Tracker['schemas']['Application']
type Today = Tracker['schemas']['Today']

/** What a row of the pool or the day shows besides the application: its newest CV and what is made for it. */
const rowFields = {
    /** The newest CV version of the application (any status); null when it has none. */
    cv: upstream('generator', 'CvSummary').nullable(),
    /** Match, CV, form answers and letters: ready, being made, not made, failed; null when the generator cannot be asked. */
    readiness: readinessSchema.nullable(),
    /** What was built by older rules than today's; null when the generator cannot be asked. */
    stale: staleSchema.nullable(),
}

/** An application of the tracker as a row of the pool or the day. */
export const poolRowSchema = z.intersection(upstream('tracker', 'Application'), z.object(rowFields)).meta({
    id: 'PoolRow',
})
export type PoolRow = Application & {
    cv: Generator['schemas']['CvSummary'] | null
    readiness: Readiness | null
    stale: Stale | null
}

/** One application as its screen needs it: the tracker's application with its history, and the latest match. */
export const applicationViewSchema = z
    .intersection(
        upstream('tracker', 'ApplicationDetail'),
        z.object({
            /** The newest match of the application's vacancy that succeeded (tailor-api-generator); null when none. */
            match: upstream('generator', 'Match').nullable(),
            /** A match of the vacancy that is queued or running, if any. */
            matchUnderWay: upstream('generator', 'Match').nullable(),
            /** The newest ready CV of the application (its public link in `file.publicUrl`); null when none. */
            cv: upstream('generator', 'Cv').nullable(),
            /** A CV version that is queued or being made, if any. */
            cvUnderWay: upstream('generator', 'Cv').nullable(),
            /** Match, CV, form answers and letters; null without a vacancy or when the generator cannot be asked. */
            readiness: readinessSchema.nullable(),
            /** What was built by older rules than today's; null as `readiness`. */
            stale: staleSchema.nullable(),
            /** Services that could not be asked just now. */
            unavailable: z.array(
                z.enum([
                    'generator',
                ]),
            ),
        }),
    )
    .meta({
        id: 'ApplicationView',
    })
export type ApplicationView = Tracker['schemas']['ApplicationDetail'] & {
    match: Generator['schemas']['Match'] | null
    matchUnderWay: Generator['schemas']['Match'] | null
    cv: Generator['schemas']['Cv'] | null
    cvUnderWay: Generator['schemas']['Cv'] | null
    readiness: Readiness | null
    stale: Stale | null
    unavailable: 'generator'[]
}

export const runCvSchema = z
    .strictObject({
        /** The match to follow; by default the newest finished match of the application's vacancy. */
        matchId: z.uuid().nullable().default(null),
    })
    .meta({
        id: 'RunCv',
    })
export type RunCv = z.output<typeof runCvSchema>

export const keepAnswerSchema = z
    .strictObject({
        /** The kind of question (`motivation.company`); by default the one Tailor recognised. */
        questionClass: z
            .string()
            .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/, {
                error: 'dotted lowercase words: motivation.company',
            })
            .optional(),
    })
    .meta({
        id: 'KeepAnswer',
    })
export type KeepAnswer = z.output<typeof keepAnswerSchema>

export const runMatchSchema = z
    .strictObject({
        /** `true`: a new model call even when a match of the same profile and vacancy versions exists. */
        force: z.boolean().default(false),
    })
    .meta({
        id: 'RunMatch',
    })
export type RunMatch = z.output<typeof runMatchSchema>

type JsonSchema = Record<string, unknown>

/** The properties of an upstream object schema, to change some of them. */
const propertiesOf = (schema: JsonSchema, where: string) => {
    const properties = schema.properties as Record<string, JsonSchema> | undefined
    if (!properties) throw new Error(`${where} is not an object schema with properties`)
    return properties
}

const withRequired = (schema: JsonSchema, ...names: string[]) => ({
    ...schema,
    required: [
        ...new Set([
            ...((schema.required as string[] | undefined) ?? []),
            ...names,
        ]),
    ],
})

/** The pool as a list shows it: the tracker's list of applications, each a row with its newest CV and readiness. */
export const poolListSchema = derived('PoolList', fromZod => {
    const list = upstreamSchema('tracker', 'ApplicationList')
    const properties = propertiesOf(list, 'ApplicationList')
    properties.items = fromZod(z.array(poolRowSchema))
    properties.unavailable = fromZod(
        z
            .array(
                z.enum([
                    'generator',
                ]),
            )
            .describe(
                'Services that could not be asked just now (`cv`, `readiness` and `stale` are null for every row then).',
            ),
    )
    return withRequired(list, 'unavailable')
})
export type PoolList = Omit<Tracker['schemas']['ApplicationList'], 'items'> & {
    items: PoolRow[]
    unavailable: 'generator'[]
}

/** The day as its screen shows it: the tracker's day, each application to apply to a row, and the links waiting for a text. */
export const todayViewSchema = derived('TodayView', fromZod => {
    const today = upstreamSchema('tracker', 'Today')
    const properties = propertiesOf(today, 'Today')
    const apply = properties.apply
    if (!apply) throw new Error('Today has no apply')
    propertiesOf(apply, 'Today.apply').items = fromZod(z.array(poolRowSchema))
    properties.needsText = fromZod(
        z
            .int()
            .nullable()
            .describe(
                'How many of the caller’s links wait for a text (`GET /pool/needs-text`); null when sources cannot be asked.',
            ),
    )
    properties.unavailable = fromZod(
        z
            .array(
                z.enum([
                    'generator',
                    'sources',
                ]),
            )
            .describe('Services that could not be asked just now.'),
    )
    return withRequired(today, 'needsText', 'unavailable')
})
export type TodayView = Omit<Today, 'apply'> & {
    apply: Omit<Today['apply'], 'items'> & {
        items: PoolRow[]
    }
    needsText: number | null
    unavailable: ('generator' | 'sources')[]
}

/** The links that could not be read (sources' `needs_text`): the old sheet «Скинуть описание». */
export const needsTextSchema = z
    .object({
        items: z.array(
            z.object({
                raw: upstream('sources', 'RawItem'),
                /** The application of the pool waiting for this link, if any. */
                application: upstream('tracker', 'Application').nullable(),
            }),
        ),
    })
    .meta({
        id: 'NeedsText',
    })
export type NeedsText = {
    items: {
        raw: Sources['schemas']['RawItem']
        application: Application | null
    }[]
}

export const rebuildParts = [
    'vacancy',
    'match',
    'cv',
    'materials',
] as const
export type RebuildPart = (typeof rebuildParts)[number]

const rebuildFields = {
    /** What to build anew: the vacancy's parse, the match, the CV, the materials (answers and letters). By default all. */
    parts: z
        .array(z.enum(rebuildParts))
        .min(1)
        .default([
            ...rebuildParts,
        ]),
    /** `true` (default): only the parts built by older rules than today's. */
    onlyStale: z.boolean().default(true),
}

export const rebuildSchema = z
    .strictObject({
        applicationIds: z.array(z.uuid()).min(1).max(100),
        ...rebuildFields,
    })
    .meta({
        id: 'Rebuild',
    })
export type Rebuild = z.output<typeof rebuildSchema>

export const rebuildOneSchema = z.strictObject(rebuildFields).meta({
    id: 'RebuildOne',
})
export type RebuildOne = z.output<typeof rebuildOneSchema>

const parts = z.array(z.enum(rebuildParts))

export const rebuildResultSchema = z
    .object({
        /** What was started now, per application. */
        started: z.array(
            z.object({
                applicationId: z.uuid(),
                parts,
            }),
        ),
        /** Parts that wait for a part started now (a CV for its new match): rebuild them once `after` is done. */
        later: z.array(
            z.object({
                applicationId: z.uuid(),
                parts,
                after: parts,
            }),
        ),
        /** Not touched: sent or later (D-175), nothing built by older rules, or no vacancy yet. */
        skipped: z.array(
            z.object({
                applicationId: z.uuid(),
                reason: z.enum([
                    'sent',
                    'not_stale',
                    'no_vacancy',
                ]),
            }),
        ),
        /** A part its service refused or could not start, with the service's error code. */
        failed: z.array(
            z.object({
                applicationId: z.uuid(),
                part: z.enum(rebuildParts),
                code: z.string(),
            }),
        ),
    })
    .meta({
        id: 'RebuildResult',
    })
export type RebuildResult = z.infer<typeof rebuildResultSchema>
