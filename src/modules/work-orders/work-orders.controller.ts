import type { NextFunction, Request, Response } from 'express';
import { HTTP_STATUS } from '../../shared/constants/index.js';
import { sendCreated, sendSuccess } from '../../shared/utils/index.js';
import type {
  CancelWorkOrderInput,
  CreateWorkOrderInput,
  CreateWorkOrderPartInput,
  ListWorkOrderPartsQuery,
  ListWorkOrdersQuery,
  ReleaseWorkOrderInput,
  UpdateWorkOrderInput,
  UpdateWorkOrderPartInput,
} from './work-orders.schemas.js';
import * as workOrdersService from './work-orders.service.js';

export async function createWorkOrderHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as CreateWorkOrderInput;
    const workOrder = await workOrdersService.createWorkOrder(input);
    sendCreated(res, workOrder, 'Work order created successfully');
  } catch (error) {
    next(error);
  }
}

export async function listWorkOrdersHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const query = req.query as unknown as ListWorkOrdersQuery;
    const result = await workOrdersService.listWorkOrders(query);
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
}

export async function getWorkOrderSummaryHandler(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const summary = await workOrdersService.getWorkOrderSummary();
    sendSuccess(res, summary);
  } catch (error) {
    next(error);
  }
}

export async function getWorkOrderByIdHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const workOrder = await workOrdersService.getWorkOrderById(id);
    sendSuccess(res, workOrder);
  } catch (error) {
    next(error);
  }
}

export async function updateWorkOrderHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const input = req.body as UpdateWorkOrderInput;
    const workOrder = await workOrdersService.updateWorkOrder(id, input);
    sendSuccess(res, workOrder, 'Work order updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function releaseWorkOrderHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const input = req.body as ReleaseWorkOrderInput;
    const workOrder = await workOrdersService.releaseWorkOrder(id, input);
    sendSuccess(res, workOrder, 'Work order released successfully');
  } catch (error) {
    next(error);
  }
}

export async function cancelWorkOrderHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const input = req.body as CancelWorkOrderInput;
    const workOrder = await workOrdersService.cancelWorkOrder(id, input);
    sendSuccess(res, workOrder, 'Work order cancelled successfully');
  } catch (error) {
    next(error);
  }
}

export async function listWorkOrderPartsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const query = req.query as unknown as ListWorkOrderPartsQuery;
    const result = await workOrdersService.listWorkOrderParts(id, query);
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
}

export async function getWorkOrderPartByIdHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id, partId } = req.params as { id: string; partId: string };
    const part = await workOrdersService.getWorkOrderPartById(id, partId);
    sendSuccess(res, part);
  } catch (error) {
    next(error);
  }
}

export async function addWorkOrderPartHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const input = req.body as CreateWorkOrderPartInput;
    const part = await workOrdersService.addWorkOrderPart(id, input);
    sendCreated(res, part, 'Work order part added successfully');
  } catch (error) {
    next(error);
  }
}

export async function updateWorkOrderPartHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id, partId } = req.params as { id: string; partId: string };
    const input = req.body as UpdateWorkOrderPartInput;
    const part = await workOrdersService.updateWorkOrderPart(id, partId, input);
    sendSuccess(res, part, 'Work order part updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function removeWorkOrderPartHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id, partId } = req.params as { id: string; partId: string };
    await workOrdersService.removeWorkOrderPart(id, partId);
    sendSuccess(res, undefined, 'Work order part removed successfully');
  } catch (error) {
    next(error);
  }
}
