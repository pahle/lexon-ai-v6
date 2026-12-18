import { readFileSync } from 'node:fs';
import { Module } from '@nestjs/common';
import { RUNTIME_CONFIG } from '../../config/config.module.js';
import type { RuntimeConfig } from '../../config/runtime-config.js';
import { ModelAllowlistSchema } from './model-allowlist.js';
import { createMcpClient } from './mcp-client.js';
import { createOpenRouterProvider } from './openrouter-provider.js';
import { createRealModelGateway } from './model-gateway.js';
import {
  createTabularStructuredModelCaller,
  TABULAR_STRUCTURED_MODEL_CALLER,
} from './structured-object-caller.js';
const MODEL_ALLOWLIST = Symbol('ModelAllowlist');
const MCP_CLIENT = Symbol('McpClient');
const OPENROUTER_PROVIDER = Symbol('OpenRouterProvider');
export const MODEL_GATEWAY = Symbol('ModelGateway');
@Module({
  providers: [
    {
      provide: MODEL_ALLOWLIST,
      useFactory: () => {
        try {
          return ModelAllowlistSchema.parse(
            JSON.parse(
              readFileSync(
                new URL(
                  '../../../config/model-allowlist.json',
                  import.meta.url,
                ),
                'utf8',
              ),
            ),
          );
        } catch {
          throw new Error('Invalid model allowlist');
        }
      },
    },
    { provide: MCP_CLIENT, useFactory: createMcpClient },
    {
      provide: OPENROUTER_PROVIDER,
      useFactory: () => createOpenRouterProvider(),
    },
    {
      provide: TABULAR_STRUCTURED_MODEL_CALLER,
      inject: [MODEL_ALLOWLIST, RUNTIME_CONFIG],
      useFactory: (allowlist: unknown, config: RuntimeConfig) =>
        createTabularStructuredModelCaller({
          allowlist,
          key: 'ai' in config ? config.ai.openRouterApiKey : undefined,
          attestation:
            'ai' in config ? config.ai.openRouterZdrOnlyVerified : undefined,
        }),
    },
    {
      provide: MODEL_GATEWAY,
      inject: [MODEL_ALLOWLIST, RUNTIME_CONFIG],
      useFactory: (allowlist: unknown, config: RuntimeConfig) =>
        createRealModelGateway({
          allowlist,
          key: 'ai' in config ? config.ai.openRouterApiKey : undefined,
          attestation:
            'ai' in config ? config.ai.openRouterZdrOnlyVerified : undefined,
        }),
    },
  ],
  exports: [MODEL_GATEWAY, TABULAR_STRUCTURED_MODEL_CALLER],
})
export class AiInfrastructureModule {}
