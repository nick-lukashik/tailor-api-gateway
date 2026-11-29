import type { StandardSchemaV1 } from '@standard-schema/spec'

/**
 * A schema for the OpenAPI document only: a body declared with it is described
 * by the service's schema and accepted as it came. The service behind
 * validates it and answers the 400; a copy of its rules here would drift.
 */
export function documented<T extends StandardSchemaV1>(schema: T): StandardSchemaV1<unknown, unknown> {
    return {
        '~standard': {
            ...schema['~standard'],
            validate: value => ({
                value,
            }),
        },
    }
}
