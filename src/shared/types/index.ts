import type { TokenType } from '../constants/devices.js';
import type { UserRoleId } from '../constants/roles.js';

export interface ApiResponse<T = unknown> {
  success: boolean;
  message?: string;
  data?: T;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    message: string;
    code?: string;
    details?: unknown;
  };
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PaginatedResponse<T> extends ApiResponse<T[]> {
  meta: PaginationMeta;
}

export interface AuthenticatedUser {
  id: string;
  email: string | null;
  companyId: string;
  roleId: UserRoleId;
  permissions: string[];
  deviceId: string;
  sessionId: string;
}

export interface DeviceFlowActor {
  userId: string;
  email: string | null;
  companyId: string;
  roleId: UserRoleId;
  tokenType: TokenType;
  deviceId: string | null;
  sessionId: string | null;
}

export interface TenantContext {
  companyId: string;
  userId: string;
  roleId: UserRoleId;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      deviceFlowActor?: DeviceFlowActor;
      tenant?: TenantContext;
    }
  }
}
