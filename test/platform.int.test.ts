import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { HealthRegistry } from '../src/common/health/health.registry.js'
import { Metrics } from '../src/common/metrics/metrics.js'
import { startApp, type TestApp } from './harness.js'

describe('health, OpenAPI, metrics', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp()
    })
    afterAll(async () => {
        await t?.close()
    })

    it('live answers without checking dependencies', async () => {
        const res = await t.http().get('/health/live')
        expect(res.status).toBe(200)
        expect(res.headers['x-app-version']).toBe('test')
    })

    it('ready reports the six services behind, none of them required', async () => {
        const res = await t.http().get('/health/ready')
        expect(res.status).toBe(200)
        expect(res.body.status).toBe('ok')
        expect(Object.keys(res.body.info).sort()).toEqual([
            'catalog',
            'generator',
            'parser',
            'profile',
            'sources',
            'tracker',
        ])
    })

    it('ready answers 503 while a required dependency is down', async () => {
        t.app.get(HealthRegistry).register('broken', async () => {
            throw new Error('connection refused')
        })
        const res = await t.http().get('/health/ready')
        expect(res.status).toBe(503)
        expect(res.body.status).toBe('error')
        expect(res.body.error.broken).toMatchObject({
            status: 'down',
        })
    })

    it('serves one OpenAPI document for the web: its own Zod schemas and the services’ snapshots', async () => {
        const res = await t.http().get('/openapi.json')
        expect(res.status).toBe(200)
        expect(res.body.info.title).toBe('tailor-api-gateway')
        expect(Object.keys(res.body.paths).sort()).toEqual([
            '/api/v1/me',
            '/api/v1/pool',
            '/api/v1/pool/applied-before',
            '/api/v1/pool/funnel',
            '/api/v1/pool/funnel/records',
            '/api/v1/pool/funnel/records/{recordId}',
            '/api/v1/pool/interviews',
            '/api/v1/pool/interviews/{interviewId}',
            '/api/v1/pool/needs-text',
            '/api/v1/pool/rebuild',
            '/api/v1/pool/settings',
            '/api/v1/pool/tasks',
            '/api/v1/pool/tasks/{taskId}',
            '/api/v1/pool/today',
            '/api/v1/pool/{id}',
            '/api/v1/pool/{id}/cv',
            '/api/v1/pool/{id}/cvs',
            '/api/v1/pool/{id}/cvs/{cvId}',
            '/api/v1/pool/{id}/cvs/{cvId}/file',
            '/api/v1/pool/{id}/cvs/{cvId}/preview.png',
            '/api/v1/pool/{id}/cvs/{cvId}/text',
            '/api/v1/pool/{id}/follow-up',
            '/api/v1/pool/{id}/interviews',
            '/api/v1/pool/{id}/match',
            '/api/v1/pool/{id}/pack',
            '/api/v1/pool/{id}/packs',
            '/api/v1/pool/{id}/packs/{packId}',
            '/api/v1/pool/{id}/packs/{packId}/answers/{key}/keep',
            '/api/v1/pool/{id}/packs/{packId}/cover-letter.pdf',
            '/api/v1/pool/{id}/rebuild',
            '/api/v1/profile',
            '/api/v1/profile/base-cv/import',
            '/api/v1/profile/base-cv/preview',
            '/api/v1/profile/cv.pdf',
            '/api/v1/profile/schema',
            '/api/v1/profile/versions',
            '/api/v1/profile/versions/{version}',
            '/api/v1/vacancies',
            '/api/v1/vacancies/facets',
            '/api/v1/vacancies/intake',
            '/api/v1/vacancies/intake/items/{rawId}',
            '/api/v1/vacancies/intake/items/{rawId}/retry',
            '/api/v1/vacancies/intake/items/{rawId}/text',
            '/api/v1/vacancies/intake/{runId}',
            '/api/v1/vacancies/{id}',
            '/api/v1/vacancies/{id}/close',
            '/api/v1/vacancies/{id}/reopen',
            '/api/v1/vacancies/{id}/reparse',
            '/api/v1/vacancies/{id}/versions/{version}',
        ])
        const { schemas } = res.body.components
        // The request's item and the progress item are two schemas with two ids.
        expect(Object.keys(schemas.IntakeItem.properties).sort()).toEqual([
            'text',
            'url',
        ])
        expect(schemas.IntakeProgressItem.required).toEqual(
            expect.arrayContaining([
                'stage',
            ]),
        )
        expect(schemas.IntakeProgress.required).toEqual(
            expect.arrayContaining([
                'run',
                'items',
                'unavailable',
            ]),
        )
        // The card of the catalog with what the gateway joins to it.
        expect(schemas.VacancyView.allOf[0]).toEqual({
            $ref: '#/components/schemas/VacancyCard',
        })
        expect(schemas.VacancyCard.required).toContain('document')
        expect(schemas.VacancyView.allOf[1].required).toEqual(
            expect.arrayContaining([
                'raw',
                'parseReport',
            ]),
        )
        expect(schemas.Vacancy.required).toContain('requirementItems')
        // Bodies are described by the services' schemas, though the services validate them.
        expect(res.body.paths['/api/v1/profile'].put.requestBody.content['application/json'].schema).toEqual({
            $ref: '#/components/schemas/SaveProfile',
        })
        expect(res.body.paths['/api/v1/vacancies/intake'].post.requestBody.content['application/json'].schema).toEqual({
            $ref: '#/components/schemas/Intake',
        })
        expect(
            res.body.paths['/api/v1/vacancies'].get.parameters.map((parameter: { name: string }) => parameter.name),
        ).toEqual(
            expect.arrayContaining([
                'role',
                'tags',
                'q',
                'cursor',
            ]),
        )
    })

    it('counts requests by route template', async () => {
        await t.http().get('/api/v1/vacancies/7')
        const scrape = await t.app.get(Metrics).scrape()
        expect(scrape).toMatch(
            /http_server_requests_total\{method="GET",route="\/api\/v1\/vacancies\/:id",status_class="4xx"/,
        )
    })

    it('answers unknown routes with the contract body', async () => {
        const res = await t.http().get('/api/v1/unknown')
        expect(res.status).toBe(404)
        expect(res.body.code).toBe('NOT_FOUND')
    })
})
