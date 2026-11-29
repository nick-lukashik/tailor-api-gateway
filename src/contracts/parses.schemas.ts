import { z } from 'zod'
import { applyFormSchema } from './apply-form.js'
import { skillKinds, vacancySchema } from './vacancy-format.js'

/** The API contract of the parser; OpenAPI is generated from these schemas. */

export const parseStatuses = [
    'queued',
    'running',
    'succeeded',
    'failed',
] as const
export type ParseStatus = (typeof parseStatuses)[number]

export const parseReportSchema = z
    .object({
        requirements: z.object({
            /** As the model returned them. */
            total: z.number().int(),
            /** Kept: the quote is in the raw text. */
            kept: z.number().int(),
            /** Dropped: the quote is not in the raw text. */
            dropped: z.array(
                z.object({
                    id: z.string(),
                    text: z.string(),
                    quote: z.string(),
                }),
            ),
        }),
        skills: z.object({
            total: z.number().int(),
            kept: z.number().int(),
            respelled: z.array(
                z.object({
                    from: z.string(),
                    to: z.string(),
                }),
            ),
            rekinded: z.array(
                z.object({
                    name: z.string(),
                    from: z.string(),
                    to: z.string(),
                }),
            ),
            merged: z.array(z.string()),
        }),
    })
    .meta({
        id: 'ParseReport',
    })

/** A parse without its result. */
export const parseSchema = z
    .object({
        id: z.uuid(),
        rawId: z.uuid(),
        rawRevision: z.number().int(),
        attempt: z.number().int(),
        status: z.enum(parseStatuses),
        /** Short code of a failure: `llm_provider_timeout`, `llm_invalid_output`, `raw_not_found`, `superseded`, … */
        failureCode: z.string().nullable(),
        formatVersion: z.number().int(),
        promptVersion: z.number().int(),
        model: z.string(),
        effort: z.string(),
        /** The parse whose answer was taken instead of a model call. */
        reusedFrom: z.uuid().nullable(),
        requirements: z.number().int().nullable(),
        quotesNotFound: z.number().int().nullable(),
        createdAt: z.iso.datetime(),
        finishedAt: z.iso.datetime().nullable(),
    })
    .meta({
        id: 'Parse',
    })
export type Parse = z.infer<typeof parseSchema>

export const parseDetailSchema = parseSchema
    .extend({
        vacancy: vacancySchema.nullable(),
        applyForm: applyFormSchema.nullable(),
        report: parseReportSchema.nullable(),
        /** Earlier parses of the same raw item, newest first. */
        history: z.array(parseSchema),
    })
    .meta({
        id: 'ParseDetail',
    })
export type ParseDetail = z.infer<typeof parseDetailSchema>

export const parseListQuerySchema = z.object({
    /** Up to 200 raw item ids, comma-separated. */
    rawIds: z
        .string()
        .transform(value => value.split(',').filter(Boolean))
        .pipe(z.array(z.uuid()).min(1).max(200)),
})
export type ParseListQuery = z.output<typeof parseListQuerySchema>

export const parseListSchema = z
    .object({
        /** The newest parse of each raw item that has one. */
        items: z.array(parseSchema),
    })
    .meta({
        id: 'ParseList',
    })

export const retryParseSchema = z
    .strictObject({
        rawId: z.uuid(),
    })
    .meta({
        id: 'RetryParse',
    })
export type RetryParse = z.output<typeof retryParseSchema>

export const skillTermSchema = z
    .object({
        /** The spelling a vacancy card shows. */
        name: z.string(),
        kind: z.enum(skillKinds),
        /** Every spelling that points at the term, as keys: lowercase letters, digits, `+`, `#`. */
        keys: z.array(z.string()),
    })
    .meta({
        id: 'SkillTerm',
    })

export const skillTermListSchema = z
    .object({
        items: z.array(skillTermSchema),
    })
    .meta({
        id: 'SkillTermList',
    })

export const putSkillTermSchema = z
    .strictObject({
        name: z.string().trim().min(1).max(100),
        kind: z.enum(skillKinds),
        aliases: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
    })
    .meta({
        id: 'PutSkillTerm',
    })
export type PutSkillTerm = z.output<typeof putSkillTermSchema>

export const reparseSchema = z
    .strictObject({
        /** At most this many raw items in one call (1–500, 100). */
        limit: z.int().min(1).max(500).default(100),
        /** Also raw items whose newest parse failed (they make a model call each). */
        failed: z.boolean().default(false),
    })
    .meta({
        id: 'Reparse',
    })
export type Reparse = z.output<typeof reparseSchema>

export const reparseResultSchema = z
    .object({
        queued: z.number().int(),
        items: z.array(parseSchema),
    })
    .meta({
        id: 'ReparseResult',
    })
