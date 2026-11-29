import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startApp, type TestApp } from './harness.js'
import { readinessReply } from './readiness.js'

const APPLICATION = '019a5f00-0000-7000-8000-0000000000f1'
const OTHER_APPLICATION = '019a5f00-0000-7000-8000-0000000000f2'
const INTERVIEW = '019a5f00-0000-7000-8000-0000000000a7'
const TASK = '019a5f00-0000-7000-8000-0000000000a8'
const RECORD = '019a5f00-0000-7000-8000-0000000000a9'
const RAW = '019a5f00-0000-7000-8000-0000000000b1'
const RAW_ALONE = '019a5f00-0000-7000-8000-0000000000b2'

const application = (overrides: Record<string, unknown> = {}) => ({
    id: APPLICATION,
    vacancyId: null,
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
    activityAt: '2026-11-25T10:00:00.000Z',
    ...overrides,
})

const raw = (id: string) => ({
    id,
    runId: '019a5f00-0000-7000-8000-0000000000c9',
    sourceId: '019a5f00-0000-7000-8000-0000000000ca',
    addedBy: null,
    position: 0,
    input: 'link',
    url: 'https://jobs.example.com/1',
    urlKey: 'jobs.example.com/1',
    state: 'needs_text',
    reason: 'http_403',
    reader: 'page',
    revision: 0,
    textLength: 0,
    textSha256: null,
    createdAt: '2026-11-25T10:00:00.000Z',
    updatedAt: '2026-11-25T10:00:00.000Z',
})

const day = (items: unknown[]) => ({
    day: '2026-11-25',
    timeZone: 'Asia/Tbilisi',
    apply: {
        items,
        appliedToday: {
            A: 0,
            B: 0,
            C: 1,
            D: 0,
        },
        more: 0,
        untriaged: 0,
    },
    followUps: [],
    interviews: {
        today: [],
        tomorrow: [],
    },
    tasks: [],
})

describe('the agenda through the gateway', () => {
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
        ])
            service.reset()
    })

    it('shows the day with each newest CV and the count of links waiting for a text', async () => {
        t.tracker.on('GET', '/today', {
            body: day([
                application(),
            ]),
        })
        t.generator.on('GET', '/cvs/newest', {
            body: {
                items: [],
            },
        })
        t.sources.on('GET', '/raw', {
            body: {
                items: [
                    raw(RAW),
                ],
            },
        })
        t.generator.on('POST', '/internal/applications/readiness', readinessReply())
        const person = await t.as()
        const today = await person.get('/api/v1/pool/today?limit=5')
        expect(today.status).toBe(200)
        expect(today.body).toMatchObject({
            day: '2026-11-25',
            apply: {
                items: [
                    {
                        id: APPLICATION,
                        cv: null,
                        readiness: {
                            match: 'ready',
                        },
                        stale: {
                            cv: false,
                        },
                    },
                ],
            },
            needsText: 1,
            unavailable: [],
        })
        expect(t.tracker.calls.at(-1)?.url).toBe('/api/v1/today?limit=5')
        expect(t.sources.calls.at(-1)?.url).toBe('/api/v1/raw?state=needs_text')

        t.sources.reset()
        const without = await person.get('/api/v1/pool/today')
        expect(without.body).toMatchObject({
            needsText: null,
            unavailable: [
                'sources',
            ],
        })
    })

    it('lists the links waiting for a text, the pool’s first', async () => {
        t.sources.on('GET', '/raw', {
            body: {
                items: [
                    raw(RAW_ALONE),
                    raw(RAW),
                ],
            },
        })
        t.tracker.on('GET', '/applications', {
            body: {
                items: [
                    application({
                        rawId: RAW,
                        label: 'Example Labs — Backend',
                        externalRef: 'queue:210',
                    }),
                ],
                total: 1,
                nextCursor: null,
            },
        })
        const list = await (await t.as()).get('/api/v1/pool/needs-text')
        expect(list.status).toBe(200)
        expect(
            list.body.items.map(
                (item: {
                    raw: {
                        id: string
                    }
                }) => item.raw.id,
            ),
        ).toEqual([
            RAW,
            RAW_ALONE,
        ])
        expect(list.body.items[0].application.externalRef).toBe('queue:210')
        expect(list.body.items[1].application).toBeNull()
        expect(t.tracker.calls.at(-1)?.url).toBe('/api/v1/applications?waiting=true&limit=200')
    })

    it('passes interviews, tasks, follow-ups, settings, the funnel and its records to the tracker', async () => {
        const interview = {
            id: INTERVIEW,
            applicationId: APPLICATION,
            day: '2026-11-26',
            startsAt: null,
            endsAt: null,
            timeZone: 'Asia/Tbilisi',
            stage: 'hr',
            result: null,
            issues: '',
            reason: '',
            next: '',
            externalRef: null,
            revision: 1,
            createdAt: '2026-11-25T10:00:00.000Z',
            updatedAt: '2026-11-25T10:00:00.000Z',
        }
        t.tracker.on('POST', `/applications/${APPLICATION}/interviews`, {
            status: 201,
            body: interview,
        })
        t.tracker.on('PATCH', `/interviews/${INTERVIEW}`, {
            body: {
                ...interview,
                result: 'passed',
                revision: 2,
            },
        })
        t.tracker.on('POST', `/applications/${APPLICATION}/follow-up`, {
            body: application({
                status: 'applied',
            }),
        })
        t.tracker.on('POST', '/tasks', {
            status: 201,
            body: {
                id: TASK,
            },
        })
        t.tracker.on('PATCH', `/tasks/${TASK}`, {
            body: {
                id: TASK,
                status: 'done',
            },
        })
        t.tracker.on('GET', '/funnel', {
            body: {
                weeks: [],
            },
        })
        t.tracker.on('PATCH', '/settings', {
            body: {
                followUpDays: 7,
            },
        })
        t.tracker.on('PUT', '/funnel/records', {
            body: {
                id: RECORD,
                label: '12–15.11',
            },
        })
        t.tracker.on('GET', '/funnel/records', {
            body: {
                items: [],
            },
        })
        t.tracker.on('DELETE', `/funnel/records/${RECORD}`, {
            status: 204,
        })
        const person = await t.as()
        const created = await person.post(`/api/v1/pool/${APPLICATION}/interviews`).send({
            day: '2026-11-26',
            stage: 'hr',
        })
        expect(created.status).toBe(201)
        expect(t.tracker.calls.at(-1)?.body).toEqual({
            day: '2026-11-26',
            stage: 'hr',
        })
        expect(
            (
                await person.patch(`/api/v1/pool/interviews/${INTERVIEW}`).send({
                    result: 'passed',
                })
            ).body.revision,
        ).toBe(2)
        expect((await person.post(`/api/v1/pool/${APPLICATION}/follow-up`).send({})).status).toBe(200)
        expect(
            (
                await person.post('/api/v1/pool/tasks').send({
                    company: 'Example Studio',
                    ask: 'A form',
                })
            ).status,
        ).toBe(201)
        expect(
            (
                await person.patch(`/api/v1/pool/tasks/${TASK}`).send({
                    status: 'done',
                })
            ).body.status,
        ).toBe('done')
        await person.get('/api/v1/pool/funnel?from=2026-11-09')
        expect(t.tracker.calls.at(-1)?.url).toBe('/api/v1/funnel?from=2026-11-09')
        expect(
            (
                await person.patch('/api/v1/pool/settings').send({
                    followUpDays: 7,
                })
            ).body.followUpDays,
        ).toBe(7)
        const record = {
            label: '12–15.11',
            from: '2026-11-12',
            to: '2026-11-15',
            applied: 10,
        }
        const put = await person.put('/api/v1/pool/funnel/records').send(record)
        expect(put.status).toBe(200)
        expect(t.tracker.calls.at(-1)?.body).toEqual(record)
        expect((await person.get('/api/v1/pool/funnel/records')).body.items).toEqual([])
        expect((await person.delete(`/api/v1/pool/funnel/records/${RECORD}`)).status).toBe(204)
        expect(t.tracker.calls.at(-1)).toMatchObject({
            method: 'DELETE',
            url: `/api/v1/funnel/records/${RECORD}`,
        })
        expect((await person.delete('/api/v1/pool/funnel/records/not-an-id')).status).toBe(404)
        expect((await person.get('/api/v1/pool/interviews/not-an-id')).status).toBe(404)
        expect(
            (
                await person.post(`/api/v1/pool/${OTHER_APPLICATION}/interviews`).send({
                    day: '2026-11-26',
                    stage: 'hr',
                })
            ).status,
        ).toBe(404)
    })
})
