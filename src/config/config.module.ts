import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { accessConfig, appConfig, upstreamConfig } from './config.js'
import { envSchema } from './env.js'

/**
 * Global, validated configuration: the Zod schema runs at startup and the
 * process stops on any invalid variable. Inject a group with
 * `@Inject(appConfig.KEY) config: ConfigType<typeof appConfig>`.
 */
@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            cache: true,
            // main.ts / node --env-file load .env; the module never reads files.
            ignoreEnvFile: true,
            validationSchema: envSchema,
            load: [
                appConfig,
                accessConfig,
                upstreamConfig,
            ],
        }),
    ],
})
export class AppConfigModule {}
