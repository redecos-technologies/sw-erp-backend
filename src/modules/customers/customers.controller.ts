import type { NextFunction, Request, Response } from 'express';
import { HTTP_STATUS } from '../../shared/constants/index.js';
import { sendCreated, sendSuccess } from '../../shared/utils/index.js';
import type {
  CreateCustomerInput,
  ListCustomersQuery,
  UpdateCustomerInput,
} from './customers.schemas.js';
import * as customersService from './customers.service.js';

export async function createCustomerHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as CreateCustomerInput;
    const customer = await customersService.createCustomer(input);
    sendCreated(res, customer, 'Customer created successfully');
  } catch (error) {
    next(error);
  }
}

export async function listCustomersHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const query = req.query as unknown as ListCustomersQuery;
    const result = await customersService.listCustomers(query);
    res.status(HTTP_STATUS.OK).json({
      success: true,
      data: result.items,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
}

export async function getCustomerByIdHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const customer = await customersService.getCustomerById(id);
    sendSuccess(res, customer);
  } catch (error) {
    next(error);
  }
}

export async function updateCustomerHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const input = req.body as UpdateCustomerInput;
    const customer = await customersService.updateCustomer(id, input);
    sendSuccess(res, customer, 'Customer updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function archiveCustomerHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    await customersService.archiveCustomer(id);
    sendSuccess(res, undefined, 'Customer archived successfully');
  } catch (error) {
    next(error);
  }
}
