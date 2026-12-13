import { z } from 'zod';
export declare const PageSizeSchema: z.ZodUnion<readonly [z.ZodLiteral<10>, z.ZodLiteral<20>, z.ZodLiteral<50>]>;
export declare const NumberedPageQuerySchema: z.ZodObject<{
    page: z.ZodDefault<z.ZodCoercedNumber<unknown>>;
    pageSize: z.ZodDefault<z.ZodPipe<z.ZodCoercedNumber<unknown>, z.ZodUnion<readonly [z.ZodLiteral<10>, z.ZodLiteral<20>, z.ZodLiteral<50>]>>>;
}, z.core.$strict>;
export declare const numberedPageSchema: <T extends z.ZodType>(item: T) => z.ZodObject<{
    items: z.ZodArray<T>;
    page: z.ZodNumber;
    pageSize: z.ZodUnion<readonly [z.ZodLiteral<10>, z.ZodLiteral<20>, z.ZodLiteral<50>]>;
    total: z.ZodNumber;
}, z.core.$strict>;
export declare const facetSchema: <T extends z.ZodEnum>(values: T) => z.ZodPreprocess<z.ZodOptional<z.ZodArray<T>>, unknown>;
export type PageSize = z.infer<typeof PageSizeSchema>;
export type NumberedPageQuery = z.infer<typeof NumberedPageQuerySchema>;
