import { z } from 'zod'
import { baseEnvSchema, defineEnv, metricsEnvSchema } from '../common/config/define-env.js'

/** `token`: access tokens of id-api; `open`: no accounts, everyone is one local person. */
export const accessModes = [
    'token',
    'open',
] as const

/** Every variable this service reads. Nothing else touches process.env. */
export const envSchema = baseEnvSchema
    .extend(metricsEnvSchema.shape)
    .extend({
        /** `open` is for local stands and e2e only: no token is asked for. Refused in production. */
        ACCESS_MODE: z.enum(accessModes).default('token'),
        /** Access tokens of id-api (JWKS, issuer, audience). */
        ID_JWKS_URL: z.url().default('http://id-api.prod.svc/.well-known/jwks.json'),
        TOKEN_ISSUER: z.url().default('https://id.nick-lukashik.com'),
        TOKEN_AUDIENCE: z.string().min(1).default('nick-lukashik'),
        /** The services behind the gateway. */
        PROFILE_URL: z.url().default('http://tailor-api-profile.prod.svc'),
        SOURCES_URL: z.url().default('http://tailor-api-sources.prod.svc'),
        PARSER_URL: z.url().default('http://tailor-api-parser.prod.svc'),
        CATALOG_URL: z.url().default('http://tailor-api-catalog.prod.svc'),
        TRACKER_URL: z.url().default('http://tailor-api-tracker.prod.svc'),
        GENERATOR_URL: z.url().default('http://tailor-api-generator.prod.svc'),
        /** The INTERNAL_API_TOKEN of tailor-api-sources: the raw text of a vacancy of the shared base. */
        SOURCES_TOKEN: z.string().min(32, {
            error: 'at least 32 characters (the INTERNAL_API_TOKEN of tailor-api-sources)',
        }),
        /** The INTERNAL_API_TOKEN of tailor-api-parser: a vacancy of the caller's application parsed again (rebuild). */
        PARSER_TOKEN: z.string().min(32, {
            error: 'at least 32 characters (the INTERNAL_API_TOKEN of tailor-api-parser)',
        }),
        /** The INTERNAL_API_TOKEN of tailor-api-generator: the readiness of the caller's applications. */
        GENERATOR_TOKEN: z.string().min(32, {
            error: 'at least 32 characters (the INTERNAL_API_TOKEN of tailor-api-generator)',
        }),
    })
    .refine(value => !(value.ACCESS_MODE === 'open' && value.NODE_ENV === 'production'), {
        error: 'ACCESS_MODE=open is for local stands and tests only, never in production',
        path: [
            'ACCESS_MODE',
        ],
    })

export type Env = z.output<typeof envSchema>

export const env = defineEnv(envSchema)
