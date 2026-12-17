import { expect, test } from 'vitest';
import { parseSkillMd, serializeSkillMd, validateReferencePath, SkillFrontmatterSchema, BUILTIN_SKILLS, SKILL_REFERENCE_PATH_PATTERN, } from '../src/index.js';
test('frontmatter schema enforces the Agent Skills name shape', () => {
    const base = {
        name: 'valid-name-1',
        description: 'Does things. Use when needed.',
    };
    expect(SkillFrontmatterSchema.safeParse(base).success).toBe(true);
    for (const bad of [
        '',
        'A-uppercase',
        '-leading',
        'trailing-',
        'double--hyphen',
        'under_score',
        'space name',
        'x'.repeat(65),
    ])
        expect(SkillFrontmatterSchema.safeParse({ ...base, name: bad }).success, `name ${JSON.stringify(bad)} must fail`).toBe(false);
});
test('frontmatter schema enforces description and optional field shapes', () => {
    const base = { name: 'valid-name', description: 'x' };
    expect(SkillFrontmatterSchema.safeParse(base).success).toBe(true);
    expect(SkillFrontmatterSchema.safeParse({ ...base, description: '' }).success).toBe(false);
    expect(SkillFrontmatterSchema.safeParse({ ...base, description: 'x'.repeat(1025) })
        .success).toBe(false);
    expect(SkillFrontmatterSchema.safeParse({
        ...base,
        compatibility: 'x'.repeat(501),
    }).success).toBe(false);
    expect(SkillFrontmatterSchema.safeParse({
        ...base,
        metadata: { author: 'x', version: '1.0' },
    }).success).toBe(true);
    expect(SkillFrontmatterSchema.safeParse({
        ...base,
        metadata: { count: 5 },
    }).success).toBe(false);
});
test('parseSkillMd parses a complete document and round-trips', () => {
    const source = [
        '---',
        'name: indonesian-statutory-citation',
        'description: "Citation hierarchy. Use when citing Indonesian law."',
        'license: Proprietary',
        'compatibility: Lexon chat',
        'metadata:',
        '  author: lexon',
        '  version: "1.0"',
        '---',
        '',
        '# Instructions',
        '',
        'Apply the hierarchy.',
    ].join('\n');
    const result = parseSkillMd(source);
    expect(result.ok).toBe(true);
    if (!result.ok)
        return;
    expect(result.skill.frontmatter.name).toBe('indonesian-statutory-citation');
    expect(result.skill.frontmatter.description).toBe('Citation hierarchy. Use when citing Indonesian law.');
    expect(result.skill.frontmatter.license).toBe('Proprietary');
    expect(result.skill.frontmatter.compatibility).toBe('Lexon chat');
    expect(result.skill.frontmatter.metadata).toEqual({
        author: 'lexon',
        version: '1.0',
    });
    expect(result.skill.body).toContain('# Instructions');
    expect(result.skill.discardedAllowedTools).toBe(false);
});
test('parseSkillMd discards allowed-tools and never carries it into output', () => {
    const source = [
        '---',
        'name: some-skill',
        'description: x',
        'allowed-tools: Bash(git:*) Read',
        '---',
        'body',
    ].join('\n');
    const result = parseSkillMd(source);
    expect(result.ok).toBe(true);
    if (!result.ok)
        return;
    expect(result.skill.discardedAllowedTools).toBe(true);
    expect(JSON.stringify(result.skill.frontmatter)).not.toContain('allowed-tools');
    expect(JSON.stringify(result.skill.frontmatter)).not.toContain('Bash');
});
test('parseSkillMd rejects malformed documents with typed errors', () => {
    for (const [label, source] of [
        ['missing frontmatter block', '# Just markdown\nno frontmatter'],
        ['unclosed frontmatter', '---\nname: x\ndescription: y\n'],
        ['missing name', '---\ndescription: y\n---\nbody'],
        ['missing description', '---\nname: x\n---\nbody'],
        ['bad name', '---\nname: BAD\ndescription: y\n---\nbody'],
        ['unknown key', '---\nname: x\ndescription: y\nbogus: z\n---\nbody'],
        ['multiline value', '---\nname: x\ndescription: y\n  continued\n---\nbody'],
    ]) {
        const result = parseSkillMd(source);
        expect(result.ok, label).toBe(false);
        if (!result.ok)
            expect(result.errors.length).toBeGreaterThan(0);
    }
});
test('serializeSkillMd round-trips through parseSkillMd exactly', () => {
    const fields = {
        name: 'round-trip',
        description: 'Has: colon, "quotes", and # hash.',
        license: 'MIT',
        metadata: { author: 'a b', version: '2.0' },
        body: '# Body\n\nSome instructions.\n',
    };
    const serialized = serializeSkillMd(fields);
    const parsed = parseSkillMd(serialized);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok)
        return;
    expect(parsed.skill.frontmatter).toEqual({
        name: fields.name,
        description: fields.description,
        license: fields.license,
        metadata: fields.metadata,
    });
    expect(parsed.skill.body.trim()).toBe(fields.body.trim());
});
test('validateReferencePath accepts single-level text paths only', () => {
    for (const good of [
        'references/reference.md',
        'references/one-two-three.txt',
        'references/a.md',
    ])
        expect(validateReferencePath(good), good).toBe(true);
    for (const bad of [
        'references/../escape.md',
        'references/subdir/nested.md',
        'references/UPPER.md',
        'references/no-extension',
        'references/file.exe',
        'references/file.md.bak',
        '/absolute/references/x.md',
        'references/double--hyphen.md',
        'references/-leading.md',
        'references/trailing-.md',
        'references/x.MD',
        '',
        'references/',
    ])
        expect(validateReferencePath(bad), bad).toBe(false);
    expect(SKILL_REFERENCE_PATH_PATTERN.test('references/ok-name.md')).toBe(true);
});
test('built-in catalog ships exactly the 5 curated Indonesian legal skills', () => {
    expect(BUILTIN_SKILLS).toHaveLength(5);
    expect(BUILTIN_SKILLS.map((s) => s.slug)).toEqual([
        'indonesian-statutory-citation',
        'uu-pdp-compliance',
        'indonesian-contract-red-flags',
        'indonesian-employment-compliance',
        'indonesian-corporate-rups',
    ]);
});
test('every built-in skill passes its own format validation', () => {
    for (const skill of BUILTIN_SKILLS) {
        const result = parseSkillMd(serializeSkillMd({
            name: skill.slug,
            description: skill.description,
            ...(skill.license ? { license: skill.license } : {}),
            ...(skill.metadata ? { metadata: skill.metadata } : {}),
            body: skill.body,
        }));
        expect(result.ok, `${skill.slug} must round-trip`).toBe(true);
        expect(skill.body.length, `${skill.slug} body cap`).toBeLessThanOrEqual(24_000);
        expect(skill.body.trim().length, `${skill.slug} body non-empty`).toBeGreaterThan(100);
        expect(skill.references.length, `${skill.slug} needs references`).toBeGreaterThanOrEqual(1);
        expect(skill.references.length).toBeLessThanOrEqual(12);
        let total = 0;
        const paths = new Set();
        for (const ref of skill.references) {
            expect(validateReferencePath(ref.path), `${skill.slug}:${ref.path}`).toBe(true);
            expect(paths.has(ref.path), `${skill.slug} duplicate path`).toBe(false);
            paths.add(ref.path);
            expect(ref.content.length).toBeLessThanOrEqual(24_000);
            expect(ref.content.trim().length).toBeGreaterThan(50);
            total += ref.content.length;
        }
        expect(total, `${skill.slug} total reference cap`).toBeLessThanOrEqual(120_000);
    }
});
test('built-in skills carry realistic Indonesian legal content markers', () => {
    const citation = BUILTIN_SKILLS.find((s) => s.slug === 'indonesian-statutory-citation');
    expect(citation?.body).toMatch(/UUD 1945/);
    const pdp = BUILTIN_SKILLS.find((s) => s.slug === 'uu-pdp-compliance');
    expect(pdp?.body).toMatch(/UU No\.? ?27 Tahun 2022|UU PDP/i);
    const employment = BUILTIN_SKILLS.find((s) => s.slug === 'indonesian-employment-compliance');
    expect(employment?.references.some((r) => r.path.includes('severance'))).toBe(true);
    const rups = BUILTIN_SKILLS.find((s) => s.slug === 'indonesian-corporate-rups');
    expect(rups?.references.some((r) => r.path.includes('quorum'))).toBe(true);
});
//# sourceMappingURL=skills.spec.js.map