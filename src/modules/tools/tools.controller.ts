import type { NextFunction, Request, Response } from 'express';
import { HTTP_STATUS } from '../../shared/constants/index.js';
import { sendCreated, sendSuccess } from '../../shared/utils/index.js';
import type {
  AdjustToolLifeInput,
  ConsumeToolLifeInput,
  CreateResharpeningInput,
  CreateToolInput,
  ListToolHistoryQuery,
  ListToolsQuery,
  UpdateToolConditionInput,
  UpdateToolInput,
  UpdateToolStatusInput,
} from './tools.schemas.js';
import * as toolsService from './tools.service.js';

export async function createToolHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const tool = await toolsService.createTool(req.body as CreateToolInput);
    sendCreated(res, tool, 'Physical tool created successfully');
  } catch (error) {
    next(error);
  }
}

export async function listToolsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const result = await toolsService.listTools(req.query as unknown as ListToolsQuery);
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
}

export async function getToolByIdHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const tool = await toolsService.getToolById(id);
    sendSuccess(res, tool);
  } catch (error) {
    next(error);
  }
}

export async function updateToolHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const tool = await toolsService.updateTool(id, req.body as UpdateToolInput);
    sendSuccess(res, tool, 'Physical tool updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function retireToolHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    await toolsService.retireTool(id);
    sendSuccess(res, undefined, 'Physical tool retired successfully');
  } catch (error) {
    next(error);
  }
}

export async function updateToolConditionHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const tool = await toolsService.updateToolCondition(id, req.body as UpdateToolConditionInput);
    sendSuccess(res, tool, 'Tool condition updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function updateToolStatusHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
    try {
    const { id } = req.params as { id: string };
    const tool = await toolsService.updateToolStatus(id, req.body as UpdateToolStatusInput);
    sendSuccess(res, tool, 'Tool status updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function consumeToolLifeHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const result = await toolsService.consumeToolLife(id, req.body as ConsumeToolLifeInput);
    sendCreated(res, result, 'Tool life consumption recorded successfully');
  } catch (error) {
    next(error);
  }
}

export async function adjustToolLifeHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const result = await toolsService.adjustToolLife(id, req.body as AdjustToolLifeInput);
    sendCreated(res, result, 'Tool life adjustment recorded successfully');
  } catch (error) {
    next(error);
  }
}

export async function listToolLifeHistoryHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const result = await toolsService.listToolLifeHistory(
      id,
      req.query as unknown as ListToolHistoryQuery,
    );
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
}

export async function createResharpeningHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const result = await toolsService.createResharpeningRecord(
      id,
      req.body as CreateResharpeningInput,
    );
    sendCreated(res, result, 'Tool resharpening record created successfully');
  } catch (error) {
    next(error);
  }
}

export async function listResharpeningHistoryHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const result = await toolsService.listResharpeningHistory(
      id,
      req.query as unknown as ListToolHistoryQuery,
    );
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
}

export async function listToolHistoryHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const result = await toolsService.listToolHistory(
      id,
      req.query as unknown as ListToolHistoryQuery,
    );
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
}
