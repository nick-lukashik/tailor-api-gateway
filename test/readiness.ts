import type { ServiceCall, ServiceReply } from './services.js'

type Item = {
    match: string
    cv: string
    answers: string
    letters: string
    stale: {
        vacancy: boolean
        match: boolean
        cv: boolean
        materials: boolean
    }
}

export const fresh = {
    vacancy: false,
    match: false,
    cv: false,
    materials: false,
}

/**
 * The generator's `POST /internal/applications/readiness`: every asked id,
 * a ready match and nothing else, unless `of` names it otherwise.
 */
export const readinessReply =
    (of: Record<string, Partial<Item>> = {}) =>
    (call: ServiceCall): ServiceReply => {
        const { applicationIds } = call.body as {
            applicationIds: string[]
        }
        return {
            body: {
                items: applicationIds.map(applicationId => ({
                    applicationId,
                    match: 'ready',
                    cv: 'none',
                    answers: 'none',
                    letters: 'none',
                    stale: fresh,
                    ...of[applicationId],
                })),
            },
        }
    }
