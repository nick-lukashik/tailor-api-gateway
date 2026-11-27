import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startApp, type TestApp } from './harness.js'

describe('the profile, passed through to tailor-api-profile', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp()
    })
    afterAll(async () => {
        await t?.close()
    })
    beforeEach(() => {
        t.profile.reset()
    })

    it("passes a read on with the person's token and the request id, and the answer back as it is", async () => {
        const profile = {
            version: 3,
            updatedAt: '2026-11-24T10:00:00.000Z',
            document: {
                person: {
                    name: 'Anna Example',
                },
            },
        }
        t.profile.on('GET', '/profile', {
            body: profile,
        })
        const res = await (await t.as()).get('/api/v1/profile').set('x-request-id', 'request-from-the-web')
        expect(res.status).toBe(200)
        expect(res.body).toEqual(profile)
        const [call] = t.profile.calls
        expect(call?.headers.authorization).toBe(await t.bearer())
        expect(call?.headers['x-request-id']).toBe('request-from-the-web')
        expect(res.headers['x-request-id']).toBe('request-from-the-web')
    })

    it('passes a save on without reading it, and the 400 and 409 of the service back whole', async () => {
        const seen: unknown[] = []
        t.profile.on('PUT', '/profile', call => {
            seen.push(call.body)
            const body = call.body as {
                baseVersion?: number
                document: Record<string, unknown>
            }
            if ('oops' in body.document)
                return {
                    status: 400,
                    body: {
                        code: 'VALIDATION_FAILED',
                        message: 'Request validation failed',
                        details: [
                            {
                                path: 'document.oops',
                                message: 'Unrecognized key',
                                code: 'unrecognized_keys',
                                stack: 'not for the caller',
                            },
                        ],
                        requestId: 'theirs',
                    },
                }
            if (body.baseVersion === 1)
                return {
                    status: 409,
                    body: {
                        code: 'CONFLICT',
                        message: 'The profile was saved by someone else',
                        currentVersion: 4,
                        requestId: 'theirs',
                    },
                }
            return {
                body: {
                    version: 5,
                    sha256: 'a'.repeat(64),
                    updatedAt: '2026-11-24T10:00:00.000Z',
                },
            }
        })
        const person = await t.as()
        const saved = await person.put('/api/v1/profile').send({
            document: {
                story: {
                    aboutMe: 'x',
                },
            },
            // Not a field of the contract: the gateway does not judge, the service does.
            somethingNew: true,
        })
        expect(saved.status).toBe(200)
        expect(saved.body.version).toBe(5)
        expect(seen[0]).toEqual({
            document: {
                story: {
                    aboutMe: 'x',
                },
            },
            somethingNew: true,
        })

        const invalid = await person.put('/api/v1/profile').send({
            document: {
                oops: 1,
            },
        })
        expect(invalid.status).toBe(400)
        expect(invalid.body).toEqual({
            code: 'VALIDATION_FAILED',
            message: 'Request validation failed',
            // The issue's code passes through; nothing else a service adds to an issue does.
            details: [
                {
                    path: 'document.oops',
                    message: 'Unrecognized key',
                    code: 'unrecognized_keys',
                },
            ],
            requestId: invalid.headers['x-request-id'],
        })

        const conflict = await person.put('/api/v1/profile').send({
            document: {},
            baseVersion: 1,
        })
        expect(conflict.status).toBe(409)
        expect(conflict.body).toEqual({
            code: 'CONFLICT',
            message: 'The profile was saved by someone else',
            currentVersion: 4,
            requestId: conflict.headers['x-request-id'],
        })
    })

    it('passes the other reads on: versions, one version, the schema, and a 404', async () => {
        t.profile.on('GET', '/profile/versions', {
            body: [
                {
                    version: 1,
                    sha256: 'b'.repeat(64),
                    createdAt: '2026-11-24T10:00:00.000Z',
                },
            ],
        })
        t.profile.on('GET', '/profile/versions/1', {
            body: {
                version: 1,
                createdAt: '2026-11-24T10:00:00.000Z',
                document: {},
            },
        })
        t.profile.on('GET', '/profile/schema', {
            body: {
                type: 'object',
            },
        })
        const person = await t.as()
        expect((await person.get('/api/v1/profile/versions')).body).toHaveLength(1)
        expect((await person.get('/api/v1/profile/versions/1')).body.version).toBe(1)
        expect((await person.get('/api/v1/profile/schema')).body).toEqual({
            type: 'object',
        })
        const missing = await person.get('/api/v1/profile/versions/9')
        expect(missing.status).toBe(404)
        expect(missing.body.code).toBe('NOT_FOUND')
        const none = await person.get('/api/v1/profile')
        expect(none.status).toBe(404)
    })

    it('passes a base CV upload on as it came, up to 2 MiB, and the preview', async () => {
        const imported = {
            baseCv: {
                title: 'Senior Backend Engineer',
            },
            cases: {
                matched: [],
                proposed: [],
            },
            warnings: [],
        }
        t.profile.on('POST', '/profile/base-cv/import', {
            body: imported,
        })
        t.profile.on('GET', '/profile/base-cv/preview', {
            body: {
                title: 'Senior Backend Engineer',
            },
        })
        const person = await t.as()
        const tex = '\\section{Experience}\n\\item Built the billing service'
        const res = await person.post('/api/v1/profile/base-cv/import').attach('file', Buffer.from(tex), 'cv.tex')
        expect(res.status).toBe(200)
        expect(res.body).toEqual(imported)
        const [call] = t.profile.calls
        expect(call?.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/)
        expect(call?.headers.authorization).toBe(await t.bearer())
        expect(String(call?.body)).toContain('Built the billing service')
        expect(String(call?.body)).toContain('filename="cv.tex"')

        // 2 MiB is the limit of this route only (the others take 1 MiB).
        const big = await person
            .post('/api/v1/profile/base-cv/import')
            .attach('file', Buffer.alloc(1_900_000, 'x'), 'cv.pdf')
        expect(big.status).toBe(200)
        const tooBig = await person
            .post('/api/v1/profile/base-cv/import')
            .attach('file', Buffer.alloc(2 * 1024 * 1024, 'x'), 'cv.pdf')
        expect(tooBig.status).toBe(413)
        expect(tooBig.body.code).toBe('PAYLOAD_TOO_LARGE')
        expect(t.profile.calls).toHaveLength(2)

        expect((await person.get('/api/v1/profile/base-cv/preview')).body.title).toBe('Senior Backend Engineer')
        expect(
            (await t.http().post('/api/v1/profile/base-cv/import').attach('file', Buffer.from(tex), 'cv.tex')).status,
        ).toBe(401)
    })

    it('streams the master CV with its file name, and passes a 503 with retry-after and a 422 back', async () => {
        const pdf = Buffer.from('%PDF-1.7 a small one')
        t.profile.on('GET', '/profile/cv.pdf', {
            headers: {
                'content-type': 'application/pdf',
                'content-disposition': 'inline; filename="Anna-Example-Engineer-CV.pdf"',
            },
            body: pdf,
        })
        const person = await t.as()
        const res = await person.get('/api/v1/profile/cv.pdf').buffer(true)
        expect(res.status).toBe(200)
        expect(res.headers['content-type']).toBe('application/pdf')
        expect(res.headers['content-disposition']).toBe('inline; filename="Anna-Example-Engineer-CV.pdf"')
        expect(res.headers['cache-control']).toBe('private, no-store')
        expect(Buffer.from(res.body).equals(pdf)).toBe(true)
        expect(t.profile.calls[0]?.headers.accept).toBe('application/pdf')

        t.profile.on('GET', '/profile/cv.pdf', {
            status: 503,
            headers: {
                'retry-after': '5',
            },
            body: {
                code: 'UNAVAILABLE',
                message: 'The PDF tool is busy, retry later',
                requestId: 'theirs',
            },
        })
        const busy = await person.get('/api/v1/profile/cv.pdf')
        expect(busy.status).toBe(503)
        expect(busy.headers['retry-after']).toBe('5')
        expect(busy.body.message).toBe('The PDF tool is busy, retry later')

        t.profile.on('GET', '/profile/cv.pdf', {
            status: 422,
            body: {
                code: 'UNPROCESSABLE',
                message: 'The profile does not make a CV',
                details: [
                    {
                        path: 'person.name',
                        message: 'Required for a CV',
                    },
                ],
                requestId: 'theirs',
            },
        })
        const unfit = await person.get('/api/v1/profile/cv.pdf')
        expect(unfit.status).toBe(422)
        expect(unfit.body.details).toHaveLength(1)
    })

    it("answers 503 for a failure of the service that is not the caller's to see, and when it is down", async () => {
        t.profile.on('GET', '/profile', {
            status: 500,
            body: {
                code: 'INTERNAL',
                message: 'Internal server error',
                requestId: 'theirs',
            },
        })
        const person = await t.as()
        const failed = await person.get('/api/v1/profile')
        expect(failed.status).toBe(503)
        expect(failed.body).toEqual({
            code: 'UNAVAILABLE',
            message: 'tailor-api-profile failed, retry later',
            requestId: failed.headers['x-request-id'],
        })
        // The busy PDF tool of the test above was one more.
        expect(
            await t.metric('gateway_upstream_calls_total', {
                service: 'profile',
                outcome: 'failed',
            }),
        ).toBe(2)

        await t.profile.stop()
        const down = await person.get('/api/v1/profile')
        expect(down.status).toBe(503)
        expect(down.body.message).toBe('tailor-api-profile is unavailable, retry later')
        const ready = await t.http().get('/health/ready')
        expect(ready.status).toBe(200)
        expect(ready.body.info.profile.status).toBe('degraded')
    })
})
