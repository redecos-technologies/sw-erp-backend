import type { NextFunction, Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../shared/utils/index.js';
import type {
  CreateUserInput,
  TransferOwnershipInput,
  UpdateMyPreferencesInput,
  UpdateUserRoleInput,
} from './users.schemas.js';
import * as usersService from './users.service.js';

export async function listUsersHandler(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const users = await usersService.listUsers();
    sendSuccess(res, users);
  } catch (error) {
    next(error);
  }
}

export async function getUserByIdHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const user = await usersService.getUserById(id);
    sendSuccess(res, user);
  } catch (error) {
    next(error);
  }
}

export async function createUserHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as CreateUserInput;
    const created = await usersService.createUser(input);
    sendCreated(res, created, 'User created successfully');
  } catch (error) {
    next(error);
  }
}

export async function deactivateUserHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const updated = await usersService.deactivateUser(id);
    sendSuccess(res, updated, 'User deactivated successfully');
  } catch (error) {
    next(error);
  }
}

export async function deleteUserHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    await usersService.deleteUser(id);
    sendSuccess(res, null, 'User deleted successfully');
  } catch (error) {
    next(error);
  }
}

export async function updateUserRoleHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const input = req.body as UpdateUserRoleInput;
    const updated = await usersService.updateUserRole(id, input);
    sendSuccess(res, updated, 'User role updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function transferOwnershipHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as TransferOwnershipInput;
    const result = await usersService.transferOwnership(input.newOwnerId, input.newOwnerEmail);
    sendSuccess(res, result, 'Ownership transferred successfully');
  } catch (error) {
    next(error);
  }
}

export async function getMyPreferencesHandler(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const prefs = await usersService.getMyPreferences();
    sendSuccess(res, prefs);
  } catch (error) {
    next(error);
  }
}

export async function updateMyPreferencesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as UpdateMyPreferencesInput;
    const prefs = await usersService.updateMyPreferences(input);
    sendSuccess(res, prefs, 'User timezone preferences updated');
  } catch (error) {
    next(error);
  }
}
