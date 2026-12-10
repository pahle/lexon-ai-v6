import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectFromImageName, planImageSweep } from '../e2e-image-prune.mjs';

test('project extraction matches strict e2e project prefixes only', () => {
  assert.equal(
    projectFromImageName('lexon-e2e-abc123def456-backend'),
    'lexon-e2e-abc123def456',
  );
  assert.equal(
    projectFromImageName('lexon-e2e-abc123def456-2-backend'),
    'lexon-e2e-abc123def456-2',
  );
  assert.equal(
    projectFromImageName('lexon-e2e-abc123def456-2-frontend'),
    'lexon-e2e-abc123def456-2',
  );
  // Shared base images and anything outside the namespace never parse.
  assert.equal(projectFromImageName('postgres'), null);
  assert.equal(projectFromImageName('postgres:17-alpine'), null);
  assert.equal(projectFromImageName('lexon-dev-backend'), null);
  assert.equal(projectFromImageName('infra_backend'), null);
  assert.equal(projectFromImageName('lexon-e2e-UPPERCASE-backend'), null);
  assert.equal(projectFromImageName('lexon-e2e-backend'), null);
  assert.equal(projectFromImageName('random-lexon-e2e-abc123-backend'), null);
});

test('sweep removes dead-project images, keeps live-project and shared images', () => {
  const images = [
    { repository: 'lexon-e2e-aaaa11111111-backend', id: 'img1' },
    { repository: 'lexon-e2e-aaaa11111111-frontend', id: 'img2' },
    { repository: 'lexon-e2e-bbbb22222222-1-backend', id: 'img3' },
    { repository: 'lexon-e2e-cccc33333333-backend', id: 'img4' },
    { repository: 'postgres', id: 'img5' },
    { repository: '<none>', id: 'img6' },
  ];
  // aaaa is dead (no containers), bbbb shard 1 is live, cccc is the current run.
  const liveProjects = new Set(['lexon-e2e-bbbb22222222-1']);
  const currentProject = 'lexon-e2e-cccc33333333';
  const plan = planImageSweep({ images, liveProjects, currentProject });
  assert.deepEqual(plan.remove.map((image) => image.id).sort(), [
    'img1',
    'img2',
  ]);
  assert.deepEqual(plan.keep.map((image) => image.id).sort(), ['img3', 'img4']);
  // Shared and unnamed images are never even classified for removal.
  assert.ok(!plan.remove.some((image) => image.id === 'img5'));
  assert.ok(!plan.remove.some((image) => image.id === 'img6'));
  assert.equal(plan.removedProjects.length, 1);
  assert.equal(plan.removedProjects[0], 'lexon-e2e-aaaa11111111');
});

test('sweep never removes images of the current project even when it has no containers yet', () => {
  const images = [{ repository: 'lexon-e2e-cccc33333333-backend', id: 'img1' }];
  const plan = planImageSweep({
    images,
    liveProjects: new Set(),
    currentProject: 'lexon-e2e-cccc33333333',
  });
  assert.deepEqual(plan.remove, []);
});

test('sweep keeps live projects including stopped-container edge states', () => {
  const images = [{ repository: 'lexon-e2e-bbbb22222222-backend', id: 'img1' }];
  const plan = planImageSweep({
    images,
    liveProjects: new Set(['lexon-e2e-bbbb22222222']),
    currentProject: 'lexon-e2e-cccc33333333',
  });
  assert.deepEqual(plan.remove, []);
  assert.deepEqual(
    plan.keep.map((image) => image.id),
    ['img1'],
  );
});
