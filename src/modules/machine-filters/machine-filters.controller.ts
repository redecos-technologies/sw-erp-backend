import type { NextFunction, Request, Response } from 'express';
import { HTTP_STATUS } from '../../shared/constants/index.js';
import { sendCreated, sendSuccess } from '../../shared/utils/index.js';
import type {
  CreateMachineFilterSetInput,
  DuplicateMachineFilterSetInput,
  FilterMachinesInput,
  UpdateMachineFilterSetInput,
} from './machine-filters.schemas.js';
import * as machineFiltersService from './machine-filters.service.js';

export async function listMachineFilterSetsHandler(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const items = await machineFiltersService.listMachineFilterSets();
    sendSuccess(res, items);
  } catch (error) {
    next(error);
  }
}

export async function getMachineFilterSetByIdHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const item = await machineFiltersService.getMachineFilterSetById(id);
    sendSuccess(res, item);
  } catch (error) {
    next(error);
  }
}

export async function createMachineFilterSetHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as CreateMachineFilterSetInput;
    const created = await machineFiltersService.createMachineFilterSet(input);
    sendCreated(res, created, 'Machine filter set created successfully');
  } catch (error) {
    next(error);
  }
}

export async function updateMachineFilterSetHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const input = req.body as UpdateMachineFilterSetInput;
    const updated = await machineFiltersService.updateMachineFilterSet(id, input);
    sendSuccess(res, updated, 'Machine filter set updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function duplicateMachineFilterSetHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const input = req.body as DuplicateMachineFilterSetInput | undefined;
    const duplicated = await machineFiltersService.duplicateMachineFilterSet(id, input);
    sendCreated(res, duplicated, 'Machine filter set duplicated successfully');
  } catch (error) {
    next(error);
  }
}

export async function deleteMachineFilterSetHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    await machineFiltersService.deleteMachineFilterSet(id);
    sendSuccess(res, undefined, 'Machine filter set deleted successfully');
  } catch (error) {
    next(error);
  }
}

export async function filterMachinesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as FilterMachinesInput;
    const result = await machineFiltersService.filterMachines(input);
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.items,
      pagination: result.pagination,
      meta: {
        appliedFilterSetId: result.appliedFilterSetId,
        warnings: result.warnings,
      },
    });
  } catch (error) {
    next(error);
  }
}
