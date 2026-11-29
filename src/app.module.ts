import { Module } from '@nestjs/common'
import type { ConfigType } from '@nestjs/config'
import { AccessModule } from './access/access.module.js'
import { HealthModule } from './common/health/health.module.js'
import { createLoggerModule } from './common/logging/logger.module.js'
import { MetricsModule } from './common/metrics/metrics.module.js'
import { appConfig } from './config/config.js'
import { AppConfigModule } from './config/config.module.js'
import { IntakeController } from './intake/intake.controller.js'
import { IntakeService } from './intake/intake.service.js'
import { PoolModule } from './pool/pool.module.js'
import { ProfileController } from './profile/profile.controller.js'
import { UpstreamModule } from './upstream/upstream.module.js'
import { VacanciesController } from './vacancies/vacancies.controller.js'

type App = ConfigType<typeof appConfig>

/**
 * The base every service needs, without a database (this service owns
 * nothing), then access (id tokens or the open mode) and the routes of the
 * web: the profile passed through, the intake of vacancies, the base of
 * vacancies. `IntakeController` comes before `VacanciesController`, so
 * `/vacancies/intake` is not read as a vacancy id.
 */
@Module({
    imports: [
        AppConfigModule,
        createLoggerModule({
            inject: [
                appConfig.KEY,
            ],
            useFactory: (app: App) => ({
                service: app.service,
                version: app.version,
                level: app.logLevel,
            }),
        }),
        HealthModule.forRootAsync({
            inject: [
                appConfig.KEY,
            ],
            useFactory: (app: App) => ({
                shutdownDelayMs: app.shutdownDelayMs,
            }),
        }),
        MetricsModule.forRootAsync({
            inject: [
                appConfig.KEY,
            ],
            useFactory: (app: App) => ({
                service: app.service,
                version: app.version,
                port: app.metricsPort,
            }),
        }),
        UpstreamModule,
        AccessModule,
        PoolModule,
    ],
    controllers: [
        ProfileController,
        IntakeController,
        VacanciesController,
    ],
    providers: [
        IntakeService,
    ],
})
export class AppModule {}
