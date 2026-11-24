import { z } from 'zod'
import { runSchema } from '../contracts/sources.schemas.js'
import { intakeItemSchema } from './stage.js'

/** One intake: the run of tailor-api-sources and how far each of its items got. */
export const intakeProgressSchema = z
    .object({
        run: runSchema,
        /** In the order they were given. */
        items: z.array(intakeItemSchema),
        /** Entries of an imported file that had neither a link nor a text (only in the answer to the import). */
        skipped: z.number().int().optional(),
        /** Services that could not be asked just now: the stages of their part may be behind. */
        unavailable: z.array(
            z.enum([
                'parser',
                'catalog',
            ]),
        ),
    })
    .meta({
        id: 'IntakeProgress',
    })
export type IntakeProgress = z.infer<typeof intakeProgressSchema>
