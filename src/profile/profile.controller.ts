import { Readable } from 'node:stream'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import {
    Body,
    Controller,
    Get,
    Header,
    HttpCode,
    HttpStatus,
    Param,
    Post,
    Put,
    Req,
    Res,
    StreamableFile,
} from '@nestjs/common'
import { ApiConflictResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger'
import type { Request, Response } from 'express'
import { TailorAccess } from '../access/access.guard.js'
import { AppError } from '../common/http/app-error.js'
import { ApiErrors } from '../common/openapi/openapi.js'
import { UpstreamInput, upstreamRef } from '../openapi/upstream.js'
import { RequestBudget } from '../request-budget.js'
import { Bearer } from '../upstream/bearer.js'
import { UpstreamClient } from '../upstream/upstream.client.js'

/** tailor-api-profile gives the PDF tool 60 s and itself 65 s. */
export const MASTER_CV_UPSTREAM_TIMEOUT_MS = 66_000
/** Above it, so the service's answer comes first. */
export const MASTER_CV_REQUEST_BUDGET_MS = 68_000

/** The largest base CV upload (`.tex` or PDF) passed on to tailor-api-profile: this route only, the rest 1 MiB. */
export const BASE_CV_MAX_BYTES = 2 * 1024 * 1024

/**
 * The body of a request as it came, at most `limit` bytes. Above it a 413;
 * the rest is read and dropped, so the client gets the answer, not a reset.
 */
function readBody(request: Request, limit: number): Promise<Buffer> {
    const tooLarge = () => new AppError('PAYLOAD_TOO_LARGE', 'Request body too large')
    const declared = Number(request.headers['content-length'])
    if (Number.isFinite(declared) && declared > 4 * limit) {
        request.destroy()
        return Promise.reject(tooLarge())
    }
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = []
        let size = 0
        let over = false
        request.on('data', (chunk: Buffer) => {
            size += chunk.length
            if (size > limit) over = true
            if (!over) chunks.push(chunk)
            // A body far over the limit is not read to its end.
            else if (size > 4 * limit) {
                request.destroy()
                reject(tooLarge())
            }
        })
        request.on('end', () => (over ? reject(tooLarge()) : resolve(Buffer.concat(chunks))))
        request.on('error', reject)
    })
}

/**
 * Everything tailor-api-profile exposes, under the same paths, passed on as it
 * is: the body of a save is not read here, the service validates it and its
 * answer (a 400 with the paths, a 409 with `currentVersion`) comes back whole.
 */
@ApiTags('profile')
@Controller('profile')
@TailorAccess()
export class ProfileController {
    constructor(private readonly upstream: UpstreamClient) {}

    @Get()
    @ApiOperation({
        summary: 'The profile document and its version; 404 before the first save',
    })
    @ApiOkResponse({
        schema: upstreamRef('profile', 'Profile'),
    })
    @ApiErrors(401, 403, 404)
    get(@Bearer() authorization: string | undefined) {
        return this.upstream.json('profile', {
            path: '/profile',
            authorization,
        })
    }

    @Put()
    @ApiOperation({
        summary:
            'Replace the whole document: version + 1 and a snapshot. With `baseVersion`, only on top of that version',
        description:
            'Every field of `document` has a default, so `{}` is a valid, empty profile; the exact schema of what is accepted is `GET /profile/schema`. Unknown fields are refused.',
    })
    @UpstreamInput('profile', 'put', '/profile')
    @ApiOkResponse({
        schema: upstreamRef('profile', 'SavedProfile'),
    })
    @ApiConflictResponse({
        description: '`baseVersion` is not the current version (CONFLICT); nothing was saved',
        schema: upstreamRef('profile', 'ProfileConflict'),
    })
    @ApiErrors(400, 401, 403, 413)
    save(@Bearer() authorization: string | undefined, @Body() body: unknown) {
        return this.upstream.json('profile', {
            method: 'PUT',
            path: '/profile',
            body,
            authorization,
        })
    }

    @Get('versions')
    @ApiOperation({
        summary: 'The saved versions, newest first, without the documents (at most 100)',
    })
    @ApiOkResponse({
        schema: upstreamRef('profile', 'ProfileVersionList'),
    })
    @ApiErrors(401, 403)
    versions(@Bearer() authorization: string | undefined) {
        return this.upstream.json('profile', {
            path: '/profile/versions',
            authorization,
        })
    }

    @Get('versions/:version')
    @ApiOperation({
        summary: 'One saved version with its document, as it was saved',
    })
    @ApiParam({
        name: 'version',
        schema: {
            type: 'integer',
            minimum: 1,
        },
    })
    @ApiOkResponse({
        schema: upstreamRef('profile', 'ProfileVersion'),
    })
    @ApiErrors(401, 403, 404)
    version(@Bearer() authorization: string | undefined, @Param('version') version: string) {
        return this.upstream.json('profile', {
            path: `/profile/versions/${encodeURIComponent(version)}`,
            authorization,
        })
    }

    @Get('schema')
    @ApiOperation({
        summary: 'JSON Schema (draft 2020-12) of the document PUT accepts, for editors',
    })
    @ApiOkResponse({
        description: 'A JSON Schema document',
        schema: {
            type: 'object',
            additionalProperties: true,
        },
    })
    @ApiErrors(401, 403)
    schema(@Bearer() authorization: string | undefined) {
        return this.upstream.json('profile', {
            path: '/profile/schema',
            authorization,
        })
    }

    @Post('base-cv/import')
    @HttpCode(HttpStatus.OK)
    @RequestBudget(30_000)
    @ApiOperation({
        summary: 'Read a base CV (`.tex` or PDF, one file, multipart) into the base CV structure, without saving',
        description:
            'Passed on to tailor-api-profile as it came, up to 2 MiB (this route only). The answer is the structure, the matched and proposed cases and warnings; the person edits it and saves it with `PUT /profile`.',
    })
    @UpstreamInput('profile', 'post', '/profile/base-cv/import')
    @ApiOkResponse({
        schema: upstreamRef('profile', 'BaseCvImport'),
    })
    @ApiErrors(400, 401, 403, 413, 422)
    async importBaseCv(@Bearer() authorization: string | undefined, @Req() request: Request) {
        const body = await readBody(request, BASE_CV_MAX_BYTES)
        return this.upstream.json('profile', {
            method: 'POST',
            path: '/profile/base-cv/import',
            raw: {
                body,
                contentType: request.headers['content-type'] ?? 'application/octet-stream',
            },
            authorization,
            timeoutMs: 25_000,
        })
    }

    @Get('base-cv/preview')
    @ApiOperation({
        summary: 'What the master CV prints, as JSON: title, stack line, summary, employments with bullets, skill rows',
    })
    @ApiOkResponse({
        schema: upstreamRef('profile', 'BaseCvPreview'),
    })
    @ApiErrors(401, 403, 404)
    preview(@Bearer() authorization: string | undefined) {
        return this.upstream.json('profile', {
            path: '/profile/base-cv/preview',
            authorization,
        })
    }

    @Get('cv.pdf')
    @RequestBudget(MASTER_CV_REQUEST_BUDGET_MS)
    @Header('cache-control', 'private, no-store')
    @ApiOperation({
        summary:
            'The master CV: a PDF of the current profile, built on request (about a second, up to 65 s). A 503 carries `retry-after`',
    })
    @ApiOkResponse({
        description: 'The PDF, inline, named `<First>-<Last>-<Role>-CV.pdf`',
        content: {
            'application/pdf': {
                schema: {
                    type: 'string',
                    format: 'binary',
                },
            },
        },
    })
    @ApiErrors(401, 403, 404, 422)
    async pdf(
        @Bearer() authorization: string | undefined,
        @Res({
            passthrough: true,
        })
        res: Response,
    ) {
        // The person went away: stop waiting for the build.
        const cancel = new AbortController()
        res.once('close', () => {
            if (!res.writableFinished) cancel.abort()
        })
        const upstream = await this.upstream.raw(
            'profile',
            {
                path: '/profile/cv.pdf',
                authorization,
                timeoutMs: MASTER_CV_UPSTREAM_TIMEOUT_MS,
                signal: cancel.signal,
            },
            'application/pdf',
        )
        const length = Number(upstream.headers.get('content-length'))
        const disposition = upstream.headers.get('content-disposition')
        if (disposition) res.setHeader('content-disposition', disposition)
        return new StreamableFile(Readable.fromWeb(upstream.body as NodeReadableStream<Uint8Array>), {
            type: 'application/pdf',
            ...(Number.isInteger(length) && length > 0
                ? {
                      length,
                  }
                : {}),
        })
    }
}
