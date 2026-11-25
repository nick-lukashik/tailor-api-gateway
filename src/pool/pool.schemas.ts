import { z } from 'zod'
import { cvSchema, cvSummarySchema } from '../contracts/generator/cvs.schemas.js'
import { matchSchema } from '../contracts/generator/matches.schemas.js'
import { rawItemSchema } from '../contracts/sources.schemas.js'
import { todaySchema } from '../contracts/tracker/agenda.schemas.js'
import {
    applicationDetailSchema,
    applicationListSchema,
    applicationSchema,
    queueImportResultSchema,
} from '../contracts/tracker/pool.schemas.js'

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

const cell = z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
])

/** The owner's queue sheet («Очередь») as a JSON file: one row per vacancy, a link where there is one. */
export const queueFileSchema = z
    .looseObject({
        source: z.string().max(200).optional(),
        exportedAt: z.string().max(40).optional(),
        rows: z
            .array(
                z.looseObject({
                    number: z.int().min(1),
                    group: z.string().nullable().optional(),
                    priority: z
                        .union([
                            z.int(),
                            z.string(),
                            z.null(),
                        ])
                        .optional(),
                    vacancy: z.string().max(2_000).nullable().optional(),
                    url: z.string().max(4_000).nullable().optional(),
                    cv: cell.optional(),
                    notes: z.string().max(20_000).nullable().optional(),
                    check: cell.optional(),
                    status: z.string().max(200).nullable().optional(),
                    baseCv: cell.optional(),
                    missing: cell.optional(),
                    textNeeded: cell.optional(),
                }),
            )
            .min(1)
            .max(1_000),
        /** `new` (default): only links of rows the pool has no raw item or vacancy for go to intake; `all`: every link. */
        intake: z
            .enum([
                'new',
                'all',
            ])
            .default('new'),
    })
    .meta({
        id: 'QueueFile',
    })
export type QueueFile = z.output<typeof queueFileSchema>

export const queueImportViewSchema = z
    .object({
        intake: z.object({
            /** The intakes of tailor-api-sources the links went to (at most 200 links each). */
            runIds: z.array(z.uuid()),
            /** Links sent to intake now. */
            sent: z.int(),
            /** Rows whose link the pool already had: not sent again. */
            kept: z.int(),
            /** Links intake refused (not a link it can read): the row is in the pool without a vacancy. */
            refused: z.array(
                z.object({
                    number: z.int(),
                    reason: z.string(),
                }),
            ),
        }),
        pool: queueImportResultSchema,
    })
    .meta({
        id: 'QueueImportView',
    })

/** The pool as a list shows it: the tracker's applications, each with its newest CV version. */
export const poolListSchema = applicationListSchema
    .extend({
        items: z.array(
            applicationSchema.extend({
                /** The newest CV version of the application (any status); null when it has none. */
                cv: cvSummarySchema.nullable(),
            }),
        ),
        /** Services that could not be asked just now (`cv` is null for every row then). */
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
            items: z.array(
                applicationSchema.extend({
                    /** The newest CV version of the application (any status); null when it has none. */
                    cv: cvSummarySchema.nullable(),
                }),
            ),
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
                /** The application of the pool waiting for this link, if any (an imported row). */
                application: applicationSchema.nullable(),
            }),
        ),
    })
    .meta({
        id: 'NeedsText',
    })
export type NeedsText = z.infer<typeof needsTextSchema>
