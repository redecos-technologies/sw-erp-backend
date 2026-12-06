import { ValidationError } from '../../shared/errors/index.js';
import type {
  MachineAttributeDataType,
  MachineAttributeDefinitionDto,
  MachineAttributeOption,
} from '../machine-attributes/machine-attributes.types.js';
import {
  OPERATORS_BY_DATA_TYPE,
  STANDARD_MACHINE_FILTER_FIELD_MAP,
  type MachineFilterCondition,
  type MachineFilterConfig,
  type MachineFilterOperator,
  type MachineFilterWarning,
} from './machine-filters.types.js';

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDateOnly(value: string): boolean {
  if (!DATE_ONLY_REGEX.test(value)) {
    return false;
  }
  const [yStr, mStr, dStr] = value.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function parseFiniteNumber(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string' && raw.trim() !== '') return Number(raw.trim());
  return Number.NaN;
}

function validateConditionValue(params: {
  path: string;
  label: string;
  dataType: MachineAttributeDataType;
  operator: MachineFilterOperator;
  rawValue: unknown;
  options?: readonly { value: string; label: string; isActive?: boolean }[];
  requireActiveOptions: boolean;
}): unknown {
  const { path, label, dataType, operator, rawValue, options, requireActiveOptions } = params;

  switch (dataType) {
    case 'TEXT': {
      if (typeof rawValue !== 'string' || rawValue.trim() === '') {
        throw new ValidationError(`"${label}" requires a non-empty text value.`, {
          [path]: ['Enter a non-empty text value.'],
        });
      }
      const trimmed = rawValue.trim();
      if (trimmed.length > 200) {
        throw new ValidationError(`"${label}" filter text must be at most 200 characters.`, {
          [path]: ['Must be at most 200 characters.'],
        });
      }
      return trimmed;
    }

    case 'NUMBER':
    case 'DECIMAL': {
      const mustBeInt = dataType === 'NUMBER';
      if (operator === 'BETWEEN') {
        if (rawValue === null || typeof rawValue !== 'object' || Array.isArray(rawValue)) {
          throw new ValidationError(`"${label}" BETWEEN requires { min, max }.`, {
            [path]: ['Provide both minimum and maximum values.'],
          });
        }
        const obj = rawValue as Record<string, unknown>;
        const min = parseFiniteNumber(obj['min']);
        const max = parseFiniteNumber(obj['max']);
        if (!Number.isFinite(min) || !Number.isFinite(max)) {
          throw new ValidationError(`"${label}" range bounds must be valid numbers.`, {
            [path]: ['Minimum and maximum values must be valid numbers.'],
          });
        }
        if (mustBeInt && (!Number.isInteger(min) || !Number.isInteger(max))) {
          throw new ValidationError(`"${label}" range bounds must be whole numbers.`, {
            [path]: ['Minimum and maximum values must be whole numbers.'],
          });
        }
        if (min > max) {
          throw new ValidationError(`"${label}" minimum cannot exceed maximum.`, {
            [path]: ['Minimum value must be less than or equal to maximum value.'],
          });
        }
        return { min, max };
      }

      const num = parseFiniteNumber(rawValue);
      if (!Number.isFinite(num)) {
        throw new ValidationError(`"${label}" requires a valid number.`, {
          [path]: ['Enter a valid numeric value.'],
        });
      }
      if (mustBeInt && !Number.isInteger(num)) {
        throw new ValidationError(`"${label}" requires a whole number.`, {
          [path]: ['Enter a whole integer value.'],
        });
      }
      return num;
    }

    case 'BOOLEAN': {
      if (rawValue !== undefined && rawValue !== null && typeof rawValue !== 'boolean') {
        throw new ValidationError(`"${label}" boolean operator does not accept arbitrary values.`, {
          [path]: ['Invalid value for boolean operator.'],
        });
      }
      return undefined;
    }

    case 'DATE': {
      if (operator === 'BETWEEN') {
        if (rawValue === null || typeof rawValue !== 'object' || Array.isArray(rawValue)) {
          throw new ValidationError(`"${label}" BETWEEN requires { from, to } dates.`, {
            [path]: ['Provide both start and end dates.'],
          });
        }
        const obj = rawValue as Record<string, unknown>;
        const from = typeof obj['from'] === 'string' ? obj['from'].trim() : '';
        const to = typeof obj['to'] === 'string' ? obj['to'].trim() : '';
        if (!isValidIsoDateOnly(from) || !isValidIsoDateOnly(to)) {
          throw new ValidationError(`"${label}" dates must be valid YYYY-MM-DD dates.`, {
            [path]: ['Both dates must be valid YYYY-MM-DD calendar dates.'],
          });
        }
        if (from > to) {
          throw new ValidationError(`"${label}" start date cannot follow end date.`, {
            [path]: ['Start date must be on or before end date.'],
          });
        }
        return { from, to };
      }

      const dateStr = typeof rawValue === 'string' ? rawValue.trim() : '';
      if (!isValidIsoDateOnly(dateStr)) {
        throw new ValidationError(`"${label}" requires a valid YYYY-MM-DD date.`, {
          [path]: ['Enter a valid YYYY-MM-DD calendar date.'],
        });
      }
      return dateStr;
    }

    case 'SINGLE_SELECT': {
      if (typeof rawValue !== 'string' || rawValue.trim() === '') {
        throw new ValidationError(`"${label}" requires selecting an option.`, {
          [path]: ['Select a valid option.'],
        });
      }
      const val = rawValue.trim();
      const allowedSet = new Set(
        (options ?? [])
          .filter((o) => !requireActiveOptions || o.isActive !== false)
          .map((o) => o.value),
      );
      if (allowedSet.size > 0 && !allowedSet.has(val)) {
        throw new ValidationError(`"${val}" is not a valid option for "${label}".`, {
          [path]: [`"${val}" is not a valid active option.`],
        });
      }
      return val;
    }

    case 'MULTI_SELECT': {
      const allowedSet = new Set(
        (options ?? [])
          .filter((o) => !requireActiveOptions || o.isActive !== false)
          .map((o) => o.value),
      );

      if (operator === 'CONTAINS') {
        const single =
          typeof rawValue === 'string'
            ? rawValue.trim()
            : Array.isArray(rawValue) && rawValue.length === 1 && typeof rawValue[0] === 'string'
              ? rawValue[0].trim()
              : '';
        if (!single) {
          throw new ValidationError(`"${label}" CONTAINS requires selecting one option.`, {
            [path]: ['Select an option value.'],
          });
        }
        if (allowedSet.size > 0 && !allowedSet.has(single)) {
          throw new ValidationError(`"${single}" is not a valid option for "${label}".`, {
            [path]: [`"${single}" is not a valid active option.`],
          });
        }
        return single;
      }

      if (!Array.isArray(rawValue) || !rawValue.every((v) => typeof v === 'string')) {
        throw new ValidationError(`"${label}" requires an array of option values.`, {
          [path]: ['Select at least one option.'],
        });
      }
      const unique = Array.from(new Set(rawValue.map((v) => v.trim()).filter(Boolean)));
      if (unique.length === 0) {
        throw new ValidationError(`"${label}" requires at least one selected option.`, {
          [path]: ['Select at least one option.'],
        });
      }
      for (const item of unique) {
        if (allowedSet.size > 0 && !allowedSet.has(item)) {
          throw new ValidationError(`"${item}" is not a valid option for "${label}".`, {
            [path]: [`"${item}" is not a valid active option.`],
          });
        }
      }
      return unique;
    }
  }
}

function conditionSignature(c: MachineFilterCondition): string {
  return JSON.stringify({
    source: c.source,
    field: c.field,
    operator: c.operator,
    value: c.value ?? null,
  });
}

export interface ValidatedFilterResult {
  filterConfig: MachineFilterConfig;
  warnings: MachineFilterWarning[];
}

/**
 * Validates a structured MachineFilterConfig against standardized Machine columns
 * and the current tenant's custom machine attribute definitions.
 */
export function validateAndInspectMachineFilter(params: {
  filterConfig: MachineFilterConfig;
  definitions: readonly MachineAttributeDefinitionDto[];
  mode: 'strict' | 'saved-apply' | 'saved-update';
  previousConditions?: readonly MachineFilterCondition[];
}): ValidatedFilterResult {
  const { filterConfig, definitions, mode, previousConditions } = params;
  const defByKey = new Map(definitions.map((d) => [d.key, d]));
  const prevSigs = new Set((previousConditions ?? []).map(conditionSignature));
  const warnings: MachineFilterWarning[] = [];
  const normalizedConditions: MachineFilterCondition[] = [];

  for (let idx = 0; idx < filterConfig.conditions.length; idx++) {
    const cond = filterConfig.conditions[idx]!;
    const path = `filterConfig.conditions.${idx}`;

    if (cond.source === 'STANDARD') {
      const meta = STANDARD_MACHINE_FILTER_FIELD_MAP.get(cond.field);
      if (!meta) {
        throw new ValidationError(`Unsupported standard machine filter field "${cond.field}".`, {
          [`${path}.field`]: [`Unknown standard machine field "${cond.field}".`],
        });
      }

      const allowedOps = OPERATORS_BY_DATA_TYPE[meta.dataType];
      if (!allowedOps.includes(cond.operator)) {
        throw new ValidationError(
          `Operator "${cond.operator}" is not valid for field "${meta.label}" (${meta.dataType}).`,
          {
            [`${path}.operator`]: [`Operator "${cond.operator}" is not valid for ${meta.dataType}.`],
          },
        );
      }

      const normalizedValue = validateConditionValue({
        path: `${path}.value`,
        label: meta.label,
        dataType: meta.dataType,
        operator: cond.operator,
        rawValue: cond.value,
        ...(meta.options ? { options: meta.options } : {}),
        requireActiveOptions: true,
      });

      normalizedConditions.push({
        source: 'STANDARD',
        field: meta.field,
        operator: cond.operator,
        ...(normalizedValue !== undefined ? { value: normalizedValue } : {}),
      });
      continue;
    }

    // CUSTOM attribute validation
    const def = defByKey.get(cond.field);
    if (!def) {
      if (mode === 'saved-apply') {
        warnings.push({
          field: cond.field,
          label: cond.field,
          reason: 'MISSING_ATTRIBUTE',
          message: `Saved filter references missing custom attribute "${cond.field}".`,
        });
        normalizedConditions.push(cond);
        continue;
      }
      throw new ValidationError(`Unknown custom machine attribute "${cond.field}".`, {
        [`${path}.field`]: [`Unknown custom attribute "${cond.field}".`],
      });
    }

    const isUnchangedSavedCondition =
      mode === 'saved-update' && prevSigs.has(conditionSignature(cond));
    const allowInactiveInMode = mode === 'saved-apply' || isUnchangedSavedCondition;

    if (!def.isActive) {
      if (!allowInactiveInMode) {
        throw new ValidationError(
          `Custom attribute "${def.label}" is inactive and cannot be used in new filter conditions.`,
          {
            [`${path}.field`]: [`Custom attribute "${def.label}" is inactive.`],
          },
        );
      }
      warnings.push({
        field: def.key,
        label: def.label,
        reason: 'INACTIVE_ATTRIBUTE',
        message: `Custom field "${def.label}" is inactive; historical machine values are still evaluated.`,
      });
    } else if (!def.isFilterable) {
      if (!allowInactiveInMode) {
        throw new ValidationError(
          `Custom attribute "${def.label}" is not marked as filterable.`,
          {
            [`${path}.field`]: [`Custom attribute "${def.label}" is not filterable.`],
          },
        );
      }
      warnings.push({
        field: def.key,
        label: def.label,
        reason: 'NON_FILTERABLE_ATTRIBUTE',
        message: `Custom field "${def.label}" is no longer marked filterable.`,
      });
    }

    const allowedOps = OPERATORS_BY_DATA_TYPE[def.dataType];
    if (!allowedOps.includes(cond.operator)) {
      throw new ValidationError(
        `Operator "${cond.operator}" is not valid for "${def.label}" (${def.dataType}).`,
        {
          [`${path}.operator`]: [`Operator "${cond.operator}" is not valid for ${def.dataType}.`],
        },
      );
    }

    const opts: readonly MachineAttributeOption[] | undefined = def.options ?? undefined;
    const normalizedValue = validateConditionValue({
      path: `${path}.value`,
      label: def.label,
      dataType: def.dataType,
      operator: cond.operator,
      rawValue: cond.value,
      ...(opts ? { options: opts } : {}),
      requireActiveOptions: !allowInactiveInMode,
    });

    normalizedConditions.push({
      source: 'CUSTOM',
      field: def.key,
      operator: cond.operator,
      ...(normalizedValue !== undefined ? { value: normalizedValue } : {}),
    });
  }

  return {
    filterConfig: {
      logic: filterConfig.logic,
      conditions: normalizedConditions,
    },
    warnings,
  };
}

/**
 * Computes non-throwing warnings for an already-persisted saved filter set
 * against current company attribute definitions.
 */
export function inspectSavedFilterSetWarnings(
  filterConfig: MachineFilterConfig,
  definitions: readonly MachineAttributeDefinitionDto[],
): MachineFilterWarning[] {
  const defByKey = new Map(definitions.map((d) => [d.key, d]));
  const warnings: MachineFilterWarning[] = [];

  for (const cond of filterConfig.conditions) {
    if (cond.source !== 'CUSTOM') continue;
    const def = defByKey.get(cond.field);
    if (!def) {
      warnings.push({
        field: cond.field,
        label: cond.field,
        reason: 'MISSING_ATTRIBUTE',
        message: `Custom field "${cond.field}" no longer exists.`,
      });
    } else if (!def.isActive) {
      warnings.push({
        field: def.key,
        label: def.label,
        reason: 'INACTIVE_ATTRIBUTE',
        message: `Custom field "${def.label}" is inactive; remove or replace it to update filter semantics.`,
      });
    } else if (!def.isFilterable) {
      warnings.push({
        field: def.key,
        label: def.label,
        reason: 'NON_FILTERABLE_ATTRIBUTE',
        message: `Custom field "${def.label}" is not marked filterable.`,
      });
    }
  }

  return warnings;
}
