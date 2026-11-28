import type { NextFunction, Request, Response } from 'express';
import { HTTP_STATUS } from '../../shared/constants/index.js';
import { sendCreated, sendSuccess } from '../../shared/utils/index.js';
import type {
  CreateMachineInput,
  CreateMaintenanceInput,
  ListMachinesQuery,
  ListMaintenanceQuery,
  ListStatusHistoryQuery,
  RestoreMachineInput,
  UpdateMachineInput,
  UpdateMachineStatusInput,
  UpdateMaintenanceInput,
} from './machines.schemas.js';
import * as machinesService from './machines.service.js';

export async function createMachineHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as CreateMachineInput;
    const machine = await machinesService.createMachine(input);
    sendCreated(res, machine, 'Machine created successfully');
  } catch (error) {
    next(error);
  }
}

export async function listMachinesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const query = req.query as unknown as ListMachinesQuery;
    const result = await machinesService.listMachines(query);
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
}

export async function getMachineByIdHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const machine = await machinesService.getMachineById(id);
    sendSuccess(res, machine);
  } catch (error) {
    next(error);
  }
}

export async function updateMachineHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const input = req.body as UpdateMachineInput;
    const machine = await machinesService.updateMachine(id, input);
    sendSuccess(res, machine, 'Machine updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function archiveMachineHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    await machinesService.archiveMachine(id);
    sendSuccess(res, undefined, 'Machine archived successfully');
  } catch (error) {
    next(error);
  }
}

export async function restoreMachineHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const input = req.body as RestoreMachineInput | undefined;
    const machine = await machinesService.restoreMachine(id, input);
    sendSuccess(res, machine, 'Machine restored successfully');
  } catch (error) {
    next(error);
  }
}

export async function updateMachineStatusHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const input = req.body as UpdateMachineStatusInput;
    const machine = await machinesService.updateMachineStatus(id, input);
    sendSuccess(res, machine, 'Machine status updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function listMachineStatusHistoryHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const query = req.query as unknown as ListStatusHistoryQuery;
    const result = await machinesService.listMachineStatusHistory(id, query);
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
}

export async function createMaintenanceHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const input = req.body as CreateMaintenanceInput;
    const record = await machinesService.createMaintenanceRecord(id, input);
    sendCreated(res, record, 'Maintenance record created successfully');
  } catch (error) {
    next(error);
  }
}

export async function listMaintenanceHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const query = req.query as unknown as ListMaintenanceQuery;
    const result = await machinesService.listMaintenanceRecords(id, query);
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
}

export async function getMaintenanceByIdHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id, maintenanceId } = req.params as { id: string; maintenanceId: string };
    const record = await machinesService.getMaintenanceRecordById(id, maintenanceId);
    sendSuccess(res, record);
  } catch (error) {
    next(error);
  }
}

export async function updateMaintenanceHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id, maintenanceId } = req.params as { id: string; maintenanceId: string };
    const input = req.body as UpdateMaintenanceInput;
    const record = await machinesService.updateMaintenanceRecord(id, maintenanceId, input);
    sendSuccess(res, record, 'Maintenance record updated successfully');
  } catch (error) {
    next(error);
  }
}
