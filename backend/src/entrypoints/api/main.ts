import { loadRuntimeConfig } from '../../config/runtime-config.js';
import { createApi } from '../../bootstrap/api.js';
import { runEntrypoint, installShutdown } from '../../bootstrap/shutdown.js';
import {
  startRuntimeTelemetry,
  startSentryReporting,
} from '../../infrastructure/telemetry/index.js';
await runEntrypoint(import.meta.url, 'api', async () => {
  const config = loadRuntimeConfig('api', process.env);
  const telemetry = await startRuntimeTelemetry({
    ...(config.otelCollectorUrl
      ? { collectorUrl: config.otelCollectorUrl }
      : {}),
    serviceName: 'lexon-api',
    metricExportIntervalMs: config.telemetry.metricExportIntervalMs,
  });
  const sentry = startSentryReporting({
    ...(config.telemetry.sentryDsn ? { dsn: config.telemetry.sentryDsn } : {}),
    ...(config.telemetry.sentryRelayUrl
      ? { relayUrl: config.telemetry.sentryRelayUrl }
      : {}),
    runtime: 'api',
  });
  try {
    const app = await createApi(config);
    try {
      await app.listen(config.port, '0.0.0.0');
    } catch {
      await app.close();
      throw new Error('API listen failed');
    }
    installShutdown(app, async () => {
      sentry.close();
      await telemetry.close();
    });
  } catch (error) {
    await telemetry.close();
    throw error;
  }
});
