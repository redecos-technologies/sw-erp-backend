import type { NextFunction, Request, Response } from 'express';
import { HTTP_STATUS } from '../../shared/constants/index.js';
import { sendCreated, sendSuccess } from '../../shared/utils/index.js';
import type {
  CancelProductionPlanInput,
  CreateOperationInput,
  CreatePlanRevisionInput,
  CreateProductionBatchInput,
  CreateProductionPlanInput,
  CreateToolRequirementInput,
  EligibleMachinesInput,
  ListPlanningQueueQuery,
  ListProductionPlansQuery,
  ReleasePlanRevisionInput,
  ReorderOperationsInput,
  UpdateOperationInput,
  UpdatePlanRevisionInput,
  UpdateToolRequirementInput,
} from './production-plans.schemas.js';
import * as productionPlansService from './production-plans.service.js';

export async function listPlanningQueueHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const query = req.query as unknown as ListPlanningQueueQuery;
    const result = await productionPlansService.listPlanningQueue(query);
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
}

export async function getPlanningSummaryHandler(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const summary = await productionPlansService.getPlanningSummary();
    sendSuccess(res, summary);
  } catch (error) {
    next(error);
  }
}

export async function listProductionPlansHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const query = req.query as unknown as ListProductionPlansQuery;
    const result = await productionPlansService.listProductionPlans(query);
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
}

export async function getProductionPlanByIdHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId } = req.params as { planId: string };
    const plan = await productionPlansService.getProductionPlanById(planId);
    sendSuccess(res, plan);
  } catch (error) {
    next(error);
  }
}

export async function createProductionPlanHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as CreateProductionPlanInput;
    const created = await productionPlansService.createProductionPlan(input);
    sendCreated(res, created, 'Production plan created successfully');
  } catch (error) {
    next(error);
  }
}

export async function listPlanRevisionsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId } = req.params as { planId: string };
    const revisions = await productionPlansService.listPlanRevisions(planId);
    sendSuccess(res, revisions);
  } catch (error) {
    next(error);
  }
}

export async function getPlanRevisionByIdHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId, revId } = req.params as { planId: string; revId: string };
    const revision = await productionPlansService.getPlanRevisionById(planId, revId);
    sendSuccess(res, revision);
  } catch (error) {
    next(error);
  }
}

export async function createPlanRevisionHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId } = req.params as { planId: string };
    const input = req.body as CreatePlanRevisionInput;
    const revision = await productionPlansService.createPlanRevision(planId, input);
    sendCreated(res, revision, 'Production plan revision created successfully');
  } catch (error) {
    next(error);
  }
}

export async function updatePlanRevisionHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId, revId } = req.params as { planId: string; revId: string };
    const input = req.body as UpdatePlanRevisionInput;
    const updated = await productionPlansService.updatePlanRevision(planId, revId, input);
    sendSuccess(res, updated, 'Production plan revision updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function abandonDraftPlanRevisionHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId, revId } = req.params as { planId: string; revId: string };
    const { cancellationReason } = req.body as CancelProductionPlanInput;
    const plan = await productionPlansService.abandonDraftPlanRevision(
      planId,
      revId,
      cancellationReason,
    );
    sendSuccess(res, plan, 'Draft revision abandoned and previous released revision retained');
  } catch (error) {
    next(error);
  }
}

export async function addOperationHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId, revId } = req.params as { planId: string; revId: string };
    const input = req.body as CreateOperationInput;
    const operation = await productionPlansService.addOperation(planId, revId, input);
    sendCreated(res, operation, 'Production operation added successfully');
  } catch (error) {
    next(error);
  }
}

export async function updateOperationHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId, revId, opId } = req.params as {
      planId: string;
      revId: string;
      opId: string;
    };
    const input = req.body as UpdateOperationInput;
    const updated = await productionPlansService.updateOperation(planId, revId, opId, input);
    sendSuccess(res, updated, 'Production operation updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function removeOperationHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId, revId, opId } = req.params as {
      planId: string;
      revId: string;
      opId: string;
    };
    const result = await productionPlansService.removeOperation(planId, revId, opId);
    sendSuccess(res, result, 'Production operation removed successfully');
  } catch (error) {
    next(error);
  }
}

export async function reorderOperationsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId, revId } = req.params as { planId: string; revId: string };
    const input = req.body as ReorderOperationsInput;
    const operations = await productionPlansService.reorderOperations(planId, revId, input);
    sendSuccess(res, operations, 'Production operations reordered successfully');
  } catch (error) {
    next(error);
  }
}

export async function addToolRequirementHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId, revId, opId } = req.params as {
      planId: string;
      revId: string;
      opId: string;
    };
    const input = req.body as CreateToolRequirementInput;
    const created = await productionPlansService.addToolRequirement(planId, revId, opId, input);
    sendCreated(res, created, 'Tool requirement added successfully');
  } catch (error) {
    next(error);
  }
}

export async function updateToolRequirementHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId, revId, opId, reqId } = req.params as {
      planId: string;
      revId: string;
      opId: string;
      reqId: string;
    };
    const input = req.body as UpdateToolRequirementInput;
    const updated = await productionPlansService.updateToolRequirement(
      planId,
      revId,
      opId,
      reqId,
      input,
    );
    sendSuccess(res, updated, 'Tool requirement updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function removeToolRequirementHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId, revId, opId, reqId } = req.params as {
      planId: string;
      revId: string;
      opId: string;
      reqId: string;
    };
    const result = await productionPlansService.removeToolRequirement(
      planId,
      revId,
      opId,
      reqId,
    );
    sendSuccess(res, result, 'Tool requirement removed successfully');
  } catch (error) {
    next(error);
  }
}

export async function validatePlanRevisionHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId, revId } = req.params as { planId: string; revId: string };
    const result = await productionPlansService.validatePlanRevision(planId, revId);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
}

export async function releasePlanRevisionHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId, revId } = req.params as { planId: string; revId: string };
    const input = req.body as ReleasePlanRevisionInput;
    const released = await productionPlansService.releasePlanRevision(planId, revId, input);
    sendSuccess(res, released, 'Production plan revision released successfully');
  } catch (error) {
    next(error);
  }
}

export async function cancelProductionPlanHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId } = req.params as { planId: string };
    const input = req.body as CancelProductionPlanInput;
    const cancelled = await productionPlansService.cancelProductionPlan(planId, input);
    sendSuccess(res, cancelled, 'Production plan cancelled successfully');
  } catch (error) {
    next(error);
  }
}

export async function listPlanBatchesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId } = req.params as { planId: string };
    const result = await productionPlansService.listPlanBatches(planId);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
}

export async function createProductionBatchHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId } = req.params as { planId: string };
    const input = req.body as CreateProductionBatchInput;
    const result = await productionPlansService.createProductionBatch(planId, input);
    sendCreated(res, result, 'Production batch created successfully');
  } catch (error) {
    next(error);
  }
}

export async function findEligibleMachinesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { planId, revId } = req.params as { planId: string; revId: string };
    const input = req.body as EligibleMachinesInput;
    const result = await productionPlansService.findEligibleMachinesForRevision(
      planId,
      revId,
      input,
    );
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
}
