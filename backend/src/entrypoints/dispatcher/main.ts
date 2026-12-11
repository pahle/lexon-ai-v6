import { loadRuntimeConfig } from '../../config/runtime-config.js';
import { createRuntimeContext } from '../../bootstrap/context.js';
import { runEntrypoint, installShutdown } from '../../bootstrap/shutdown.js';
import { startRuntimeTelemetry } from '../../infrastructure/telemetry/index.js';
import { wireValkeyMemorySampler } from '../../bootstrap/valkey-sampler.js';
await runEntrypoint(import.meta.url, 'dispatcher', async () => {
  const config = loadRuntimeConfig('dispatcher', process.env);
  const telemetry = await startRuntimeTelemetry({
    ...(config.otelCollectorUrl
      ? { collectorUrl: config.otelCollectorUrl }
      : {}),
    serviceName: 'lexon-dispatcher',
    metricExportIntervalMs: config.telemetry.metricExportIntervalMs,
  });
  let stopSampler: () => void = () => undefined;
  try {
    const app = await createRuntimeContext('dispatcher', config);
    stopSampler = wireValkeyMemorySampler(app, config);
    installShutdown(app, async () => {
      stopSampler();
      await telemetry.close();
    });
  } catch (error) {
    stopSampler();
    await telemetry.close();
    throw error;
  }
});
