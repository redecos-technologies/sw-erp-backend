import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../../generated/prisma/client.js';
import { runWithTenantContext } from '../../infrastructure/context/request-context.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import { BadRequestError, ConflictError, ForbiddenError } from '../../shared/errors/index.js';

const hoistedMocks = vi.hoisted(() => ({
  withTenantTransaction: vi.fn(),
  executeTenantTransaction: vi.fn(),
}));

vi.mock('../../infrastructure/prisma/tenant-transaction.js', () => ({
  withTenantTransaction: hoistedMocks.withTenantTransaction,
  executeTenantTransaction: hoistedMocks.executeTenantTransaction,
}));

import { syncManualGstCacheFromCustomerInTx } from '../../modules/gst/gst.repository.js';
import { gstLookupParamsSchema, normalizeGstin } from '../../modules/gst/gst.schemas.js';
import { lookupCustomerGstin } from '../../modules/gst/gst.service.js';
import {
  computeShiftTiming,
  createShiftDefinitionBodySchema,
} from '../../modules/shifts/shifts.schemas.js';
import * as shiftsService from '../../modules/shifts/shifts.service.js';

describe('GST Lookup Cache & Shift Management — Unit & Business Rules', () => {
  const companyId = randomUUID();
  const userId = randomUUID();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('GSTIN validation, normalization & cache lookup', () => {
    it('normalizes and validates GSTIN format cleanly and rejects malformed inputs', () => {
      expect(normalizeGstin(' 29aabca1234f1z5 ')).toBe('29AABCA1234F1Z5');
      expect(gstLookupParamsSchema.parse({ gstin: ' 32abcde1234f1z5 ' }).gstin).toBe(
        '32ABCDE1234F1Z5',
      );
      expect(() => gstLookupParamsSchema.parse({ gstin: 'BADGST' })).toThrow();
    });

    it('returns cache hit without invoking external provider, and returns found=false on miss without paid API call', async () => {
      const now = new Date();
      const cachedRow = {
        id: randomUUID(),
        companyId,
        gstin: '29AABCA1234F1Z5',
        legalName: 'Apex Aerospace Components Pvt Ltd',
        tradeName: 'Apex Aerospace',
        registeredAddress: 'Plot 14, Peenya',
        city: 'Bengaluru',
        district: 'Bengaluru Urban',
        state: 'Karnataka',
        stateCode: '29',
        pincode: '560058',
        registrationStatus: null,
        source: 'MANUAL',
        verificationStatus: 'UNVERIFIED',
        lastVerifiedAt: null,
        createdAt: now,
        updatedAt: now,
      };

      hoistedMocks.withTenantTransaction.mockImplementationOnce(
        async (cb: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
          cb({
            gstCache: { findFirst: vi.fn().mockResolvedValue(cachedRow) },
          } as unknown as Prisma.TransactionClient),
      );

      const externalSpy = vi.fn().mockResolvedValue(null);
      const hit = await runWithTenantContext(
        { companyId, userId, roleId: USER_ROLES.OWNER },
        () =>
          lookupCustomerGstin('29aabca1234f1z5', {
            providerName: 'DISABLED',
            lookupByGstin: externalSpy,
          }),
      );
      expect(hit.found).toBe(true);
      expect(hit.record?.legalName).toBe('Apex Aerospace Components Pvt Ltd');
      expect(externalSpy).not.toHaveBeenCalled();

      hoistedMocks.withTenantTransaction.mockImplementationOnce(
        async (cb: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
          cb({
            gstCache: { findFirst: vi.fn().mockResolvedValue(null) },
          } as unknown as Prisma.TransactionClient),
      );

      const miss = await runWithTenantContext(
        { companyId, userId, roleId: USER_ROLES.ADMIN },
        () => lookupCustomerGstin('32ABCDE1234F1Z5'),
      );
      expect(miss.found).toBe(false);
      expect(miss.record).toBeNull();
      expect(miss.normalizedGstin).toBe('32ABCDE1234F1Z5');
    });

    it('never overwrites VERIFIED GST cache entries with unverified manual customer data', async () => {
      const now = new Date();
      const verifiedRow = {
        id: randomUUID(),
        companyId,
        gstin: '29AABCA1234F1Z5',
        legalName: 'Verified Official Name Pvt Ltd',
        tradeName: 'Verified Trade',
        registeredAddress: 'Official Address',
        city: 'Bengaluru',
        district: 'Bengaluru',
        state: 'Karnataka',
        stateCode: '29',
        pincode: '560001',
        registrationStatus: 'ACTIVE',
        source: 'API',
        verificationStatus: 'VERIFIED',
        lastVerifiedAt: now,
        createdAt: now,
        updatedAt: now,
      };
      const updateMock = vi.fn();
      const tx = {
        gstCache: {
          findFirst: vi.fn().mockResolvedValue(verifiedRow),
          update: updateMock,
        },
      } as unknown as Prisma.TransactionClient;

      const result = await syncManualGstCacheFromCustomerInTx(tx, companyId, userId, {
        gstin: '29AABCA1234F1Z5',
        legalName: 'Manual Overwrite Attempt',
        tradeName: 'Manual',
        addressLine1: 'New Line',
        addressLine2: null,
        city: 'Kochi',
        district: null,
        state: 'Kerala',
        stateCode: '32',
        pincode: '682001',
      });

      expect(result.verificationStatus).toBe('VERIFIED');
      expect(result.legalName).toBe('Verified Official Name Pvt Ltd');
      expect(updateMock).not.toHaveBeenCalled();
    });

    it('restricts GST lookup endpoint service to Owner (1) and Admin (2)', async () => {
      for (const deniedRole of [
        USER_ROLES.PROGRAMMER_PLANNER,
        USER_ROLES.SHOP_FLOOR_IC,
        USER_ROLES.QC,
        USER_ROLES.DISPATCH_BILLING,
      ]) {
        await expect(
          runWithTenantContext({ companyId, userId, roleId: deniedRole }, () =>
            lookupCustomerGstin('29AABCA1234F1Z5'),
          ),
        ).rejects.toThrow(ForbiddenError);
      }
    });
  });

  describe('Shift timing calculations, overlap detection, and RBAC', () => {
    it('computes regular and overnight shift durations accurately and rejects zero-duration start == end', () => {
      expect(computeShiftTiming('06:00', '14:00')).toEqual({
        isOvernight: false,
        durationMinutes: 480,
      });
      expect(computeShiftTiming('22:00', '06:00')).toEqual({
        isOvernight: true,
        durationMinutes: 480,
      });
      expect(computeShiftTiming('23:30', '04:00')).toEqual({
        isOvernight: true,
        durationMinutes: 270,
      });
      expect(() =>
        createShiftDefinitionBodySchema.parse({
          shiftCode: 'FULL',
          shiftName: 'Bad',
          startTime: '08:00',
          endTime: '08:00',
        }),
      ).toThrow();
    });

    it('enforces Owner read-only and Admin write access on shift endpoints and rejects overlapping shifts', async () => {
      const payload = createShiftDefinitionBodySchema.parse({
        shiftCode: 'MORNING',
        shiftName: 'Morning Shift',
        startTime: '06:00',
        endTime: '14:00',
        colorHex: '#2563EB',
      });

      await expect(
        runWithTenantContext({ companyId, userId, roleId: USER_ROLES.OWNER }, () =>
          shiftsService.createShiftDefinition(payload),
        ),
      ).rejects.toThrow(ForbiddenError);

      await expect(
        runWithTenantContext({ companyId, userId, roleId: USER_ROLES.PROGRAMMER_PLANNER }, () =>
          shiftsService.listShiftDefinitions({}),
        ),
      ).rejects.toThrow(ForbiddenError);

      // Overlap validation across midnight spillover (previous day 22:00-06:00 vs next day 05:00-13:00)
      const shiftIdA = randomUUID();
      const shiftIdB = randomUUID();
      const now = new Date();
      hoistedMocks.withTenantTransaction.mockImplementationOnce(
        async (cb: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
          cb({
            shiftDefinition: {
              findMany: vi.fn().mockResolvedValue([
                {
                  id: shiftIdA,
                  companyId,
                  shiftCode: 'EARLY',
                  shiftName: 'Early Shift',
                  startTime: '05:00',
                  endTime: '13:00',
                  isOvernight: false,
                  durationMinutes: 480,
                  colorHex: '#10B981',
                  description: null,
                  isActive: true,
                  createdById: userId,
                  updatedById: userId,
                  createdAt: now,
                  updatedAt: now,
                },
              ]),
            },
            shiftSchedule: {
              findMany: vi.fn().mockResolvedValue([
                {
                  id: randomUUID(),
                  companyId,
                  scheduleDate: new Date('2026-12-03T00:00:00.000Z'),
                  shiftDefinitionId: shiftIdB,
                  shiftCodeSnapshot: 'NIGHT',
                  shiftNameSnapshot: 'Night Shift',
                  startTimeSnapshot: '22:00',
                  endTimeSnapshot: '06:00',
                  isOvernightSnapshot: true,
                  durationMinutesSnapshot: 480,
                  colorHexSnapshot: '#7C3AED',
                  sourceType: 'MANUAL',
                  isOverride: false,
                  status: 'SCHEDULED',
                  notes: null,
                  createdAt: now,
                  updatedAt: now,
                },
              ]),
            },
          } as unknown as Prisma.TransactionClient),
      );

      await expect(
        runWithTenantContext({ companyId, userId, roleId: USER_ROLES.ADMIN }, () =>
          shiftsService.assignShiftSchedules({
            startDate: '2026-12-04',
            shiftDefinitionIds: [shiftIdA],
          }),
        ),
      ).rejects.toThrow(ConflictError);

      // Range exceeding max limit (> 93 days) rejected cleanly with BadRequestError
      await expect(
        runWithTenantContext({ companyId, userId, roleId: USER_ROLES.ADMIN }, () =>
          shiftsService.listShiftSchedules({
            startDate: '2026-01-01',
            endDate: '2026-06-01',
          }),
        ),
      ).rejects.toThrow(BadRequestError);
    });
  });
});
