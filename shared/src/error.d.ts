import { z } from 'zod';
export declare const ChatErrorCodeSchema: z.ZodEnum<{
    CHAT_CONFLICT: "CHAT_CONFLICT";
    CHAT_NOT_FOUND: "CHAT_NOT_FOUND";
    CHAT_SEARCH_TIMEOUT: "CHAT_SEARCH_TIMEOUT";
    SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE";
}>;
export type ChatErrorCode = z.infer<typeof ChatErrorCodeSchema>;
export declare const SafeErrorCodeSchema: z.ZodUnion<readonly [z.ZodEnum<{
    AI_BUDGET_EXCEEDED: "AI_BUDGET_EXCEEDED";
    AI_ATTEMPT_LIMIT: "AI_ATTEMPT_LIMIT";
    AI_ITERATION_LIMIT: "AI_ITERATION_LIMIT";
    AI_ACCESS_REVOKED: "AI_ACCESS_REVOKED";
    AI_MODEL_FORBIDDEN: "AI_MODEL_FORBIDDEN";
    AI_PROVIDER_UNAVAILABLE: "AI_PROVIDER_UNAVAILABLE";
    AI_PROVIDER_AUTH: "AI_PROVIDER_AUTH";
    AI_INVALID_TOOL: "AI_INVALID_TOOL";
    AI_TOOL_TIMEOUT: "AI_TOOL_TIMEOUT";
    AI_TOOL_OUTCOME_UNKNOWN: "AI_TOOL_OUTCOME_UNKNOWN";
    AI_CAPACITY_EXCEEDED: "AI_CAPACITY_EXCEEDED";
    AI_OUTPUT_LIMIT: "AI_OUTPUT_LIMIT";
    AI_INTERNAL: "AI_INTERNAL";
}>, z.ZodEnum<{
    CHAT_CONFLICT: "CHAT_CONFLICT";
    CHAT_NOT_FOUND: "CHAT_NOT_FOUND";
    CHAT_SEARCH_TIMEOUT: "CHAT_SEARCH_TIMEOUT";
    SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE";
}>]>;
export type SafeErrorCode = z.infer<typeof SafeErrorCodeSchema>;
export declare const SafeErrorMessages: {
    readonly AI_BUDGET_EXCEEDED: "This request exceeds the available AI budget.";
    readonly AI_ATTEMPT_LIMIT: "The AI could not complete this request. Please try again.";
    readonly AI_ITERATION_LIMIT: "The AI could not complete this request. Please try again.";
    readonly AI_ACCESS_REVOKED: "Your access changed. Refresh and try again.";
    readonly AI_MODEL_FORBIDDEN: "This AI model is unavailable for this request.";
    readonly AI_PROVIDER_UNAVAILABLE: "The AI service is temporarily unavailable. Please try again.";
    readonly AI_PROVIDER_AUTH: "The AI service is temporarily unavailable. Please try again.";
    readonly AI_INVALID_TOOL: "The AI could not complete this request. Please try again.";
    readonly AI_TOOL_TIMEOUT: "The AI could not complete this request. Please try again.";
    readonly AI_TOOL_OUTCOME_UNKNOWN: "The AI could not complete this request. Please try again.";
    readonly AI_CAPACITY_EXCEEDED: "The AI service is busy. Please try again shortly.";
    readonly AI_OUTPUT_LIMIT: "The response reached its length limit. Please try again.";
    readonly AI_INTERNAL: "The AI could not complete this request. Please try again.";
    readonly CHAT_CONFLICT: "This chat is busy. Try again when the current answer finishes.";
    readonly CHAT_NOT_FOUND: "Chat not found.";
    readonly CHAT_SEARCH_TIMEOUT: "Search took too long. Try more specific words.";
    readonly SERVICE_UNAVAILABLE: "Service temporarily unavailable. Please try again.";
};
export declare class ChatApiError extends Error {
    readonly code: ChatErrorCode;
    readonly status: 404 | 409 | 503;
    constructor(code: ChatErrorCode);
}
export declare const ErrorResponseSchema: z.ZodObject<{
    error: z.ZodObject<{
        code: z.ZodString;
        message: z.ZodString;
        issues: z.ZodOptional<z.ZodArray<z.ZodObject<{
            path: z.ZodString;
            message: z.ZodString;
        }, z.core.$strict>>>;
    }, z.core.$strict>;
    requestId: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
