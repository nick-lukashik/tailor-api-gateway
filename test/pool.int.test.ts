import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { GENERATOR_TOKEN, OWNER, startApp, type TestApp } from './harness.js'
import { readinessReply } from './readiness.js'

const APPLICATION = '019a5f00-0000-7000-8000-0000000000f1'
const VACANCY = '019a5f00-0000-7000-8000-0000000000d1'
const MATCH = '019a5f00-0000-7000-8000-0000000000e9'

const application = (overrides: Record<string, unknown> = {}) => ({
    id: APPLICATION,
    vacancyId: VACANCY,
    rawId: null,
    label: null,
    status: 'new',
    group: 'A',
    priority: 1,
    notes: '',
    cvVariant: null,
    externalRef: null,
    sameAs: null,
    vacancy: null,
    match: null,
    imported: null,
    revision: 1,
    createdAt: '2026-11-25T10:00:00.000Z',
    updatedAt: '2026-11-25T10:00:00.000Z',
    statusChangedAt: '2026-11-25T10:00:00.000Z',
    ...overrides,
})

const detail = (overrides: Record<string, unknown> = {}) => ({
    application: application(overrides),
    history: [],
    appliedBefore: [],
    sameAs: [],
})

const CV = '019a5f00-0000-7000-8000-0000000000c1'

const cv = (status: string, id = CV, applicationId = APPLICATION) => ({
    id,
    applicationId,
    vacancyId: VACANCY,
    version: 1,
    status,
    failureCode: null,
    matchId: MATCH,
    file:
        status === 'ready'
            ? {
                  name: 'Alex-Example-Senior-Backend-Engineer-CV.pdf',
                  size: 4,
                  publicUrl: `https://cv.example.com/${applicationId}/Alex-Example-Senior-Backend-Engineer-CV.pdf`,
              }
            : null,
})

const match = (status: string, id = MATCH) => ({
    id,
    vacancyId: VACANCY,
    applicationId: APPLICATION,
    status,
    failureCode: null,
    group: status === 'succeeded' ? 'B' : null,
})

describe('the pool through the gateway', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp()
    })
    afterAll(async () => {
        await t?.close()
    })
    beforeEach(() => {
        for (const service of [
            t.tracker,
            t.generator,
            t.sources,
            t.profile,
            t.catalog,
            t.parser,
        ])
            service.reset()
    })

    it('passes the list, adding, changes and "applied before" to the tracker', async () => {
        t.tracker.on('GET', '/applications', {
            body: {
                items: [],
                total: 0,
                nextCursor: null,
            },
        })
        t.tracker.on('POST', '/applications', call => ({
            status: 201,
            body: application({
                vacancyId: (
                    call.body as {
                        vacancyId: string
                    }
                ).vacancyId,
            }),
        }))
        t.tracker.on('PATCH', `/applications/${APPLICATION}`, {
            body: application({
                status: 'applied',
                revision: 2,
            }),
        })
        t.tracker.on('GET', '/applications/applied-before', {
            body: {
                companyKey: 'acme',
                items: [],
            },
        })
        const person = await t.as()
        expect((await person.get('/api/v1/pool?status=new,to_apply&group=A&fit=strong')).body.total).toBe(0)
        expect(t.tracker.calls.at(-1)?.url).toBe('/api/v1/applications?status=new%2Cto_apply&group=A&fit=strong')
        // A page of rows: the newest CV of each in one call to the generator.
        t.tracker.on('GET', '/applications', {
            body: {
                items: [
                    application(),
                    application({
                        id: '019a5f00-0000-7000-8000-0000000000f2',
                    }),
                ],
                total: 2,
                nextCursor: null,
            },
        })
        t.generator.on('GET', '/cvs/newest', {
            body: {
                items: [
                    {
                        applicationId: APPLICATION,
                        id: CV,
                        version: 2,
                        status: 'ready',
                        pages: 2,
                        title: 'Senior Backend Engineer',
                        createdAt: '2026-11-25T10:00:00.000Z',
                        finishedAt: '2026-11-25T10:01:00.000Z',
                    },
                ],
            },
        })
        t.generator.on(
            'POST',
            '/internal/applications/readiness',
            readinessReply({
                [APPLICATION]: {
                    cv: 'running',
                    stale: {
                        vacancy: false,
                        match: true,
                        cv: false,
                        materials: false,
                    },
                },
            }),
        )
        const page = (await person.get('/api/v1/pool')).body
        expect(page.items[0]).toMatchObject({
            readiness: {
                match: 'ready',
                cv: 'running',
                answers: 'none',
                letters: 'none',
            },
            stale: {
                match: true,
            },
        })
        // The readiness is asked with the generator's service token, for the verified caller only.
        const asked = t.generator.calls.find(call => call.url === '/api/v1/internal/applications/readiness')
        expect(asked?.headers.authorization).toBe(`Bearer ${GENERATOR_TOKEN}`)
        expect(asked?.body).toEqual({
            userId: OWNER,
            applicationIds: [
                APPLICATION,
                '019a5f00-0000-7000-8000-0000000000f2',
            ],
        })
        expect(
            page.items.map(
                (item: {
                    cv: {
                        version: number
                    } | null
                }) => item.cv?.version ?? null,
            ),
        ).toEqual([
            2,
            null,
        ])
        expect(page.unavailable).toEqual([])
        expect(t.generator.calls.map(call => call.url)).toContain(
            `/api/v1/cvs/newest?applicationIds=${APPLICATION}%2C019a5f00-0000-7000-8000-0000000000f2`,
        )
        t.generator.on('GET', '/cvs/newest', {
            status: 500,
            body: {},
        })
        const degraded = (await person.get('/api/v1/pool')).body
        expect(degraded.items[0].cv).toBeNull()
        expect(degraded.items[0].readiness).not.toBeNull()
        expect(degraded.unavailable).toEqual([
            'generator',
        ])
        t.tracker.on('GET', '/applications', {
            body: {
                items: [],
                total: 0,
                nextCursor: null,
            },
        })
        const added = await person.post('/api/v1/pool').send({
            vacancyId: VACANCY,
        })
        expect(added.status).toBe(201)
        const changed = await person.patch(`/api/v1/pool/${APPLICATION}`).send({
            status: 'applied',
            baseRevision: 1,
        })
        expect(changed.body.revision).toBe(2)
        expect(t.tracker.calls.at(-1)).toMatchObject({
            method: 'PATCH',
            body: {
                status: 'applied',
                baseRevision: 1,
            },
        })
        expect((await person.get('/api/v1/pool/applied-before?company=Acme')).body.companyKey).toBe('acme')
    })

    it('asks the generator for the newest CVs of a page of 200 in calls of 100 ids', async () => {
        const ids = Array.from(
            {
                length: 200,
            },
            (_, index) => `019a5f00-0000-7000-8000-${String(index).padStart(12, '0')}`,
        )
        t.tracker.on('GET', '/applications', {
            body: {
                items: ids.map(id =>
                    application({
                        id,
                    }),
                ),
                total: 200,
                nextCursor: null,
            },
        })
        t.generator.on('GET', '/cvs/newest', call => {
            const asked = new URL(call.url, 'http://generator').searchParams.get('applicationIds')?.split(',') ?? []
            if (asked.length > 100)
                return {
                    status: 400,
                    body: {},
                }
            return {
                body: {
                    items: asked.map(applicationId => ({
                        applicationId,
                        id: CV,
                        version: 1,
                        status: 'ready',
                        pages: 2,
                        title: 'Senior Backend Engineer',
                        createdAt: '2026-11-25T10:00:00.000Z',
                        finishedAt: '2026-11-25T10:01:00.000Z',
                    })),
                },
            }
        })
        t.generator.on('POST', '/internal/applications/readiness', readinessReply())
        const page = (await (await t.as()).get('/api/v1/pool?limit=200')).body
        expect(page.unavailable).toEqual([])
        expect(page.items).toHaveLength(200)
        expect(page.items.every((item: { cv: unknown }) => item.cv !== null)).toBe(true)
        expect(t.generator.calls.filter(call => call.url.startsWith('/api/v1/cvs/newest'))).toHaveLength(2)
    })

    it('shows an application with its latest match and CV and the ones under way, and survives the generator down', async () => {
        t.tracker.on('GET', `/applications/${APPLICATION}`, {
            body: detail(),
        })
        t.generator.on('GET', '/cvs', {
            body: {
                items: [
                    cv('composing', '019a5f00-0000-7000-8000-0000000000c2'),
                    cv('ready'),
                ],
            },
        })
        t.generator.on('GET', '/matches', {
            body: {
                items: [
                    match('running', '019a5f00-0000-7000-8000-0000000000ea'),
                    match('succeeded'),
                ],
            },
        })
        t.generator.on('POST', '/internal/applications/readiness', readinessReply())
        const person = await t.as()
        const view = (await person.get(`/api/v1/pool/${APPLICATION}`)).body
        expect(view.match.id).toBe(MATCH)
        expect(view.readiness.match).toBe('ready')
        expect(view.matchUnderWay.status).toBe('running')
        expect(view.cv.file.publicUrl).toContain(APPLICATION)
        expect(view.cvUnderWay.status).toBe('composing')
        expect(view.unavailable).toEqual([])
        expect(t.generator.calls.map(call => call.url).sort()).toEqual([
            `/api/v1/cvs?applicationId=${APPLICATION}&limit=10`,
            '/api/v1/internal/applications/readiness',
            `/api/v1/matches?vacancyId=${VACANCY}&limit=10`,
        ])

        t.generator.on('GET', '/matches', {
            status: 500,
            body: {},
        })
        const degraded = (await person.get(`/api/v1/pool/${APPLICATION}`)).body
        expect(degraded).toMatchObject({
            match: null,
            cv: {
                id: CV,
            },
            unavailable: [
                'generator',
            ],
        })
    })

    it('makes a CV of the application’s vacancy, lists its versions and passes the PDF on', async () => {
        t.tracker.on('GET', `/applications/${APPLICATION}`, {
            body: detail(),
        })
        t.generator.on('POST', '/cvs', {
            status: 202,
            body: cv('queued'),
        })
        const person = await t.as()
        const run = await person.post(`/api/v1/pool/${APPLICATION}/cv`).send({})
        expect(run.status).toBe(202)
        expect(t.generator.calls.at(-1)?.body).toEqual({
            applicationId: APPLICATION,
            vacancyId: VACANCY,
            matchId: null,
        })
        t.generator.on('POST', '/cvs', {
            status: 409,
            body: {
                code: 'CONFLICT',
                message: 'The vacancy has no finished match yet: a CV follows its match',
                reason: 'match_missing',
                requestId: 'x',
            },
        })
        const noMatch = await person.post(`/api/v1/pool/${APPLICATION}/cv`).send({})
        expect(noMatch.status).toBe(409)
        expect(noMatch.body.reason).toBe('match_missing')

        t.generator.on('GET', '/cvs/latest', {
            body: cv('ready'),
        })
        expect((await person.get(`/api/v1/pool/${APPLICATION}/cv`)).body.id).toBe(CV)
        expect(t.generator.calls.at(-1)?.url).toBe(`/api/v1/cvs/latest?applicationId=${APPLICATION}`)
        t.generator.on('GET', '/cvs', {
            body: {
                items: [
                    cv('ready'),
                ],
            },
        })
        expect((await person.get(`/api/v1/pool/${APPLICATION}/cvs`)).body.items).toHaveLength(1)
        expect(t.generator.calls.at(-1)?.url).toBe(`/api/v1/cvs?applicationId=${APPLICATION}&limit=100`)

        t.generator.on('GET', `/cvs/${CV}`, {
            body: cv('ready'),
        })
        t.generator.on('GET', `/cvs/${CV}/file`, {
            headers: {
                'content-type': 'application/pdf',
                'content-disposition': 'attachment; filename="Alex-Example-Senior-Backend-Engineer-CV.pdf"',
            },
            body: Buffer.from('%PDF'),
        })
        const file = await person.get(`/api/v1/pool/${APPLICATION}/cvs/${CV}/file`)
        expect(file.status).toBe(200)
        expect(file.headers['content-type']).toBe('application/pdf')
        expect(file.headers['content-disposition']).toBe(
            'attachment; filename="Alex-Example-Senior-Backend-Engineer-CV.pdf"',
        )
        expect(Buffer.from(file.body as Buffer).toString()).toBe('%PDF')

        t.generator.on('GET', `/cvs/${CV}/text`, {
            headers: {
                'content-type': 'text/plain; charset=utf-8',
            },
            body: Buffer.from('Alex Example · Senior Backend Engineer\n'),
        })
        const text = await person.get(`/api/v1/pool/${APPLICATION}/cvs/${CV}/text`)
        expect(text.status).toBe(200)
        expect(text.text).toBe('Alex Example · Senior Backend Engineer\n')

        t.generator.on('GET', `/cvs/${CV}/preview.png`, {
            headers: {
                'content-type': 'image/png',
            },
            body: Buffer.from('PNGDATA'),
        })
        const preview = await person.get(`/api/v1/pool/${APPLICATION}/cvs/${CV}/preview.png`)
        expect(preview.status).toBe(200)
        expect(preview.headers['content-type']).toBe('image/png')

        // A version of another application is not this one's.
        const other = '019a5f00-0000-7000-8000-0000000000c9'
        t.generator.on('GET', `/cvs/${other}`, {
            body: cv('ready', other, '019a5f00-0000-7000-8000-0000000000f9'),
        })
        expect((await person.get(`/api/v1/pool/${APPLICATION}/cvs/${other}`)).status).toBe(404)
        expect((await person.get(`/api/v1/pool/${APPLICATION}/cvs/${other}/file`)).status).toBe(404)
        expect((await person.get(`/api/v1/pool/${APPLICATION}/cvs/not-an-id`)).status).toBe(404)
    })

    it('runs the match of the application’s vacancy, and refuses one without a vacancy', async () => {
        t.tracker.on('GET', `/applications/${APPLICATION}`, {
            body: detail(),
        })
        t.generator.on('POST', '/matches', {
            status: 202,
            body: match('queued'),
        })
        const person = await t.as()
        const run = await person.post(`/api/v1/pool/${APPLICATION}/match`).send({
            force: true,
        })
        expect(run.status).toBe(202)
        expect(t.generator.calls.at(-1)?.body).toEqual({
            vacancyId: VACANCY,
            applicationId: APPLICATION,
            force: true,
        })
        t.tracker.on('GET', `/applications/${APPLICATION}`, {
            body: detail({
                vacancyId: null,
                rawId: '019a5f00-0000-7000-8000-0000000000b2',
            }),
        })
        const waiting = await person.post(`/api/v1/pool/${APPLICATION}/match`).send({})
        expect(waiting.status).toBe(409)
    })

    it('makes a pack, passes edits on, and keeps an answer in the profile’s answers bank', async () => {
        const PACK = '019a5f00-0000-7000-8000-0000000000a7'
        const pack = (applicationId = APPLICATION) => ({
            id: PACK,
            applicationId,
            vacancyId: VACANCY,
            status: 'ready',
            content: {
                language: 'en',
                cvUrl: null,
                texts: {},
                warnings: [],
                answers: [
                    {
                        key: 'why',
                        label: 'Why us?',
                        answer: 'The product.',
                        source: 'bank',
                        bankAnswerId: 'why-company',
                        questionClass: 'motivation.company',
                    },
                    {
                        key: 'odd',
                        label: 'Favourite color?',
                        answer: 'Green.',
                        source: 'generated',
                        bankAnswerId: null,
                        questionClass: null,
                    },
                    {
                        key: 'empty',
                        label: 'Visa?',
                        answer: '',
                        source: 'missing',
                        bankAnswerId: null,
                        questionClass: 'work_authorization',
                    },
                ],
            },
        })
        t.tracker.on('GET', `/applications/${APPLICATION}`, {
            body: detail(),
        })
        t.generator.on('POST', '/packs', {
            status: 202,
            body: pack(),
        })
        const person = await t.as()
        expect((await person.post(`/api/v1/pool/${APPLICATION}/pack`).send({})).status).toBe(202)
        expect(t.generator.calls.at(-1)?.body).toEqual({
            applicationId: APPLICATION,
            vacancyId: VACANCY,
        })
        t.generator.on('GET', '/packs/latest', {
            body: pack(),
        })
        expect((await person.get(`/api/v1/pool/${APPLICATION}/pack`)).body.id).toBe(PACK)
        t.generator.on('GET', `/packs/${PACK}`, {
            body: pack(),
        })
        t.generator.on('PATCH', `/packs/${PACK}`, call => ({
            body: {
                ...pack(),
                edited: call.body,
            },
        }))
        const edited = await person.patch(`/api/v1/pool/${APPLICATION}/packs/${PACK}`).send({
            kind: 'telegram',
            text: 'Mine.',
        })
        expect(edited.status).toBe(200)
        expect(t.generator.calls.at(-1)?.body).toEqual({
            kind: 'telegram',
            text: 'Mine.',
        })
        t.generator.on('GET', `/packs/${PACK}/cover-letter.pdf`, {
            headers: {
                'content-type': 'application/pdf',
                'content-disposition': 'attachment; filename="Alex-Example-Cover-Letter.pdf"',
            },
            body: Buffer.from('%PDF-1.7'),
        })
        const letter = await person.get(`/api/v1/pool/${APPLICATION}/packs/${PACK}/cover-letter.pdf`).buffer(true)
        expect(letter.status).toBe(200)
        expect(letter.headers['content-disposition']).toBe('attachment; filename="Alex-Example-Cover-Letter.pdf"')
        t.profile.on('POST', '/profile/answers', call => ({
            body: {
                id:
                    (
                        call.body as {
                            id?: string
                        }
                    ).id ?? 'favourite',
                version: 8,
                updatedAt: '2026-11-25T10:00:00.000Z',
            },
        }))
        const kept = await person.post(`/api/v1/pool/${APPLICATION}/packs/${PACK}/answers/why/keep`).send({})
        expect(kept.status).toBe(200)
        expect(t.profile.calls.at(-1)?.body).toEqual({
            id: 'why-company',
            questionClass: 'motivation.company',
            locale: 'en',
            text: 'The product.',
            short: 'Why us?',
            tags: [
                'form',
            ],
        })
        expect((await person.post(`/api/v1/pool/${APPLICATION}/packs/${PACK}/answers/odd/keep`).send({})).status).toBe(
            400,
        )
        expect(
            (
                await person.post(`/api/v1/pool/${APPLICATION}/packs/${PACK}/answers/odd/keep`).send({
                    questionClass: 'personal.color',
                })
            ).status,
        ).toBe(200)
        expect(
            (await person.post(`/api/v1/pool/${APPLICATION}/packs/${PACK}/answers/empty/keep`).send({})).status,
        ).toBe(409)
        // A pack of another application is not this one's.
        t.generator.on('GET', `/packs/${PACK}`, {
            body: pack('019a5f00-0000-7000-8000-0000000000f9'),
        })
        expect(
            (
                await person.patch(`/api/v1/pool/${APPLICATION}/packs/${PACK}`).send({
                    kind: 'telegram',
                    text: 'x',
                })
            ).status,
        ).toBe(404)
    })

    it('rebuilds what is stale in dependency order, never what was sent', async () => {
        const id = (n: number) => `019a5f00-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`
        const rows = [
            application({
                id: id(1),
            }),
            application({
                id: id(2),
                status: 'applied',
            }),
            application({
                id: id(3),
                vacancyId: null,
            }),
            application({
                id: id(4),
            }),
            application({
                id: id(5),
                status: 'to_apply',
            }),
            application({
                id: id(6),
            }),
        ]
        t.tracker.on('GET', '/applications', call => {
            const asked = new URL(call.url, 'http://tracker').searchParams.get('ids')?.split(',') ?? []
            return {
                body: {
                    items: rows.filter(row => asked.includes(row.id)),
                    total: asked.length,
                    nextCursor: null,
                },
            }
        })
        const stale = (parts: Partial<Record<'vacancy' | 'match' | 'cv' | 'materials', boolean>>) => ({
            stale: {
                vacancy: false,
                match: false,
                cv: false,
                materials: false,
                ...parts,
            },
        })
        t.generator.on(
            'POST',
            '/internal/applications/readiness',
            readinessReply({
                [id(1)]: stale({
                    match: true,
                    cv: true,
                }),
                [id(2)]: stale({
                    cv: true,
                }),
                [id(5)]: stale({
                    vacancy: true,
                    cv: true,
                }),
                [id(6)]: stale({
                    materials: true,
                }),
            }),
        )
        t.generator.on('POST', '/matches', {
            status: 202,
            body: match('queued'),
        })
        t.generator.on('POST', '/cvs', {
            status: 202,
            body: cv('queued'),
        })
        t.generator.on('POST', '/packs', {
            status: 500,
            body: {},
        })
        t.catalog.on('GET', `/vacancies/${VACANCY}`, {
            body: {
                source: {
                    rawId: '019a5f00-0000-7000-8000-0000000000b9',
                },
            },
        })
        t.parser.on('POST', '/parses/retry', {
            status: 409,
            body: {
                code: 'CONFLICT',
                message: 'A parse is under way',
                requestId: 'theirs',
            },
        })
        const person = await t.as()
        const res = await person.post('/api/v1/pool/rebuild').send({
            applicationIds: rows.map(row => row.id),
        })
        expect(res.status).toBe(200)
        expect(res.body).toEqual({
            started: [
                {
                    applicationId: id(1),
                    parts: [
                        'match',
                    ],
                },
                {
                    applicationId: id(5),
                    parts: [
                        'vacancy',
                    ],
                },
            ],
            later: [
                {
                    applicationId: id(1),
                    parts: [
                        'cv',
                    ],
                    after: [
                        'match',
                    ],
                },
                {
                    applicationId: id(5),
                    parts: [
                        'cv',
                    ],
                    after: [
                        'vacancy',
                    ],
                },
            ],
            skipped: [
                {
                    applicationId: id(2),
                    reason: 'sent',
                },
                {
                    applicationId: id(3),
                    reason: 'no_vacancy',
                },
                {
                    applicationId: id(4),
                    reason: 'not_stale',
                },
            ],
            failed: [
                {
                    applicationId: id(6),
                    part: 'materials',
                    code: 'UNAVAILABLE',
                },
            ],
        })
        expect(t.generator.calls.find(call => call.url === '/api/v1/matches')?.body).toEqual({
            applicationId: id(1),
            vacancyId: VACANCY,
            force: true,
        })
        expect(t.parser.calls.at(-1)?.body).toEqual({
            rawId: '019a5f00-0000-7000-8000-0000000000b9',
        })
        expect(t.generator.calls.some(call => call.url === '/api/v1/cvs')).toBe(false)

        // One application, every part asked for whatever its rules: a part waits for the one it is built from.
        t.generator.calls.length = 0
        const one = await person.post(`/api/v1/pool/${id(4)}/rebuild`).send({
            parts: [
                'cv',
                'materials',
            ],
            onlyStale: false,
        })
        expect(one.body).toMatchObject({
            started: [
                {
                    applicationId: id(4),
                    parts: [
                        'cv',
                    ],
                },
            ],
            later: [
                {
                    applicationId: id(4),
                    parts: [
                        'materials',
                    ],
                },
            ],
        })
        expect(t.generator.calls.map(call => call.url)).toEqual([
            '/api/v1/cvs',
        ])
        expect((await person.post(`/api/v1/pool/${id(2)}/rebuild`).send({})).body.skipped).toEqual([
            {
                applicationId: id(2),
                reason: 'sent',
            },
        ])

        const unknown = await person.post('/api/v1/pool/rebuild').send({
            applicationIds: [
                '019a5f00-0000-7000-8000-0000000001ff',
            ],
        })
        expect(unknown.status).toBe(404)
        const tooMany = await person.post('/api/v1/pool/rebuild').send({
            applicationIds: Array.from(
                {
                    length: 101,
                },
                (_, index) => id(index),
            ),
        })
        expect(tooMany.status).toBe(400)
        t.generator.on('POST', '/internal/applications/readiness', {
            status: 500,
            body: {},
        })
        const down = await person.post('/api/v1/pool/rebuild').send({
            applicationIds: [
                id(1),
            ],
        })
        expect(down.status).toBe(503)
    })
})
