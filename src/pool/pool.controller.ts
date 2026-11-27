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
    ParseUUIDPipe,
    Patch,
    Post,
    Query,
    StreamableFile,
} from '@nestjs/common'
import { ApiAcceptedResponse, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import type { AccessClaims } from '@nick-lukashik/auth'
import { Caller } from '@nick-lukashik/auth/nest'
import { TailorAccess } from '../access/access.guard.js'
import { notFound } from '../common/http/app-error.js'
import { ApiErrors } from '../common/openapi/openapi.js'
import { cvListSchema, cvSchema } from '../contracts/generator/cvs.schemas.js'
import { matchSchema } from '../contracts/generator/matches.schemas.js'
import { editPackSchema, packListSchema, packSchema } from '../contracts/generator/packs.schemas.js'
import { savedAnswerSchema } from '../contracts/profile/profile-api.schemas.js'
import {
    applicationListQuerySchema,
    applicationSchema,
    appliedBeforeQuerySchema,
    appliedBeforeSchema,
    createApplicationSchema,
    updateApplicationSchema,
} from '../contracts/tracker/pool.schemas.js'
import { RequestBudget } from '../request-budget.js'
import { Bearer } from '../upstream/bearer.js'
import { documented } from '../upstream/documented.js'
import { UpstreamClient } from '../upstream/upstream.client.js'
import {
    applicationViewSchema,
    type KeepAnswer,
    keepAnswerSchema,
    poolListSchema,
    type Rebuild,
    type RebuildOne,
    type RunCv,
    type RunMatch,
    rebuildOneSchema,
    rebuildResultSchema,
    rebuildSchema,
    runCvSchema,
    runMatchSchema,
} from './pool.schemas.js'
import { PoolService } from './pool.service.js'
import { RebuildService } from './rebuild.service.js'

const applicationId = () =>
    new ParseUUIDPipe({
        exceptionFactory: () => notFound('Application'),
    })

const packId = () =>
    new ParseUUIDPipe({
        exceptionFactory: () => notFound('Pack'),
    })

const cvId = () =>
    new ParseUUIDPipe({
        exceptionFactory: () => notFound('CV'),
    })

/** The query as it came: the tracker validates it. */
const queryOf = (query: unknown): Record<string, string> =>
    Object.fromEntries(
        Object.entries((query ?? {}) as Record<string, unknown>).filter(
            (
                entry,
            ): entry is [
                string,
                string,
            ] => typeof entry[1] === 'string',
        ),
    )

/** The caller's pool: applications of tailor-api-tracker with their matches and CVs of tailor-api-generator. */
@ApiTags('pool')
@Controller('pool')
@TailorAccess()
export class PoolController {
    constructor(
        private readonly upstream: UpstreamClient,
        private readonly pool: PoolService,
        private readonly rebuilds: RebuildService,
    ) {}

    @Get()
    @ApiOperation({
        summary: 'The pool with filters (status, group, fit, waiting, words) and paging, each row with its newest CV',
        description:
            'Several comma-separated values of one filter are OR; filters combine with AND. `sort=queue` (default): group A first, then priority, then the oldest. `total` counts every page.',
    })
    @ApiOkResponse({
        standardSchema: poolListSchema,
    })
    @ApiErrors(400, 401, 403)
    list(
        @Caller() caller: AccessClaims,
        @Bearer() authorization: string | undefined,
        @Query({
            schema: documented(applicationListQuerySchema),
        })
        query: unknown,
    ) {
        return this.pool.list(queryOf(query), caller.userId, authorization)
    }

    @Post()
    @ApiOperation({
        summary: 'Add an application: to a vacancy of the base, to a link being read (`rawId`), or by its name only',
        description:
            '409 with `applicationId` when the vacancy, or the `externalRef`, is in the pool already. `statusAt` and `countInFunnel: false` enter an application afterwards.',
    })
    @ApiCreatedResponse({
        standardSchema: applicationSchema,
    })
    @ApiErrors(400, 401, 403, 404, 409)
    add(
        @Bearer() authorization: string | undefined,
        @Body({
            schema: documented(createApplicationSchema),
        })
        body: unknown,
    ) {
        return this.upstream.json('tracker', {
            method: 'POST',
            path: '/applications',
            body,
            authorization,
        })
    }

    @Get('applied-before')
    @ApiOperation({
        summary: 'The caller’s applications to a company that got as far as `applied`: by `company` or by `vacancyId`',
    })
    @ApiOkResponse({
        standardSchema: appliedBeforeSchema,
    })
    @ApiErrors(400, 401, 403, 404)
    appliedBefore(
        @Bearer() authorization: string | undefined,
        @Query({
            schema: documented(appliedBeforeQuerySchema),
        })
        query: unknown,
    ) {
        return this.upstream.json('tracker', {
            path: '/applications/applied-before',
            query: queryOf(query),
            authorization,
        })
    }

    @Post('rebuild')
    @HttpCode(HttpStatus.OK)
    @RequestBudget(30_000)
    @ApiOperation({
        summary: 'Build applications anew by today’s rules: the vacancy’s parse, the match, the CV, the materials',
        description:
            'Up to 100 applications. With `onlyStale` (default) only the parts built by older rules. An application sent or later is always skipped (D-175), one without a vacancy too. A part built from a part started now (a CV of a new match) is in `later`: rebuild it once that is done. 404 when an id is not the caller’s application.',
    })
    @ApiOkResponse({
        standardSchema: rebuildResultSchema,
    })
    @ApiErrors(400, 401, 403, 404)
    rebuild(
        @Caller() caller: AccessClaims,
        @Bearer() authorization: string | undefined,
        @Body({
            schema: rebuildSchema,
        })
        body: Rebuild,
    ) {
        return this.rebuilds.rebuild(body, caller.userId, authorization)
    }

    @Get(':id')
    @ApiOperation({
        summary: 'One application: its history, earlier applications to the company, and the latest match',
        description: 'If tailor-api-generator cannot be asked, `match` is null and it is named in `unavailable`.',
    })
    @ApiOkResponse({
        standardSchema: applicationViewSchema,
    })
    @ApiErrors(401, 403, 404)
    application(
        @Caller() caller: AccessClaims,
        @Bearer() authorization: string | undefined,
        @Param('id', applicationId()) id: string,
    ) {
        return this.pool.application(id, caller.userId, authorization)
    }

    @Patch(':id')
    @ApiOperation({
        summary: 'Change the status, group, priority, notes or CV variant',
        description: '409 when `baseRevision` is not the current revision.',
    })
    @ApiOkResponse({
        standardSchema: applicationSchema,
    })
    @ApiErrors(400, 401, 403, 404, 409)
    update(
        @Bearer() authorization: string | undefined,
        @Param('id', applicationId()) id: string,
        @Body({
            schema: documented(updateApplicationSchema),
        })
        body: unknown,
    ) {
        return this.upstream.json('tracker', {
            method: 'PATCH',
            path: `/applications/${id}`,
            body,
            authorization,
        })
    }

    @Post(':id/rebuild')
    @HttpCode(HttpStatus.OK)
    @RequestBudget(15_000)
    @ApiOperation({
        summary: 'Build one application anew by today’s rules, as `POST /pool/rebuild` does for many',
    })
    @ApiOkResponse({
        standardSchema: rebuildResultSchema,
    })
    @ApiErrors(400, 401, 403, 404)
    rebuildOne(
        @Caller() caller: AccessClaims,
        @Bearer() authorization: string | undefined,
        @Param('id', applicationId()) id: string,
        @Body({
            schema: rebuildOneSchema,
        })
        body: RebuildOne,
    ) {
        return this.rebuilds.rebuild(
            {
                ...body,
                applicationIds: [
                    id,
                ],
            },
            caller.userId,
            authorization,
        )
    }

    @Post(':id/match')
    @HttpCode(HttpStatus.ACCEPTED)
    @ApiOperation({
        summary: 'Match (or match again) the application’s vacancy with the caller’s current profile',
        description:
            'One model call, unless a match of the same profile and vacancy versions exists (`force: true` makes a new one). 409 while the application has no vacancy. Follow it at `GET /pool/{id}`.',
    })
    @ApiAcceptedResponse({
        standardSchema: matchSchema,
    })
    @ApiErrors(400, 401, 403, 404, 409)
    match(
        @Bearer() authorization: string | undefined,
        @Param('id', applicationId()) id: string,
        @Body({
            schema: runMatchSchema,
        })
        body: RunMatch,
    ) {
        return this.pool.match(id, body, authorization)
    }

    @Post(':id/cv')
    @HttpCode(HttpStatus.ACCEPTED)
    @ApiOperation({
        summary:
            'Make (or make again) the application’s CV: a new version from its vacancy’s match and the current profile',
        description:
            'One model call for the bullets and the summary, the rest by code, fitted to the profile’s pages in the PDF tool. A version under way is returned instead of a second one. 409 while the application has no vacancy, or (`reason: match_missing`) its vacancy has no finished match. Follow it at `GET /pool/{id}` (`cvUnderWay`, then `cv`).',
    })
    @ApiAcceptedResponse({
        standardSchema: cvSchema,
    })
    @ApiErrors(400, 401, 403, 404, 409)
    cv(
        @Bearer() authorization: string | undefined,
        @Param('id', applicationId()) id: string,
        @Body({
            schema: runCvSchema,
        })
        body: RunCv,
    ) {
        return this.pool.cv(id, body, authorization)
    }

    @Get(':id/cv')
    @ApiOperation({
        summary: 'The newest ready CV of the application; 404 when there is none',
        description: '`file.publicUrl` is the link for an employer: it always serves the newest ready version.',
    })
    @ApiOkResponse({
        standardSchema: cvSchema,
    })
    @ApiErrors(401, 403, 404)
    latestCv(@Bearer() authorization: string | undefined, @Param('id', applicationId()) id: string) {
        return this.upstream.json('generator', {
            path: '/cvs/latest',
            query: {
                applicationId: id,
            },
            authorization,
        })
    }

    @Get(':id/cvs')
    @ApiOperation({
        summary: 'Every CV version of the application, newest first, with what each was made from',
    })
    @ApiOkResponse({
        standardSchema: cvListSchema,
    })
    @ApiErrors(401, 403)
    cvs(@Bearer() authorization: string | undefined, @Param('id', applicationId()) id: string) {
        return this.upstream.json('generator', {
            path: '/cvs',
            query: {
                applicationId: id,
                limit: '100',
            },
            authorization,
        })
    }

    @Get(':id/cvs/:cvId')
    @ApiOperation({
        summary: 'One CV version of the application',
    })
    @ApiOkResponse({
        standardSchema: cvSchema,
    })
    @ApiErrors(401, 403, 404)
    cvVersion(
        @Bearer() authorization: string | undefined,
        @Param('id', applicationId()) id: string,
        @Param('cvId', cvId()) version: string,
    ) {
        return this.pool.cvVersion(id, version, authorization)
    }

    @Get(':id/cvs/:cvId/preview.png')
    @RequestBudget(35_000)
    @Header('cache-control', 'private, max-age=86400')
    @ApiOperation({
        summary: 'Page 1 of a ready CV version as a PNG about 1200 px wide (for phones and lists)',
    })
    @ApiOkResponse({
        description: 'The PNG',
        content: {
            'image/png': {
                schema: {
                    type: 'string',
                    format: 'binary',
                },
            },
        },
    })
    @ApiErrors(401, 403, 404)
    async cvPreview(
        @Bearer() authorization: string | undefined,
        @Param('id', applicationId()) id: string,
        @Param('cvId', cvId()) version: string,
    ) {
        const cv = await this.pool.cvVersion(id, version, authorization)
        const upstream = await this.upstream.raw(
            'generator',
            {
                path: `/cvs/${cv.id}/preview.png`,
                authorization,
                timeoutMs: 30_000,
            },
            'image/png',
        )
        const png = Buffer.from(await upstream.arrayBuffer())
        return new StreamableFile(png, {
            type: 'image/png',
            length: png.length,
        })
    }

    @Get(':id/cvs/:cvId/text')
    @Header('content-type', 'text/plain; charset=utf-8')
    @Header('cache-control', 'private, no-store')
    @ApiOperation({
        summary: 'A ready CV version as plain text in print order: to compare versions and read on a phone',
    })
    @ApiOkResponse({
        description: 'The text',
        content: {
            'text/plain': {
                schema: {
                    type: 'string',
                },
            },
        },
    })
    @ApiErrors(401, 403, 404)
    async cvText(
        @Bearer() authorization: string | undefined,
        @Param('id', applicationId()) id: string,
        @Param('cvId', cvId()) version: string,
    ) {
        const cv = await this.pool.cvVersion(id, version, authorization)
        const upstream = await this.upstream.raw(
            'generator',
            {
                path: `/cvs/${cv.id}/text`,
                authorization,
            },
            'text/plain',
        )
        return upstream.text()
    }

    @Get(':id/cvs/:cvId/file')
    @Header('cache-control', 'private, no-store')
    @ApiOperation({
        summary: 'The PDF of a ready CV version, as a download named `<First>-<Last>-<Role>-CV.pdf`',
    })
    @ApiOkResponse({
        description: 'The PDF',
        content: {
            'application/pdf': {
                schema: {
                    type: 'string',
                    format: 'binary',
                },
            },
        },
    })
    @ApiErrors(401, 403, 404)
    async cvFile(
        @Bearer() authorization: string | undefined,
        @Param('id', applicationId()) id: string,
        @Param('cvId', cvId()) version: string,
    ) {
        const cv = await this.pool.cvVersion(id, version, authorization)
        const upstream = await this.upstream.raw(
            'generator',
            {
                path: `/cvs/${cv.id}/file`,
                authorization,
            },
            'application/pdf',
        )
        const length = Number(upstream.headers.get('content-length'))
        return new StreamableFile(Readable.fromWeb(upstream.body as NodeReadableStream<Uint8Array>), {
            type: 'application/pdf',
            disposition: upstream.headers.get('content-disposition') ?? 'attachment',
            ...(Number.isInteger(length) && length > 0
                ? {
                      length,
                  }
                : {}),
        })
    }

    @Post(':id/pack')
    @HttpCode(HttpStatus.ACCEPTED)
    @ApiOperation({
        summary: 'Make (or make again) the application’s pack: the apply-form answers and the texts',
        description:
            'Facts only from the profile (a missing one stays empty), kept answers from the answers bank, one model call for the texts and the rest, a claim check against the CV. The newest ready CV’s link goes into the texts. 409 while the application has no vacancy. Follow it at `GET /pool/{id}/pack`.',
    })
    @ApiAcceptedResponse({
        standardSchema: packSchema,
    })
    @ApiErrors(401, 403, 404, 409)
    makePack(@Bearer() authorization: string | undefined, @Param('id', applicationId()) id: string) {
        return this.pool.pack(id, authorization)
    }

    @Get(':id/pack')
    @ApiOperation({
        summary: 'The newest ready pack of the application with the person’s edits in; 404 when there is none',
    })
    @ApiOkResponse({
        standardSchema: packSchema,
    })
    @ApiErrors(401, 403, 404)
    latestPack(@Bearer() authorization: string | undefined, @Param('id', applicationId()) id: string) {
        return this.upstream.json('generator', {
            path: '/packs/latest',
            query: {
                applicationId: id,
            },
            authorization,
        })
    }

    @Get(':id/packs')
    @ApiOperation({
        summary: 'Every pack version of the application, newest first',
    })
    @ApiOkResponse({
        standardSchema: packListSchema,
    })
    @ApiErrors(401, 403)
    packs(@Bearer() authorization: string | undefined, @Param('id', applicationId()) id: string) {
        return this.upstream.json('generator', {
            path: '/packs',
            query: {
                applicationId: id,
                limit: '100',
            },
            authorization,
        })
    }

    @Patch(':id/packs/:packId')
    @ApiOperation({
        summary: 'Replace a text (`kind`) or a form answer (`kind: answer`, `key`) with the person’s own',
        description: 'An empty text goes back to the made one. 409 while the pack is not ready.',
    })
    @ApiOkResponse({
        standardSchema: packSchema,
    })
    @ApiErrors(400, 401, 403, 404, 409)
    editPack(
        @Bearer() authorization: string | undefined,
        @Param('id', applicationId()) id: string,
        @Param('packId', packId()) pack: string,
        @Body({
            schema: documented(editPackSchema),
        })
        body: unknown,
    ) {
        return this.pool.editPack(id, pack, body, authorization)
    }

    @Post(':id/packs/:packId/answers/:key/keep')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Keep a form answer of the pack in the profile’s answers bank (a new profile version)',
        description:
            'The answer as the person edited it, else as made. It replaces the bank answer it came from, else it is added under its kind of question (`questionClass`, by default the one Tailor recognised; 400 when there is none). 409 for an empty answer.',
    })
    @ApiOkResponse({
        standardSchema: savedAnswerSchema,
    })
    @ApiErrors(400, 401, 403, 404, 409)
    keepAnswer(
        @Bearer() authorization: string | undefined,
        @Param('id', applicationId()) id: string,
        @Param('packId', packId()) pack: string,
        @Param('key') key: string,
        @Body({
            schema: keepAnswerSchema,
        })
        body: KeepAnswer,
    ) {
        return this.pool.keepAnswer(id, pack, key, body, authorization)
    }

    @Get(':id/packs/:packId/cover-letter.pdf')
    @Header('cache-control', 'private, no-store')
    @ApiOperation({
        summary: 'The pack’s cover letter (edited, else as made) as a one-page PDF for an upload field',
    })
    @ApiOkResponse({
        description: 'The PDF, as a download named `<First>-<Last>-Cover-Letter.pdf`',
        content: {
            'application/pdf': {
                schema: {
                    type: 'string',
                    format: 'binary',
                },
            },
        },
    })
    @ApiErrors(401, 403, 404)
    async coverLetter(
        @Bearer() authorization: string | undefined,
        @Param('id', applicationId()) id: string,
        @Param('packId', packId()) pack: string,
    ) {
        await this.pool.packOf(id, pack, authorization)
        const upstream = await this.upstream.raw(
            'generator',
            {
                path: `/packs/${pack}/cover-letter.pdf`,
                authorization,
            },
            'application/pdf',
        )
        const pdf = Buffer.from(await upstream.arrayBuffer())
        return new StreamableFile(pdf, {
            type: 'application/pdf',
            disposition: upstream.headers.get('content-disposition') ?? 'attachment',
            length: pdf.length,
        })
    }
}
