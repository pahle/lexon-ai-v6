import { z } from 'zod';
export declare const AskUserToolInputSchema: z.ZodObject<{
    questions: z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
        kind: z.ZodLiteral<"single" | "multiple">;
        options: z.ZodArray<z.ZodObject<{
            label: z.ZodString;
            description: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>;
        allowFreeText: z.ZodDefault<z.ZodBoolean>;
        questionId: z.ZodString;
        text: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"single" | "multiple">;
        options: z.ZodArray<z.ZodObject<{
            label: z.ZodString;
            description: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>;
        allowFreeText: z.ZodDefault<z.ZodBoolean>;
        questionId: z.ZodString;
        text: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"text">;
        options: z.ZodOptional<z.ZodNever>;
        allowFreeText: z.ZodOptional<z.ZodNever>;
        questionId: z.ZodString;
        text: z.ZodString;
    }, z.core.$strict>], "kind">>;
}, z.core.$strict>;
export type AskUserToolInput = z.infer<typeof AskUserToolInputSchema>;
export declare const DeadlineCalculatorToolInputSchema: z.ZodObject<{
    startDate: z.ZodISODate;
    amount: z.ZodNumber;
    unit: z.ZodEnum<{
        calendar_days: "calendar_days";
        working_days: "working_days";
        months: "months";
        years: "years";
    }>;
    countStartDay: z.ZodBoolean;
    nonWorkingDayRule: z.ZodEnum<{
        next_working_day: "next_working_day";
        none: "none";
    }>;
}, z.core.$strict>;
export type DeadlineCalculatorToolInput = z.infer<typeof DeadlineCalculatorToolInputSchema>;
export declare const RenameChatToolInputSchema: z.ZodObject<{
    newTitle: z.ZodString;
}, z.core.$strict>;
export type RenameChatToolInput = z.infer<typeof RenameChatToolInputSchema>;
export declare const SearchDocumentsToolInputSchema: z.ZodObject<{
    query: z.ZodString;
    scope: z.ZodOptional<z.ZodEnum<{
        document: "document";
        matter: "matter";
        personal_library: "personal_library";
        firm_library: "firm_library";
    }>>;
    matterId: z.ZodOptional<z.ZodUUID>;
    documentId: z.ZodOptional<z.ZodUUID>;
    page: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type SearchDocumentsToolInput = z.infer<typeof SearchDocumentsToolInputSchema>;
export declare const ReadChunkToolInputSchema: z.ZodObject<{
    chunkRef: z.ZodObject<{
        documentVersionId: z.ZodUUID;
        chunkIndex: z.ZodNumber;
    }, z.core.$strict>;
    includeNeighbors: z.ZodDefault<z.ZodBoolean>;
}, z.core.$strict>;
export type ReadChunkToolInput = z.infer<typeof ReadChunkToolInputSchema>;
export declare const DelegateSubagentToolInputSchema: z.ZodObject<{
    title: z.ZodString;
    task: z.ZodString;
    effort: z.ZodDefault<z.ZodEnum<{
        quick: "quick";
        standard: "standard";
        deep: "deep";
    }>>;
    documentIds: z.ZodOptional<z.ZodArray<z.ZodUUID>>;
}, z.core.$strict>;
export type DelegateSubagentToolInput = z.infer<typeof DelegateSubagentToolInputSchema>;
export declare const WebSearchToolInputSchema: z.ZodObject<{
    query: z.ZodString;
}, z.core.$strict>;
export type WebSearchToolInput = z.infer<typeof WebSearchToolInputSchema>;
export declare const ReadWebpageToolInputSchema: z.ZodObject<{
    url: z.ZodString;
    offset: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>;
export type ReadWebpageToolInput = z.infer<typeof ReadWebpageToolInputSchema>;
export declare const LoadSkillToolInputSchema: z.ZodObject<{
    name: z.ZodString;
}, z.core.$strict>;
export type LoadSkillToolInput = z.infer<typeof LoadSkillToolInputSchema>;
export declare const ReadSkillReferenceToolInputSchema: z.ZodObject<{
    name: z.ZodString;
    path: z.ZodString;
}, z.core.$strict>;
export type ReadSkillReferenceToolInput = z.infer<typeof ReadSkillReferenceToolInputSchema>;
export declare const FEATURE_GATED_CAPABILITIES: Readonly<Record<string, true>>;
