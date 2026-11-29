import { z } from 'zod'
import { vacancyCardSchema } from '../contracts/catalog.schemas.js'
import { parseReportSchema } from '../contracts/parses.schemas.js'

/**
 * The card of a vacancy as one screen needs it: the catalog's card, the raw
 * text it was parsed from (tailor-api-sources) and the full report of the
 * parse (tailor-api-parser).
 */
export const vacancyViewSchema = vacancyCardSchema
    .extend({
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
        parseReport: parseReportSchema.nullable(),
        /** Services that could not be asked just now. */
        unavailable: z.array(
            z.enum([
                'sources',
                'parser',
            ]),
        ),
    })
    .meta({
        id: 'VacancyView',
    })
export type VacancyView = z.infer<typeof vacancyViewSchema>
