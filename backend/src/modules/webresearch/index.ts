// Public surface of the webresearch module — cross-module consumers import
// from here only (the domain-public boundary rule).

export { createWebResearchTools } from './web-tools.js';
export { configureWebresearch, webresearchDeps } from './module-wiring.js';
export { TavilySearchProvider } from './tavily-provider.js';
export type { PageReaderDeps } from './page-reader.service.js';
export { createWebresearchAvailability } from './feature-availability.js';
export { FeatureSettingsRepository } from './feature-settings.repository.js';
export { FeatureSettingsService } from './feature-settings.service.js';
export { FeatureSettingsController } from './feature-settings.controller.js';
export type {
  SearchProvider,
  SearchProviderOutcome,
} from './search-provider.js';
