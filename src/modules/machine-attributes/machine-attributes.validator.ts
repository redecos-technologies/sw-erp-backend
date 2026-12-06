import { BadRequestError, ValidationError } from '../../shared/errors/index.js';
import type {
  MachineAttributeDataType,
  MachineAttributeDefinitionDto,
  MachineAttributeOption,
  MachineAttributeValidationRules,
  MachineCustomAttributesMap,
} from './machine-attributes.types.js';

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

function countDecimalPlaces(num: number): number {
  const str = String(num);
  if (str.includes('e-') || str.includes('E-')) {
    const [, exp] = str.toLowerCase().split('e-');
    return Number(exp ?? 0);
  }
  const dotIdx = str.indexOf('.');
  return dotIdx === -1 ? 0 : str.length - dotIdx - 1;
}

function isEmptyAttributeValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string' && value.trim() === '') return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
}

function areAttributeValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, idx) => v === b[idx]);
  }
  return false;
}

/**
 * Validates and normalizes `options`, `validationRules`, and `defaultValue`
 * consistently against a custom attribute definition's `dataType`.
 */
export function validateDefinitionConfiguration(params: {
  dataType: MachineAttributeDataType;
  options: MachineAttributeOption[] | null;
  validationRules: MachineAttributeValidationRules | null;
  defaultValue: unknown;
}): {
  options: MachineAttributeOption[] | null;
  validationRules: MachineAttributeValidationRules | null;
  defaultValue: unknown;
} {
  const { dataType } = params;
  const rawOptions = params.options ?? null;
  const rawRules = params.validationRules ?? null;
  const isSelectType = dataType === 'SINGLE_SELECT' || dataType === 'MULTI_SELECT';

  let normalizedOptions: MachineAttributeOption[] | null = null;
  if (isSelectType) {
    if (!rawOptions || rawOptions.length === 0) {
      throw new BadRequestError(
        `Dropdown options are required for ${dataType} machine attributes.`,
      );
    }
    const seen = new Set<string>();
    for (const opt of rawOptions) {
      const normKey = opt.value.trim().toLowerCase();
      if (seen.has(normKey)) {
        throw new BadRequestError(`Duplicate option value "${opt.value}" is not allowed.`);
      }
      seen.add(normKey);
    }
    if (!rawOptions.some((o) => o.isActive)) {
      throw new BadRequestError('At least one dropdown option must remain active.');
    }
    normalizedOptions = rawOptions.map((o) => ({
      value: o.value.trim(),
      label: o.label.trim(),
      isActive: o.isActive,
    }));
  } else if (rawOptions && rawOptions.length > 0) {
    throw new BadRequestError(`Dropdown options are not applicable to ${dataType} attributes.`);
  }

  let normalizedRules: MachineAttributeValidationRules | null = null;
  if (rawRules) {
    const cleaned: MachineAttributeValidationRules = {};
    if (rawRules.min !== undefined && rawRules.min !== null) {
      if (dataType !== 'NUMBER' && dataType !== 'DECIMAL') {
        throw new BadRequestError(`Minimum value rule is not supported for ${dataType}.`);
      }
      if (dataType === 'NUMBER' && !Number.isInteger(rawRules.min)) {
        throw new BadRequestError('Minimum value for NUMBER attributes must be a whole integer.');
      }
      cleaned.min = rawRules.min;
    }
    if (rawRules.max !== undefined && rawRules.max !== null) {
      if (dataType !== 'NUMBER' && dataType !== 'DECIMAL') {
        throw new BadRequestError(`Maximum value rule is not supported for ${dataType}.`);
      }
      if (dataType === 'NUMBER' && !Number.isInteger(rawRules.max)) {
        throw new BadRequestError('Maximum value for NUMBER attributes must be a whole integer.');
      }
      cleaned.max = rawRules.max;
    }
    if (
      cleaned.min !== undefined &&
      cleaned.min !== null &&
      cleaned.max !== undefined &&
      cleaned.max !== null &&
      cleaned.min > cleaned.max
    ) {
      throw new BadRequestError('Maximum value must be greater than or equal to minimum value.');
    }
    if (rawRules.decimalPrecision !== undefined && rawRules.decimalPrecision !== null) {
      if (dataType !== 'DECIMAL') {
        throw new BadRequestError('Decimal precision is only supported for DECIMAL attributes.');
      }
      cleaned.decimalPrecision = rawRules.decimalPrecision;
    }
    if (rawRules.maxLength !== undefined && rawRules.maxLength !== null) {
      if (dataType !== 'TEXT') {
        throw new BadRequestError('Maximum text length is only supported for TEXT attributes.');
      }
      cleaned.maxLength = rawRules.maxLength;
    }
    if (Object.keys(cleaned).length > 0) {
      normalizedRules = cleaned;
    }
  }

  let normalizedDefault: unknown = null;
  if (!isEmptyAttributeValue(params.defaultValue)) {
    normalizedDefault = validateSingleAttributeValue(
      {
        key: 'defaultValue',
        label: 'Default value',
        dataType,
        options: normalizedOptions,
        validationRules: normalizedRules,
      },
      params.defaultValue,
      undefined,
      false,
    );
  }

  return {
    options: normalizedOptions,
    validationRules: normalizedRules,
    defaultValue: normalizedDefault,
  };
}

function validateSingleAttributeValue(
  def: Pick<
    MachineAttributeDefinitionDto,
    'key' | 'label' | 'dataType' | 'options' | 'validationRules'
  >,
  rawValue: unknown,
  previousValue: unknown,
  allowHistoricalOptionIfUnchanged: boolean,
): unknown {
  const rules = def.validationRules;

  switch (def.dataType) {
    case 'TEXT': {
      if (typeof rawValue !== 'string') {
        throw new ValidationError(`"${def.label}" must be text.`, {
          [def.key]: [`"${def.label}" must be a text string.`],
        });
      }
      const trimmed = rawValue.trim();
      const maxLen = rules?.maxLength ?? 2000;
      if (trimmed.length > maxLen) {
        throw new ValidationError(`"${def.label}" exceeds maximum length of ${maxLen}.`, {
          [def.key]: [`Must be at most ${maxLen} characters.`],
        });
      }
      return trimmed;
    }

    case 'NUMBER': {
      const parsed =
        typeof rawValue === 'number'
          ? rawValue
          : typeof rawValue === 'string' && rawValue.trim() !== ''
            ? Number(rawValue.trim())
            : Number.NaN;
      if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
        throw new ValidationError(`"${def.label}" must be a whole number.`, {
          [def.key]: [`"${def.label}" must be a whole integer.`],
        });
      }
      if (rules?.min !== undefined && rules.min !== null && parsed < rules.min) {
        throw new ValidationError(`"${def.label}" must be at least ${rules.min}.`, {
          [def.key]: [`Must be at least ${rules.min}.`],
        });
      }
      if (rules?.max !== undefined && rules.max !== null && parsed > rules.max) {
        throw new ValidationError(`"${def.label}" must be at most ${rules.max}.`, {
          [def.key]: [`Must be at most ${rules.max}.`],
        });
      }
      return parsed;
    }

    case 'DECIMAL': {
      const parsed =
        typeof rawValue === 'number'
          ? rawValue
          : typeof rawValue === 'string' && rawValue.trim() !== ''
            ? Number(rawValue.trim())
            : Number.NaN;
      if (!Number.isFinite(parsed)) {
        throw new ValidationError(`"${def.label}" must be a valid decimal number.`, {
          [def.key]: [`"${def.label}" must be a valid number.`],
        });
      }
      if (
        rules?.decimalPrecision !== undefined &&
        rules.decimalPrecision !== null &&
        countDecimalPlaces(parsed) > rules.decimalPrecision
      ) {
        throw new ValidationError(
          `"${def.label}" allows at most ${rules.decimalPrecision} decimal places.`,
          {
            [def.key]: [`Allows at most ${rules.decimalPrecision} decimal places.`],
          },
        );
      }
      if (rules?.min !== undefined && rules.min !== null && parsed < rules.min) {
        throw new ValidationError(`"${def.label}" must be at least ${rules.min}.`, {
          [def.key]: [`Must be at least ${rules.min}.`],
        });
      }
      if (rules?.max !== undefined && rules.max !== null && parsed > rules.max) {
        throw new ValidationError(`"${def.label}" must be at most ${rules.max}.`, {
          [def.key]: [`Must be at most ${rules.max}.`],
        });
      }
      return parsed;
    }

    case 'BOOLEAN': {
      if (typeof rawValue !== 'boolean') {
        throw new ValidationError(`"${def.label}" must be true or false.`, {
          [def.key]: [`"${def.label}" must be a boolean value.`],
        });
      }
      return rawValue;
    }

    case 'DATE': {
      if (typeof rawValue !== 'string' || !isValidIsoDateOnly(rawValue.trim())) {
        throw new ValidationError(`"${def.label}" must be a valid YYYY-MM-DD date.`, {
          [def.key]: [`Must be a valid YYYY-MM-DD calendar date.`],
        });
      }
      return rawValue.trim();
    }

    case 'SINGLE_SELECT': {
      if (typeof rawValue !== 'string') {
        throw new ValidationError(`"${def.label}" must be a valid option value.`, {
          [def.key]: [`Select a valid option.`],
        });
      }
      const val = rawValue.trim();
      const options = def.options ?? [];
      const activeValues = new Set(options.filter((o) => o.isActive).map((o) => o.value));
      const allValues = new Set(options.map((o) => o.value));

      const isUnchangedHistorical =
        allowHistoricalOptionIfUnchanged &&
        typeof previousValue === 'string' &&
        previousValue === val &&
        allValues.has(val);

      if (!activeValues.has(val) && !isUnchangedHistorical) {
        throw new ValidationError(
          `"${val}" is not an active option for "${def.label}".`,
          {
            [def.key]: [`"${val}" is not an active option.`],
          },
        );
      }
      return val;
    }

    case 'MULTI_SELECT': {
      if (!Array.isArray(rawValue) || !rawValue.every((item) => typeof item === 'string')) {
        throw new ValidationError(`"${def.label}" must be a list of option values.`, {
          [def.key]: [`Must be an array of option values.`],
        });
      }
      const uniqueValues = Array.from(new Set(rawValue.map((v) => v.trim()).filter(Boolean)));
      const options = def.options ?? [];
      const activeValues = new Set(options.filter((o) => o.isActive).map((o) => o.value));
      const allValues = new Set(options.map((o) => o.value));
      const prevSet = new Set(
        Array.isArray(previousValue)
          ? previousValue.filter((v): v is string => typeof v === 'string')
          : [],
      );

      for (const item of uniqueValues) {
        const isPreservedHistorical =
          allowHistoricalOptionIfUnchanged && prevSet.has(item) && allValues.has(item);
        if (!activeValues.has(item) && !isPreservedHistorical) {
          throw new ValidationError(
            `"${item}" is not an active option for "${def.label}".`,
            {
              [def.key]: [`"${item}" is not an active option.`],
            },
          );
        }
      }
      return uniqueValues;
    }
  }
}

/**
 * Validates and normalizes `Machine.customAttributes` against tenant definitions.
 *
 * Rules:
 * - Rejects unknown keys not registered in `definitions`.
 * - Rejects newly assigning values to inactive definitions, while preserving existing
 *   historical values when unrelated machine fields or other attributes are edited.
 * - Enforces `isRequired` on all active definitions (applying `defaultValue` on create
 *   only if omitted and `defaultValue !== null`).
 * - Validates types, min/max, decimal precision, maxLength, and active dropdown options.
 */
export function validateAndNormalizeMachineCustomAttributes(params: {
  mode: 'create' | 'update';
  definitions: readonly MachineAttributeDefinitionDto[];
  existingAttributes: MachineCustomAttributesMap;
  incomingAttributes: MachineCustomAttributesMap | undefined;
}): MachineCustomAttributesMap {
  const { mode, definitions, existingAttributes, incomingAttributes } = params;

  if (mode === 'update' && incomingAttributes === undefined) {
    return { ...existingAttributes };
  }

  const defByKey = new Map(definitions.map((d) => [d.key, d]));
  const result: MachineCustomAttributesMap = mode === 'update' ? { ...existingAttributes } : {};

  if (incomingAttributes !== undefined) {
    for (const [rawKey, rawVal] of Object.entries(incomingAttributes)) {
      const def = defByKey.get(rawKey);
      if (!def) {
        throw new ValidationError(`Unknown custom machine attribute key "${rawKey}".`, {
          [`customAttributes.${rawKey}`]: [`Unknown custom attribute key "${rawKey}".`],
        });
      }

      const prevValue = existingAttributes[rawKey];

      // Clearing an attribute value
      if (isEmptyAttributeValue(rawVal)) {
        if (def.isActive && def.isRequired) {
          throw new ValidationError(`"${def.label}" is required.`, {
            [`customAttributes.${def.key}`]: [`"${def.label}" is required.`],
          });
        }
        delete result[def.key];
        continue;
      }

      // Inactive definition handling
      if (!def.isActive) {
        if (mode === 'create') {
          throw new ValidationError(
            `Custom attribute "${def.label}" is inactive and cannot be set on new machines.`,
            {
              [`customAttributes.${def.key}`]: [`"${def.label}" is inactive.`],
            },
          );
        }
        if (areAttributeValuesEqual(rawVal, prevValue)) {
          result[def.key] = prevValue;
          continue;
        }
        throw new ValidationError(
          `Custom attribute "${def.label}" is inactive and cannot be changed to a new value.`,
          {
            [`customAttributes.${def.key}`]: [
              `"${def.label}" is inactive; keep the existing value or clear it.`,
            ],
          },
        );
      }

      result[def.key] = validateSingleAttributeValue(
        def,
        rawVal,
        prevValue,
        mode === 'update',
      );
    }
  }

  // On create, populate defaults for omitted active fields if defaultValue is configured
  if (mode === 'create') {
    for (const def of definitions) {
      if (!def.isActive) continue;
      if (result[def.key] === undefined && !isEmptyAttributeValue(def.defaultValue)) {
        result[def.key] = def.defaultValue;
      }
    }
  }

  // Enforce required active fields across final merged attributes
  for (const def of definitions) {
    if (!def.isActive || !def.isRequired) continue;
    if (isEmptyAttributeValue(result[def.key])) {
      throw new ValidationError(`"${def.label}" is required.`, {
        [`customAttributes.${def.key}`]: [`"${def.label}" is required.`],
      });
    }
  }

  return result;
}
