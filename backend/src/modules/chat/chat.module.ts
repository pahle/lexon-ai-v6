import { Module } from '@nestjs/common';
import {
  productionEngineRegistrations,
  RunRegistry,
} from './run-registry.js';

/** Chat is explicitly composed by runtime and evaluation harnesses. */
@Module({
  providers: [
    {
      provide: RunRegistry,
      useFactory: () => {
        const registry = new RunRegistry();
        registry.register(productionEngineRegistrations());
        return registry;
      },
    },
  ],
  exports: [RunRegistry],
})
export class ChatModule {}
