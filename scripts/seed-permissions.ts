import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { USER_ROLES, type UserRoleId } from '../src/shared/constants/roles.js';

interface PermissionSeed {
  key: string;
  description: string;
  module: string;
  roles: readonly UserRoleId[];
}

const ALL_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
  USER_ROLES.SHOP_FLOOR_IC,
  USER_ROLES.QC,
  USER_ROLES.DISPATCH_BILLING,
];

const PERMISSION_SEEDS: readonly PermissionSeed[] = [
  // Companies
  {
    key: 'company:read',
    description: 'View current company profile and settings',
    module: 'companies',
    roles: ALL_ROLES,
  },
  {
    key: 'company:update',
    description: 'Update current company profile and settings',
    module: 'companies',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },

  // Users & Access Control
  {
    key: 'user:read',
    description: 'View user accounts within the company',
    module: 'users',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'user:create_admin',
    description: 'Create Admin user accounts (role_id = 2)',
    module: 'users',
    roles: [USER_ROLES.OWNER],
  },
  {
    key: 'user:create_employee',
    description: 'Create employee accounts (role_id 3–6)',
    module: 'users',
    roles: [USER_ROLES.ADMIN],
  },
  {
    key: 'user:manage',
    description: 'Deactivate, delete, or update roles of non-Owner accounts',
    module: 'users',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'user:transfer_ownership',
    description: 'Transfer company Owner role to an active employee',
    module: 'users',
    roles: [USER_ROLES.OWNER],
  },
  {
    key: 'device:manage',
    description: 'View, approve, reject, and revoke WebAuthn devices for the company',
    module: 'devices',
    roles: [USER_ROLES.OWNER],
  },

  // Production & Operations (baseline ERP capabilities mapped by numeric role ID)
  {
    key: 'work_order:read',
    description: 'View manufacturing work orders and schedules',
    module: 'work_orders',
    roles: [
      USER_ROLES.OWNER,
      USER_ROLES.ADMIN,
      USER_ROLES.PROGRAMMER_PLANNER,
      USER_ROLES.SHOP_FLOOR_IC,
      USER_ROLES.QC,
      USER_ROLES.DISPATCH_BILLING,
    ],
  },
  {
    key: 'work_order:plan',
    description: 'Create and schedule CAM/CNC programming and work orders',
    module: 'work_orders',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.PROGRAMMER_PLANNER],
  },
  {
    key: 'shop_floor:execute',
    description: 'Log shop-floor job execution, machine setup, and runtimes',
    module: 'shop_floor',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.SHOP_FLOOR_IC],
  },
  {
    key: 'qc:inspect',
    description: 'Record quality control inspections and approve or reject parts',
    module: 'qc',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.QC],
  },
  {
    key: 'dispatch:bill',
    description: 'Manage dispatch challans, packing lists, and customer billing',
    module: 'dispatch',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.DISPATCH_BILLING],
  },
];

async function seedPermissions(): Promise<void> {
  // permissions and role_permissions are SELECT-only for sw_erp_app;
  // seeding requires the migrator connection (MIGRATION_DATABASE_URL).
  const connectionString = process.env['MIGRATION_DATABASE_URL'];
  if (!connectionString) {
    throw new Error('MIGRATION_DATABASE_URL is required to seed permissions and role_permissions');
  }

  const pool = new pg.Pool({ connectionString });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  try {
    await prisma.$transaction(async (tx) => {
      for (const item of PERMISSION_SEEDS) {
        const permission = await tx.permission.upsert({
          where: { key: item.key },
          update: {
            description: item.description,
            module: item.module,
          },
          create: {
            key: item.key,
            description: item.description,
            module: item.module,
          },
        });

        await tx.rolePermission.createMany({
          data: item.roles.map((roleId) => ({
            roleId,
            permissionId: permission.id,
          })),
          skipDuplicates: true,
        });
      }
    });

    console.info(`Seeded ${PERMISSION_SEEDS.length} permissions and role mappings successfully.`);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

seedPermissions().catch((error: unknown) => {
  console.error('Failed to seed permissions:', error);
  process.exit(1);
});
