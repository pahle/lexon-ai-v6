import { loadRuntimeConfig } from '../../config/runtime-config.js';
import { createRuntimeContext } from '../../bootstrap/context.js';
import { runEntrypoint, installShutdown } from '../../bootstrap/shutdown.js';
import {
  startRuntimeTelemetry,
  startSentryReporting,
} from '../../infrastructure/telemetry/index.js';
await runEntrypoint(import.meta.url, 'document-worker', async () => {
  const config = loadRuntimeConfig('document-worker', process.env);
  const telemetry = await startRuntimeTelemetry({
    ...(config.otelCollectorUrl
      ? { collectorUrl: config.otelCollectorUrl }
      : {}),
    serviceName: 'lexon-document-worker',
    metricExportIntervalMs: config.telemetry.metricExportIntervalMs,
  });
  const sentry = startSentryReporting({
    ...(config.telemetry.sentryDsn ? { dsn: config.telemetry.sentryDsn } : {}),
    ...(config.telemetry.sentryRelayUrl
      ? { relayUrl: config.telemetry.sentryRelayUrl }
      : {}),
    runtime: 'document-worker',
  });
  try {
    const app = await createRuntimeContext('document-worker', config);
    installShutdown(app, async () => {
      sentry.close();
      await telemetry.close();
    });
  } catch (error) {
    await telemetry.close();
    throw error;
  }
});
