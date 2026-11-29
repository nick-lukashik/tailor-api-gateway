import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { OWNER, SOURCES_TOKEN, startApp, type TestApp } from './harness.js'

const RUN = '019a5f00-0000-7000-8000-0000000000a1'
const RAW_TEXT = '019a5f00-0000-7000-8000-0000000000b1'
const RAW_LINK = '019a5f00-0000-7000-8000-0000000000b2'
const RAW_BLOCKED = '019a5f00-0000-7000-8000-0000000000b3'
const PARSE = '019a5f00-0000-7000-8000-0000000000c1'
const VACANCY = '019a5f00-0000-7000-8000-0000000000d1'

const raw = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    runId: RUN,
    sourceId: '019a5f00-0000-7000-8000-0000000000e1',
    addedBy: OWNER,
    position: 0,
    input: 'text',
    url: null,
    urlKey: null,
    state: 'fetched',
    reason: null,
    reader: 'text',
    revision: 1,
    textLength: 1200,
    textSha256: 'a'.repeat(64),
    createdAt: '2026-11-24T10:00:00.000Z',
    updatedAt: '2026-11-24T10:00:01.000Z',
    ...overrides,
})

const run = (items: unknown[]) => ({
    run: {
        id: RUN,
        sourceId: '019a5f00-0000-7000-8000-0000000000e1',
        startedBy: OWNER,
        items: items.length,
        createdAt: '2026-11-24T10:00:00.000Z',
    },
    items,
})

const parse = (rawId: string, overrides: Record<string, unknown> = {}) => ({
    id: PARSE,
    rawId,
    rawRevision: 1,
    attempt: 1,
    status: 'succeeded',
    failureCode: null,
    formatVersion: 1,
    promptVersion: 2,
    model: 'test-model',
    effort: 'low',
    reusedFrom: null,
    requirements: 14,
    quotesNotFound: 1,
    createdAt: '2026-11-24T10:00:02.000Z',
    finishedAt: '2026-11-24T10:00:30.000Z',
    ...overrides,
})

describe('adding vacancies and watching them go', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp()
    })
    afterAll(async () => {
        await t?.close()
    })
    beforeEach(() => {
        for (const service of [
            t.sources,
            t.parser,
            t.catalog,
        ])
            service.reset()
    })

    it('passes an intake to sources and answers with the stage of each item', async () => {
        t.sources.on('POST', '/intake', call => ({
            status: 201,
            body: run([
                raw(RAW_TEXT),
                raw(RAW_LINK, {
                    position: 1,
                    input: 'link',
                    url: 'https://jobs.example.com/1',
                    state: 'queued',
                    reader: null,
                    revision: 0,
                    textLength: 0,
                }),
            ]),
            headers: {
                'x-echo': String(
                    (
                        call.body as {
                            items: unknown[]
                        }
                    ).items.length,
                ),
            },
        }))
        t.parser.on('GET', '/parses', {
            body: {
                items: [],
            },
        })
        t.catalog.on('GET', '/vacancies/by-raw', {
            body: {
                items: [],
            },
        })
        const body = {
            items: [
                {
                    text: 'A posting',
                },
                {
                    url: 'https://jobs.example.com/1',
                },
            ],
        }
        const res = await (await t.as()).post('/api/v1/vacancies/intake').send(body)
        expect(res.status).toBe(201)
        expect(t.sources.calls[0]?.body).toEqual(body)
        expect(t.sources.calls[0]?.headers.authorization).toBe(await t.bearer())
        expect(res.body.run.id).toBe(RUN)
        expect(
            res.body.items.map((item: { rawId: string; stage: string }) => [
                item.rawId,
                item.stage,
            ]),
        ).toEqual([
            [
                RAW_TEXT,
                'fetched',
            ],
            [
                RAW_LINK,
                'queued',
            ],
        ])
        expect(res.body.unavailable).toEqual([])
        // Only items with a text are asked about, in one call per service.
        expect(t.parser.calls.map(call => call.url)).toEqual([
            `/api/v1/parses?rawIds=${RAW_TEXT}`,
        ])
    })

    it('joins what sources, the parser and the catalog know about a run', async () => {
        t.sources.on('GET', `/runs/${RUN}`, {
            body: run([
                raw(RAW_TEXT),
                raw(RAW_LINK, {
                    position: 1,
                    input: 'link',
                    url: 'https://jobs.example.com/1',
                    reader: 'page',
                }),
                raw(RAW_BLOCKED, {
                    position: 2,
                    input: 'link',
                    url: 'https://jobs.example.com/2',
                    state: 'needs_text',
                    reason: 'http_403',
                    reader: null,
                    revision: 0,
                    textLength: 0,
                }),
            ]),
        })
        t.parser.on('GET', '/parses', {
            body: {
                items: [
                    parse(RAW_TEXT),
                    parse(RAW_LINK, {
                        status: 'failed',
                        failureCode: 'llm_provider_timeout',
                        requirements: null,
                        quotesNotFound: null,
                    }),
                ],
            },
        })
        t.catalog.on('GET', '/vacancies/by-raw', {
            body: {
                items: [
                    {
                        rawId: RAW_TEXT,
                        vacancyId: VACANCY,
                        outcome: 'duplicate',
                        version: 1,
                        similarTo: null,
                        title: 'Backend Engineer',
                        company: 'Example Labs',
                    },
                ],
            },
        })
        const res = await (await t.as()).get(`/api/v1/vacancies/intake/${RUN}`)
        expect(res.status).toBe(200)
        expect(res.body.items).toMatchObject([
            {
                rawId: RAW_TEXT,
                stage: 'duplicate',
                parse: {
                    requirements: 14,
                    quotesNotFound: 1,
                },
                vacancy: {
                    id: VACANCY,
                    title: 'Backend Engineer',
                },
            },
            {
                rawId: RAW_LINK,
                stage: 'failed',
                reason: 'llm_provider_timeout',
                vacancy: null,
            },
            {
                rawId: RAW_BLOCKED,
                stage: 'needs_text',
                reason: 'http_403',
                parse: null,
            },
        ])
        expect(t.parser.calls[0]?.url).toBe(`/api/v1/parses?rawIds=${RAW_TEXT}%2C${RAW_LINK}`)
    })

    it('still answers when the parser cannot be asked, and says so', async () => {
        t.sources.on('GET', `/runs/${RUN}`, {
            body: run([
                raw(RAW_TEXT),
            ]),
        })
        t.parser.on('GET', '/parses', {
            status: 503,
            body: {
                code: 'UNAVAILABLE',
                message: 'Database is busy, retry later',
                requestId: 'theirs',
            },
        })
        t.catalog.on('GET', '/vacancies/by-raw', {
            body: {
                items: [],
            },
        })
        const res = await (await t.as()).get(`/api/v1/vacancies/intake/${RUN}`)
        expect(res.status).toBe(200)
        expect(res.body.unavailable).toEqual([
            'parser',
        ])
        expect(res.body.items[0].stage).toBe('fetched')
        expect((await (await t.as()).get('/api/v1/vacancies/intake/019a5f00-0000-7000-8000-0000000000ff')).status).toBe(
            404,
        )
    })

    it('retries an item where it stopped: the link at sources, the parse at the parser, nothing else', async () => {
        const stages: Record<string, unknown> = {
            [RAW_BLOCKED]: raw(RAW_BLOCKED, {
                input: 'link',
                url: 'https://jobs.example.com/2',
                state: 'needs_text',
                reason: 'timeout',
                revision: 0,
            }),
            [RAW_LINK]: raw(RAW_LINK),
            [RAW_TEXT]: raw(RAW_TEXT),
        }
        t.sources.on('GET', '/raw', call => ({
            body: {
                items: [
                    stages[new URL(call.url, 'http://x').searchParams.get('ids') ?? ''],
                ].filter(Boolean),
            },
        }))
        t.sources.on('POST', `/raw/${RAW_BLOCKED}/retry`, {
            body: raw(RAW_BLOCKED, {
                state: 'queued',
            }),
        })
        t.parser.on('GET', '/parses', call => ({
            body: {
                items: call.url.includes(RAW_LINK)
                    ? [
                          parse(RAW_LINK, {
                              status: 'failed',
                              failureCode: 'llm_invalid_output',
                          }),
                      ]
                    : call.url.includes(RAW_TEXT)
                      ? [
                            parse(RAW_TEXT),
                        ]
                      : [],
            },
        }))
        t.parser.on('POST', '/parses/retry', {
            status: 202,
            body: parse(RAW_LINK, {
                attempt: 2,
                status: 'queued',
            }),
        })
        t.catalog.on('GET', '/vacancies/by-raw', {
            body: {
                items: [],
            },
        })
        const person = await t.as()

        expect((await person.post(`/api/v1/vacancies/intake/items/${RAW_BLOCKED}/retry`)).status).toBe(200)
        expect(t.sources.calls.some(call => call.method === 'POST' && call.url.endsWith('/retry'))).toBe(true)

        expect((await person.post(`/api/v1/vacancies/intake/items/${RAW_LINK}/retry`)).status).toBe(200)
        expect(t.parser.calls.find(call => call.method === 'POST')?.body).toEqual({
            rawId: RAW_LINK,
        })

        const parsed = await person.post(`/api/v1/vacancies/intake/items/${RAW_TEXT}/retry`)
        expect(parsed.status).toBe(409)
        expect(parsed.body.code).toBe('CONFLICT')
        expect(
            (await person.post('/api/v1/vacancies/intake/items/019a5f00-0000-7000-8000-0000000000ff/retry')).status,
        ).toBe(404)
    })

    it('attaches a text through sources and passes its refusal back', async () => {
        t.sources.on('POST', `/raw/${RAW_BLOCKED}/text`, {
            body: raw(RAW_BLOCKED),
        })
        t.sources.on('GET', '/raw', {
            body: {
                items: [
                    raw(RAW_BLOCKED, {
                        revision: 1,
                    }),
                ],
            },
        })
        t.parser.on('GET', '/parses', {
            body: {
                items: [],
            },
        })
        t.catalog.on('GET', '/vacancies/by-raw', {
            body: {
                items: [],
            },
        })
        const person = await t.as()
        const attached = await person.post(`/api/v1/vacancies/intake/items/${RAW_BLOCKED}/text`).send({
            text: 'The posting',
        })
        expect(attached.status).toBe(200)
        expect(attached.body.stage).toBe('fetched')
        expect(t.sources.calls[0]?.body).toEqual({
            text: 'The posting',
        })

        t.sources.on('POST', `/raw/${RAW_BLOCKED}/text`, {
            status: 409,
            body: {
                code: 'CONFLICT',
                message: 'The link is being read; attach the text once it has finished',
                requestId: 'theirs',
            },
        })
        const busy = await person.post(`/api/v1/vacancies/intake/items/${RAW_BLOCKED}/text`).send({
            text: 'The posting',
        })
        expect(busy.status).toBe(409)
        expect(busy.body.message).toContain('being read')
    })

    it('lists the runs, and the import goes to sources as it came', async () => {
        t.sources.on('GET', '/runs', {
            body: {
                items: [
                    run([]).run,
                ],
            },
        })
        t.sources.on('POST', '/intake/import', {
            status: 201,
            body: {
                ...run([]),
                skipped: 2,
            },
        })
        const person = await t.as()
        expect((await person.get('/api/v1/vacancies/intake')).body.items).toHaveLength(1)
        const imported = await person.post('/api/v1/vacancies/intake/import').send({
            file: [
                {
                    note: 'x',
                },
            ],
        })
        expect(imported.status).toBe(201)
        expect(imported.body.skipped).toBe(2)
    })
})

describe('the base of vacancies', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp()
    })
    afterAll(async () => {
        await t?.close()
    })
    beforeEach(() => {
        for (const service of [
            t.sources,
            t.parser,
            t.catalog,
        ])
            service.reset()
    })

    const card = {
        vacancy: {
            id: VACANCY,
            title: 'Backend Engineer',
        },
        document: {
            title: 'Backend Engineer',
            requirementItems: [],
        },
        source: {
            version: 1,
            rawId: RAW_LINK,
            rawRevision: 1,
            parseId: PARSE,
        },
        quoteCheck: {
            total: 3,
            kept: 3,
            dropped: [],
        },
        applyForm: null,
        versions: [],
        duplicates: [],
    }

    it('passes the list and its filters to the catalog as they came, and its 400 back', async () => {
        t.catalog.on('GET', '/vacancies', call =>
            call.url.includes('role=wizard')
                ? {
                      status: 400,
                      body: {
                          code: 'VALIDATION_FAILED',
                          message: 'Request validation failed',
                          details: [
                              {
                                  path: 'role.0',
                                  message: 'Invalid option',
                              },
                          ],
                          requestId: 'theirs',
                      },
                  }
                : {
                      body: {
                          items: [],
                          nextCursor: null,
                      },
                  },
        )
        t.catalog.on('GET', '/vacancies/facets', {
            body: {
                roles: [],
                primaryTech: [],
                tags: [],
                remote: [],
                total: 0,
            },
        })
        const person = await t.as()
        const res = await person.get(
            '/api/v1/vacancies?role=backend,ai&tags=b2b&q=order%20api&aiRequirements=true&limit=5',
        )
        expect(res.status).toBe(200)
        expect(res.body).toEqual({
            items: [],
            nextCursor: null,
        })
        expect(t.catalog.calls[0]?.url).toBe(
            '/api/v1/vacancies?role=backend%2Cai&tags=b2b&q=order+api&aiRequirements=true&limit=5',
        )
        const bad = await person.get('/api/v1/vacancies?role=wizard')
        expect(bad.status).toBe(400)
        expect(bad.body.details[0].path).toBe('role.0')
        expect((await person.get('/api/v1/vacancies/facets?tags=b2b&aiRequirements=true')).body.total).toBe(0)
        // The facets take the list's filters and pass them on.
        expect(t.catalog.calls.at(-1)?.url).toBe('/api/v1/vacancies/facets?tags=b2b&aiRequirements=true')
    })

    it("builds the card: the catalog's card, the raw text with the service token, the parse report", async () => {
        t.catalog.on('GET', `/vacancies/${VACANCY}`, {
            body: card,
        })
        t.sources.on('GET', `/internal/raw/${RAW_LINK}`, {
            body: {
                ...raw(RAW_LINK, {
                    reader: 'ashby',
                    url: 'https://jobs.ashbyhq.com/examplelabs/1',
                    revision: 2,
                }),
                sourceKind: 'manual',
                text: 'The whole posting',
                documents: [],
            },
        })
        t.parser.on('GET', `/parses/${PARSE}`, {
            body: {
                ...parse(RAW_LINK),
                vacancy: null,
                applyForm: null,
                history: [],
                report: {
                    requirements: {
                        total: 3,
                        kept: 3,
                        dropped: [],
                    },
                    skills: {
                        total: 5,
                        kept: 4,
                        respelled: [],
                        rekinded: [],
                        merged: [
                            'postgres',
                        ],
                    },
                },
            },
        })
        const res = await (await t.as()).get(`/api/v1/vacancies/${VACANCY}`)
        expect(res.status).toBe(200)
        expect(res.body).toMatchObject({
            vacancy: {
                id: VACANCY,
            },
            quoteCheck: {
                kept: 3,
            },
            raw: {
                id: RAW_LINK,
                reader: 'ashby',
                text: 'The whole posting',
                revision: 2,
                newer: true,
            },
            parseReport: {
                skills: {
                    merged: [
                        'postgres',
                    ],
                },
            },
            unavailable: [],
        })
        expect(t.sources.calls[0]?.headers.authorization).toBe(`Bearer ${SOURCES_TOKEN}`)
        expect(t.parser.calls[0]?.headers.authorization).toBe(await t.bearer())
    })

    it('gives the card without the parts whose service cannot be asked, and a 404 of the catalog as it is', async () => {
        t.catalog.on('GET', `/vacancies/${VACANCY}`, {
            body: card,
        })
        const res = await (await t.as()).get(`/api/v1/vacancies/${VACANCY}`)
        expect(res.status).toBe(200)
        expect(res.body).toMatchObject({
            raw: null,
            parseReport: null,
            unavailable: [
                'sources',
                'parser',
            ],
        })
        const missing = await (await t.as()).get('/api/v1/vacancies/019a5f00-0000-7000-8000-0000000000ff')
        expect(missing.status).toBe(404)
        expect((await (await t.as()).get('/api/v1/vacancies/not-an-id')).status).toBe(404)
        expect(t.catalog.calls).toHaveLength(2)
    })

    it('passes versions, closing and reopening to the catalog', async () => {
        t.catalog.on('GET', `/vacancies/${VACANCY}/versions/1`, {
            body: {
                version: 1,
            },
        })
        t.catalog.on('POST', `/vacancies/${VACANCY}/close`, {
            body: {
                id: VACANCY,
                state: 'closed',
            },
        })
        t.catalog.on('POST', `/vacancies/${VACANCY}/reopen`, {
            body: {
                id: VACANCY,
                state: 'open',
            },
        })
        const person = await t.as()
        expect((await person.get(`/api/v1/vacancies/${VACANCY}/versions/1`)).body.version).toBe(1)
        expect((await person.post(`/api/v1/vacancies/${VACANCY}/close`)).body.state).toBe('closed')
        expect((await person.post(`/api/v1/vacancies/${VACANCY}/reopen`)).body.state).toBe('open')
    })

    it('parses a vacancy again: the raw item of its current version goes to the parser', async () => {
        t.catalog.on('GET', `/vacancies/${VACANCY}`, {
            body: card,
        })
        t.parser.on('POST', '/parses/retry', call => ({
            status: 202,
            body: {
                id: PARSE,
                rawId: (
                    call.body as {
                        rawId: string
                    }
                ).rawId,
                status: 'queued',
            },
        }))
        const person = await t.as()
        const res = await person.post(`/api/v1/vacancies/${VACANCY}/reparse`)
        expect(res.status).toBe(202)
        expect(res.body).toMatchObject({
            rawId: RAW_LINK,
            status: 'queued',
        })
        expect(t.parser.calls.at(-1)?.body).toEqual({
            rawId: RAW_LINK,
        })
        t.parser.on('POST', '/parses/retry', {
            status: 409,
            body: {
                code: 'CONFLICT',
                message: 'This raw item is being parsed already',
            },
        })
        expect((await person.post(`/api/v1/vacancies/${VACANCY}/reparse`)).status).toBe(409)
    })
})
