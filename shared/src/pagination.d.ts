import { z } from 'zod';
export declare const PaginationSchema: z.ZodObject<{
    limit: z.ZodDefault<z.ZodNumber>;
    cursor: z.ZodOptional<z.ZodUUID>;
}, z.core.$strict>;
/**
 * The raw HTTP query of a paging endpoint: `limit` arrives as a string and is
 * coerced. The bounds match PaginationSchema, so a value the query schema
 * rejects was already rejected by the service layer.
 */
export declare const PaginationQuerySchema: z.ZodObject<{
    limit: z.ZodOptional<z.ZodCoercedNumber<unknown>>;
    cursor: z.ZodOptional<z.ZodUUID>;
}, z.core.$strict>;
export declare const PageInfoSchema: z.ZodObject<{
    nextCursor: z.ZodNullable<z.ZodUUID>;
}, z.core.$strict>;
export type Pagination = z.infer<typeof PaginationSchema>;
export type PageInfo = z.infer<typeof PageInfoSchema>;
export interface Page<T> {
    items: T[];
    pageInfo: PageInfo;
}
export declare const pageSchema: <T extends z.ZodType>(item: T) => z.ZodObject<{
    items: z.ZodArray<T>;
    pageInfo: z.ZodObject<{
        nextCursor: z.ZodNullable<z.ZodUUID>;
    }, z.core.$strict>;
}, z.core.$strict>;
