import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common'
import { ApiAcceptedResponse, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { TailorAccess } from '../access/access.guard.js'
import { notFound } from '../common/http/app-error.js'
import { ApiErrors } from '../common/openapi/openapi.js'
import { matchSchema } from '../contracts/generator/matches.schemas.js'
import {
    applicationListQuerySchema,
    applicationListSchema,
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
    type QueueFile,
    queueFileSchema,
    queueImportViewSchema,
    type RunMatch,
    runMatchSchema,
} from './pool.schemas.js'
import { PoolService } from './pool.service.js'

const applicationId = () =>
    new ParseUUIDPipe({
        exceptionFactory: () => notFound('Application'),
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

/** The caller's pool: applications of tailor-api-tracker and their matches of tailor-api-generator. */
@ApiTags('pool')
@Controller('pool')
@TailorAccess()
export class PoolController {
    constructor(
        private readonly upstream: UpstreamClient,
        private readonly pool: PoolService,
    ) {}

    @Get()
    @ApiOperation({
        summary: 'The pool with filters (status, group, fit, waiting, words) and paging',
        description:
            'Several comma-separated values of one filter are OR; filters combine with AND. `sort=queue` (default): group A first, then priority, then the oldest. `total` counts every page.',
    })
    @ApiOkResponse({
        standardSchema: applicationListSchema,
    })
    @ApiErrors(400, 401, 403)
    list(
        @Bearer() authorization: string | undefined,
        @Query({
            schema: documented(applicationListQuerySchema),
        })
        query: unknown,
    ) {
        return this.upstream.json('tracker', {
            path: '/applications',
            query: queryOf(query),
            authorization,
        })
    }

    @Post()
    @ApiOperation({
        summary: 'Add a vacancy of the base to the pool',
        description: '409 with `applicationId` when it is in the pool already.',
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

    @Post('import')
    @HttpCode(HttpStatus.OK)
    @RequestBudget(30_000)
    @ApiOperation({
        summary: 'Import the owner’s queue sheet: its links to intake, every row into the pool',
        description:
            'One application per row number, with its group, priority, status and notes; a row with a link waits for its vacancy and gets it when the link is read and parsed. A second import sends only links the pool has no raw item for (`intake: all` sends every link again) and leaves status, group, priority and notes as the person set them.',
    })
    @ApiOkResponse({
        standardSchema: queueImportViewSchema,
    })
    @ApiErrors(400, 401, 403, 413)
    importQueue(
        @Bearer() authorization: string | undefined,
        @Body({
            schema: queueFileSchema,
        })
        body: QueueFile,
    ) {
        return this.pool.importQueue(body, authorization)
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
    application(@Bearer() authorization: string | undefined, @Param('id', applicationId()) id: string) {
        return this.pool.application(id, authorization)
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
}
