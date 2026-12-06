import { getRequiredTenantContext } from '../../infrastructure/context/request-context.js';
import { withTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import { BadRequestError, ForbiddenError } from '../../shared/errors/index.js';
import { defaultExternalGstProvider, type ExternalGstProvider } from './gst-provider.js';
import { findGstCacheByGstinInTx } from './gst.repository.js';
import { isValidGstin, normalizeGstin } from './gst.schemas.js';
import type { GstLookupResponseDto } from './gst.types.js';

const GST_LOOKUP_ALLOWED_ROLES: readonly UserRoleId[] = [USER_ROLES.OWNER, USER_ROLES.ADMIN];

export async function lookupCustomerGstin(
  rawGstin: string,
  externalProvider: ExternalGstProvider = defaultExternalGstProvider,
): Promise<GstLookupResponseDto> {
  const actor = getRequiredTenantContext();
  if (!GST_LOOKUP_ALLOWED_ROLES.includes(actor.roleId)) {
    throw new ForbiddenError('Only Owner or Admin can perform GSTIN cache lookups.');
  }

  const normalizedGstin = normalizeGstin(rawGstin);
  if (!isValidGstin(normalizedGstin)) {
    throw new BadRequestError(
      'Invalid Indian GSTIN format (expected 15-character GSTIN, e.g. 29AABCA1234F1Z5).',
    );
  }

  // Step 1: Search tenant-scoped internal GST cache
  const cached = await withTenantTransaction((tx) =>
    findGstCacheByGstinInTx(tx, actor.companyId, normalizedGstin),
  );

  if (cached) {
    return {
      found: true,
      normalizedGstin,
      message: 'Cached GSTIN information found.',
      record: cached,
    };
  }

  // Step 2: External provider boundary (disabled in current phase; returns null cleanly)
  await externalProvider.lookupByGstin(normalizedGstin);

  return {
    found: false,
    normalizedGstin,
    message: 'No cached GST information found. Enter customer details manually to cache on save.',
    record: null,
  };
}
