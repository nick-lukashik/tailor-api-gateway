import { createParamDecorator, type ExecutionContext } from '@nestjs/common'

/**
 * The caller's `Authorization` header as it came, to pass on to the service
 * behind: each service checks the person itself. Undefined in the open mode,
 * where nobody sends one.
 */
export const Bearer = createParamDecorator((_data: unknown, context: ExecutionContext): string | undefined => {
    const header = context.switchToHttp().getRequest<{
        headers: Record<string, string | string[] | undefined>
    }>().headers.authorization
    return typeof header === 'string' && header.length <= 8_192 ? header : undefined
})
