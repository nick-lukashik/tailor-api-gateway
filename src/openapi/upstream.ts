import { readFileSync } from 'node:fs'
import { applyDecorators } from '@nestjs/common'
import { ApiBody, ApiConsumes, ApiQuery, type OpenAPIObject } from '@nestjs/swagger'
import { z } from 'zod'

/**
 * The gateway's OpenAPI document carries the schemas of the services behind
 * it, taken from their snapshots in `contracts/<service>.openapi.json`
 * (`pnpm contracts:pull`), never copied by hand (D-180). A route names an
 * upstream schema by service and name; the names are resolved when the
 * document is made (`withUpstreamSchemas`): an upstream schema keeps its
 * name unless the gateway or another service has a different one of that
 * name, then it is prefixed with its service (`CatalogVacancy`).
 */

export const upstreamServices = [
    'profile',
    'sources',
    'parser',
    'catalog',
    'tracker',
    'generator',
] as const
export type UpstreamService = (typeof upstreamServices)[number]

type JsonSchema = Record<string, unknown>
type Operation = {
    parameters?: {
        name: string
        in: string
        required?: boolean
        description?: string
        schema?: JsonSchema
    }[]
    requestBody?: {
        required?: boolean
        description?: string
        content: Record<
            string,
            {
                schema?: JsonSchema
            }
        >
    }
}
type Snapshot = {
    paths: Record<string, Record<string, Operation>>
    components?: {
        schemas?: Record<string, JsonSchema>
    }
}

const snapshots = new Map<UpstreamService, Snapshot>()

/** A service's snapshot, read once: `contracts/` sits next to `src/` and `dist/`. */
export function snapshotOf(service: UpstreamService): Snapshot {
    let snapshot = snapshots.get(service)
    if (!snapshot) {
        snapshot = JSON.parse(
            readFileSync(new URL(`../../contracts/${service}.openapi.json`, import.meta.url), 'utf8'),
        ) as Snapshot
        snapshots.set(service, snapshot)
    }
    return snapshot
}

const PREFIX = 'Upstream__'
const placeholder = (service: UpstreamService, name: string) => `${PREFIX}${service}__${name}`
const PLACEHOLDER = /^Upstream__([a-z]+)__(.+)$/
const SCHEMA_REF = '#/components/schemas/'

const schemaOf = (service: UpstreamService, name: string) => {
    const schema = snapshotOf(service).components?.schemas?.[name]
    if (!schema) throw new Error(`contracts/${service}.openapi.json has no schema ${name}: run pnpm contracts:pull`)
    return schema
}

/** A copy of `value` with every reference to a schema of `service` turned into its placeholder. */
function toPlaceholders<T>(value: T, service: UpstreamService): T {
    return JSON.parse(JSON.stringify(value), (key, item: unknown) =>
        key === '$ref' && typeof item === 'string' && item.startsWith(SCHEMA_REF)
            ? `${SCHEMA_REF}${placeholder(service, item.slice(SCHEMA_REF.length))}`
            : item,
    ) as T
}

/** A reference to an upstream schema, for decorators that take a JSON schema. */
export function upstreamRef(service: UpstreamService, name: string): JsonSchema {
    schemaOf(service, name)
    return {
        $ref: `${SCHEMA_REF}${placeholder(service, name)}`,
    }
}

const placeholders = new Map<string, z.ZodType<unknown>>()

/**
 * An upstream schema inside a gateway's Zod schema: it accepts anything (the
 * gateway does not check what a service answered) and is documented as the
 * service's schema.
 */
export function upstream(service: UpstreamService, name: string): z.ZodType<unknown> {
    schemaOf(service, name)
    const id = placeholder(service, name)
    let schema = placeholders.get(id)
    if (!schema) {
        schema = z.unknown().meta({
            id,
        })
        placeholders.set(id, schema)
    }
    return schema
}

/** A Zod schema of the gateway as JSON schema inside a derived one; the schemas it names become components. */
export type FromZod = (schema: z.ZodType) => JsonSchema

const derivations = new Map<string, (fromZod: FromZod) => JsonSchema>()

/**
 * A gateway schema made from an upstream one by changing a part of it (the
 * day with rows that carry more than the tracker's applications). `derive`
 * returns the JSON schema, starting from `upstreamSchema`.
 */
export function derived(id: string, derive: (fromZod: FromZod) => JsonSchema): z.ZodType<unknown> {
    derivations.set(id, derive)
    return z.unknown().meta({
        id,
    })
}

/** A deep copy of an upstream schema whose references are placeholders: the start of a derivation. */
export function upstreamSchema(service: UpstreamService, name: string): JsonSchema {
    return toPlaceholders(structuredClone(schemaOf(service, name)), service)
}

/**
 * The query parameters and the body of an upstream route, documented on the
 * gateway's route that passes them on unread.
 */
export function UpstreamInput(service: UpstreamService, method: 'get' | 'post' | 'put' | 'patch', path: string) {
    const operation = snapshotOf(service).paths[`/api/v1${path}`]?.[method]
    if (!operation) throw new Error(`contracts/${service}.openapi.json has no ${method.toUpperCase()} ${path}`)
    const decorators: (ClassDecorator | MethodDecorator | PropertyDecorator)[] = []
    for (const parameter of operation.parameters ?? [])
        if (parameter.in === 'query')
            decorators.push(
                ApiQuery({
                    name: parameter.name,
                    required: parameter.required ?? false,
                    ...(parameter.description
                        ? {
                              description: parameter.description,
                          }
                        : {}),
                    schema: toPlaceholders(parameter.schema ?? {}, service),
                }),
            )
    const body = operation.requestBody
    if (body)
        for (const [contentType, content] of Object.entries(body.content)) {
            if (contentType !== 'application/json') decorators.push(ApiConsumes(contentType))
            decorators.push(
                ApiBody({
                    required: body.required ?? false,
                    ...(body.description
                        ? {
                              description: body.description,
                          }
                        : {}),
                    schema: toPlaceholders(content.schema ?? {}, service),
                }),
            )
        }
    return applyDecorators(...(decorators as MethodDecorator[]))
}

const capitalized = (service: string) => `${service.charAt(0).toUpperCase()}${service.slice(1)}`

/**
 * The gateway's document with the upstream schemas its routes name: the
 * derived schemas made, every placeholder resolved to a schema of its own
 * (with the schemas it refers to), placeholders and their names gone.
 */
export function withUpstreamSchemas(document: OpenAPIObject): OpenAPIObject {
    document.components ??= {}
    document.components.schemas ??= {}
    const schemas = document.components.schemas as Record<string, JsonSchema>
    const fromZod: FromZod = schema => {
        const json = JSON.parse(
            JSON.stringify(
                z.toJSONSchema(schema, {
                    target: 'openapi-3.0',
                    io: 'output',
                }),
            ),
            (key, item: unknown) =>
                key === '$ref' && typeof item === 'string'
                    ? item.replace(/^#\/(\$defs|definitions)\//, SCHEMA_REF)
                    : item,
        ) as JsonSchema & {
            $defs?: Record<string, JsonSchema>
            definitions?: Record<string, JsonSchema>
        }
        const { $defs, definitions, $schema: _schema, ...rest } = json
        for (const [id, definition] of Object.entries({
            ...definitions,
            ...$defs,
        }))
            schemas[id] ??= definition
        return rest
    }
    for (const [id, derive] of derivations) schemas[id] = derive(fromZod)

    // Every upstream schema reached from the document, and from those schemas.
    const needed = new Map<string, JsonSchema>()
    const visit = (value: unknown) => {
        JSON.stringify(value, (key, item: unknown) => {
            if (key !== '$ref' || typeof item !== 'string' || !item.startsWith(SCHEMA_REF)) return item
            const id = item.slice(SCHEMA_REF.length)
            const match = PLACEHOLDER.exec(id)
            if (match && !needed.has(id)) {
                const service = match[1] as UpstreamService
                const schema = upstreamSchema(service, match[2] as string)
                needed.set(id, schema)
                visit(schema)
            }
            return item
        })
    }
    for (const [id, schema] of Object.entries(schemas)) if (!PLACEHOLDER.test(id)) visit(schema)
    visit(document.paths)

    // A name taken by the gateway, or by two services with different schemas, is prefixed.
    const own = new Set(Object.keys(schemas).filter(id => !PLACEHOLDER.test(id)))
    const byName = new Map<string, Set<string>>()
    for (const id of needed.keys()) {
        const [, service, name] = PLACEHOLDER.exec(id) as RegExpExecArray
        const contents = byName.get(name as string) ?? new Set<string>()
        contents.add(JSON.stringify(schemaOf(service as UpstreamService, name as string)))
        byName.set(name as string, contents)
    }
    const finalName = (id: string) => {
        const [, service, name] = PLACEHOLDER.exec(id) as RegExpExecArray
        return own.has(name as string) || (byName.get(name as string)?.size ?? 0) > 1
            ? `${capitalized(service as string)}${name}`
            : (name as string)
    }

    for (const id of Object.keys(schemas)) if (PLACEHOLDER.test(id)) delete schemas[id]
    for (const [id, schema] of needed) schemas[finalName(id)] = schema
    const resolved = JSON.parse(JSON.stringify(document), (key, item: unknown) => {
        // A part of `allOf` adds fields to the others: it cannot also refuse theirs.
        if (key === 'allOf' && Array.isArray(item))
            return item.map(part =>
                part && typeof part === 'object' && (part as JsonSchema).additionalProperties === false
                    ? Object.fromEntries(Object.entries(part).filter(([name]) => name !== 'additionalProperties'))
                    : part,
            )
        if (key !== '$ref' || typeof item !== 'string' || !item.startsWith(SCHEMA_REF)) return item
        const id = item.slice(SCHEMA_REF.length)
        return PLACEHOLDER.test(id) ? `${SCHEMA_REF}${finalName(id)}` : item
    }) as OpenAPIObject
    const sorted = Object.fromEntries(
        Object.entries(resolved.components?.schemas ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    )
    return {
        ...resolved,
        components: {
            ...resolved.components,
            schemas: sorted,
        },
    }
}
