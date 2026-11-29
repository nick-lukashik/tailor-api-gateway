import { Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common'
import { ApiAcceptedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import type { z } from 'zod'
import { TailorAccess } from '../access/access.guard.js'
import { notFound } from '../common/http/app-error.js'
import { ApiErrors } from '../common/openapi/openapi.js'
import {
    facetsSchema,
    type VacancyCard,
    vacancyFiltersSchema,
    vacancyListQuerySchema,
    vacancyListSchema,
    vacancySummarySchema,
    vacancyVersionSchema,
} from '../contracts/catalog.schemas.js'
import { type parseDetailSchema, parseSchema } from '../contracts/parses.schemas.js'
import type { rawItemFullSchema } from '../contracts/sources.schemas.js'
import { Bearer } from '../upstream/bearer.js'
import { documented } from '../upstream/documented.js'
import { UpstreamClient } from '../upstream/upstream.client.js'
import { type VacancyView, vacancyViewSchema } from './vacancies.schemas.js'

const vacancyId = () =>
    new ParseUUIDPipe({
        exceptionFactory: () => notFound('Vacancy'),
    })

/** The query of a list as it came: the catalog validates it. */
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

/** The base of vacancies, read through tailor-api-catalog; the card adds the raw text and the parse report. */
@ApiTags('vacancies')
@Controller('vacancies')
@TailorAccess()
export class VacanciesController {
    constructor(private readonly upstream: UpstreamClient) {}

    @Get()
    @ApiOperation({
        summary: 'Vacancies, newest first, with filters and paging',
        description:
            'Filters combine with AND; within `role`, `primaryTech` and `remote` several comma-separated values are OR, within `tags` and `q` every value must match. `state` is `open` unless given.',
    })
    @ApiOkResponse({
        standardSchema: vacancyListSchema,
    })
    @ApiErrors(400, 401, 403)
    list(
        @Bearer() authorization: string | undefined,
        @Query({
            schema: documented(vacancyListQuerySchema),
        })
        query: unknown,
    ) {
        return this.upstream.json('catalog', {
            path: '/vacancies',
            query: queryOf(query),
            authorization,
        })
    }

    @Get('facets')
    @ApiOperation({
        summary:
            'What the vacancies have: kinds, roles, primary technologies, tags, remote modes, locations and AI requirements with counts',
        description:
            'Takes the filters of the list. Each facet counts among what the other filters select (its own filter left out); `total` is what every filter selects.',
    })
    @ApiOkResponse({
        standardSchema: facetsSchema,
    })
    @ApiErrors(400, 401, 403)
    facets(
        @Bearer() authorization: string | undefined,
        @Query({
            schema: documented(vacancyFiltersSchema),
        })
        query: unknown,
    ) {
        return this.upstream.json('catalog', {
            path: '/vacancies/facets',
            query: queryOf(query),
            authorization,
        })
    }

    @Get(':id')
    @ApiOperation({
        summary:
            'The card of a vacancy: the fields, the requirement table with quotes, the quote check, the apply form, versions, duplicates, the raw text and the parse report',
        description:
            "The card is the catalog's; `raw` comes from tailor-api-sources and `parseReport` from tailor-api-parser. If one of them cannot be asked, its part is null and it is named in `unavailable`.",
    })
    @ApiOkResponse({
        standardSchema: vacancyViewSchema,
    })
    @ApiErrors(401, 403, 404)
    async card(
        @Bearer() authorization: string | undefined,
        @Param('id', vacancyId()) id: string,
    ): Promise<VacancyView> {
        const card = await this.upstream.json<VacancyCard>('catalog', {
            path: `/vacancies/${id}`,
            authorization,
        })
        const [raw, parse] = await Promise.allSettled([
            // The base is shared, so its texts are read with the service token, not as the person who added them.
            this.upstream.sourcesInternal<z.infer<typeof rawItemFullSchema>>(`/internal/raw/${card.source.rawId}`),
            this.upstream.json<z.infer<typeof parseDetailSchema>>('parser', {
                path: `/parses/${card.source.parseId}`,
                authorization,
            }),
        ])
        const unavailable: VacancyView['unavailable'] = []
        if (raw.status === 'rejected') unavailable.push('sources')
        if (parse.status === 'rejected') unavailable.push('parser')
        return {
            ...card,
            raw:
                raw.status === 'fulfilled'
                    ? {
                          id: raw.value.id,
                          revision: raw.value.revision,
                          reader: raw.value.reader,
                          url: raw.value.url,
                          text: raw.value.text,
                          newer: raw.value.revision > card.source.rawRevision,
                      }
                    : null,
            parseReport: parse.status === 'fulfilled' ? parse.value.report : null,
            unavailable,
        }
    }

    @Get(':id/versions/:version')
    @ApiOperation({
        summary: 'One version of a vacancy with its document, as it was stored',
    })
    @ApiOkResponse({
        standardSchema: vacancyVersionSchema,
    })
    @ApiErrors(401, 403, 404)
    version(
        @Bearer() authorization: string | undefined,
        @Param('id', vacancyId()) id: string,
        @Param('version') version: string,
    ) {
        return this.upstream.json('catalog', {
            path: `/vacancies/${id}/versions/${encodeURIComponent(version)}`,
            authorization,
        })
    }

    @Post(':id/close')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Close a vacancy: it leaves the default list',
    })
    @ApiOkResponse({
        standardSchema: vacancySummarySchema,
    })
    @ApiErrors(401, 403, 404)
    close(@Bearer() authorization: string | undefined, @Param('id', vacancyId()) id: string) {
        return this.upstream.json('catalog', {
            method: 'POST',
            path: `/vacancies/${id}/close`,
            authorization,
        })
    }

    @Post(':id/reopen')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Open a closed vacancy again',
    })
    @ApiOkResponse({
        standardSchema: vacancySummarySchema,
    })
    @ApiErrors(401, 403, 404)
    reopen(@Bearer() authorization: string | undefined, @Param('id', vacancyId()) id: string) {
        return this.upstream.json('catalog', {
            method: 'POST',
            path: `/vacancies/${id}/reopen`,
            authorization,
        })
    }

    @Post(':id/reparse')
    @HttpCode(HttpStatus.ACCEPTED)
    @ApiOperation({
        summary: 'Parse a vacancy again: its newest text, with today’s prompt and model and a new model call',
        description:
            'The new parse becomes a new version of the vacancy when it is done (follow it at `GET /intake/items/{rawId}`). 409 while a parse of it is under way.',
    })
    @ApiAcceptedResponse({
        standardSchema: parseSchema,
    })
    @ApiErrors(401, 403, 404, 409)
    async reparse(@Bearer() authorization: string | undefined, @Param('id', vacancyId()) id: string) {
        const card = await this.upstream.json<VacancyCard>('catalog', {
            path: `/vacancies/${id}`,
            authorization,
        })
        return this.upstream.json('parser', {
            method: 'POST',
            path: '/parses/retry',
            body: {
                rawId: card.source.rawId,
            },
            authorization,
        })
    }
}
