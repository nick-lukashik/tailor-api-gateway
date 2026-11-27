import { z } from 'zod'
import { upstream } from '../openapi/upstream.js'
import { intakeItemSchema } from './stage.js'

/** One intake: the run of tailor-api-sources and how far each of its items got. */
export const intakeProgressSchema = z
    .object({
        run: upstream('sources', 'Run'),
        /** In the order they were given. */
        items: z.array(intakeItemSchema),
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
