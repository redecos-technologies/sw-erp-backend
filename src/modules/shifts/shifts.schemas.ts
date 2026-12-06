import { z } from 'zod';
import { uuidSchema } from '../../shared/schemas/index.js';

export const SHIFT_CODE_REGEX = /^[A-Z0-9_-]{1,32}$/;
export const SHIFT_TIME_REGEX = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
export const COLOR_HEX_REGEX = /^#[0-9A-Fa-f]{6}$/;
export const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const optionalTrimmedString = (max: number) =>
  z.string().trim().min(1).max(max).nullable().optional();

export function isValidIsoDateOnly(value: string): boolean {
  if (!DATE_ONLY_REGEX.test(value)) {
    return false;
  }
  const [yStr, mStr, dStr] = value.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function timeToMinutes(time: string): number {
  const [hStr, mStr] = time.split(':');
  return Number(hStr) * 60 + Number(mStr);
}

export function minutesToTime(minutes: number): string {
  const clamped = Math.max(0, Math.min(1440, minutes));
  const hh = Math.floor(clamped / 60);
  const mm = clamped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function computeShiftTiming(
  startTime: string,
  endTime: string,
): { isOvernight: boolean; durationMinutes: number } {
  const startMin = timeToMinutes(startTime);
  const endMin = timeToMinutes(endTime);
  const isOvernight = endMin < startMin;
  const durationMinutes = isOvernight ? 1440 - startMin + endMin : endMin - startMin;
  return { isOvernight, durationMinutes };
}

export const isoDateOnlySchema = z.string().trim().refine(isValidIsoDateOnly, {
  message: 'Date must be a valid YYYY-MM-DD calendar date',
});

export const shiftIdParamsSchema = z
  .object({
    id: uuidSchema,
  })
  .strict();

export const createShiftDefinitionBodySchema = z
  .object({
    shiftCode: z
      .string()
      .trim()
      .transform((val) => val.toUpperCase())
      .refine((val) => SHIFT_CODE_REGEX.test(val), {
        message: 'Shift code must be 1–32 uppercase alphanumeric characters, hyphens, or underscores',
      }),
    shiftName: z
      .string()
      .trim()
      .min(1, { message: 'Shift name is required' })
      .max(100, { message: 'Shift name must be at most 100 characters' }),
    startTime: z
      .string()
      .trim()
      .regex(SHIFT_TIME_REGEX, { message: 'Start time must use 24-hour HH:mm format' }),
    endTime: z
      .string()
      .trim()
      .regex(SHIFT_TIME_REGEX, { message: 'End time must use 24-hour HH:mm format' }),
    colorHex: z
      .string()
      .trim()
      .regex(COLOR_HEX_REGEX, { message: 'Colour must be a valid #RRGGBB hex code' })
      .default('#2563EB'),
    description: optionalTrimmedString(500),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.startTime === data.endTime) {
      ctx.addIssue({
        code: 'custom',
        path: ['endTime'],
        message: 'End time must differ from start time',
      });
    }
  });

export const updateShiftDefinitionBodySchema = z
  .object({
    shiftName: z
      .string()
      .trim()
      .min(1, { message: 'Shift name cannot be empty' })
      .max(100, { message: 'Shift name must be at most 100 characters' })
      .optional(),
    startTime: z
      .string()
      .trim()
      .regex(SHIFT_TIME_REGEX, { message: 'Start time must use 24-hour HH:mm format' })
      .optional(),
    endTime: z
      .string()
      .trim()
      .regex(SHIFT_TIME_REGEX, { message: 'End time must use 24-hour HH:mm format' })
      .optional(),
    colorHex: z
      .string()
      .trim()
      .regex(COLOR_HEX_REGEX, { message: 'Colour must be a valid #RRGGBB hex code' })
      .optional(),
    description: optionalTrimmedString(500),
    isActive: z.boolean().optional(),
  })
  .strict();

export const listShiftDefinitionsQuerySchema = z
  .object({
    activeOnly: z
      .enum(['true', 'false'])
      .transform((val) => val === 'true')
      .optional(),
    search: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

export const weeklyTemplateDayInputSchema = z
  .object({
    dayOfWeek: z.number().int().min(0).max(6),
    shiftDefinitionIds: z.array(uuidSchema).max(12),
  })
  .strict();

export const putWeeklyTemplateBodySchema = z
  .object({
    templateName: z.string().trim().min(1).max(60).default('DEFAULT'),
    days: z.array(weeklyTemplateDayInputSchema).min(1).max(7),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seen = new Set<number>();
    data.days.forEach((day, idx) => {
      if (seen.has(day.dayOfWeek)) {
        ctx.addIssue({
          code: 'custom',
          path: ['days', idx, 'dayOfWeek'],
          message: `Duplicate dayOfWeek ${day.dayOfWeek}`,
        });
      }
      seen.add(day.dayOfWeek);
    });
  });

export const getWeeklyTemplateQuerySchema = z
  .object({
    templateName: z.string().trim().min(1).max(60).default('DEFAULT'),
  })
  .strict();

export const applyWeeklyTemplateBodySchema = z
  .object({
    templateName: z.string().trim().min(1).max(60).default('DEFAULT'),
    startDate: isoDateOnlySchema,
    endDate: isoDateOnlySchema,
    preserveOverrides: z.boolean().default(true),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.endDate < data.startDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'endDate cannot precede startDate',
      });
    }
  });

export const listShiftSchedulesQuerySchema = z
  .object({
    startDate: isoDateOnlySchema,
    endDate: isoDateOnlySchema,
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.endDate < data.startDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'endDate cannot precede startDate',
      });
    }
  });

export const assignShiftScheduleBodySchema = z
  .object({
    startDate: isoDateOnlySchema,
    endDate: isoDateOnlySchema.optional(),
    shiftDefinitionIds: z.array(uuidSchema).min(1).max(12),
    notes: optionalTrimmedString(500),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.endDate && data.endDate < data.startDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'endDate cannot precede startDate',
      });
    }
  });

export const overrideDateScheduleBodySchema = z
  .object({
    date: isoDateOnlySchema,
    shiftDefinitionIds: z.array(uuidSchema).max(12),
    notes: optionalTrimmedString(500),
  })
  .strict();

export const shiftTimelineQuerySchema = z
  .object({
    date: isoDateOnlySchema,
  })
  .strict();

export type CreateShiftDefinitionInput = z.infer<typeof createShiftDefinitionBodySchema>;
export type UpdateShiftDefinitionInput = z.infer<typeof updateShiftDefinitionBodySchema>;
export type ListShiftDefinitionsQuery = z.infer<typeof listShiftDefinitionsQuerySchema>;
export type PutWeeklyTemplateInput = z.infer<typeof putWeeklyTemplateBodySchema>;
export type GetWeeklyTemplateQuery = z.infer<typeof getWeeklyTemplateQuerySchema>;
export type ApplyWeeklyTemplateInput = z.infer<typeof applyWeeklyTemplateBodySchema>;
export type ListShiftSchedulesQuery = z.infer<typeof listShiftSchedulesQuerySchema>;
export type AssignShiftScheduleInput = z.infer<typeof assignShiftScheduleBodySchema>;
export type OverrideDateScheduleInput = z.infer<typeof overrideDateScheduleBodySchema>;
export type ShiftTimelineQuery = z.infer<typeof shiftTimelineQuerySchema>;
