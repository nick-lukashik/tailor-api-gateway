import { z } from 'zod'

/** Which reader took a link: the public API of a job board, or the page itself. */
export const readers = [
    'greenhouse',
    'lever',
    'ashby',
    'workable',
    'page',
] as const

/** A text longer than this is refused. */
export const TEXT_MAX = 100_000

/** The API contract of sources; OpenAPI is generated from these schemas. */

export const INTAKE_MAX_ITEMS = 200

export const rawStates = [
    /** A link waiting for its reader. */
    'queued',
    /** There is a text: read from the link or given by the person. */
    'fetched',
    /** The link could not be read (or gave nothing): the person may attach the text. */
    'needs_text',
] as const
export type RawState = (typeof rawStates)[number]

// Strict: an unknown or misspelled field is a client error, not silently dropped.
export const intakeItemSchema = z
    .strictObject({
        url: z
            .url({
                protocol: /^https?$/,
            })
            .max(2048)
            .optional(),
        /** Raw, unformatted: whatever was copied from the page. Blank counts as none. */
        text: z.string().trim().max(TEXT_MAX).default(''),
    })
    .refine(item => item.url !== undefined || item.text !== '', {
        error: 'A vacancy needs a link or its text',
    })
    .meta({
        id: 'IntakeItem',
    })

export const intakeSchema = z
    .strictObject({
        items: z.array(intakeItemSchema).min(1).max(INTAKE_MAX_ITEMS),
    })
    .meta({
        id: 'Intake',
    })
export type Intake = z.output<typeof intakeSchema>

export const importSchema = z
    .strictObject({
        /** The parsed JSON of the file: a list, `{ items }`, `{ vacancies }` or one vacancy with `url` and `text`. */
        file: z.unknown(),
    })
    .meta({
        id: 'IntakeImport',
    })
export type IntakeImport = z.output<typeof importSchema>

export const attachTextSchema = z
    .strictObject({
        text: z.string().trim().min(1).max(TEXT_MAX),
    })
    .meta({
        id: 'AttachText',
    })
export type AttachText = z.output<typeof attachTextSchema>

/** A raw item without its text. */
export const rawItemSchema = z
    .object({
        id: z.uuid(),
        runId: z.uuid(),
        sourceId: z.uuid(),
        addedBy: z.uuid().nullable(),
        position: z.number().int(),
        input: z.enum([
            'link',
            'text',
        ]),
        url: z.string().nullable(),
        urlKey: z.string().nullable(),
        state: z.enum(rawStates),
        /** Why it needs a text: `http_403`, `not_found`, `no_content`, `timeout`, … */
        reason: z.string().nullable(),
        /** A reader of a link, or `text` for a text the person gave. */
        reader: z
            .enum([
                ...readers,
                'text',
            ])
            .nullable(),
        /** 0 until there is a text. */
        revision: z.number().int(),
        textLength: z.number().int(),
        textSha256: z.string().nullable(),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
    })
    .meta({
        id: 'RawItem',
    })
export type RawItem = z.infer<typeof rawItemSchema>

export const rawItemTextSchema = rawItemSchema
    .extend({
        text: z.string(),
        /** What the reader received, without the bodies. */
        documents: z.array(
            z.object({
                kind: z.string(),
                url: z.string(),
                format: z.enum([
                    'json',
                    'html',
                ]),
                length: z.number().int(),
                truncated: z.boolean(),
            }),
        ),
    })
    .meta({
        id: 'RawItemWithText',
    })
export type RawItemText = z.infer<typeof rawItemTextSchema>

/** For the parser: the text and the documents whole. */
export const rawItemFullSchema = rawItemSchema
    .extend({
        sourceKind: z.string(),
        text: z.string(),
        documents: z.array(
            z.object({
                kind: z.string(),
                url: z.string(),
                format: z.enum([
                    'json',
                    'html',
                ]),
                body: z.string(),
                truncated: z.boolean(),
            }),
        ),
    })
    .meta({
        id: 'RawItemFull',
    })
export type RawItemFull = z.infer<typeof rawItemFullSchema>

export const runSchema = z
    .object({
        id: z.uuid(),
        sourceId: z.uuid(),
        startedBy: z.uuid().nullable(),
        items: z.number().int(),
        /** Entries of an imported file that had neither a link nor a text (0 for other runs). */
        skipped: z.number().int(),
        createdAt: z.iso.datetime(),
    })
    .meta({
        id: 'Run',
    })

export const runWithItemsSchema = z
    .object({
        run: runSchema,
        /** In the order they were given. */
        items: z.array(rawItemSchema),
        /** The same as `run.skipped`, for an import (kept for the callers of step 1.2). */
        skipped: z.number().int().optional(),
    })
    .meta({
        id: 'RunWithItems',
    })
export type RunWithItems = z.infer<typeof runWithItemsSchema>

export const runListSchema = z
    .object({
        items: z.array(runSchema),
    })
    .meta({
        id: 'RunList',
    })

export const rawListQuerySchema = z
    .object({
        /** Up to 200 ids, comma-separated. */
        ids: z
            .string()
            .transform(value => value.split(',').filter(Boolean))
            .pipe(z.array(z.uuid()).min(1).max(INTAKE_MAX_ITEMS))
            .optional(),
        /** Or the caller's items in one state (`needs_text`: links waiting for the person's text), the newest 200. */
        state: z.enum(rawStates).optional(),
    })
    .refine(value => Boolean(value.ids) !== Boolean(value.state), {
        error: 'Give either ids or state',
    })
export type RawListQuery = z.output<typeof rawListQuerySchema>

export const rawListSchema = z
    .object({
        items: z.array(rawItemSchema),
    })
    .meta({
        id: 'RawItemList',
    })

export const sourceSchema = z
    .object({
        id: z.uuid(),
        kind: z.string(),
        name: z.string(),
        createdAt: z.iso.datetime(),
    })
    .meta({
        id: 'Source',
    })

export const sourceListSchema = z
    .object({
        items: z.array(sourceSchema),
        /** The kinds of source this service can read. */
        kinds: z.array(z.string()),
    })
    .meta({
        id: 'SourceList',
    })
