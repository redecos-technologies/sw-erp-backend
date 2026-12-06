import type { NextFunction, Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../shared/utils/index.js';
import type {
  CreateMachineAttributeInput,
  ListMachineAttributesQuery,
  ReorderMachineAttributesInput,
  UpdateMachineAttributeInput,
  UpdateMachineAttributeStatusInput,
} from './machine-attributes.schemas.js';
import * as machineAttributesService from './machine-attributes.service.js';

export async function listMachineAttributesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const query = req.query as unknown as ListMachineAttributesQuery;
    const items = await machineAttributesService.listMachineAttributes(query);
    sendSuccess(res, items);
  } catch (error) {
    next(error);
  }
}

export async function getMachineAttributeByIdHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const item = await machineAttributesService.getMachineAttributeById(id);
    sendSuccess(res, item);
  } catch (error) {
    next(error);
  }
}

export async function createMachineAttributeHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as CreateMachineAttributeInput;
    const created = await machineAttributesService.createMachineAttribute(input);
    sendCreated(res, created, 'Custom machine attribute created successfully');
  } catch (error) {
    next(error);
  }
}

export async function updateMachineAttributeHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const input = req.body as UpdateMachineAttributeInput;
    const updated = await machineAttributesService.updateMachineAttribute(id, input);
    sendSuccess(res, updated, 'Custom machine attribute updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function updateMachineAttributeStatusHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const input = req.body as UpdateMachineAttributeStatusInput;
    const updated = await machineAttributesService.updateMachineAttributeStatus(id, input);
    sendSuccess(res, updated, 'Custom machine attribute status updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function reorderMachineAttributesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as ReorderMachineAttributesInput;
    const items = await machineAttributesService.reorderMachineAttributes(input);
    sendSuccess(res, items, 'Custom machine attributes reordered successfully');
  } catch (error) {
    next(error);
  }
}
