export const SHIFT_SCHEDULE_SOURCES = {
  MANUAL: 'MANUAL',
  WEEKLY_TEMPLATE: 'WEEKLY_TEMPLATE',
  OVERRIDE: 'OVERRIDE',
} as const;

export type ShiftScheduleSource =
  (typeof SHIFT_SCHEDULE_SOURCES)[keyof typeof SHIFT_SCHEDULE_SOURCES];

export const SHIFT_SCHEDULE_STATUS = {
  SCHEDULED: 'SCHEDULED',
  UNSCHEDULED: 'UNSCHEDULED',
  CANCELLED: 'CANCELLED',
} as const;

export type ShiftScheduleStatus =
  (typeof SHIFT_SCHEDULE_STATUS)[keyof typeof SHIFT_SCHEDULE_STATUS];

export interface ShiftDefinitionDto {
  id: string;
  companyId: string;
  shiftCode: string;
  shiftName: string;
  startTime: string;
  endTime: string;
  isOvernight: boolean;
  durationMinutes: number;
  colorHex: string;
  description: string | null;
  isActive: boolean;
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ShiftWeeklyTemplateSlotDto {
  id: string;
  companyId: string;
  templateName: string;
  dayOfWeek: number;
  shiftDefinitionId: string;
  shiftCode: string;
  shiftName: string;
  startTime: string;
  endTime: string;
  isOvernight: boolean;
  durationMinutes: number;
  colorHex: string;
  isWorkingDay: boolean;
  updatedAt: Date;
}

export interface ShiftWeeklyTemplateDayDto {
  dayOfWeek: number;
  dayLabel: string;
  isWeekend: boolean;
  isWorkingDay: boolean;
  shifts: ShiftWeeklyTemplateSlotDto[];
}

export interface ShiftScheduleDto {
  id: string;
  companyId: string;
  scheduleDate: string;
  shiftDefinitionId: string;
  shiftCode: string;
  shiftName: string;
  startTime: string;
  endTime: string;
  isOvernight: boolean;
  durationMinutes: number;
  colorHex: string;
  sourceType: ShiftScheduleSource;
  isOverride: boolean;
  status: ShiftScheduleStatus;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ShiftScheduleDaySummaryDto {
  date: string;
  dayOfWeek: number;
  isWeekend: boolean;
  hasOverride: boolean;
  isUnscheduled: boolean;
  shifts: ShiftScheduleDto[];
}

export interface ShiftScheduleRangeResult {
  startDate: string;
  endDate: string;
  days: ShiftScheduleDaySummaryDto[];
  schedules: ShiftScheduleDto[];
}

export interface ShiftTimelineSegmentDto {
  id: string;
  shiftDefinitionId: string | null;
  shiftCode: string | null;
  shiftName: string;
  startTime: string;
  endTime: string;
  startMinute: number;
  endMinute: number;
  colorHex: string | null;
  isOvernightCarryOver: boolean;
  isOvernight: boolean;
  isUnscheduled: boolean;
  sourceScheduleDate: string | null;
  isOverride: boolean;
  startAtUtc?: string;
  endAtUtc?: string;
}

export interface ShiftTimelineLegendItemDto {
  shiftDefinitionId: string;
  shiftCode: string;
  shiftName: string;
  startTime: string;
  endTime: string;
  isOvernight: boolean;
  colorHex: string;
}

export interface ShiftTimelineResponseDto {
  date: string;
  companyTimezone: string;
  hasScheduledShifts: boolean;
  shifts: ShiftScheduleDto[];
  segments: ShiftTimelineSegmentDto[];
  legend: ShiftTimelineLegendItemDto[];
}
