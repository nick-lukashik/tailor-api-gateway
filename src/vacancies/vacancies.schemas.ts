import { z } from 'zod'
import type { components as Catalog } from '../contracts/catalog.js'
import type { components as Parser } from '../contracts/parser.js'
import { upstream } from '../openapi/upstream.js'

/**
 * The card of a vacancy as one screen needs it: the catalog's card, the raw
 * text it was parsed from (tailor-api-sources) and the full report of the
 * parse (tailor-api-parser).
 */
export const vacancyViewSchema = z
    .intersection(
        upstream('catalog', 'VacancyCard'),
        z.object({
            /** The text the current version was parsed from; null when sources cannot be asked or no longer has it. */
            raw: z
                .object({
                    id: z.uuid(),
                    revision: z.number().int(),
                    /** A reader of a link, or `text` for a pasted text. */
                    reader: z.string().nullable(),
                    url: z.string().nullable(),
                    text: z.string(),
                    /** True when the text is of a newer revision than the one this version was parsed from. */
                    newer: z.boolean(),
                })
                .nullable(),
            /** What the code checks did to the model's answer; null when the parser cannot be asked. */
            parseReport: upstream('parser', 'ParseReport').nullable(),
            /** Services that could not be asked just now. */
            unavailable: z.array(
                z.enum([
                    'sources',
                    'parser',
                ]),
            ),
        }),
    )
    .meta({
        id: 'VacancyView',
    })
export type VacancyView = Catalog['schemas']['VacancyCard'] & {
    raw: {
        id: string
        revision: number
        reader: string | null
        url: string | null
        text: string
        newer: boolean
    } | null
    parseReport: Parser['schemas']['ParseReport'] | null
    unavailable: ('sources' | 'parser')[]
}
