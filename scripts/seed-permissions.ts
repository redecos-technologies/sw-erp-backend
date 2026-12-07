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

  // Stage 3A — Work Orders & Work Order Parts (plus Stage 3B planning placeholder)
  {
    key: 'work_order:read',
    description: 'View manufacturing work orders, summary, and work order parts',
    module: 'work_orders',
    roles: ALL_ROLES,
  },
  {
    key: 'work_order:create',
    description: 'Create DRAFT work orders and attach manufacturing parts',
    module: 'work_orders',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'work_order:update',
    description: 'Update work orders (full in DRAFT, controlled fields in RELEASED) and manage DRAFT parts',
    module: 'work_orders',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'work_order:release',
    description: 'Release validated DRAFT work orders for production planning',
    module: 'work_orders',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'work_order:cancel',
    description: 'Cancel DRAFT or RELEASED work orders with required audit reason',
    module: 'work_orders',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'work_order:plan',
    description: 'Create and schedule CAM/CNC production planning for released work orders (Stage 3B)',
    module: 'work_orders',
    roles: [USER_ROLES.PROGRAMMER_PLANNER],
  },
  {
    key: 'production_plan:read',
    description: 'View production plans, revisions, operations, and planning queue',
    module: 'production_plans',
    roles: [
      USER_ROLES.OWNER,
      USER_ROLES.ADMIN,
      USER_ROLES.PROGRAMMER_PLANNER,
      USER_ROLES.SHOP_FLOOR_IC,
      USER_ROLES.QC,
    ],
  },
  {
    key: 'production_batch:read',
    description: 'View production batches linked to released production plans',
    module: 'production_batches',
    roles: ALL_ROLES,
  },
  {
    key: 'production_batch:create',
    description: 'Create partial-quantity production batches from released production plans',
    module: 'production_batches',
    roles: [USER_ROLES.PROGRAMMER_PLANNER, USER_ROLES.SHOP_FLOOR_IC],
  },
  {
    key: 'shop_floor:execute',
    description: 'Log shop-floor job execution, machine setup, and runtimes',
    module: 'shop_floor',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.SHOP_FLOOR_IC],
  },
  {
    key: 'qc:read',
    description: 'View QC inspection queues, individual pieces, and piece inspection logs',
    module: 'qc',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.QC],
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

  // Customer Master Data
  {
    key: 'customer:read',
    description: 'View and search company customers',
    module: 'customers',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.DISPATCH_BILLING],
  },
  {
    key: 'customer:create',
    description: 'Create new customer records',
    module: 'customers',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'customer:update',
    description: 'Update customer profiles and status',
    module: 'customers',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'customer:archive',
    description: 'Archive (soft-deactivate) customer records',
    module: 'customers',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'gst:lookup',
    description: 'Look up tenant GSTIN cache entries for customer workflows',
    module: 'customers',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'shift:read',
    description: 'View shift definitions, schedules, and machine timeline shifts',
    module: 'shifts',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'shift:manage',
    description: 'Create, update, override, and configure shift definitions and schedules',
    module: 'shifts',
    roles: [USER_ROLES.ADMIN],
  },

  // Machine Master & Maintenance
  {
    key: 'machine:read',
    description: 'View and search company machines, status history, and maintenance records',
    module: 'machines',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.PROGRAMMER_PLANNER],
  },
  {
    key: 'machine:create',
    description: 'Register new manufacturing machines',
    module: 'machines',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'machine:update',
    description: 'Update machine specifications and master data',
    module: 'machines',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'machine:archive',
    description: 'Archive and restore machines',
    module: 'machines',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'machine:manage-status',
    description: 'Transition machine lifecycle status with audit trail',
    module: 'machines',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'machine:manage-maintenance',
    description: 'Create and update machine maintenance and breakdown records',
    module: 'machines',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'machine_attribute:read',
    description: 'View tenant custom machine attribute definitions',
    module: 'machines',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.PROGRAMMER_PLANNER],
  },
  {
    key: 'machine_attribute:manage',
    description: 'Create, update, reorder, and toggle custom machine attribute definitions',
    module: 'machines',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'machine_filter_set:read',
    description: 'View and apply saved dynamic machine filter sets',
    module: 'machines',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.PROGRAMMER_PLANNER],
  },
  {
    key: 'machine_filter_set:manage',
    description: 'Create, edit, duplicate, and delete saved dynamic machine filter sets',
    module: 'machines',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.PROGRAMMER_PLANNER],
  },

  // Physical Tool Master, Life, Condition/Status & Resharpening
  {
    key: 'tool:read',
    description: 'View physical tools, life history, and resharpening records',
    module: 'tools',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.PROGRAMMER_PLANNER],
  },
  {
    key: 'tool:create',
    description: 'Create individual physical tool records',
    module: 'tools',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'tool:update',
    description: 'Update physical tool specifications and metadata',
    module: 'tools',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'tool:archive',
    description: 'Retire/archive physical tool records',
    module: 'tools',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'tool:manage-condition',
    description: 'Update physical tool condition with audit trail',
    module: 'tools',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'tool:manage-status',
    description: 'Transition physical tool lifecycle status with audit trail',
    module: 'tools',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'tool:record-usage',
    description: 'Record physical tool life consumption',
    module: 'tools',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'tool:manage-life',
    description: 'Perform audited adjustments to physical tool remaining life',
    module: 'tools',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
  },
  {
    key: 'tool:manage-resharpening',
    description: 'Record tool resharpening and refurbishment events',
    module: 'tools',
    roles: [USER_ROLES.OWNER, USER_ROLES.ADMIN],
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
      await tx.permission.deleteMany({
        where: { key: 'tool:manage-instances' },
      });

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

        await tx.rolePermission.deleteMany({
          where: {
            permissionId: permission.id,
            roleId: { notIn: [...item.roles] },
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
