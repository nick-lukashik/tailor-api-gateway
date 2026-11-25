import { Module } from '@nestjs/common'
import { PoolController } from './pool.controller.js'
import { PoolService } from './pool.service.js'

/** The pool screens: tailor-api-tracker and tailor-api-generator behind one entry. */
@Module({
    controllers: [
        PoolController,
    ],
    providers: [
        PoolService,
    ],
})
export class PoolModule {}
