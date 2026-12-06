import type { NextFunction, Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../shared/utils/index.js';
import type {
  ApplyWeeklyTemplateInput,
  AssignShiftScheduleInput,
  CreateShiftDefinitionInput,
  GetWeeklyTemplateQuery,
  ListShiftDefinitionsQuery,
  ListShiftSchedulesQuery,
  OverrideDateScheduleInput,
  ShiftTimelineQuery,
  UpdateShiftDefinitionInput,
} from './shifts.schemas.js';
import * as shiftsService from './shifts.service.js';

export async function createShiftDefinitionHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as CreateShiftDefinitionInput;
    const shift = await shiftsService.createShiftDefinition(input);
    sendCreated(res, shift, 'Shift definition created successfully');
  } catch (error) {
    next(error);
  }
}

export async function listShiftDefinitionsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const query = req.query as unknown as ListShiftDefinitionsQuery;
    const shifts = await shiftsService.listShiftDefinitions(query);
    sendSuccess(res, shifts);
  } catch (error) {
    next(error);
  }
}

export async function updateShiftDefinitionHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const input = req.body as UpdateShiftDefinitionInput;
    const shift = await shiftsService.updateShiftDefinition(id, input);
    sendSuccess(res, shift, 'Shift definition updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function getWeeklyTemplateHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const query = req.query as unknown as GetWeeklyTemplateQuery;
    const template = await shiftsService.getWeeklyTemplate(query);
    sendSuccess(res, template);
  } catch (error) {
    next(error);
  }
}

export async function putWeeklyTemplateHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as PutWeeklyTemplateBody;
    const template = await shiftsService.putWeeklyTemplate(input);
    sendSuccess(res, template, 'Weekly shift template saved successfully');
  } catch (error) {
    next(error);
  }
}

type PutWeeklyTemplateBody = import('./shifts.schemas.js').PutWeeklyTemplateInput;

export async function applyWeeklyTemplateHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as ApplyWeeklyTemplateInput;
    const result = await shiftsService.applyWeeklyTemplate(input);
    sendSuccess(res, result, 'Weekly shift template applied successfully');
  } catch (error) {
    next(error);
  }
}

export async function listShiftSchedulesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const query = req.query as unknown as ListShiftSchedulesQuery;
    const result = await shiftsService.listShiftSchedules(query);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
}

export async function assignShiftScheduleHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as AssignShiftScheduleInput;
    const result = await shiftsService.assignShiftSchedules(input);
    sendCreated(res, result, 'Shift schedules assigned successfully');
  } catch (error) {
    next(error);
  }
}

export async function overrideDateScheduleHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as OverrideDateScheduleInput;
    const result = await shiftsService.overrideDateSchedule(input);
    sendSuccess(res, result, 'Date shift schedule override saved successfully');
  } catch (error) {
    next(error);
  }
}

export async function getShiftTimelineHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const query = req.query as unknown as ShiftTimelineQuery;
    const timeline = await shiftsService.getShiftTimelineForDate(query);
    sendSuccess(res, timeline);
  } catch (error) {
    next(error);
  }
}
