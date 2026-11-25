import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common'
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { TailorAccess } from '../access/access.guard.js'
import { notFound } from '../common/http/app-error.js'
import { ApiErrors } from '../common/openapi/openapi.js'
import {
    createInterviewSchema,
    createTaskSchema,
    followUpSchema,
    funnelQuerySchema,
    funnelSchema,
    interviewListQuerySchema,
    interviewListSchema,
    settingsSchema,
    sheetsImportResultSchema,
    sheetsImportSchema,
    taskListQuerySchema,
    taskListSchema,
    todayQuerySchema,
    updateInterviewSchema,
    updateSettingsSchema,
    updateTaskSchema,
} from '../contracts/tracker/agenda.schemas.js'
import { applicationSchema } from '../contracts/tracker/pool.schemas.js'
import { interviewSchema, taskSchema } from '../contracts/tracker/records.schemas.js'
import { RequestBudget } from '../request-budget.js'
import { Bearer } from '../upstream/bearer.js'
import { documented } from '../upstream/documented.js'
import { UpstreamClient } from '../upstream/upstream.client.js'
import { AgendaService } from './agenda.service.js'
import { needsTextSchema, todayViewSchema } from './pool.schemas.js'

const uuid = (what: string) =>
    new ParseUUIDPipe({
        exceptionFactory: () => notFound(what),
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

/**
 * What the owner's spreadsheet did besides the queue, from tailor-api-tracker:
 * the day, the funnel, interviews, tasks from mail, follow-ups, settings, the
 * sheets' import; and the links waiting for a text, from tailor-api-sources.
 * Registered before the pool's `:id` routes.
 */
@ApiTags('pool')
@Controller('pool')
@TailorAccess()
export class AgendaController {
    constructor(
        private readonly upstream: UpstreamClient,
        private readonly agenda: AgendaService,
    ) {}

    @Get('today')
    @ApiOperation({
        summary:
            'The day: what to apply to (with each newest CV), "no answer?", interviews today and tomorrow, open tasks',
        description:
            'To apply to: group A first, then priority, then fit, each group within its daily limit after today’s applications. "No answer?" is a list to look at; nothing changes the status by itself. `needsText` counts the links waiting for a text.',
    })
    @ApiOkResponse({
        standardSchema: todayViewSchema,
    })
    @ApiErrors(400, 401, 403)
    today(
        @Bearer() authorization: string | undefined,
        @Query({
            schema: documented(todayQuerySchema),
        })
        query: unknown,
    ) {
        return this.agenda.today(queryOf(query), authorization)
    }

    @Get('needs-text')
    @ApiOperation({
        summary: 'Links that could not be read and wait for the person’s text, each with its application if any',
        description:
            'The sources’ items in `needs_text` (the newest 200), applications of the pool first in the triage order. Attach a text with `POST /vacancies/intake/items/{rawId}/text`.',
    })
    @ApiOkResponse({
        standardSchema: needsTextSchema,
    })
    @ApiErrors(401, 403)
    needsText(@Bearer() authorization: string | undefined) {
        return this.agenda.needsText(authorization)
    }

    @Get('funnel')
    @ApiOperation({
        summary: 'The weekly funnel with conversions against the goals',
        description:
            'Monday to Sunday in the person’s zone: applications, HR screens, tech interviews, tech passed, offers. A week takes the figure recorded by hand where the cell was filled, else what Tailor counted.',
    })
    @ApiOkResponse({
        standardSchema: funnelSchema,
    })
    @ApiErrors(400, 401, 403)
    funnel(
        @Bearer() authorization: string | undefined,
        @Query({
            schema: documented(funnelQuerySchema),
        })
        query: unknown,
    ) {
        return this.upstream.json('tracker', {
            path: '/funnel',
            query: queryOf(query),
            authorization,
        })
    }

    @Get('settings')
    @ApiOperation({
        summary: 'The tracker’s settings: zone, "no answer?" days, goals, daily limits',
    })
    @ApiOkResponse({
        standardSchema: settingsSchema,
    })
    @ApiErrors(401, 403)
    settings(@Bearer() authorization: string | undefined) {
        return this.upstream.json('tracker', {
            path: '/settings',
            authorization,
        })
    }

    @Patch('settings')
    @ApiOperation({
        summary: 'Change the tracker’s settings',
    })
    @ApiOkResponse({
        standardSchema: settingsSchema,
    })
    @ApiErrors(400, 401, 403)
    updateSettings(
        @Bearer() authorization: string | undefined,
        @Body({
            schema: documented(updateSettingsSchema),
        })
        body: unknown,
    ) {
        return this.upstream.json('tracker', {
            method: 'PATCH',
            path: '/settings',
            body,
            authorization,
        })
    }

    @Get('interviews')
    @ApiOperation({
        summary: 'Interviews by day (`from`, `to` in the person’s zone), each with its application',
    })
    @ApiOkResponse({
        standardSchema: interviewListSchema,
    })
    @ApiErrors(400, 401, 403)
    interviews(
        @Bearer() authorization: string | undefined,
        @Query({
            schema: documented(interviewListQuerySchema),
        })
        query: unknown,
    ) {
        return this.upstream.json('tracker', {
            path: '/interviews',
            query: queryOf(query),
            authorization,
        })
    }

    @Patch('interviews/:interviewId')
    @ApiOperation({
        summary: 'Change an interview: time, stage, result, what went wrong, the reason, the next step',
        description:
            'A new stage or result moves the application on (`cause: interview`). 409 when `baseRevision` is stale.',
    })
    @ApiOkResponse({
        standardSchema: interviewSchema,
    })
    @ApiErrors(400, 401, 403, 404, 409)
    updateInterview(
        @Bearer() authorization: string | undefined,
        @Param('interviewId', uuid('Interview')) id: string,
        @Body({
            schema: documented(updateInterviewSchema),
        })
        body: unknown,
    ) {
        return this.upstream.json('tracker', {
            method: 'PATCH',
            path: `/interviews/${id}`,
            body,
            authorization,
        })
    }

    @Get('tasks')
    @ApiOperation({
        summary: 'Tasks from mail (tests, video interviews, forms), the oldest mail first',
    })
    @ApiOkResponse({
        standardSchema: taskListSchema,
    })
    @ApiErrors(400, 401, 403)
    tasks(
        @Bearer() authorization: string | undefined,
        @Query({
            schema: documented(taskListQuerySchema),
        })
        query: unknown,
    ) {
        return this.upstream.json('tracker', {
            path: '/tasks',
            query: queryOf(query),
            authorization,
        })
    }

    @Post('tasks')
    @ApiOperation({
        summary: 'Add a task: of an application, or on its own with the company',
    })
    @ApiCreatedResponse({
        standardSchema: taskSchema,
    })
    @ApiErrors(400, 401, 403, 404)
    createTask(
        @Bearer() authorization: string | undefined,
        @Body({
            schema: documented(createTaskSchema),
        })
        body: unknown,
    ) {
        return this.upstream.json('tracker', {
            method: 'POST',
            path: '/tasks',
            body,
            authorization,
        })
    }

    @Patch('tasks/:taskId')
    @ApiOperation({
        summary: 'Change a task: its status, what to do, its application',
    })
    @ApiOkResponse({
        standardSchema: taskSchema,
    })
    @ApiErrors(400, 401, 403, 404, 409)
    updateTask(
        @Bearer() authorization: string | undefined,
        @Param('taskId', uuid('Task')) id: string,
        @Body({
            schema: documented(updateTaskSchema),
        })
        body: unknown,
    ) {
        return this.upstream.json('tracker', {
            method: 'PATCH',
            path: `/tasks/${id}`,
            body,
            authorization,
        })
    }

    @Post('import/sheets')
    @HttpCode(HttpStatus.OK)
    @RequestBudget(30_000)
    @ApiOperation({
        summary: 'Import the owner’s sheets «Воронка», «Собеседования», «Почта: тесты и интервью»',
        description:
            'Funnel rows by period (a second import replaces their figures), interviews by company (a company with no application makes one with no vacancy, and the application moves on to the stage), tasks to the one applied application of their company or on their own. Rows imported before are kept. «Скинуть описание» is `GET /pool/needs-text`.',
    })
    @ApiOkResponse({
        standardSchema: sheetsImportResultSchema,
    })
    @ApiErrors(400, 401, 403, 413)
    importSheets(
        @Bearer() authorization: string | undefined,
        @Body({
            schema: documented(sheetsImportSchema),
        })
        body: unknown,
    ) {
        return this.upstream.json('tracker', {
            method: 'POST',
            path: '/imports/sheets',
            body,
            authorization,
            timeoutMs: 25_000,
        })
    }

    @Post(':id/interviews')
    @ApiOperation({
        summary: 'Add an interview to an application',
        description:
            'The application moves on to the interview’s stage (or to `rejected` / `ghosted` with that result) if it is behind.',
    })
    @ApiCreatedResponse({
        standardSchema: interviewSchema,
    })
    @ApiErrors(400, 401, 403, 404)
    createInterview(
        @Bearer() authorization: string | undefined,
        @Param('id', uuid('Application')) id: string,
        @Body({
            schema: documented(createInterviewSchema),
        })
        body: unknown,
    ) {
        return this.upstream.json('tracker', {
            method: 'POST',
            path: `/applications/${id}/interviews`,
            body,
            authorization,
        })
    }

    @Post(':id/follow-up')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'The person followed up: "no answer?" counts from now; the status stays',
    })
    @ApiOkResponse({
        standardSchema: applicationSchema,
    })
    @ApiErrors(400, 401, 403, 404)
    followUp(
        @Bearer() authorization: string | undefined,
        @Param('id', uuid('Application')) id: string,
        @Body({
            schema: documented(followUpSchema),
        })
        body: unknown,
    ) {
        return this.upstream.json('tracker', {
            method: 'POST',
            path: `/applications/${id}/follow-up`,
            body: body ?? {},
            authorization,
        })
    }
}
