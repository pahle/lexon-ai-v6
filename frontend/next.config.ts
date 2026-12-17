import type { NextConfig } from 'next';
const config: NextConfig = {
  output: 'standalone',
  // F19 spec §4.2: the handoff dialog must never carry an incompatible
  // Cross-Origin-Opener-Policy — same-origin COOP severs the opener
  // relationship that Office dialog messaging depends on. Explicitly pin the
  // permissive value on this route as a regression guard even though no
  // global COOP exists today.
  headers: async () => [
    {
      source: '/word-add-in/handoff',
      headers: [
        { key: 'Cross-Origin-Opener-Policy', value: 'unsafe-none' },
      ],
    },
  ],
  ...(process.env.LEXON_VISUAL_DEV === '1'
    ? { devIndicators: false, allowedDevOrigins: ['127.0.0.1'] }
    : {}),
};
export default config;
