import { z } from 'zod';
/** F10 spec S1: the built-in workflow catalog is a frozen constant in shared
 * code — never database rows — so frontend and backend agree without a query.
 * ids are hardcoded UUIDs generated once and frozen forever; slugs are frozen
 * literals. Content is original clean-room writing for Indonesian legal
 * practice, in English per the MVP language scope. */
export declare const BuiltinWorkflowSchema: z.ZodObject<{
    id: z.ZodUUID;
    slug: z.ZodString;
    title: z.ZodString;
    description: z.ZodString;
    instructions: z.ZodString;
    practiceArea: z.ZodString;
    jurisdictions: z.ZodArray<z.ZodString>;
    language: z.ZodString;
}, z.core.$strict>;
export type BuiltinWorkflow = z.infer<typeof BuiltinWorkflowSchema>;
export declare const BUILTIN_WORKFLOWS: readonly BuiltinWorkflow[];
export declare function lookupBuiltinWorkflow(id: string): BuiltinWorkflow | null;
/** Curated default Quick Actions for an uncustomized (org,user) pair (spec
 * S12): code-defined, bound to built-in workflows, zero database rows until
 * the first customization. */
export declare const DEFAULT_QUICK_ACTIONS: readonly {
    readonly workflowId: string;
    readonly name: string;
    readonly prompt: string;
    readonly requiresDocument: boolean;
    readonly sortOrder: number;
}[];
