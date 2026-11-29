import { z } from 'zod'

/** Where an added vacancy is on its way to the base. */
export const intakeStages = [
    /** A link waiting for its reader. */
    'queued',
    /** The link could not be read: the person may attach the text or read the link again. */
    'needs_text',
    /** There is a text; its parse is waiting or under way. */
    'fetched',
    /** The parse failed; the person may retry. */
    'failed',
    /** Parsed; the base has not taken it yet. */
    'parsed',
    /** A new vacancy of the base, or a new version of the one this item made before. */
    'in_catalog',
    /** The base already had this vacancy (the same link). */
    'duplicate',
] as const
export type IntakeStage = (typeof intakeStages)[number]

export const intakeItemSchema = z
    .object({
        rawId: z.uuid(),
        position: z.number().int(),
        input: z.enum([
            'link',
            'text',
        ]),
        url: z.string().nullable(),
        stage: z.enum(intakeStages),
        /** Why it needs a text (`http_403`, `too_short`, …) or why the parse failed (`llm_provider_timeout`, …). */
        reason: z.string().nullable(),
        /** Who made the text: a reader of a link, or `text`. */
        reader: z.string().nullable(),
        textLength: z.number().int(),
        parse: z
            .object({
                id: z.uuid(),
                status: z.enum([
                    'queued',
                    'running',
                    'succeeded',
                    'failed',
                ]),
                attempt: z.number().int(),
                /** Requirements kept, and those dropped because their quote is not in the text. */
                requirements: z.number().int().nullable(),
                quotesNotFound: z.number().int().nullable(),
            })
            .nullable(),
        vacancy: z
            .object({
                id: z.uuid(),
                title: z.string().nullable(),
                company: z.string().nullable(),
                /** Another vacancy of the base with the same company, title and place under another link. */
                similarTo: z.uuid().nullable(),
            })
            .nullable(),
        updatedAt: z.iso.datetime(),
    })
    .meta({
        id: 'IntakeProgressItem',
    })
export type IntakeItem = z.infer<typeof intakeItemSchema>

/** What each service knows about one raw item. */
export type ItemFacts = {
    raw: {
        id: string
        position: number
        input: 'link' | 'text'
        url: string | null
        state: 'queued' | 'fetched' | 'needs_text'
        reason: string | null
        reader: string | null
        revision: number
        textLength: number
        updatedAt: string
    }
    parse?: {
        id: string
        rawRevision: number
        attempt: number
        status: 'queued' | 'running' | 'succeeded' | 'failed'
        failureCode: string | null
        requirements: number | null
        quotesNotFound: number | null
    }
    link?: {
        vacancyId: string
        outcome: 'created' | 'updated' | 'duplicate'
        similarTo: string | null
        title: string | null
        company: string | null
    }
}

/**
 * One item's progress from what sources, the parser and the catalog say. A
 * parse of an older revision of the text does not count: the newer text is
 * still to be parsed.
 */
export function intakeItem({ raw, parse, link }: ItemFacts): IntakeItem {
    const current = parse && parse.rawRevision === raw.revision ? parse : undefined
    let stage: IntakeStage
    let reason: string | null = null
    if (raw.state === 'queued') stage = 'queued'
    else if (raw.state === 'needs_text') {
        stage = 'needs_text'
        reason = raw.reason
    } else if (!current || current.status === 'queued' || current.status === 'running') stage = 'fetched'
    else if (current.status === 'failed') {
        stage = 'failed'
        reason = current.failureCode
    } else if (!link) stage = 'parsed'
    else stage = link.outcome === 'duplicate' ? 'duplicate' : 'in_catalog'

    const inBase = stage === 'in_catalog' || stage === 'duplicate'
    return {
        rawId: raw.id,
        position: raw.position,
        input: raw.input,
        url: raw.url,
        stage,
        reason,
        reader: raw.reader,
        textLength: raw.textLength,
        parse: current
            ? {
                  id: current.id,
                  status: current.status,
                  attempt: current.attempt,
                  requirements: current.requirements,
                  quotesNotFound: current.quotesNotFound,
              }
            : null,
        vacancy:
            inBase && link
                ? {
                      id: link.vacancyId,
                      title: link.title,
                      company: link.company,
                      similarTo: link.similarTo,
                  }
                : null,
        updatedAt: raw.updatedAt,
    }
}
