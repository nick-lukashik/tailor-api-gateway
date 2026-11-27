import type { NestExpressApplication } from '@nestjs/platform-express'
import { Test } from '@nestjs/testing'
import { Logger } from 'nestjs-pino'
import request from 'supertest'
import { TAILOR_ROLE } from '../src/access/access.guard.js'
import { configureApp } from '../src/app.setup.js'
import { Metrics } from '../src/common/metrics/metrics.js'
import { env } from '../src/config/env.js'
import { AUDIENCE, ISSUER, startIdentity } from './identity.js'
import { startService } from './services.js'

/** The person every test acts as unless it says otherwise. */
export const OWNER = '019a5f00-0000-7000-8000-00000000a001'

/** The service token of the stand-in for tailor-api-sources. */
export const SOURCES_TOKEN = 'test-sources-token-0123456789abcdef'
export const GENERATOR_TOKEN = 'test-generator-token-0123456789abcdef'
export const PARSER_TOKEN = 'test-parser-token-0123456789abcdef-x'

export type TestApp = Awaited<ReturnType<typeof startApp>>

/**
 * The real AppModule against stand-ins for id-api and the six services
 * behind the gateway, listening on a random port, in the `token` access mode.
 * An override that is undefined unsets the variable. `http()` calls as
 * nobody; `as(userId)` with that person's token.
 */
export async function startApp(overrides: Record<string, string | undefined> = {}) {
    const identity = await startIdentity()
    const [profile, sources, parser, catalog, tracker, generator] = await Promise.all([
        startService(),
        startService(),
        startService(),
        startService(),
        startService(),
        startService(),
    ])
    Object.assign(process.env, {
        NODE_ENV: 'test',
        LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
        APP_VERSION: 'test',
        METRICS_PORT: '0',
        ACCESS_MODE: 'token',
        ID_JWKS_URL: identity.jwksUrl,
        TOKEN_ISSUER: ISSUER,
        TOKEN_AUDIENCE: AUDIENCE,
        PROFILE_URL: profile.url,
        SOURCES_URL: sources.url,
        PARSER_URL: parser.url,
        CATALOG_URL: catalog.url,
        TRACKER_URL: tracker.url,
        GENERATOR_URL: generator.url,
        SOURCES_TOKEN,
        GENERATOR_TOKEN,
        PARSER_TOKEN,
    })
    for (const [name, value] of Object.entries(overrides)) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
    }
    env.reset()

    const { AppModule } = await import('../src/app.module.js')
    const moduleRef = await Test.createTestingModule({
        imports: [
            AppModule,
        ],
    }).compile()
    const app = moduleRef.createNestApplication<NestExpressApplication>({
        bufferLogs: true,
    })
    app.useLogger(app.get(Logger))
    configureApp(app)
    await app.init()
    await app.listen(0, '127.0.0.1')
    const { registry } = app.get(Metrics)

    const http = () => request(app.getHttpServer())
    const tokens = new Map<string, string>()
    const bearer = async (userId: string, roles: string[]) => {
        const key = `${userId} ${roles.join(',')}`
        const cached =
            tokens.get(key)
            ?? (await identity.bearer(userId, {
                roles,
            }))
        tokens.set(key, cached)
        return cached
    }

    return {
        app,
        identity,
        profile,
        sources,
        parser,
        catalog,
        tracker,
        generator,
        http,
        /** The `authorization` header of `userId` with the `tailor` role. */
        bearer: (userId = OWNER) =>
            bearer(userId, [
                TAILOR_ROLE,
            ]),
        /** Requests with the access token of `userId` (the owner by default), with the `tailor` role unless `roles` says otherwise. */
        as: async (
            userId = OWNER,
            roles = [
                TAILOR_ROLE,
            ],
        ) => {
            const authorization = await bearer(userId, roles)
            return {
                get: (path: string) => http().get(path).set('authorization', authorization),
                post: (path: string) => http().post(path).set('authorization', authorization),
                put: (path: string) => http().put(path).set('authorization', authorization),
                patch: (path: string) => http().patch(path).set('authorization', authorization),
                delete: (path: string) => http().delete(path).set('authorization', authorization),
            }
        },
        /** Sum of a metric's series that carry `labels` (0 when none). */
        metric: async (name: string, labels: Record<string, string> = {}) => {
            const metric = registry.getSingleMetric(name)
            if (!metric) throw new Error(`no metric ${name}`)
            const { values } = await metric.get()
            return values
                .filter(value => Object.entries(labels).every(([key, label]) => value.labels[key] === label))
                .reduce((sum, value) => sum + value.value, 0)
        },
        close: async () => {
            await app.close()
            await identity.close()
            await Promise.all([
                profile.stop(),
                sources.stop(),
                parser.stop(),
                catalog.stop(),
                tracker.stop(),
                generator.stop(),
            ])
        },
    }
}
