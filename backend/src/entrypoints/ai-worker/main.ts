import { loadRuntimeConfig } from '../../config/runtime-config.js';
import { createRuntimeContext } from '../../bootstrap/context.js';
import { runEntrypoint, installShutdown } from '../../bootstrap/shutdown.js';
import {
  startAiTelemetry,
  startSentryReporting,
} from '../../infrastructure/telemetry/index.js';
import { registerAiSdkTelemetry } from '../../infrastructure/ai/index.js';
await runEntrypoint(import.meta.url, 'ai-worker', async () => {
  const config = loadRuntimeConfig('ai-worker', process.env);
  const telemetry = await startAiTelemetry({
    ...(config.otelCollectorUrl
      ? { collectorUrl: config.otelCollectorUrl }
      : {}),
    serviceName: 'lexon-ai-worker',
    metricExportIntervalMs: config.telemetry.metricExportIntervalMs,
  });
  const sentry = startSentryReporting({
    ...(config.telemetry.sentryDsn ? { dsn: config.telemetry.sentryDsn } : {}),
    ...(config.telemetry.sentryRelayUrl
      ? { relayUrl: config.telemetry.sentryRelayUrl }
      : {}),
    runtime: 'ai-worker',
  });
  try {
    registerAiSdkTelemetry();
    const app = await createRuntimeContext('ai-worker', config);
    installShutdown(app, async () => {
      sentry.close();
      await telemetry.close();
    });
  } catch (error) {
    await telemetry.close();
    throw error;
  }
});
