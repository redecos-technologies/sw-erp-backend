import { getRequiredTenantContext } from '../../infrastructure/context/request-context.js';
import { withTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import { USER_ROLES } from '../../shared/constants/roles.js';
import { ForbiddenError, NotFoundError } from '../../shared/errors/index.js';
import { findCompanyById, updateCompanyById, type CompanyRecord } from './companies.repository.js';
import type { UpdateCompanyInput } from './companies.schemas.js';

export async function getCurrentCompany(): Promise<CompanyRecord> {
  const { companyId } = getRequiredTenantContext();

  return withTenantTransaction(async (tx) => {
    const company = await findCompanyById(tx, companyId);
    if (!company) {
      throw new NotFoundError('Company record not found');
    }
    return company;
  });
}

export async function updateCurrentCompany(input: UpdateCompanyInput): Promise<CompanyRecord> {
  const { companyId, roleId } = getRequiredTenantContext();

  if (roleId !== USER_ROLES.OWNER && roleId !== USER_ROLES.ADMIN) {
    throw new ForbiddenError('Only Owner or Admin can update company details');
  }

  return withTenantTransaction(async (tx) => {
    const existing = await findCompanyById(tx, companyId);
    if (!existing) {
      throw new NotFoundError('Company record not found');
    }

    return updateCompanyById(tx, companyId, input);
  });
}
