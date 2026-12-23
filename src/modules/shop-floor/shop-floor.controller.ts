import type { NextFunction, Request, Response } from 'express';
import { HTTP_STATUS } from '../../shared/constants/index.js';
import { sendSuccess } from '../../shared/utils/index.js';
import type {
  ListShopFloorBatchesQuery,
  ListShopFloorMachinesQuery,
} from './shop-floor.schemas.js';
import * as shopFloorService from './shop-floor.service.js';

export async function getShopFloorSummaryHandler(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const summary = await shopFloorService.getShopFloorSummary();
    sendSuccess(res, summary, 'Shop floor summary retrieved successfully');
  } catch (error) {
    next(error);
  }
}

export async function listShopFloorBatchesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const query = req.query as unknown as ListShopFloorBatchesQuery;
    const result = await shopFloorService.listShopFloorBatches(query);
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
}

export async function getShopFloorBatchByIdHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { batchId } = req.params as { batchId: string };
    const detail = await shopFloorService.getShopFloorBatchById(batchId);
    sendSuccess(res, detail, 'Shop floor batch detail retrieved successfully');
  } catch (error) {
    next(error);
  }
}

export async function listShopFloorMachinesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const query = req.query as unknown as ListShopFloorMachinesQuery;
    const result = await shopFloorService.listShopFloorMachines(query);
    sendSuccess(res, result, 'Shop floor machines retrieved successfully');
  } catch (error) {
    next(error);
  }
}
