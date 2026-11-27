import { describe, expect, it } from 'vitest'
import { buildOpenApiDocument } from './document.js'

type Schema = {
    $ref?: string
    type?: string
    items?: Schema
    allOf?: Schema[]
    properties?: Record<string, Schema>
    required?: string[]
}

describe('the services’ schemas in the gateway’s document', async () => {
    const document = (await buildOpenApiDocument()) as unknown as {
        paths: Record<string, Record<string, unknown>>
        components: {
            schemas: Record<string, Schema>
        }
    }
    const { schemas } = document.components
    const refs = [
        ...JSON.stringify(document).matchAll(/"#\/components\/schemas\/([^"]+)"/g),
    ].map(match => match[1] as string)

    it('names every schema it refers to, and no placeholder is left', () => {
        expect(refs.filter(ref => !(ref in schemas))).toEqual([])
        expect(Object.keys(schemas).filter(name => name.startsWith('Upstream__'))).toEqual([])
    })

    it('carries the profile as tailor-api-profile describes it, base CV and CV rules included', () => {
        expect(schemas.Profile).toBeDefined()
        expect(schemas.ProfileBaseCv?.properties).toHaveProperty('skillRows')
        expect(schemas.ProfileCvRules?.properties).toHaveProperty('fillPages')
        expect(document.paths['/api/v1/profile']?.put).toMatchObject({
            requestBody: {
                content: {
                    'application/json': {
                        schema: {
                            $ref: '#/components/schemas/SaveProfile',
                        },
                    },
                },
            },
        })
        expect(document.paths['/api/v1/profile/base-cv/import']?.post).toMatchObject({
            requestBody: {
                content: {
                    'multipart/form-data': {
                        schema: {
                            required: [
                                'file',
                            ],
                        },
                    },
                },
            },
        })
    })

    it('makes the day and the pool of the tracker’s schemas, with rows that carry the readiness', () => {
        expect(schemas.PoolRow?.allOf?.[0]).toEqual({
            $ref: '#/components/schemas/Application',
        })
        expect(schemas.TodayView?.properties?.apply?.properties?.items?.items).toEqual({
            $ref: '#/components/schemas/PoolRow',
        })
        expect(schemas.TodayView?.required).toEqual(
            expect.arrayContaining([
                'apply',
                'needsText',
                'unavailable',
            ]),
        )
        expect(schemas.PoolList?.properties?.items?.items).toEqual({
            $ref: '#/components/schemas/PoolRow',
        })
        expect(schemas.PoolList?.properties).toHaveProperty('nextCursor')
    })

    it('passes the query of a route on as its service documents it', () => {
        const list = document.paths['/api/v1/pool']?.get as {
            parameters: {
                name: string
            }[]
        }
        expect(list.parameters.map(parameter => parameter.name)).toEqual(
            expect.arrayContaining([
                'ids',
                'status',
                'group',
                'q',
                'cursor',
            ]),
        )
    })
})
