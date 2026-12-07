import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runWithTenantContext } from '../../infrastructure/context/request-context.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import { ForbiddenError, ValidationError } from '../../shared/errors/index.js';

const hoistedMocks = vi.hoisted(() => ({
  withTenantTransaction: vi.fn(),
}));

vi.mock('../../infrastructure/prisma/tenant-transaction.js', () => ({
  withTenantTransaction: hoistedMocks.withTenantTransaction,
}));

import type { MachineAttributeDefinitionDto } from '../../modules/machine-attributes/machine-attributes.types.js';
import {
  createMachineFilterSetBodySchema,
  filterMachinesBodySchema,
  updateMachineFilterSetBodySchema,
} from '../../modules/machine-filters/machine-filters.schemas.js';
import * as machineFiltersService from '../../modules/machine-filters/machine-filters.service.js';
import {
  buildMachinesFilterWhereSql,
  buildMachinesOrderBySql,
} from '../../modules/machine-filters/machine-filters.sql.js';
import {
  inspectSavedFilterSetWarnings,
  validateAndInspectMachineFilter,
} from '../../modules/machine-filters/machine-filters.validator.js';

function makeCustomDef(
  overrides: Partial<MachineAttributeDefinitionDto> = {},
): MachineAttributeDefinitionDto {
  const now = new Date('2026-12-05T10:00:00.000Z');
  return {
    id: randomUUID(),
    companyId: randomUUID(),
    label: 'Rotary Table Diameter',
    key: 'rotary_table_diameter',
    description: 'Diameter of rotary table',
    dataType: 'NUMBER',
    unit: 'mm',
    isRequired: false,
    defaultValue: null,
    options: null,
    validationRules: { min: 50, max: 2000 },
    isSearchable: true,
    isFilterable: true,
    isVisible: true,
    isActive: true,
    displayOrder: 0,
    usageCount: 0,
    createdById: randomUUID(),
    updatedById: randomUUID(),
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('Machine Filter Builder — Unit Suite', () => {
  const companyId = randomUUID();
  const userId = randomUUID();

  const standardAndCustomDefs: MachineAttributeDefinitionDto[] = [
    makeCustomDef({
      key: 'rotary_table_diameter',
      label: 'Rotary Table Diameter',
      dataType: 'NUMBER',
      isActive: true,
      isFilterable: true,
    }),
    makeCustomDef({
      key: 'runout_tolerance_um',
      label: 'Spindle Runout',
      dataType: 'DECIMAL',
      unit: 'um',
      isActive: true,
      isFilterable: true,
    }),
    makeCustomDef({
      key: 'guideway_type',
      label: 'Guideway Type',
      dataType: 'SINGLE_SELECT',
      options: [
        { value: 'LINEAR', label: 'Linear Guideway', isActive: true },
        { value: 'BOX', label: 'Box Way', isActive: true },
        { value: 'LEGACY', label: 'Hydrostatic (Legacy)', isActive: false },
      ],
      isActive: true,
      isFilterable: true,
    }),
    makeCustomDef({
      key: 'special_capabilities',
      label: 'Special Capabilities',
      dataType: 'MULTI_SELECT',
      options: [
        { value: 'HIGH_SPEED_HSC', label: 'High Speed HSC', isActive: true },
        { value: 'PROBING', label: 'Probing', isActive: true },
        { value: 'TSC_70BAR', label: '70 Bar TSC', isActive: true },
      ],
      isActive: true,
      isFilterable: true,
    }),
    makeCustomDef({
      key: 'has_pallet_changer',
      label: 'Pallet Changer',
      dataType: 'BOOLEAN',
      isActive: true,
      isFilterable: true,
    }),
    makeCustomDef({
      key: 'calibration_due_date',
      label: 'Calibration Due Date',
      dataType: 'DATE',
      isActive: true,
      isFilterable: true,
    }),
    makeCustomDef({
      key: 'probe_system',
      label: 'Probe System',
      dataType: 'TEXT',
      isActive: true,
      isFilterable: true,
    }),
    makeCustomDef({
      key: 'legacy_coolant_note',
      label: 'Legacy Coolant Note',
      dataType: 'TEXT',
      isActive: false,
      isFilterable: true,
    }),
    makeCustomDef({
      key: 'internal_notes',
      label: 'Internal Notes',
      dataType: 'TEXT',
      isActive: true,
      isFilterable: false,
    }),
  ];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function runAs(roleId: UserRoleId, fn: () => Promise<unknown>) {
    return runWithTenantContext({ companyId, userId, roleId }, fn);
  }

  describe('Zod schemas', () => {
    it('requires at least one condition when creating or updating a filter set', () => {
      expect(() =>
        createMachineFilterSetBodySchema.parse({
          name: 'Empty',
          filterConfig: { logic: 'AND', conditions: [] },
        }),
      ).toThrow();

      expect(() =>
        updateMachineFilterSetBodySchema.parse({
          filterConfig: { logic: 'AND', conditions: [] },
        }),
      ).toThrow();
    });

    it('accepts filterMachinesBodySchema without conditions or with filterSetId', () => {
      const parsed = filterMachinesBodySchema.parse({
        page: 1,
        limit: 20,
        search: '   ',
        filter: {
          logic: 'AND',
          conditions: [
            { source: 'STANDARD', field: 'maxSpindleRpm', operator: 'GTE', value: 12000 },
          ],
        },
      });
      expect(parsed.search).toBeUndefined();
      expect(parsed.filter?.conditions).toHaveLength(1);
    });
  });

  describe('validateAndInspectMachineFilter', () => {
    it('validates mixed standard and active filterable custom conditions across all data types', () => {
      const result = validateAndInspectMachineFilter({
        filterConfig: {
          logic: 'AND',
          conditions: [
            { source: 'STANDARD', field: 'machineSubtype', operator: 'IS', value: 'VMC' },
            { source: 'STANDARD', field: 'maxSpindleRpm', operator: 'GTE', value: '12000' },
            {
              source: 'STANDARD',
              field: 'hourlyRate',
              operator: 'BETWEEN',
              value: { min: 1500.5, max: 3200.75 },
            },
            {
              source: 'STANDARD',
              field: 'coolantTypes',
              operator: 'CONTAINS_ALL',
              value: ['FLOOD', 'THROUGH_SPINDLE_TSC'],
            },
            { source: 'CUSTOM', field: 'rotary_table_diameter', operator: 'GTE', value: 250 },
            { source: 'CUSTOM', field: 'runout_tolerance_um', operator: 'LTE', value: 2.5 },
            { source: 'CUSTOM', field: 'has_pallet_changer', operator: 'IS_TRUE', value: true },
            { source: 'CUSTOM', field: 'calibration_due_date', operator: 'AFTER', value: '2026-01-15' },
            { source: 'CUSTOM', field: 'guideway_type', operator: 'IS', value: 'LINEAR' },
            {
              source: 'CUSTOM',
              field: 'special_capabilities',
              operator: 'CONTAINS_ANY',
              value: ['PROBING', 'TSC_70BAR'],
            },
            { source: 'CUSTOM', field: 'probe_system', operator: 'CONTAINS', value: 'Renishaw' },
          ],
        },
        definitions: standardAndCustomDefs,
        mode: 'strict',
      });

      expect(result.warnings).toEqual([]);
      expect(result.filterConfig.conditions).toHaveLength(11);
      expect(result.filterConfig.conditions[1]?.value).toBe(12000);
      expect(result.filterConfig.conditions[6]?.value).toBeUndefined();
    });

    it('rejects unknown fields, mismatched operators, non-integer NUMBERs, invalid options, and inverted ranges', () => {
      expect(() =>
        validateAndInspectMachineFilter({
          filterConfig: {
            logic: 'AND',
            conditions: [{ source: 'STANDARD', field: 'nonExistent', operator: 'EQUALS', value: 'x' }],
          },
          definitions: standardAndCustomDefs,
          mode: 'strict',
        }),
      ).toThrow(ValidationError);

      expect(() =>
        validateAndInspectMachineFilter({
          filterConfig: {
            logic: 'AND',
            conditions: [{ source: 'STANDARD', field: 'maxSpindleRpm', operator: 'CONTAINS', value: '120' }],
          },
          definitions: standardAndCustomDefs,
          mode: 'strict',
        }),
      ).toThrow(ValidationError);

      expect(() =>
        validateAndInspectMachineFilter({
          filterConfig: {
            logic: 'AND',
            conditions: [{ source: 'CUSTOM', field: 'rotary_table_diameter', operator: 'EQUALS', value: 250.5 }],
          },
          definitions: standardAndCustomDefs,
          mode: 'strict',
        }),
      ).toThrow(ValidationError);

      expect(() =>
        validateAndInspectMachineFilter({
          filterConfig: {
            logic: 'AND',
            conditions: [{ source: 'CUSTOM', field: 'guideway_type', operator: 'IS', value: 'INVALID_OPT' }],
          },
          definitions: standardAndCustomDefs,
          mode: 'strict',
        }),
      ).toThrow(ValidationError);

      expect(() =>
        validateAndInspectMachineFilter({
          filterConfig: {
            logic: 'AND',
            conditions: [
              {
                source: 'CUSTOM',
                field: 'calibration_due_date',
                operator: 'BETWEEN',
                value: { from: '2026-12-31', to: '2026-01-01' },
              },
            ],
          },
          definitions: standardAndCustomDefs,
          mode: 'strict',
        }),
      ).toThrow(ValidationError);
    });

    it('rejects inactive or non-filterable custom attributes in strict mode, but warns in saved-apply mode', () => {
      expect(() =>
        validateAndInspectMachineFilter({
          filterConfig: {
            logic: 'AND',
            conditions: [{ source: 'CUSTOM', field: 'legacy_coolant_note', operator: 'CONTAINS', value: 'Oil' }],
          },
          definitions: standardAndCustomDefs,
          mode: 'strict',
        }),
      ).toThrow(ValidationError);

      expect(() =>
        validateAndInspectMachineFilter({
          filterConfig: {
            logic: 'AND',
            conditions: [{ source: 'CUSTOM', field: 'internal_notes', operator: 'CONTAINS', value: 'Bay' }],
          },
          definitions: standardAndCustomDefs,
          mode: 'strict',
        }),
      ).toThrow(ValidationError);

      const savedApply = validateAndInspectMachineFilter({
        filterConfig: {
          logic: 'AND',
          conditions: [
            { source: 'CUSTOM', field: 'legacy_coolant_note', operator: 'CONTAINS', value: 'Oil' },
            { source: 'CUSTOM', field: 'deleted_attr', operator: 'EQUALS', value: 'foo' },
          ],
        },
        definitions: standardAndCustomDefs,
        mode: 'saved-apply',
      });
      expect(savedApply.warnings.map((w) => w.reason)).toEqual([
        'INACTIVE_ATTRIBUTE',
        'MISSING_ATTRIBUTE',
      ]);

      // saved-update allows keeping an existing unchanged inactive condition, but rejects newly adding one
      const savedUpdateAllowed = validateAndInspectMachineFilter({
        filterConfig: {
          logic: 'AND',
          conditions: [
            { source: 'CUSTOM', field: 'legacy_coolant_note', operator: 'CONTAINS', value: 'Oil' },
          ],
        },
        definitions: standardAndCustomDefs,
        mode: 'saved-update',
        previousConditions: [
          { source: 'CUSTOM', field: 'legacy_coolant_note', operator: 'CONTAINS', value: 'Oil' },
        ],
      });
      expect(savedUpdateAllowed.warnings).toHaveLength(1);
      expect(savedUpdateAllowed.warnings[0]?.reason).toBe('INACTIVE_ATTRIBUTE');

      expect(() =>
        validateAndInspectMachineFilter({
          filterConfig: {
            logic: 'AND',
            conditions: [
              { source: 'CUSTOM', field: 'legacy_coolant_note', operator: 'CONTAINS', value: 'Different' },
            ],
          },
          definitions: standardAndCustomDefs,
          mode: 'saved-update',
          previousConditions: [
            { source: 'CUSTOM', field: 'legacy_coolant_note', operator: 'CONTAINS', value: 'Oil' },
          ],
        }),
      ).toThrow(ValidationError);
    });

    it('inspectSavedFilterSetWarnings reports inactive, non-filterable, and missing fields', () => {
      const warnings = inspectSavedFilterSetWarnings(
        {
          logic: 'AND',
          conditions: [
            { source: 'STANDARD', field: 'machineSubtype', operator: 'IS', value: 'VMC' },
            { source: 'CUSTOM', field: 'legacy_coolant_note', operator: 'CONTAINS', value: 'Oil' },
            { source: 'CUSTOM', field: 'internal_notes', operator: 'EQUALS', value: 'X' },
            { source: 'CUSTOM', field: 'vanished_field', operator: 'EQUALS', value: 'Y' },
          ],
        },
        standardAndCustomDefs,
      );
      expect(warnings.map((w) => w.reason)).toEqual([
        'INACTIVE_ATTRIBUTE',
        'NON_FILTERABLE_ATTRIBUTE',
        'MISSING_ATTRIBUTE',
      ]);
    });
  });

  describe('SQL builder parameterization and type safety', () => {
    it('generates parameterized AND SQL with numeric JSONB casts and GIN operators', () => {
      const whereSql = buildMachinesFilterWhereSql({
        companyId,
        includeArchived: false,
        search: '100%_CNC',
        filterConfig: {
          logic: 'AND',
          conditions: [
            { source: 'STANDARD', field: 'machineSubtype', operator: 'IS', value: 'VMC' },
            { source: 'STANDARD', field: 'maxSpindleRpm', operator: 'GTE', value: 12000 },
            {
              source: 'STANDARD',
              field: 'coolantTypes',
              operator: 'CONTAINS_ANY',
              value: ['FLOOD', 'MQL_MIST'],
            },
            { source: 'CUSTOM', field: 'rotary_table_diameter', operator: 'GTE', value: 250 },
            {
              source: 'CUSTOM',
              field: 'special_capabilities',
              operator: 'CONTAINS_ALL',
              value: ['PROBING', 'TSC_70BAR'],
            },
          ],
        },
        definitions: standardAndCustomDefs,
      });

      const orderSql = buildMachinesOrderBySql('maxSpindleRpm', 'desc');
      const sqlText = whereSql.sql;

      expect(sqlText).toContain('m.archived_at IS NULL');
      expect(sqlText).toContain("jsonb_typeof(m.custom_attributes -> ? ) = 'number'".replace(' -> ? ', ' -> ?'));
      expect(sqlText).toContain('(m.custom_attributes ->> ?)::numeric >= ?');
      expect(sqlText).toContain('m.coolant_types && ?::"machine_coolant_type"[]');
      expect(sqlText).toContain('(m.custom_attributes -> ?) ?& ?::text[]');
      expect(whereSql.values).toContain('%100\\%\\_CNC%');
      expect(whereSql.values).toContain(12000);
      expect(whereSql.values).toContain(250);
      expect(orderSql.sql).toBe('m.max_spindle_rpm DESC NULLS LAST, m.id ASC');
    });
  });

  describe('Service RBAC guards', () => {
    it('denies filter read/filter execution and filter set writes to Shop Floor IC, QC, and Dispatch', async () => {
      await expect(
        runAs(USER_ROLES.SHOP_FLOOR_IC, () => machineFiltersService.listMachineFilterSets()),
      ).rejects.toThrow(ForbiddenError);

      await expect(
        runAs(USER_ROLES.QC, () =>
          machineFiltersService.filterMachines({
            page: 1,
            limit: 20,
            includeArchived: false,
            sortBy: 'createdAt',
            sortOrder: 'desc',
          }),
        ),
      ).rejects.toThrow(ForbiddenError);

      for (const deniedRole of [
        USER_ROLES.SHOP_FLOOR_IC,
        USER_ROLES.QC,
        USER_ROLES.DISPATCH_BILLING,
      ]) {
        await expect(
          runAs(deniedRole, () =>
            machineFiltersService.createMachineFilterSet({
              name: 'Non-Planner Cannot Save',
              filterConfig: {
                logic: 'AND',
                conditions: [
                  { source: 'STANDARD', field: 'machineSubtype', operator: 'IS', value: 'VMC' },
                ],
              },
            }),
          ),
        ).rejects.toThrow(ForbiddenError);

        await expect(
          runAs(deniedRole, () => machineFiltersService.duplicateMachineFilterSet(randomUUID())),
        ).rejects.toThrow(ForbiddenError);

        await expect(
          runAs(deniedRole, () => machineFiltersService.deleteMachineFilterSet(randomUUID())),
        ).rejects.toThrow(ForbiddenError);
      }
    });
  });
});
