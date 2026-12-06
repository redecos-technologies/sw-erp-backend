import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runWithTenantContext } from '../../infrastructure/context/request-context.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  ValidationError,
} from '../../shared/errors/index.js';

const hoistedMocks = vi.hoisted(() => ({
  withTenantTransaction: vi.fn(),
}));

vi.mock('../../infrastructure/prisma/tenant-transaction.js', () => ({
  withTenantTransaction: hoistedMocks.withTenantTransaction,
}));

import {
  createMachineAttributeBodySchema,
  machineAttributeKeySchema,
  updateMachineAttributeBodySchema,
} from '../../modules/machine-attributes/machine-attributes.schemas.js';
import * as machineAttributesService from '../../modules/machine-attributes/machine-attributes.service.js';
import type { MachineAttributeDefinitionDto } from '../../modules/machine-attributes/machine-attributes.types.js';
import {
  validateAndNormalizeMachineCustomAttributes,
  validateDefinitionConfiguration,
} from '../../modules/machine-attributes/machine-attributes.validator.js';
import {
  ISO_513_MATERIAL_GROUPS,
  PLANNER_AXIS_SATISFACTION_MAP,
  PLANNER_JOB_DEFAULT_CLEARANCES,
  PLANNER_RANKING_WEIGHTS,
  PLANNER_STRUCTURED_MACHINE_FIELDS,
  SURFACE_FINISH_REQUIREMENTS,
} from '../../modules/machines/planner-reference.js';

function makeDef(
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
    validationRules: { min: 100, max: 2000 },
    isSearchable: false,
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

describe('Machine Custom Attributes & Planner Reference — Unit Suite', () => {
  const companyId = randomUUID();
  const userId = randomUUID();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function runAs(roleId: UserRoleId, fn: () => Promise<unknown>) {
    return runWithTenantContext({ companyId, userId, roleId }, fn);
  }

  describe('Definition schemas & key reservation', () => {
    it('rejects standardized Machine column names and invalid key formats', () => {
      expect(() => machineAttributeKeySchema.parse('machine_subtype')).toThrow();
      expect(() => machineAttributeKeySchema.parse('xTravelMm')).toThrow();
      expect(() => machineAttributeKeySchema.parse('hourly_rate')).toThrow();
      expect(() => machineAttributeKeySchema.parse('custom_attributes')).toThrow();
      expect(() => machineAttributeKeySchema.parse('1bad_key')).toThrow();
      expect(() => machineAttributeKeySchema.parse('bad-key')).toThrow();

      expect(machineAttributeKeySchema.parse('  Rotary_Table_Diameter  ')).toBe(
        'rotary_table_diameter',
      );
    });

    it('validates definition configuration across all 7 data types', () => {
      expect(() =>
        validateDefinitionConfiguration({
          dataType: 'SINGLE_SELECT',
          options: null,
          validationRules: null,
          defaultValue: null,
        }),
      ).toThrow(BadRequestError);

      expect(() =>
        validateDefinitionConfiguration({
          dataType: 'SINGLE_SELECT',
          options: [{ value: 'BOX', label: 'Box', isActive: false }],
          validationRules: null,
          defaultValue: null,
        }),
      ).toThrow(BadRequestError);

      expect(() =>
        validateDefinitionConfiguration({
          dataType: 'NUMBER',
          options: null,
          validationRules: { min: 500, max: 100 },
          defaultValue: null,
        }),
      ).toThrow(BadRequestError);

      expect(() =>
        validateDefinitionConfiguration({
          dataType: 'NUMBER',
          options: null,
          validationRules: { min: 10.5 },
          defaultValue: null,
        }),
      ).toThrow(BadRequestError);

      const singleSelect = validateDefinitionConfiguration({
        dataType: 'SINGLE_SELECT',
        options: [
          { value: 'LINEAR', label: 'Linear Guideway', isActive: true },
          { value: 'BOX', label: 'Box Guideway', isActive: true },
        ],
        validationRules: null,
        defaultValue: 'BOX',
      });
      expect(singleSelect.defaultValue).toBe('BOX');

      const parsedCreate = createMachineAttributeBodySchema.parse({
        label: 'Guideway Type',
        key: 'guideway_type',
        dataType: 'SINGLE_SELECT',
        options: [{ value: 'LINEAR', label: 'Linear', isActive: true }],
      });
      expect(parsedCreate.isVisible).toBe(true);
      expect(parsedCreate.isActive).toBe(true);
    });
  });

  describe('Custom attribute value validation against definitions', () => {
    const defs: MachineAttributeDefinitionDto[] = [
      makeDef({
        key: 'probe_system',
        label: 'Probe System',
        dataType: 'TEXT',
        unit: null,
        isRequired: true,
        validationRules: { maxLength: 30 },
      }),
      makeDef({
        key: 'rotary_table_diameter',
        label: 'Rotary Table Diameter',
        dataType: 'NUMBER',
        unit: 'mm',
        validationRules: { min: 100, max: 1500 },
      }),
      makeDef({
        key: 'positioning_accuracy',
        label: 'Positioning Accuracy',
        dataType: 'DECIMAL',
        unit: 'mm',
        validationRules: { min: 0.001, max: 0.1, decimalPrecision: 3 },
      }),
      makeDef({
        key: 'pallet_changer',
        label: 'Pallet Changer',
        dataType: 'BOOLEAN',
        unit: null,
        defaultValue: false,
        validationRules: null,
      }),
      makeDef({
        key: 'last_calibration_date',
        label: 'Last Calibration Date',
        dataType: 'DATE',
        unit: null,
        validationRules: null,
      }),
      makeDef({
        key: 'guideway_type',
        label: 'Guideway Type',
        dataType: 'SINGLE_SELECT',
        unit: null,
        options: [
          { value: 'LINEAR', label: 'Linear', isActive: true },
          { value: 'BOX', label: 'Box', isActive: true },
          { value: 'HYDROSTATIC', label: 'Hydrostatic (Old)', isActive: false },
        ],
        validationRules: null,
      }),
      makeDef({
        key: 'special_capabilities',
        label: 'Special Capabilities',
        dataType: 'MULTI_SELECT',
        unit: null,
        options: [
          { value: 'HIGH_SPEED', label: 'High Speed', isActive: true },
          { value: 'FIVE_FACE', label: '5-Face', isActive: true },
        ],
        validationRules: null,
      }),
      makeDef({
        key: 'legacy_coolant_pressure',
        label: 'Legacy Coolant Pressure',
        dataType: 'NUMBER',
        isActive: false,
        validationRules: null,
      }),
    ];

    it('validates all 7 data types and applies active defaultValue on create', () => {
      const normalized = validateAndNormalizeMachineCustomAttributes({
        mode: 'create',
        definitions: defs,
        existingAttributes: {},
        incomingAttributes: {
          probe_system: '  Renishaw OMP40  ',
          rotary_table_diameter: 250,
          positioning_accuracy: 0.005,
          last_calibration_date: '2026-11-15',
          guideway_type: 'BOX',
          special_capabilities: ['HIGH_SPEED', 'FIVE_FACE', 'HIGH_SPEED'],
        },
      });

      expect(normalized).toEqual({
        probe_system: 'Renishaw OMP40',
        rotary_table_diameter: 250,
        positioning_accuracy: 0.005,
        pallet_changer: false,
        last_calibration_date: '2026-11-15',
        guideway_type: 'BOX',
        special_capabilities: ['HIGH_SPEED', 'FIVE_FACE'],
      });
    });

    it('rejects missing required fields, unknown keys, invalid numeric values, and invalid dropdowns', () => {
      expect(() =>
        validateAndNormalizeMachineCustomAttributes({
          mode: 'create',
          definitions: defs,
          existingAttributes: {},
          incomingAttributes: {},
        }),
      ).toThrow(ValidationError);

      expect(() =>
        validateAndNormalizeMachineCustomAttributes({
          mode: 'create',
          definitions: defs,
          existingAttributes: {},
          incomingAttributes: { probe_system: 'Renishaw', unknown_key: 123 },
        }),
      ).toThrow(ValidationError);

      // Float in NUMBER
      expect(() =>
        validateAndNormalizeMachineCustomAttributes({
          mode: 'create',
          definitions: defs,
          existingAttributes: {},
          incomingAttributes: { probe_system: 'Renishaw', rotary_table_diameter: 250.5 },
        }),
      ).toThrow(ValidationError);

      // Out of min/max range
      expect(() =>
        validateAndNormalizeMachineCustomAttributes({
          mode: 'create',
          definitions: defs,
          existingAttributes: {},
          incomingAttributes: { probe_system: 'Renishaw', rotary_table_diameter: 50 },
        }),
      ).toThrow(ValidationError);

      // Exceeds decimalPrecision
      expect(() =>
        validateAndNormalizeMachineCustomAttributes({
          mode: 'create',
          definitions: defs,
          existingAttributes: {},
          incomingAttributes: { probe_system: 'Renishaw', positioning_accuracy: 0.0055 },
        }),
      ).toThrow(ValidationError);

      // Inactive or invalid dropdown option
      expect(() =>
        validateAndNormalizeMachineCustomAttributes({
          mode: 'create',
          definitions: defs,
          existingAttributes: {},
          incomingAttributes: { probe_system: 'Renishaw', guideway_type: 'HYDROSTATIC' },
        }),
      ).toThrow(ValidationError);

      // Inactive definition cannot be newly set on create
      expect(() =>
        validateAndNormalizeMachineCustomAttributes({
          mode: 'create',
          definitions: defs,
          existingAttributes: {},
          incomingAttributes: { probe_system: 'Renishaw', legacy_coolant_pressure: 70 },
        }),
      ).toThrow(ValidationError);
    });

    it('preserves existing custom values & inactive historical values on unrelated edits', () => {
      const existing = {
        probe_system: 'Renishaw',
        legacy_coolant_pressure: 70,
        guideway_type: 'HYDROSTATIC',
      };

      // Omitting incomingAttributes preserves everything
      const unchanged = validateAndNormalizeMachineCustomAttributes({
        mode: 'update',
        definitions: defs,
        existingAttributes: existing,
        incomingAttributes: undefined,
      });
      expect(unchanged).toEqual(existing);

      // Updating another field preserves inactive historical field & inactive option if unchanged
      const partialUpdate = validateAndNormalizeMachineCustomAttributes({
        mode: 'update',
        definitions: defs,
        existingAttributes: existing,
        incomingAttributes: {
          rotary_table_diameter: 400,
          legacy_coolant_pressure: 70,
          guideway_type: 'HYDROSTATIC',
        },
      });
      expect(partialUpdate).toEqual({
        probe_system: 'Renishaw',
        legacy_coolant_pressure: 70,
        guideway_type: 'HYDROSTATIC',
        rotary_table_diameter: 400,
      });

      // Changing an inactive definition to a new value is rejected
      expect(() =>
        validateAndNormalizeMachineCustomAttributes({
          mode: 'update',
          definitions: defs,
          existingAttributes: existing,
          incomingAttributes: { legacy_coolant_pressure: 90 },
        }),
      ).toThrow(ValidationError);
    });
  });

  describe('Service RBAC & key/type immutability when used', () => {
    it('enforces RBAC on custom attribute definitions', async () => {
      await expect(
        runAs(USER_ROLES.PROGRAMMER_PLANNER, () =>
          machineAttributesService.createMachineAttribute(
            createMachineAttributeBodySchema.parse({
              label: 'Pallet Changer',
              key: 'pallet_changer',
              dataType: 'BOOLEAN',
            }),
          ),
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(
        runAs(USER_ROLES.SHOP_FLOOR_IC, () =>
          machineAttributesService.listMachineAttributes({}),
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });

    it('blocks changing key or dataType once usageCount > 0', async () => {
      const usedDef = makeDef({
        companyId,
        key: 'rotary_table_diameter',
        dataType: 'NUMBER',
        usageCount: 2,
      });

      const txMock = {
        $queryRaw: vi
          .fn()
          .mockResolvedValueOnce([{ id: usedDef.id }])
          .mockResolvedValueOnce([{ usage_count: 2 }])
          .mockResolvedValueOnce([{ id: usedDef.id }])
          .mockResolvedValueOnce([{ usage_count: 2 }]),
        machineAttributeDefinition: {
          findFirst: vi.fn().mockResolvedValue({
            ...usedDef,
            defaultValue: null,
            options: null,
            validationRules: { min: 100, max: 2000 },
          }),
        },
      };

      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      await expect(
        runAs(USER_ROLES.ADMIN, () =>
          machineAttributesService.updateMachineAttribute(
            usedDef.id,
            updateMachineAttributeBodySchema.parse({ key: 'new_rotary_key' }),
          ),
        ),
      ).rejects.toBeInstanceOf(ConflictError);

      await expect(
        runAs(USER_ROLES.ADMIN, () =>
          machineAttributesService.updateMachineAttribute(
            usedDef.id,
            updateMachineAttributeBodySchema.parse({ dataType: 'TEXT' }),
          ),
        ),
      ).rejects.toBeInstanceOf(ConflictError);
    });
  });

  describe('Planner filter & reference constants', () => {
    it('preserves workbook ISO 513 groups, surface finish options, clearances, and weights', () => {
      expect(ISO_513_MATERIAL_GROUPS.map((g) => g.code)).toEqual([
        'ISO_P',
        'ISO_M',
        'ISO_K',
        'ISO_N',
        'ISO_S',
        'ISO_H',
      ]);
      expect(SURFACE_FINISH_REQUIREMENTS.map((s) => s.code)).toEqual([
        'ROUGHING',
        'STANDARD',
        'FINE_FINISH',
        'MIRROR_PRECISION',
      ]);
      expect(PLANNER_JOB_DEFAULT_CLEARANCES).toEqual({
        clearanceXMm: 50,
        clearanceYMm: 50,
        clearanceZMm: 80,
      });
      expect(PLANNER_RANKING_WEIGHTS.total).toBe(100);
      expect(PLANNER_AXIS_SATISFACTION_MAP.FIVE_AXIS_SIMULTANEOUS).toContain('THREE_AXIS');
      expect(PLANNER_STRUCTURED_MACHINE_FIELDS).toHaveLength(17);
    });
  });
});
