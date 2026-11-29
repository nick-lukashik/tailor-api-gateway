import { z } from 'zod'
import { cvSchema, cvSummarySchema } from '../contracts/generator/cvs.schemas.js'
import { matchSchema } from '../contracts/generator/matches.schemas.js'
import { rawItemSchema } from '../contracts/sources.schemas.js'
import { todaySchema } from '../contracts/tracker/agenda.schemas.js'
import { applicationDetailSchema, applicationListSchema, applicationSchema } from '../contracts/tracker/pool.schemas.js'
import { readinessSchema, staleSchema } from './readiness.js'

/** What a row of the pool or the day shows besides the application: its newest CV and what is made for it. */
const rowFields = {
    /** The newest CV version of the application (any status); null when it has none. */
    cv: cvSummarySchema.nullable(),
    /** Match, CV, form answers and letters: ready, being made, not made, failed; null when the generator cannot be asked. */
    readiness: readinessSchema.nullable(),
    /** What was built by older rules than today's; null when the generator cannot be asked. */
    stale: staleSchema.nullable(),
}

/** One application as its screen needs it: the tracker's application with its history, and the latest match. */
export const applicationViewSchema = applicationDetailSchema
    .extend({
        /** The newest match of the application's vacancy that succeeded (tailor-api-generator); null when none. */
        match: matchSchema.nullable(),
        /** A match of the vacancy that is queued or running, if any. */
        matchUnderWay: matchSchema.nullable(),
        /** The newest ready CV of the application (its public link in `file.publicUrl`); null when none. */
        cv: cvSchema.nullable(),
        /** A CV version that is queued or being made, if any. */
        cvUnderWay: cvSchema.nullable(),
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
    })
    .meta({
        id: 'ApplicationView',
    })
export type ApplicationView = z.infer<typeof applicationViewSchema>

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

/** The pool as a list shows it: the tracker's applications, each with its newest CV version. */
export const poolListSchema = applicationListSchema
    .extend({
        items: z.array(applicationSchema.extend(rowFields)),
        /** Services that could not be asked just now (`cv`, `readiness` and `stale` are null for every row then). */
        unavailable: z.array(
            z.enum([
                'generator',
            ]),
        ),
    })
    .meta({
        id: 'PoolList',
    })
export type PoolList = z.infer<typeof poolListSchema>

/** The day as its screen shows it: the tracker's day, each application to apply to with its newest CV, and the links waiting for a text. */
export const todayViewSchema = todaySchema
    .extend({
        apply: todaySchema.shape.apply.extend({
            items: z.array(applicationSchema.extend(rowFields)),
        }),
        /** How many of the caller's links wait for a text (`GET /pool/needs-text`); null when sources cannot be asked. */
        needsText: z.int().nullable(),
        /** Services that could not be asked just now. */
        unavailable: z.array(
            z.enum([
                'generator',
                'sources',
            ]),
        ),
    })
    .meta({
        id: 'TodayView',
    })
export type TodayView = z.infer<typeof todayViewSchema>

/** The links that could not be read (sources' `needs_text`): the old sheet «Скинуть описание». */
export const needsTextSchema = z
    .object({
        items: z.array(
            z.object({
                raw: rawItemSchema,
                /** The application of the pool waiting for this link, if any. */
                application: applicationSchema.nullable(),
            }),
        ),
    })
    .meta({
        id: 'NeedsText',
    })
export type NeedsText = z.infer<typeof needsTextSchema>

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
