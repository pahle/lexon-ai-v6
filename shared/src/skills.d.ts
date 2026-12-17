import { z } from 'zod';
/** F21 spec S3: SKILL.md format per the Agent Skills specification
 * (https://agentskills.io/specification, read 2026-12-14). The frontmatter
 * parser is a deliberately constrained subset of YAML — flat string keys plus
 * a one-level string-map `metadata` — so no YAML runtime dependency is
 * required (owner-approved at STOP (a)). `allowed-tools` is parsed and
 * DISCARDED: server capability policy governs tool availability, a skill can
 * never grant itself tools. */
export declare const SKILL_NAME_PATTERN: RegExp;
export declare const SKILL_REFERENCE_PATH_PATTERN: RegExp;
export declare const SKILL_KEY_PATTERN: RegExp;
export declare const SkillFrontmatterSchema: z.ZodObject<{
    name: z.ZodString;
    description: z.ZodString;
    license: z.ZodOptional<z.ZodString>;
    compatibility: z.ZodOptional<z.ZodString>;
    metadata: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
}, z.core.$strict>;
export type SkillFrontmatter = z.infer<typeof SkillFrontmatterSchema>;
export interface ParsedSkillMd {
    readonly frontmatter: SkillFrontmatter;
    readonly body: string;
    /** True when the source carried `allowed-tools` — always discarded, never honored. */
    readonly discardedAllowedTools: boolean;
}
export type SkillMdParseResult = {
    readonly ok: true;
    readonly skill: ParsedSkillMd;
} | {
    readonly ok: false;
    readonly errors: readonly string[];
};
export declare function parseSkillMd(text: string): SkillMdParseResult;
export declare function serializeSkillMd(fields: SkillFrontmatter & {
    readonly body: string;
}): string;
export declare function validateReferencePath(path: string): boolean;
