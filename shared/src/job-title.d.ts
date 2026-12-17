import { z } from 'zod';
export declare const JOB_TITLE_MAX_LENGTH = 80;
export declare const JobTitleSchema: z.ZodString;
export type JobTitle = z.infer<typeof JobTitleSchema>;
