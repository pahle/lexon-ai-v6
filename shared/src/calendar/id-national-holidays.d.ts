import { z } from 'zod';
export declare const CalendarDayKindSchema: z.ZodEnum<{
    holiday: "holiday";
    cuti_bersama: "cuti_bersama";
}>;
export type CalendarDayKind = z.infer<typeof CalendarDayKindSchema>;
export declare const CalendarDaySchema: z.ZodObject<{
    date: z.ZodISODate;
    name: z.ZodString;
    kind: z.ZodEnum<{
        holiday: "holiday";
        cuti_bersama: "cuti_bersama";
    }>;
}, z.core.$strict>;
export type CalendarDay = z.infer<typeof CalendarDaySchema>;
export declare const CalendarDecreeSchema: z.ZodObject<{
    numbers: z.ZodArray<z.ZodString>;
    issued: z.ZodISODate;
    title: z.ZodString;
    sources: z.ZodArray<z.ZodURL>;
}, z.core.$strict>;
export type CalendarDecree = z.infer<typeof CalendarDecreeSchema>;
export declare const CalendarYearSchema: z.ZodObject<{
    decree: z.ZodObject<{
        numbers: z.ZodArray<z.ZodString>;
        issued: z.ZodISODate;
        title: z.ZodString;
        sources: z.ZodArray<z.ZodURL>;
    }, z.core.$strict>;
    days: z.ZodArray<z.ZodObject<{
        date: z.ZodISODate;
        name: z.ZodString;
        kind: z.ZodEnum<{
            holiday: "holiday";
            cuti_bersama: "cuti_bersama";
        }>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type CalendarYear = z.infer<typeof CalendarYearSchema>;
export declare const CalendarDataSchema: z.ZodObject<{
    version: z.ZodString;
    years: z.ZodRecord<z.ZodString, z.ZodObject<{
        decree: z.ZodObject<{
            numbers: z.ZodArray<z.ZodString>;
            issued: z.ZodISODate;
            title: z.ZodString;
            sources: z.ZodArray<z.ZodURL>;
        }, z.core.$strict>;
        days: z.ZodArray<z.ZodObject<{
            date: z.ZodISODate;
            name: z.ZodString;
            kind: z.ZodEnum<{
                holiday: "holiday";
                cuti_bersama: "cuti_bersama";
            }>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type CalendarData = z.infer<typeof CalendarDataSchema>;
export declare const ID_NATIONAL_CALENDAR: {
    version: string;
    years: {
        2026: {
            decree: {
                numbers: string[];
                issued: string;
                title: string;
                sources: string[];
            };
            days: ({
                date: string;
                name: string;
                kind: "holiday";
            } | {
                date: string;
                name: string;
                kind: "cuti_bersama";
            })[];
        };
        2027: {
            decree: {
                numbers: string[];
                issued: string;
                title: string;
                sources: string[];
            };
            days: ({
                date: string;
                name: string;
                kind: "holiday";
            } | {
                date: string;
                name: string;
                kind: "cuti_bersama";
            })[];
        };
    };
};
