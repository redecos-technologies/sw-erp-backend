import type { Prisma } from '../../generated/prisma/client.js';
import {
  GST_SOURCES,
  GST_VERIFICATION_STATUS,
  type GstCacheDto,
  type GstSource,
  type GstVerificationStatus,
} from './gst.types.js';

export const gstCacheSelect = {
  id: true,
  companyId: true,
  gstin: true,
  legalName: true,
  tradeName: true,
  registeredAddress: true,
  city: true,
  district: true,
  state: true,
  stateCode: true,
  pincode: true,
  registrationStatus: true,
  source: true,
  verificationStatus: true,
  lastVerifiedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

type RawGstCache = Prisma.GstCacheGetPayload<{ select: typeof gstCacheSelect }>;

export function serializeGstCache(row: RawGstCache): GstCacheDto {
  return {
    id: row.id,
    companyId: row.companyId,
    gstin: row.gstin,
    legalName: row.legalName,
    tradeName: row.tradeName,
    registeredAddress: row.registeredAddress,
    city: row.city,
    district: row.district,
    state: row.state,
    stateCode: row.stateCode,
    pincode: row.pincode,
    registrationStatus: row.registrationStatus,
    source: row.source as GstSource,
    verificationStatus: row.verificationStatus as GstVerificationStatus,
    lastVerifiedAt: row.lastVerifiedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function findGstCacheByGstinInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  gstin: string,
): Promise<GstCacheDto | null> {
  const row = await tx.gstCache.findFirst({
    where: {
      companyId,
      gstin,
    },
    select: gstCacheSelect,
  });
  return row ? serializeGstCache(row) : null;
}

export interface ManualGstCacheInput {
  gstin: string;
  legalName: string;
  tradeName: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  district: string | null;
  state: string | null;
  stateCode: string | null;
  pincode: string | null;
}

function formatRegisteredAddress(line1: string | null, line2: string | null): string | null {
  const parts = [line1, line2].filter((s): s is string => Boolean(s && s.trim().length > 0));
  return parts.length > 0 ? parts.join(', ') : null;
}

/**
 * Controlled transactional persistence for manually entered GST cache records.
 * - Creates a MANUAL / UNVERIFIED record if none exists for (companyId, gstin).
 * - Preserves VERIFIED cache entries untouched (never overwrites verified data with unverified manual data).
 * - Updates only missing or manual fields on existing UNVERIFIED records.
 */
export async function syncManualGstCacheFromCustomerInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  actorUserId: string,
  input: ManualGstCacheInput,
): Promise<GstCacheDto> {
  const existing = await findGstCacheByGstinInTx(tx, companyId, input.gstin);
  const registeredAddress = formatRegisteredAddress(input.addressLine1, input.addressLine2);
  const derivedStateCode = input.stateCode ?? input.gstin.slice(0, 2);

  if (!existing) {
    const created = await tx.gstCache.create({
      data: {
        companyId,
        gstin: input.gstin,
        legalName: input.legalName,
        tradeName: input.tradeName,
        registeredAddress,
        city: input.city,
        district: input.district,
        state: input.state,
        stateCode: derivedStateCode,
        pincode: input.pincode,
        registrationStatus: null,
        source: GST_SOURCES.MANUAL,
        verificationStatus: GST_VERIFICATION_STATUS.UNVERIFIED,
        lastVerifiedAt: null,
        createdById: actorUserId,
        updatedById: actorUserId,
      },
      select: gstCacheSelect,
    });
    return serializeGstCache(created);
  }

  // Never silently overwrite VERIFIED GST data with unverified manual data.
  if (existing.verificationStatus === GST_VERIFICATION_STATUS.VERIFIED) {
    return existing;
  }

  const updated = await tx.gstCache.update({
    where: {
      companyId_gstin: {
        companyId,
        gstin: input.gstin,
      },
    },
    data: {
      legalName: input.legalName,
      ...(input.tradeName !== null ? { tradeName: input.tradeName } : {}),
      ...(registeredAddress !== null ? { registeredAddress } : {}),
      ...(input.city !== null ? { city: input.city } : {}),
      ...(input.district !== null ? { district: input.district } : {}),
      ...(input.state !== null ? { state: input.state } : {}),
      ...(derivedStateCode !== null ? { stateCode: derivedStateCode } : {}),
      ...(input.pincode !== null ? { pincode: input.pincode } : {}),
      updatedById: actorUserId,
    },
    select: gstCacheSelect,
  });
  return serializeGstCache(updated);
}
