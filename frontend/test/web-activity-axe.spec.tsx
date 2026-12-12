import axe from 'axe-core';
import { expect, it } from 'vitest';
import type {
  WebReadActivityData,
  WebSearchActivityData,
} from '@lexon/contracts';
import { WebSearchActivityRow } from '../src/components/chat/web-search-activity';
import { WebReadActivityRow } from '../src/components/chat/web-read-activity';
import { render, settle } from './render';
// F11 T8: the web activity pills are conversation surface — they must pass
// the same wcag22aa axe gate the citation surface does, in both themes and
// across the running/done/expanded/error states the r25 prototype pinned.
const axeOptions = {
  runOnly: {
    type: 'tag' as const,
    values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
  },
};
function searchData(
  overrides: Partial<WebSearchActivityData> = {},
): WebSearchActivityData {
  return {
    operationId: '55555555-5555-4555-8555-555555555555',
    v: 1,
    query: 'uu pdp pasal 26 sanksi',
    state: 'done',
    results: [
      {
        url: 'https://peraturan.go.id/fixture-uu-27-2022',
        title: 'UU No. 27 Tahun 2022 — Perlindungan Data Pribadi',
      },
      {
        url: 'https://peraturan.bpk.go.id/fixture-uu-27-2022',
        title: 'UU 27/2022 — text as promulgated',
      },
    ],
    errorKind: null,
    ...overrides,
  };
}
function readData(
  overrides: Partial<WebReadActivityData> = {},
): WebReadActivityData {
  return {
    operationId: '66666666-6666-4666-8666-666666666666',
    v: 1,
    url: 'https://peraturan.go.id/fixture-uu-27-2022',
    finalUrl: 'https://peraturan.go.id/fixture-uu-27-2022/idhh-pdp.html',
    title: 'UU No. 27 Tahun 2022 — Perlindungan Data Pribadi',
    state: 'done',
    errorKind: null,
    ...overrides,
  };
}
it('passes axe across web search pill states in both themes', async () => {
  for (const dark of [false, true]) {
    document.documentElement.classList.toggle('dark', dark);
    for (const data of [
      searchData({ state: 'started', results: [] }),
      searchData(),
      searchData({ state: 'error', results: [], errorKind: 'provider_down' }),
    ]) {
      const view = await render(
        <WebSearchActivityRow
          activity={data}
          defaultOpen={data.state === 'done'}
        />,
      );
      await settle();
      const results = await axe.run(document.body, axeOptions);
      expect(results.violations, JSON.stringify(results.violations)).toEqual(
        [],
      );
      await view.unmount();
    }
  }
  document.documentElement.classList.remove('dark');
});
it('passes axe across web read pill states in both themes', async () => {
  for (const dark of [false, true]) {
    document.documentElement.classList.toggle('dark', dark);
    for (const data of [
      readData({ state: 'started', finalUrl: null }),
      readData(),
      readData({ state: 'error', finalUrl: null, errorKind: 'blocked' }),
    ]) {
      const view = await render(
        <WebReadActivityRow
          activity={data}
          defaultOpen={data.state === 'done'}
        />,
      );
      await settle();
      const results = await axe.run(document.body, axeOptions);
      expect(results.violations, JSON.stringify(results.violations)).toEqual(
        [],
      );
      await view.unmount();
    }
  }
  document.documentElement.classList.remove('dark');
});
