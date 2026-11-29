import { Module } from '@nestjs/common'
import { AgendaController } from './agenda.controller.js'
import { AgendaService } from './agenda.service.js'
import { PoolController } from './pool.controller.js'
import { PoolService } from './pool.service.js'
import { RebuildService } from './rebuild.service.js'

/** The pool screens: tailor-api-tracker, tailor-api-generator and the sources' waiting links behind one entry. */
@Module({
    // The agenda's fixed paths (`today`, `tasks`, …) before the pool's `:id`.
    controllers: [
        AgendaController,
        PoolController,
    ],
    providers: [
        AgendaService,
        PoolService,
        RebuildService,
    ],
})
export class PoolModule {}
