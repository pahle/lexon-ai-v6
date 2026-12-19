import { describe, expect, it, vi } from 'vitest';
import { createSkillsClient } from '../src/lib/skills-api';

const skillId = '44444444-4444-4444-8444-444444444444';
const customKey = `custom:${skillId}`;
const builtinKey = 'builtin:uu-pdp-compliance';
const userId = '55555555-5555-4555-8555-555555555555';
const projectId = '66666666-6666-4666-8666-666666666666';
const now = '2026-12-14T10:00:00.000Z';

const summary = {
  key: customKey,
  id: skillId,
  slug: 'lease-termination-firm',
  name: 'lease-termination-firm',
  description: 'Commercial lease termination analysis.',
  scope: 'organization',
  enabled: true,
  enabledInOrg: true,
  referenceCount: 2,
  role: 'owner',
  canEdit: true,
  canDelete: true,
  canManageShares: true,
  updatedAt: now,
};
const detail = {
  key: customKey,
  id: skillId,
  name: summary.name,
  description: summary.description,
  scope: summary.scope,
  enabled: true,
  enabledInOrg: true,
  role: summary.role,
  canEdit: summary.canEdit,
  canDelete: summary.canDelete,
  canManageShares: summary.canManageShares,
  updatedAt: now,
  visibility: 'organization',
  license: null,
  compatibility: null,
  metadata: null,
  body: '# Lease termination\n\nEstablish breach first.',
  references: [
    { path: 'references/civil-code.md', content: '# Civil Code', sortOrder: 0 },
  ],
  shares: [{ userId, role: 'viewer' }],
  createdAt: now,
};
const fetchReturning = (body: unknown, init?: ResponseInit) =>
  vi.fn<(url: unknown, init?: RequestInit) => Promise<Response>>(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), { status: 200, ...init }),
    ),
  );

describe('skills API client', () => {
  it('rejects non-same-origin base URLs', () => {
    expect(() =>
      createSkillsClient({ baseUrl: 'https://evil.example/api' }),
    ).toThrow('same-origin');
    expect(() => createSkillsClient({ baseUrl: '//evil.example/api' })).toThrow(
      'same-origin',
    );
  });

  it('lists skills with scope and query params', async () => {
    const fetchMock = fetchReturning({ skills: [summary] });
    const client = createSkillsClient({ baseUrl: '/api', fetch: fetchMock });
    const page = await client.list({ scope: 'organization', q: 'lease' });
    expect(page.skills[0]?.name).toBe('lease-termination-firm');
    const url = new URL(
      fetchMock.mock.calls[0]![0] as string,
      'https://lexon.local',
    );
    expect(url.pathname).toBe('/api/skills');
    expect(url.searchParams.get('scope')).toBe('organization');
    expect(url.searchParams.get('q')).toBe('lease');
  });

  it('encodes union keys when reading, updating, duplicating, and deleting', async () => {
    const fetchMock = fetchReturning(detail);
    const client = createSkillsClient({ baseUrl: '/api', fetch: fetchMock });
    await client.read(builtinKey);
    await client.update(customKey, { body: '# Updated' });
    await client.duplicate(customKey, { scope: 'personal' });
    await client.remove(customKey);
    const urls = fetchMock.mock.calls.map((call) => call[0] as string);
    expect(urls[0]).toBe('/api/skills/builtin%3Auu-pdp-compliance');
    expect(urls[1]).toBe(`/api/skills/custom%3A${skillId}`);
    expect(urls[2]).toBe(`/api/skills/custom%3A${skillId}/duplicate`);
    expect(urls[3]).toBe(`/api/skills/custom%3A${skillId}`);
    expect(
      fetchMock.mock.calls.map((call) => (call[1] as RequestInit).method),
    ).toEqual(['GET', 'PATCH', 'POST', 'DELETE']);
  });

  it('creates skills and writes references with bounded payloads', async () => {
    const fetchMock = fetchReturning(detail);
    const client = createSkillsClient({ baseUrl: '/api', fetch: fetchMock });
    await client.create({
      scope: 'personal',
      name: 'my-skill',
      description: 'Mine',
      body: '# Body',
    });
    await client.putReference(customKey, {
      path: 'references/notes.md',
      content: 'Notes',
    });
    await client.deleteReference(customKey, 'references/notes.md');
    expect(
      JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body))
        .name,
    ).toBe('my-skill');
    expect((fetchMock.mock.calls[1]?.[1] as RequestInit).method).toBe('PUT');
    expect(
      (fetchMock.mock.calls[2]?.[0] as string).includes(
        'path=references%2Fnotes.md',
      ),
    ).toBe(true);
  });

  it('sets personal and organization enablement', async () => {
    const bodies = [{ skillKey: customKey, enabled: false }, detail];
    const fetchMock = vi.fn<
      (url: unknown, init?: RequestInit) => Promise<Response>
    >(() =>
      Promise.resolve(
        new Response(JSON.stringify(bodies.shift()), { status: 200 }),
      ),
    );
    const client = createSkillsClient({ baseUrl: '/api', fetch: fetchMock });
    await client.setPreference(customKey, false);
    await client.setOrgEnabled(customKey, false);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `/api/skills/me/preferences/custom%3A${skillId}`,
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      `/api/skills/custom%3A${skillId}/org-enabled`,
    );
  });

  it('reads, writes, and deletes shares', async () => {
    const bodies = [
      {
        shares: [
          {
            userId,
            email: 'viewer@example.test',
            displayName: 'Viewer',
            role: 'viewer',
          },
        ],
      },
      detail,
      detail,
    ];
    const fetchMock = vi.fn<
      (url: unknown, init?: RequestInit) => Promise<Response>
    >(() =>
      Promise.resolve(
        new Response(JSON.stringify(bodies.shift() ?? detail), { status: 200 }),
      ),
    );
    const client = createSkillsClient({ baseUrl: '/api', fetch: fetchMock });
    await client.listShares(customKey);
    await client.putShare(customKey, { userId, role: 'editor' });
    await client.deleteShare(customKey, userId);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `/api/skills/custom%3A${skillId}/shares`,
    );
    expect((fetchMock.mock.calls[1]?.[1] as RequestInit).method).toBe('PUT');
    expect((fetchMock.mock.calls[2]?.[1] as RequestInit).method).toBe('DELETE');
  });

  it('lists, pins, and unpins matter skills', async () => {
    const bodies = [
      { pins: [{ skillKey: builtinKey, pinnedByUserId: userId }] },
      { projectId, skillKey: builtinKey, pinned: true },
      { projectId, skillKey: builtinKey, pinned: false },
    ];
    const fetchMock = vi.fn<
      (url: unknown, init?: RequestInit) => Promise<Response>
    >(() =>
      Promise.resolve(
        new Response(JSON.stringify(bodies.shift()), { status: 200 }),
      ),
    );
    const client = createSkillsClient({ baseUrl: '/api', fetch: fetchMock });
    const pins = await client.listPins(projectId);
    expect(pins.pins[0]?.skillKey).toBe(builtinKey);
    await client.pin(projectId, builtinKey);
    await client.unpin(projectId, builtinKey);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      `/api/projects/${projectId}/pinned-skills/builtin%3Auu-pdp-compliance`,
    );
    expect((fetchMock.mock.calls[2]?.[1] as RequestInit).method).toBe('DELETE');
  });

  it('rejects malformed responses', async () => {
    const client = createSkillsClient({
      baseUrl: '/api',
      fetch: fetchReturning({ skills: [{ broken: true }] }),
    });
    await expect(client.list({})).rejects.toThrow();
  });
});
