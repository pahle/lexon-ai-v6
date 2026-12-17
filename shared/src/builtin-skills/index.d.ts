import { z } from 'zod';
/** F21 spec S3/S9: built-in skills are frozen catalog constants in shared
 * code — never database rows — exactly as F10 built-in workflows. Content is
 * original clean-room writing for Indonesian legal practice, in English per
 * the MVP language scope. */
export declare const BuiltinSkillReferenceSchema: z.ZodObject<{
    path: z.ZodString;
    content: z.ZodString;
}, z.core.$strict>;
export declare const BuiltinSkillSchema: z.ZodObject<{
    slug: z.ZodString;
    description: z.ZodString;
    license: z.ZodOptional<z.ZodString>;
    compatibility: z.ZodOptional<z.ZodString>;
    metadata: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    body: z.ZodString;
    references: z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        content: z.ZodString;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type BuiltinSkill = z.infer<typeof BuiltinSkillSchema>;
export declare const BUILTIN_SKILLS: readonly BuiltinSkill[];
