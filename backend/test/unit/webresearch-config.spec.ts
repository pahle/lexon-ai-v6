import { describe, expect, it } from 'vitest';
import { readWebresearchConfig } from '../../src/modules/webresearch/webresearch-config.js';

describe('readWebresearchConfig', () => {
  it('blank means unconfigured — the feature is dark, never a boot failure', () => {
    expect(readWebresearchConfig({}).tavilyApiKey).toBeUndefined();
    expect(
      readWebresearchConfig({ TAVILY_API_KEY: '' }).tavilyApiKey,
    ).toBeUndefined();
    expect(
      readWebresearchConfig({ TAVILY_API_KEY: '  ' }).tavilyApiKey,
    ).toBeUndefined();
  });
  it('a configured key passes through', () => {
    expect(
      readWebresearchConfig({ TAVILY_API_KEY: 'tvly-x' }).tavilyApiKey,
    ).toBe('tvly-x');
  });
});
