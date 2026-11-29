import { Global, Module } from '@nestjs/common'
import { UpstreamClient } from './upstream.client.js'

/** The client of the services behind the gateway, for every route. */
@Global()
@Module({
    providers: [
        UpstreamClient,
    ],
    exports: [
        UpstreamClient,
    ],
})
export class UpstreamModule {}
