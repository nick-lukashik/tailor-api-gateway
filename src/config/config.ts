import { registerAs } from '@nestjs/config'
import { env } from './env.js'

/** Service name: logs, metrics, connection names. */
export const SERVICE_NAME = 'tailor-api-gateway'

const base = (url: string) => url.replace(/\/+$/, '')

export const appConfig = registerAs('app', () => ({
    service: SERVICE_NAME,
    nodeEnv: env().NODE_ENV,
    production: env().NODE_ENV === 'production',
    port: env().PORT,
    version: env().APP_VERSION,
    logLevel: env().LOG_LEVEL,
    trustProxyHops: env().TRUST_PROXY_HOPS,
    shutdownDelayMs: env().SHUTDOWN_DELAY_MS,
    metricsPort: env().METRICS_PORT,
}))

export const accessConfig = registerAs('access', () => ({
    mode: env().ACCESS_MODE,
    jwksUrl: env().ID_JWKS_URL,
    issuer: env().TOKEN_ISSUER,
    audience: env().TOKEN_AUDIENCE,
}))

export const upstreamConfig = registerAs('upstream', () => ({
    profile: base(env().PROFILE_URL),
    sources: base(env().SOURCES_URL),
    parser: base(env().PARSER_URL),
    catalog: base(env().CATALOG_URL),
    tracker: base(env().TRACKER_URL),
    generator: base(env().GENERATOR_URL),
    sourcesToken: env().SOURCES_TOKEN,
    generatorToken: env().GENERATOR_TOKEN,
    parserToken: env().PARSER_TOKEN,
}))
