import { existsSync, realpathSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import ts from 'typescript';

const workspace = {
  '@lexon/backend': 'backend',
  '@lexon/frontend': 'frontend',
  '@lexon/word-add-in': 'word-add-in',
  '@lexon/contracts': 'shared',
  '@lexon/evals': 'evals',
};
const builtinNames = new Set(
  builtinModules.flatMap((name) => [name, `node:${name}`]),
);
export const isNodeBuiltin = (specifier) =>
  builtinNames.has(specifier) || specifier.startsWith('node:');

function actualPath(path) {
  const candidate = [
    path,
    path.replace(/\.js$/, '.ts'),
    `${path}.ts`,
    join(path, 'index.ts'),
  ].find(existsSync);
  return candidate ? realpathSync(candidate) : resolve(path);
}

export function resolveImport({ root, importer, specifier }) {
  const source = actualPath(
    isAbsolute(importer) ? importer : join(root, importer),
  );
  const sourcePackage = relative(root, source).split('/')[0];
  if (specifier.startsWith('.') || isAbsolute(specifier))
    return actualPath(resolve(dirname(source), specifier));
  for (const [name, folder] of Object.entries(workspace)) {
    if (specifier === name || specifier.startsWith(`${name}/`)) {
      const subpath = specifier.slice(name.length).replace(/^\//, '');
      if (folder === 'backend' && subpath === 'evaluation')
        return actualPath(join(root, folder, 'src/evaluation/index.ts'));
      return actualPath(join(root, folder, subpath || 'src/index.ts'));
    }
  }
  const configPath = ts.findConfigFile(
    dirname(source),
    ts.sys.fileExists,
    'tsconfig.json',
  );
  if (configPath) {
    const file = ts.readConfigFile(configPath, ts.sys.readFile);
    if (!file.error) {
      const config = ts.parseJsonConfigFileContent(
        file.config,
        ts.sys,
        dirname(configPath),
      );
      const resolved = ts.resolveModuleName(
        specifier,
        source,
        config.options,
        ts.sys,
      ).resolvedModule;
      if (resolved && !resolved.isExternalLibraryImport)
        return actualPath(resolved.resolvedFileName);
      // Resolve declared aliases even before a future slice creates its files.
      for (const [pattern, values] of Object.entries(
        config.options.paths ?? {},
      )) {
        const [prefix, suffix = ''] = pattern.split('*');
        if (
          specifier.startsWith(prefix) &&
          specifier.endsWith(suffix) &&
          (pattern.includes('*') || specifier === pattern)
        ) {
          const tail = specifier.slice(
            prefix.length,
            suffix ? -suffix.length : undefined,
          );
          return actualPath(
            resolve(
              config.options.baseUrl ?? dirname(configPath),
              values[0].replace('*', tail),
            ),
          );
        }
      }
    }
  }
  const manifest = join(root, sourcePackage, 'package.json');
  if (specifier.startsWith('#') && existsSync(manifest)) {
    const target = JSON.parse(readFileSync(manifest, 'utf8')).imports?.[
      specifier
    ];
    if (typeof target === 'string')
      return actualPath(resolve(dirname(manifest), target));
  }
  return null;
}

const databasePackage = (value) => /^(?:pg|drizzle-orm)(?:\/|$)/.test(value);
const aiPackage = (value) =>
  value === 'ai' ||
  value.startsWith('ai/') ||
  (value.startsWith('@ai-sdk/') && value !== '@ai-sdk/react') ||
  value === '@openrouter/ai-sdk-provider' ||
  value.startsWith('@openrouter/ai-sdk-provider/');
const clientAiNames = new Set([
  'CreateUIMessage',
  'UIMessage',
  'UIMessagePart',
  'ChatTransport',
  'DefaultChatTransport',
  'AbstractChat',
  'ChatStatus',
  'UIMessageChunk',
]);
const clientAiTypeFiles = new Set([
  'frontend/src/components/chat/chat-runtime.tsx',
  'frontend/src/lib/chat-transport.ts',
  'frontend/src/lib/chat-stream.ts',
]);

export function classifyImport({
  importer,
  specifier,
  root,
  names = [],
  typeOnly = false,
  loadKind,
}) {
  const source = relative(root, resolve(importer)).replaceAll('\\', '/');
  const owner = source.split('/')[0];
  const targetPath = resolveImport({ importer, specifier, root });
  const target = targetPath
    ? relative(root, targetPath).replaceAll('\\', '/')
    : null;
  const targetOwner = target?.split('/')[0];
  const deny = (ruleId) => ({ allowed: false, ruleId });
  const inDb = source.startsWith('backend/src/infrastructure/db/');
  const inAi = source.startsWith('backend/src/infrastructure/ai/');
  const authVendor =
    /^(?:better-auth|@better-auth\/[^/]+|@thallesp\/nestjs-better-auth)(?:\/|$)/.test(
      specifier,
    );
  const browserAuth =
    owner === 'frontend' &&
    ['better-auth/react', 'better-auth/client/plugins'].includes(specifier);
  if (authVendor && !inDb && !browserAuth) return deny('auth-owner');
  const dbPublic =
    target === 'backend/src/infrastructure/db/index.ts' ||
    target === 'backend/src/infrastructure/db/index.js';
  const authTarget = target?.replace(/\.js$/, '.ts');
  const testSource = source.startsWith('backend/test/');
  // Load-harness unit tests (F4.2 item 27, F4.4 close-reason counters) read
  // the pure helper modules under backend/test/load/.
  const loadHarnessTest =
    /^scripts\/test\/chat-load-.+\.spec\.mjs$/u.test(source) &&
    /^backend\/test\/load\/[^/]+\.mjs$/u.test(target ?? '');
  const f19SpikeEvidenceRunner =
    source === 'scripts/f19-s1-spike/run.mjs' &&
    [
      'backend/test/spikes/f14-s1/fixture.mjs',
      'backend/test/spikes/f19-s1/ooxml-fragment.mjs',
    ].includes(target ?? '');
  if (
    target?.startsWith('backend/test/') &&
    !testSource &&
    !loadHarnessTest &&
    !f19SpikeEvidenceRunner
  )
    return deny('test-private');
  if (dbPublic && owner === 'backend' && !inDb && !testSource && !typeOnly) {
    if (
      names.includes('*') ||
      ['ImportExpression', 'ExportAllDeclaration'].includes(loadKind)
    )
      return deny('database-named');
    if (
      names.includes('createAuthRuntime') &&
      source !== 'backend/src/modules/identity-access/identity-runtime.ts'
    )
      return deny('auth-runtime-owner');
    if (
      names.includes('createAdminSetupOperator') &&
      source !== 'backend/src/entrypoints/admin-setup/main.ts'
    )
      return deny('auth-runtime-owner');
  }
  if (
    owner === 'backend' &&
    !testSource &&
    !typeOnly &&
    authTarget === 'backend/src/modules/identity-access/identity-runtime.ts' &&
    source !== 'backend/src/bootstrap/api.ts'
  )
    return deny('auth-runtime-owner');
  if (
    owner === 'backend' &&
    !testSource &&
    !typeOnly &&
    authTarget === 'backend/src/bootstrap/api.ts' &&
    source !== 'backend/src/entrypoints/api/main.ts'
  )
    return deny('auth-runtime-owner');
  const e2eChatTreeReader =
    source === 'backend/test/e2e/chat-worker-main.mjs' &&
    specifier === 'pg' &&
    names.length === 1 &&
    names[0] === 'Client';
  // Test-only auth pool metric (LEXON_LOAD_METRICS=1, F4.2 item 27).
  const e2eLoadPoolMetric =
    source === 'backend/test/e2e/chat-load-api-main.mjs' && specifier === 'pg';
  if (
    databasePackage(specifier) &&
    !inDb &&
    !e2eChatTreeReader &&
    !e2eLoadPoolMetric
  )
    return deny('database-owner');
  if (aiPackage(specifier) && !inAi && !testSource) {
    const client =
      owner === 'frontend' &&
      clientAiTypeFiles.has(source) &&
      specifier === 'ai' &&
      typeOnly &&
      names.length > 0 &&
      names.every((name) => clientAiNames.has(name));
    const runtimeAdapterTest =
      source === 'frontend/test/chat-runtime.spec.tsx' &&
      ['ai', '@ai-sdk/react', '@assistant-ui/ai-sdk'].includes(specifier);
    if (!client && !runtimeAdapterTest) return deny('ai-owner');
  }
  if (
    owner === 'shared' &&
    (isNodeBuiltin(specifier) || (targetOwner && targetOwner !== 'shared'))
  )
    return deny('shared-browser');
  if (owner === 'word-add-in') {
    if (targetOwner && !['word-add-in', 'shared'].includes(targetOwner))
      return deny('word-add-in-contracts');
    if (source.startsWith('word-add-in/src/') && isNodeBuiltin(specifier))
      return deny('word-add-in-contracts');
  }
  if (owner === 'frontend') {
    if (targetOwner === 'backend') return deny('frontend-backend');
    if (isNodeBuiltin(specifier) || specifier === 'server-only')
      return deny('frontend-server');
    if (target && !['frontend', 'shared'].includes(targetOwner))
      return deny('frontend-local');
  }
  if (
    owner === 'evals' &&
    targetOwner === 'backend' &&
    specifier !== '@lexon/backend/evaluation'
  )
    return deny('eval-entry');
  if (
    owner === 'evals' &&
    target &&
    !['evals', 'shared', 'backend'].includes(targetOwner)
  )
    return deny('eval-entry');
  if (owner === 'backend' && targetOwner === 'frontend')
    return deny('backend-frontend');
  if (target?.startsWith('backend/src/infrastructure/db/') && !inDb) {
    const publicEntry =
      target === 'backend/src/infrastructure/db/index.ts' ||
      target === 'backend/src/infrastructure/db/index.js';
    const testHelper =
      source.startsWith('backend/test/') &&
      target.startsWith('backend/src/infrastructure/db/testing/');
    const evaluationFixture =
      (source === 'backend/src/evaluation/evaluation-harness.ts' &&
        [
          'backend/src/infrastructure/db/testing/ai-fixture.ts',
          'backend/src/infrastructure/db/testing/ai-fixture.js',
          'backend/src/infrastructure/db/testing/provision.ts',
          'backend/src/infrastructure/db/testing/provision.js',
        ].includes(target)) ||
      (source === 'backend/src/evaluation/retrieval-quality.ts' &&
        [
          'backend/src/infrastructure/db/testing/document-retrieval-quality-store.ts',
          'backend/src/infrastructure/db/testing/document-retrieval-quality-store.js',
        ].includes(target));
    const evaluationCoordinator =
      source === 'backend/src/evaluation/index.ts' &&
      [
        'backend/src/infrastructure/db/testing/test-infrastructure.ts',
        'backend/src/infrastructure/db/testing/test-infrastructure.js',
      ].includes(target);
    if (
      !publicEntry &&
      !testHelper &&
      !evaluationFixture &&
      !evaluationCoordinator
    )
      return deny('database-public');
  }
  if (target?.startsWith('backend/src/infrastructure/ai/') && !inAi) {
    const publicEntry = [
      'backend/src/infrastructure/ai/index.ts',
      'backend/src/infrastructure/ai/index.js',
    ].includes(target);
    const testOnlyUiConsumer =
      source.startsWith('backend/test/') &&
      [
        'backend/src/infrastructure/ai/testing/ui-message-consumer.ts',
        'backend/src/infrastructure/ai/testing/ui-message-consumer.js',
      ].includes(target);
    if (!publicEntry && !testOnlyUiConsumer) return deny('ai-public');
  }
  // Infrastructure adapters never depend on domain modules (dependencies point
  // from domain to infrastructure, LEX-ARC-001 §3.1).
  if (
    source.startsWith('backend/src/infrastructure/') &&
    target?.startsWith('backend/src/modules/')
  )
    return deny('infrastructure-domain');
  const domain = source.match(/^backend\/src\/modules\/([^/]+)\//)?.[1];
  const targetDomain = target?.match(/^backend\/src\/modules\/([^/]+)\/(.*)$/);
  if (
    domain &&
    targetDomain &&
    domain !== targetDomain[1] &&
    !['index.ts', 'index.js'].includes(targetDomain[2])
  )
    return deny('domain-public');
  return { allowed: true, ruleId: null };
}
