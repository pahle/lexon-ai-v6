// F8 task 0 (spec S10): per-run e2e image pruning. `docker compose build`
// tags locally built images `<project>-<service>` where project is
// `lexon-e2e-<hex>[-shard]`; `down` removes containers but never images, so
// repeated runs accumulate gigabytes (the 2026-12 capture incident reclaimed
// 33 GB in one sweep). Two mechanisms: same-run teardown removes the run's
// own images (`down --rmi local`, wired in e2e.mjs), and a start-of-run sweep
// removes images whose owning project is dead — no containers in any state —
// which is exactly the post-teardown state of prior finished runs. Shared
// base images (postgres/valkey/seaweedfs/…) never match the strict project
// namespace and are never touched; a live project's images are never touched
// even mid-sweep, so parallel shards are safe.

const PROJECT_PATTERN = /^lexon-e2e-[a-f0-9]+(?:-[0-9]+)?$/u;

// The project prefix of a compose-built image name, or null when the image is
// not in the e2e namespace. Image names embed the project ambiguously (hex
// contains digits, shard suffixes are digits), so the longest prefix that is
// itself a valid project name wins — every candidate is a valid e2e project,
// so the sweep treats it identically either way.
export function projectFromImageName(repository) {
  if (!repository.startsWith('lexon-e2e-')) return null;
  const parts = repository.split('-');
  // `lexon-e2e-…` split: ['lexon','e2e',…rest]; candidate projects end before
  // the service name, so the longest candidate is the whole name minus one
  // segment, the shortest is the bare `lexon-e2e-<hex>` shape.
  for (let end = parts.length - 1; end >= 3; end -= 1) {
    const candidate = parts.slice(0, end).join('-');
    if (PROJECT_PATTERN.test(candidate)) return candidate;
  }
  return null;
}

// Pure sweep planner: which images to remove, which to keep. `liveProjects`
// is the set of projects that still have containers in any state (the
// docker-compose project label); the current project is always kept even
// before its containers exist, so a sweep can never eat the run performing it.
export function planImageSweep({ images, liveProjects, currentProject }) {
  const remove = [];
  const keep = [];
  const removedProjects = new Set();
  for (const image of images) {
    const project = projectFromImageName(image.repository);
    if (!project) continue;
    if (project === currentProject || liveProjects.has(project)) {
      keep.push(image);
      continue;
    }
    remove.push(image);
    removedProjects.add(project);
  }
  return {
    remove,
    keep,
    removedProjects: [...removedProjects].sort(),
  };
}

// Live-project discovery: projects with at least one container in any state.
// `listContainers` returns raw `docker ps -a` label output lines.
export function liveProjectsFromContainers(containerRows) {
  const projects = new Set();
  for (const row of containerRows) {
    if (PROJECT_PATTERN.test(row)) projects.add(row);
  }
  return projects;
}
