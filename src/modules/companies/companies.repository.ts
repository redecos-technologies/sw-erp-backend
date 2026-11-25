import type { Prisma } from '../../generated/prisma/client.js';
import type { UpdateCompanyInput } from './companies.schemas.js';

export const companySelect = {
  id: true,
  name: true,
  slug: true,
  industry: true,
  address: true,
  phone: true,
  email: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const;

export type CompanyRecord = Prisma.CompanyGetPayload<{ select: typeof companySelect }>;

export async function findCompanyById(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<CompanyRecord | null> {
  return tx.company.findFirst({
    where: { id: companyId },
    select: companySelect,
  });
}

export async function updateCompanyById(
  tx: Prisma.TransactionClient,
  companyId: string,
  input: UpdateCompanyInput,
): Promise<CompanyRecord> {
  return tx.company.update({
    where: { id: companyId },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.industry !== undefined ? { industry: input.industry } : {}),
      ...(input.address !== undefined ? { address: input.address } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      ...(input.email !== undefined ? { email: input.email } : {}),
    },
    select: companySelect,
  });
}
