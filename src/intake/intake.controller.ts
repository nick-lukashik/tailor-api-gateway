import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common'
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { TailorAccess } from '../access/access.guard.js'
import { notFound } from '../common/http/app-error.js'
import { ApiErrors } from '../common/openapi/openapi.js'
import {
    attachTextSchema,
    importSchema,
    intakeSchema,
    type RunWithItems,
    runListSchema,
} from '../contracts/sources.schemas.js'
import { Bearer } from '../upstream/bearer.js'
import { documented } from '../upstream/documented.js'
import { UpstreamClient } from '../upstream/upstream.client.js'
import { intakeProgressSchema } from './intake.schemas.js'
import { IntakeService } from './intake.service.js'
import { intakeItemSchema } from './stage.js'

const rawId = () =>
    new ParseUUIDPipe({
        exceptionFactory: () => notFound('Raw item'),
    })

/** Adding vacancies and watching each one go: read, parsed, in the base. */
@ApiTags('intake')
@Controller('vacancies/intake')
@TailorAccess()
export class IntakeController {
    constructor(
        private readonly upstream: UpstreamClient,
        private readonly intake: IntakeService,
    ) {}

    @Post()
    @ApiOperation({
        summary: 'Add vacancies: a link, a pasted text or both, one or up to 200',
        description:
            'Answers at once with the run and one item per entry. An entry with a text is `fetched`; an entry with only a link is `queued` until its reader finishes. Poll `GET /vacancies/intake/{runId}` for the stages after that.',
    })
    @ApiCreatedResponse({
        standardSchema: intakeProgressSchema,
    })
    @ApiErrors(400, 401, 403, 413)
    async add(
        @Bearer() authorization: string | undefined,
        @Body({
            schema: documented(intakeSchema),
        })
        body: unknown,
    ) {
        const run = await this.upstream.json<RunWithItems>('sources', {
            method: 'POST',
            path: '/intake',
            body,
            authorization,
        })
        return this.intake.progress(run, authorization)
    }

    @Post('import')
    @ApiOperation({
        summary: 'Add the vacancies of a JSON file of the old format',
        description:
            '`file` is the parsed JSON: a list of vacancies, `{ items }`, `{ vacancies }` or one vacancy; each has `url` (or `link`) and `text` (or `rawText`). Other fields are ignored; entries with neither are skipped and counted.',
    })
    @ApiCreatedResponse({
        standardSchema: intakeProgressSchema,
    })
    @ApiErrors(400, 401, 403, 413)
    async import(
        @Bearer() authorization: string | undefined,
        @Body({
            schema: documented(importSchema),
        })
        body: unknown,
    ) {
        const run = await this.upstream.json<RunWithItems>('sources', {
            method: 'POST',
            path: '/intake/import',
            body,
            authorization,
        })
        return this.intake.progress(run, authorization)
    }

    @Get()
    @ApiOperation({
        summary: "The caller's intakes, newest first (at most 50), without the items",
    })
    @ApiOkResponse({
        standardSchema: runListSchema,
    })
    @ApiErrors(401, 403)
    runs(@Bearer() authorization: string | undefined) {
        return this.upstream.json('sources', {
            path: '/runs',
            authorization,
        })
    }

    @Get('items/:rawId')
    @ApiOperation({
        summary: 'One item of an intake and its stage',
    })
    @ApiOkResponse({
        standardSchema: intakeItemSchema,
    })
    @ApiErrors(401, 403, 404)
    item(@Bearer() authorization: string | undefined, @Param('rawId', rawId()) id: string) {
        return this.intake.item(id, authorization)
    }

    @Post('items/:rawId/text')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Attach the text of the vacancy to an item that needs one (or replace what was read)',
        description: 'The item is parsed again from the new text. 409 while its link is still being read.',
    })
    @ApiOkResponse({
        standardSchema: intakeItemSchema,
    })
    @ApiErrors(400, 401, 403, 404, 409, 413)
    async attachText(
        @Bearer() authorization: string | undefined,
        @Param('rawId', rawId()) id: string,
        @Body({
            schema: documented(attachTextSchema),
        })
        body: unknown,
    ) {
        await this.upstream.json('sources', {
            method: 'POST',
            path: `/raw/${id}/text`,
            body,
            authorization,
        })
        return this.intake.item(id, authorization)
    }

    @Post('items/:rawId/retry')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Try an item again: read its link once more (`needs_text`) or parse it once more (`failed`)',
        description: '409 for an item in any other stage.',
    })
    @ApiOkResponse({
        standardSchema: intakeItemSchema,
    })
    @ApiErrors(401, 403, 404, 409)
    retry(@Bearer() authorization: string | undefined, @Param('rawId', rawId()) id: string) {
        return this.intake.retry(id, authorization)
    }

    @Get(':runId')
    @ApiOperation({
        summary: 'One intake with the stage of each item',
        description:
            'Stages: `queued` → `fetched` or `needs_text` → `parsed` or `failed` → `in_catalog` or `duplicate`. `unavailable` names a service that could not be asked: the stages it would have moved may be behind.',
    })
    @ApiOkResponse({
        standardSchema: intakeProgressSchema,
    })
    @ApiErrors(401, 403, 404)
    async run(
        @Bearer() authorization: string | undefined,
        @Param(
            'runId',
            new ParseUUIDPipe({
                exceptionFactory: () => notFound('Run'),
            }),
        )
        runId: string,
    ) {
        const run = await this.upstream.json<RunWithItems>('sources', {
            path: `/runs/${runId}`,
            authorization,
        })
        return this.intake.progress(run, authorization)
    }
}
