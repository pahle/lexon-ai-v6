import { z } from 'zod';

/** F21 spec S3: SKILL.md format per the Agent Skills specification
 * (https://agentskills.io/specification, read 2026-12-14). The frontmatter
 * parser is a deliberately constrained subset of YAML — flat string keys plus
 * a one-level string-map `metadata` — so no YAML runtime dependency is
 * required (owner-approved at STOP (a)). `allowed-tools` is parsed and
 * DISCARDED: server capability policy governs tool availability, a skill can
 * never grant itself tools. */

export const SKILL_NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const SKILL_REFERENCE_PATH_PATTERN =
  /^references\/[a-z0-9]+(-[a-z0-9]+)*\.(md|txt)$/;
export const SKILL_KEY_PATTERN =
  /^(builtin:[a-z0-9]+(-[a-z0-9]+)*|custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export const SkillFrontmatterSchema = z.strictObject({
  name: z.string().min(1).max(64).regex(SKILL_NAME_PATTERN),
  description: z.string().min(1).max(1024),
  license: z.string().min(1).max(200).optional(),
  compatibility: z.string().min(1).max(500).optional(),
  metadata: z.record(z.string(), z.string()).optional(),
});
export type SkillFrontmatter = z.infer<typeof SkillFrontmatterSchema>;

export interface ParsedSkillMd {
  readonly frontmatter: SkillFrontmatter;
  readonly body: string;
  /** True when the source carried `allowed-tools` — always discarded, never honored. */
  readonly discardedAllowedTools: boolean;
}

export type SkillMdParseResult =
  | { readonly ok: true; readonly skill: ParsedSkillMd }
  | { readonly ok: false; readonly errors: readonly string[] };

const KNOWN_KEYS = new Set([
  'name',
  'description',
  'license',
  'compatibility',
  'metadata',
  'allowed-tools',
]);

function unquoteScalar(raw: string): string | null {
  const value = raw.trim();
  if (value.startsWith('"')) {
    if (!value.endsWith('"') || value.length < 2) return null;
    const inner = value.slice(1, -1);
    // Double-quoted subset: \\ and \" are the only escapes we emit and accept.
    let out = '';
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (ch === '\\') {
        const next = inner[i + 1];
        if (next !== '\\' && next !== '"') return null;
        out += next;
        i++;
        continue;
      }
      out += ch;
    }
    return out;
  }
  if (value.startsWith("'")) {
    if (!value.endsWith("'") || value.length < 2) return null;
    return value.slice(1, -1).replace(/''/g, "'");
  }
  // Bare scalar: reject characters that would make the subset ambiguous.
  if (/[:#{}[\],&*?|<>=%@`]/.test(value)) return null;
  return value;
}

export function parseSkillMd(text: string): SkillMdParseResult {
  const errors: string[] = [];
  if (!text.startsWith('---\n') && !text.startsWith('---\r\n'))
    return { ok: false, errors: ['missing opening frontmatter fence'] };
  const lines = text.split('\n');
  let closeIndex = -1;
  for (let i = 1; i < lines.length; i++) {
    if ((lines[i] ?? '') === '---' || (lines[i] ?? '') === '---\r') {
      closeIndex = i;
      break;
    }
    // Only scan a bounded frontmatter region.
    if (i > 200) break;
  }
  if (closeIndex === -1)
    return { ok: false, errors: ['missing closing frontmatter fence'] };

  const raw: Record<string, string> = {};
  const metadata: Record<string, string> = {};
  let inMetadata = false;
  let discardedAllowedTools = false;
  for (let i = 1; i < closeIndex; i++) {
    const line = (lines[i] ?? '').replace(/\r$/, '');
    if (!line.trim()) continue;
    if (/^\s/.test(line)) {
      if (!inMetadata) {
        errors.push(`line ${i + 1}: indented content outside metadata block`);
        continue;
      }
      const child = line.match(/^ {2}([A-Za-z0-9_.-]+):\s*(.+)$/);
      const childKey = child?.[1];
      const childRaw = child?.[2];
      if (!child || childKey === undefined || childRaw === undefined) {
        errors.push(`line ${i + 1}: malformed metadata entry`);
        continue;
      }
      const childValue = unquoteScalar(childRaw);
      if (childValue === null) {
        errors.push(`line ${i + 1}: unsupported metadata scalar form`);
        continue;
      }
      metadata[childKey] = childValue;
      continue;
    }
    inMetadata = false;
    const match = line.match(/^([a-z][a-z0-9-]*):\s*(.*)$/);
    const key = match?.[1];
    const rawValue = match?.[2];
    if (!match || key === undefined || rawValue === undefined) {
      errors.push(`line ${i + 1}: malformed frontmatter line`);
      continue;
    }
    if (!KNOWN_KEYS.has(key)) {
      errors.push(`line ${i + 1}: unknown frontmatter key "${key}"`);
      continue;
    }
    if (key === 'metadata') {
      if (rawValue.trim()) {
        errors.push(`line ${i + 1}: metadata must be a nested block`);
        continue;
      }
      inMetadata = true;
      continue;
    }
    // allowed-tools is discarded unread: the raw scalar form is irrelevant
    // because server capability policy governs and the value is never used.
    if (key === 'allowed-tools') {
      discardedAllowedTools = true;
      continue;
    }
    const value = unquoteScalar(rawValue);
    if (value === null || value.trim() === '') {
      errors.push(`line ${i + 1}: unsupported or empty scalar for "${key}"`);
      continue;
    }
    raw[key] = value;
  }

  const candidate: Record<string, unknown> = { ...raw };
  if (Object.keys(metadata).length > 0) candidate.metadata = metadata;
  const parsed = SkillFrontmatterSchema.safeParse(candidate);
  if (!parsed.success) {
    for (const issue of parsed.error.issues)
      errors.push(`${issue.path.join('.') || 'frontmatter'}: ${issue.message}`);
    return { ok: false, errors };
  }
  if (errors.length > 0) return { ok: false, errors };

  const body = lines
    .slice(closeIndex + 1)
    .join('\n')
    .replace(/^\n+/, '');
  return {
    ok: true,
    skill: { frontmatter: parsed.data, body, discardedAllowedTools },
  };
}

function quoteScalar(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function serializeSkillMd(
  fields: SkillFrontmatter & { readonly body: string },
): string {
  const lines: string[] = ['---'];
  lines.push(`name: ${quoteScalar(fields.name)}`);
  lines.push(`description: ${quoteScalar(fields.description)}`);
  if (fields.license !== undefined)
    lines.push(`license: ${quoteScalar(fields.license)}`);
  if (fields.compatibility !== undefined)
    lines.push(`compatibility: ${quoteScalar(fields.compatibility)}`);
  if (fields.metadata && Object.keys(fields.metadata).length > 0) {
    lines.push('metadata:');
    for (const [key, value] of Object.entries(fields.metadata))
      lines.push(`  ${key}: ${quoteScalar(value)}`);
  }
  lines.push('---', '', fields.body.replace(/\r/g, ''));
  return lines.join('\n');
}

export function validateReferencePath(path: string): boolean {
  return SKILL_REFERENCE_PATH_PATTERN.test(path);
}

export const SkillShareRoleSchema = z.enum(['owner', 'editor', 'viewer']);
export const SkillShareSummarySchema = z.strictObject({
  userId: z.uuid(),
  email: z.string(),
  displayName: z.string().nullable(),
  role: SkillShareRoleSchema,
});
export type SkillShareSummary = z.infer<typeof SkillShareSummarySchema>;
/** F share contract v1: GET /skills/:key/shares. */
export const SkillSharesResponseSchema = z.strictObject({
  shares: z.array(SkillShareSummarySchema),
});
export type SkillSharesResponse = z.infer<typeof SkillSharesResponseSchema>;
