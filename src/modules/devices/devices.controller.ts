import type { NextFunction, Request, Response } from 'express';
import { setAuthSessionCookies } from '../../infrastructure/auth/cookies.js';
import { DEVICE_STATUS } from '../../shared/constants/devices.js';
import { UnauthorizedError } from '../../shared/errors/index.js';
import { sendCreated, sendSuccess } from '../../shared/utils/index.js';
import type {
  AuthenticationVerifyInput,
  EnrollmentSessionInput,
  ListDevicesQuery,
  RegistrationOptionsInput,
  RegistrationVerifyInput,
} from './devices.schemas.js';
import * as devicesService from './devices.service.js';

function getRequiredDeviceActor(req: Request) {
  if (!req.deviceFlowActor) {
    throw new UnauthorizedError('Device session authentication is required');
  }
  return req.deviceFlowActor;
}

export async function createEnrollmentSessionHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const input = req.body as EnrollmentSessionInput;
    const result = await devicesService.createEnrollmentSession(input);
    sendSuccess(res, result, 'Device enrollment session created');
  } catch (error) {
    next(error);
  }
}

export async function generateRegistrationOptionsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const actor = getRequiredDeviceActor(req);
    const input = (req.body as RegistrationOptionsInput) ?? {};
    const result = await devicesService.generateRegistrationOptionsForActor(
      actor,
      input.deviceName,
    );
    sendSuccess(res, result, 'WebAuthn registration options generated');
  } catch (error) {
    next(error);
  }
}

export async function verifyRegistrationHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const actor = getRequiredDeviceActor(req);
    const input = req.body as RegistrationVerifyInput;
    const result = await devicesService.verifyRegistrationForActor(actor, input, {
      userAgent: req.get('user-agent')?.slice(0, 512) ?? null,
      ipAddress: req.ip ?? null,
    });
    const { rawRefreshToken, ...responsePayload } = result;
    if (rawRefreshToken) {
      setAuthSessionCookies(res, rawRefreshToken);
    }
    const message =
      result.status === DEVICE_STATUS.APPROVED
        ? 'Initial Owner device verified and trusted'
        : 'Device registered and awaiting Owner approval';
    sendCreated(res, responsePayload, message);
  } catch (error) {
    next(error);
  }
}

export async function generateAuthenticationOptionsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const actor = getRequiredDeviceActor(req);
    const result = await devicesService.generateAuthenticationOptionsForActor(actor);
    sendSuccess(res, result, 'WebAuthn authentication options generated');
  } catch (error) {
    next(error);
  }
}

export async function verifyAuthenticationHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const actor = getRequiredDeviceActor(req);
    const input = req.body as AuthenticationVerifyInput;
    const result = await devicesService.verifyAuthenticationForActor(actor, input, {
      userAgent: req.get('user-agent')?.slice(0, 512) ?? null,
      ipAddress: req.ip ?? null,
    });
    const { rawRefreshToken, ...responsePayload } = result;
    setAuthSessionCookies(res, rawRefreshToken);
    sendSuccess(res, responsePayload, 'Device authenticated successfully');
  } catch (error) {
    next(error);
  }
}

export async function listDevicesHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const query = req.query as unknown as ListDevicesQuery;
    const devices = await devicesService.listDevicesForOwner(query);
    sendSuccess(res, devices);
  } catch (error) {
    next(error);
  }
}

export async function listPendingDevicesHandler(
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const devices = await devicesService.listPendingDevices();
    sendSuccess(res, devices);
  } catch (error) {
    next(error);
  }
}

export async function getDeviceDetailsHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const device = await devicesService.getDeviceDetails(id);
    sendSuccess(res, device);
  } catch (error) {
    next(error);
  }
}

export async function approveDeviceHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const device = await devicesService.approveDevice(id);
    sendSuccess(res, device, 'Device approved successfully');
  } catch (error) {
    next(error);
  }
}

export async function rejectDeviceHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const device = await devicesService.rejectDevice(id);
    sendSuccess(res, device, 'Device rejected successfully');
  } catch (error) {
    next(error);
  }
}

export async function revokeDeviceHandler(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as { id: string };
    const device = await devicesService.revokeDevice(id);
    sendSuccess(res, device, 'Device revoked successfully');
  } catch (error) {
    next(error);
  }
}
