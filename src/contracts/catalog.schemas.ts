import { z } from 'zod'
import { applyFieldSchema, applyFormSources } from './apply-form.js'
import { remoteModes, roles, vacancyKinds, vacancySchema } from './vacancy-format.js'

/** The API contract of the catalog; OpenAPI is generated from these schemas. */

export const vacancyStates = [
    'open',
    'closed',
] as const

const flag = z.enum([
    'true',
    'false',
])

const list = (value: string) =>
    value
        .split(',')
        .map(part => part.trim())
        .filter(Boolean)

export const vacancyListQuerySchema = z.object({
    /** `open` (default), `closed` or `all`. */
    state: z
        .enum([
            ...vacancyStates,
            'all',
        ])
        .default('open'),
    kind: z.enum(vacancyKinds).optional(),
    /** One role or several, comma-separated. */
    role: z
        .string()
        .transform(list)
        .pipe(z.array(z.enum(roles)).min(1).max(roles.length))
        .optional(),
    /** One technology or several, comma-separated; case does not matter. */
    primaryTech: z.string().max(200).transform(list).pipe(z.array(z.string()).min(1).max(20)).optional(),
    /** Tags, comma-separated: a vacancy must have every one. */
    tags: z.string().max(400).transform(list).pipe(z.array(z.string()).min(1).max(20)).optional(),
    /** One mode or several, comma-separated. */
    remote: z
        .string()
        .transform(list)
        .pipe(z.array(z.enum(remoteModes)).min(1).max(remoteModes.length))
        .optional(),
    /** A part of the location, as written in the vacancy. */
    location: z.string().trim().min(1).max(100).optional(),
    aiRequirements: flag.optional(),
    /** `false` hides vacancies marked as a duplicate of another. */
    duplicates: flag.optional(),
    /** Words to find in the title, company, summary, skills, tags and requirements; every word must be there. */
    q: z.string().trim().min(1).max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
    cursor: z.string().min(1).max(200).optional(),
})
export type VacancyListQuery = z.output<typeof vacancyListQuerySchema>

/** The filters of the list, for the facets: no paging. */
export const vacancyFiltersSchema = vacancyListQuerySchema.omit({
    limit: true,
    cursor: true,
})
export type VacancyFilters = z.output<typeof vacancyFiltersSchema>

/** A vacancy in a list: what filters and a row of the table need. */
export const vacancySummarySchema = z
    .object({
        id: z.uuid(),
        state: z.enum(vacancyStates),
        version: z.number().int(),
        url: z.string().nullable(),
        duplicateOf: z.uuid().nullable(),
        kind: z.enum(vacancyKinds),
        title: z.string().nullable(),
        company: z.string().nullable(),
        role: z.enum(roles),
        primaryTech: z.string().nullable(),
        seniority: z.string().nullable(),
        remote: z.enum(remoteModes),
        location: z.string().nullable(),
        language: z.string().nullable(),
        aiRole: z.boolean(),
        aiRequirements: z.boolean(),
        tags: z.array(z.string()),
        technologies: z.array(z.string()),
        sourceKind: z.string(),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
        closedAt: z.iso.datetime().nullable(),
    })
    .meta({
        id: 'VacancySummary',
    })
export type VacancySummary = z.infer<typeof vacancySummarySchema>

export const vacancyListSchema = z
    .object({
        items: z.array(vacancySummarySchema),
        /** How many vacancies the filters select, on every page. */
        total: z.number().int(),
        /** Pass as `cursor` for the next page; null on the last one. */
        nextCursor: z.string().nullable(),
    })
    .meta({
        id: 'VacancyList',
    })

export const quoteCheckSchema = z
    .object({
        /** Requirements as the model returned them. */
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
    })
    .meta({
        id: 'QuoteCheck',
    })

export const vacancyVersionRefSchema = z
    .object({
        version: z.number().int(),
        /** The raw item of tailor-api-sources the version was parsed from, and its revision. */
        rawId: z.uuid(),
        rawRevision: z.number().int(),
        /** The parse of tailor-api-parser that made it. */
        parseId: z.uuid(),
        formatVersion: z.number().int(),
        promptVersion: z.number().int(),
        model: z.string(),
        createdAt: z.iso.datetime(),
    })
    .meta({
        id: 'VacancyVersionRef',
    })

export const catalogApplyFormSchema = z
    .object({
        source: z.enum(applyFormSources),
        url: z.string().nullable(),
        fields: z.array(applyFieldSchema),
        updatedAt: z.iso.datetime(),
    })
    .meta({
        id: 'CatalogApplyForm',
    })

/** The card of a vacancy: the row, the document of its current version and everything around it. */
export const vacancyCardSchema = z
    .object({
        vacancy: vacancySummarySchema,
        /** The current version in the single format; `requirementItems` is the requirement table. */
        document: vacancySchema,
        /** Where the current version came from. */
        source: vacancyVersionRefSchema,
        quoteCheck: quoteCheckSchema,
        applyForm: catalogApplyFormSchema.nullable(),
        /** Every version, newest first, without the documents. */
        versions: z.array(vacancyVersionRefSchema),
        /** Vacancies linked as the same posting: the one this is a duplicate of, and those that are duplicates of this. */
        duplicates: z.array(vacancySummarySchema),
    })
    .meta({
        id: 'VacancyCard',
    })
export type VacancyCard = z.infer<typeof vacancyCardSchema>

export const vacancyVersionSchema = vacancyVersionRefSchema
    .extend({
        document: vacancySchema,
        quoteCheck: quoteCheckSchema,
    })
    .meta({
        id: 'VacancyVersion',
    })

export const byRawQuerySchema = z.object({
    /** Up to 200 raw item ids, comma-separated. */
    rawIds: z.string().transform(list).pipe(z.array(z.uuid()).min(1).max(200)),
})
export type ByRawQuery = z.output<typeof byRawQuerySchema>

export const rawOutcomes = [
    'created',
    'updated',
    'duplicate',
] as const

export const byRawSchema = z
    .object({
        /** One entry per raw item that reached the base. */
        items: z.array(
            z.object({
                rawId: z.uuid(),
                vacancyId: z.uuid(),
                /** `created`: a new vacancy; `updated`: a new version of its vacancy; `duplicate`: the base already had this link. */
                outcome: z.enum(rawOutcomes),
                version: z.number().int(),
                /** A vacancy with the same company, title and place under another link, if the base has one. */
                similarTo: z.uuid().nullable(),
                title: z.string().nullable(),
                company: z.string().nullable(),
            }),
        ),
    })
    .meta({
        id: 'VacanciesByRaw',
    })

const counted = z.array(
    z.object({
        value: z.string(),
        count: z.number().int(),
    }),
)

export const facetsSchema = z
    .object({
        /**
         * Values with how many vacancies have each, most frequent first (at most 100). Each facet counts among
         * what the other filters select, leaving its own filter out, so the other values of a chosen one still show.
         */
        kind: counted,
        roles: counted,
        primaryTech: counted,
        tags: counted,
        remote: counted,
        /** The location as written in the vacancy. */
        location: counted,
        /** `true` and `false`. */
        aiRequirements: counted,
        /** How many vacancies every filter selects. */
        total: z.number().int(),
    })
    .meta({
        id: 'VacancyFacets',
    })
