import { describe, expect, it } from 'vitest'
import { type ItemFacts, intakeItem } from './stage.js'

const raw = (overrides: Partial<ItemFacts['raw']> = {}): ItemFacts['raw'] => ({
    id: '019a5f00-0000-7000-8000-000000000001',
    position: 0,
    input: 'link',
    url: 'https://jobs.example.com/1',
    state: 'fetched',
    reason: null,
    reader: 'page',
    revision: 1,
    textLength: 4200,
    updatedAt: '2026-11-24T10:00:00.000Z',
    ...overrides,
})

const parse = (overrides: Partial<NonNullable<ItemFacts['parse']>> = {}): NonNullable<ItemFacts['parse']> => ({
    id: '019a5f00-0000-7000-8000-000000000002',
    rawRevision: 1,
    attempt: 1,
    status: 'succeeded',
    failureCode: null,
    requirements: 12,
    quotesNotFound: 1,
    ...overrides,
})

const link = (overrides: Partial<NonNullable<ItemFacts['link']>> = {}): NonNullable<ItemFacts['link']> => ({
    vacancyId: '019a5f00-0000-7000-8000-000000000003',
    outcome: 'created',
    similarTo: null,
    title: 'Backend Engineer',
    company: 'Example Labs',
    ...overrides,
})

describe('intakeItem', () => {
    it.each([
        [
            'a link waiting for its reader',
            {
                raw: raw({
                    state: 'queued',
                    revision: 0,
                }),
            },
            'queued',
            null,
        ],
        [
            'a link that could not be read',
            {
                raw: raw({
                    state: 'needs_text',
                    reason: 'http_403',
                    revision: 0,
                }),
            },
            'needs_text',
            'http_403',
        ],
        [
            'a text nobody parsed yet',
            {
                raw: raw(),
            },
            'fetched',
            null,
        ],
        [
            'a parse under way',
            {
                raw: raw(),
                parse: parse({
                    status: 'running',
                }),
            },
            'fetched',
            null,
        ],
        [
            'a failed parse',
            {
                raw: raw(),
                parse: parse({
                    status: 'failed',
                    failureCode: 'llm_provider_timeout',
                }),
            },
            'failed',
            'llm_provider_timeout',
        ],
        [
            'a parse the base has not taken yet',
            {
                raw: raw(),
                parse: parse(),
            },
            'parsed',
            null,
        ],
        [
            'a new vacancy',
            {
                raw: raw(),
                parse: parse(),
                link: link(),
            },
            'in_catalog',
            null,
        ],
        [
            'a vacancy the base already had',
            {
                raw: raw(),
                parse: parse(),
                link: link({
                    outcome: 'duplicate',
                }),
            },
            'duplicate',
            null,
        ],
    ] as const)('%s', (_, facts, stage, reason) => {
        const item = intakeItem(facts)
        expect(item.stage).toBe(stage)
        expect(item.reason).toBe(reason)
    })

    it('does not count the parse of an older text', () => {
        const item = intakeItem({
            raw: raw({
                revision: 2,
            }),
            parse: parse(),
            link: link(),
        })
        expect(item.stage).toBe('fetched')
        expect(item.parse).toBeNull()
        expect(item.vacancy).toBeNull()
    })

    it('names the vacancy and its look-alike once the item is in the base', () => {
        expect(
            intakeItem({
                raw: raw(),
                parse: parse(),
                link: link({
                    similarTo: '019a5f00-0000-7000-8000-000000000009',
                }),
            }),
        ).toMatchObject({
            stage: 'in_catalog',
            parse: {
                requirements: 12,
                quotesNotFound: 1,
            },
            vacancy: {
                id: '019a5f00-0000-7000-8000-000000000003',
                title: 'Backend Engineer',
                similarTo: '019a5f00-0000-7000-8000-000000000009',
            },
        })
    })
})
