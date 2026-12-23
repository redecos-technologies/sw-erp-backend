import type {
  MachineControllerBrand,
  MachineListItemDto,
  MachineSpindleTaper,
} from '../machines/machines.types.js';
import type { Iso513MaterialGroup } from '../machines/planner-reference.js';
import type { MaterialMatchStatus } from './production-plans.types.js';

export interface MaterialCompatibilityEvaluation {
  materialMatchStatus: MaterialMatchStatus | null;
  materialMatchedReasons: string[];
  materialMismatchedReasons: string[];
  materialMissingSpecs: string[];
}

const ISO_P_RIGID_TAPERS: ReadonlySet<MachineSpindleTaper> = new Set(['BT40', 'BT50']);
const ISO_K_RIGID_TAPERS: ReadonlySet<MachineSpindleTaper> = new Set(['BT40', 'BT50']);
const ISO_S_RIGID_TAPERS: ReadonlySet<MachineSpindleTaper> = new Set([
  'BT40',
  'BT50',
  'HSK_A63',
  'HSK_A100',
]);
const ISO_H_SUITABLE_TAPERS: ReadonlySet<MachineSpindleTaper> = new Set(['HSK_A63', 'BT40']);
const CAPABLE_CONTROLLER_BRANDS: ReadonlySet<MachineControllerBrand> = new Set([
  'FANUC',
  'SIEMENS',
  'MITSUBISHI',
  'HAAS',
  'HEIDENHAIN',
  'BROTHER',
]);

const HIGH_POWER_KW_THRESHOLD = 15;
const HIGH_RPM_THRESHOLD = 12000;

function parseSpindlePowerKw(raw: string | null): number | null {
  if (raw === null) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function evaluateSpindlePowerCheck(
  machine: Pick<MachineListItemDto, 'spindlePowerKw'>,
  materialCode: 'ISO_P' | 'ISO_M' | 'ISO_S',
  matched: string[],
  mismatched: string[],
  missing: string[],
) {
  const power = parseSpindlePowerKw(machine.spindlePowerKw);
  if (power === null) {
    missing.push(
      materialCode === 'ISO_P'
        ? 'Spindle power specification unavailable (kW preference for ISO_P carbon/alloy steels).'
        : `Spindle power specification unavailable (${materialCode} heavy-cut preference; rated spindle torque is not tracked in Machine Master).`,
    );
    return;
  }

  if (power >= HIGH_POWER_KW_THRESHOLD) {
    matched.push(
      materialCode === 'ISO_P'
        ? `Higher spindle power preference satisfied (${machine.spindlePowerKw} kW >= ${HIGH_POWER_KW_THRESHOLD} kW).`
        : `Spindle power capacity preference satisfied (${machine.spindlePowerKw} kW >= ${HIGH_POWER_KW_THRESHOLD} kW; rated torque is not tracked in Machine Master).`,
    );
  } else {
    mismatched.push(
      materialCode === 'ISO_P'
        ? `Spindle power (${machine.spindlePowerKw} kW) is below ISO_P preferred minimum (${HIGH_POWER_KW_THRESHOLD} kW).`
        : `Spindle power (${machine.spindlePowerKw} kW) is below ${materialCode} heavy-cut preference (${HIGH_POWER_KW_THRESHOLD} kW; rated torque is not tracked in Machine Master).`,
    );
  }
}

function evaluateTaperCheck(
  machine: Pick<MachineListItemDto, 'spindleTaper'>,
  allowedTapers: ReadonlySet<MachineSpindleTaper>,
  expectedLabel: string,
  materialCode: Iso513MaterialGroup,
  matched: string[],
  mismatched: string[],
  missing: string[],
) {
  if (!machine.spindleTaper) {
    missing.push(
      `Spindle taper specification unavailable (${expectedLabel} tooling preference for ${materialCode}).`,
    );
    return;
  }

  if (allowedTapers.has(machine.spindleTaper)) {
    matched.push(`Preferred rigid spindle taper satisfied (${machine.spindleTaper}).`);
  } else {
    mismatched.push(
      `Spindle taper (${machine.spindleTaper}) differs from ${materialCode} preferred ${expectedLabel} tooling interfaces.`,
    );
  }
}

function evaluateHighRpmCheck(
  machine: Pick<MachineListItemDto, 'maxSpindleRpm'>,
  materialCode: 'ISO_N' | 'ISO_H',
  matched: string[],
  mismatched: string[],
  missing: string[],
) {
  if (machine.maxSpindleRpm === null) {
    missing.push(
      `Maximum spindle RPM specification unavailable (${HIGH_RPM_THRESHOLD.toLocaleString('en-US')}+ RPM preference for ${materialCode}).`,
    );
    return;
  }

  if (machine.maxSpindleRpm >= HIGH_RPM_THRESHOLD) {
    matched.push(
      `High spindle RPM preference satisfied (${machine.maxSpindleRpm.toLocaleString('en-US')} RPM >= ${HIGH_RPM_THRESHOLD.toLocaleString('en-US')} RPM).`,
    );
  } else {
    mismatched.push(
      `Maximum spindle RPM (${machine.maxSpindleRpm.toLocaleString('en-US')} RPM) is below ${materialCode} high-speed preference (${HIGH_RPM_THRESHOLD.toLocaleString('en-US')} RPM).`,
    );
  }
}

function evaluateTscCheck(
  machine: Pick<MachineListItemDto, 'coolantTypes'>,
  materialCode: 'ISO_M' | 'ISO_S',
  matched: string[],
  mismatched: string[],
  missing: string[],
) {
  if (machine.coolantTypes.length === 0) {
    missing.push(
      `Coolant specification unavailable (Through-Spindle Coolant preference for ${materialCode}).`,
    );
    return;
  }

  if (machine.coolantTypes.includes('THROUGH_SPINDLE_TSC')) {
    matched.push('Through-spindle coolant (TSC) preference satisfied.');
  } else {
    mismatched.push(
      `Through-spindle coolant (THROUGH_SPINDLE_TSC) is preferred for ${materialCode} but not listed on machine.`,
    );
  }
}

/**
 * Evaluates planner-side ISO 513 workpiece material preferences against actual
 * Machine Master specifications. Never produces hard safety failures or numerical ranking scores.
 */
export function evaluateMaterialCompatibility(
  machine: Pick<
    MachineListItemDto,
    'spindlePowerKw' | 'spindleTaper' | 'coolantTypes' | 'maxSpindleRpm' | 'controllerBrand'
  >,
  materialGroup: Iso513MaterialGroup | undefined,
): MaterialCompatibilityEvaluation {
  if (!materialGroup) {
    return {
      materialMatchStatus: null,
      materialMatchedReasons: [],
      materialMismatchedReasons: [],
      materialMissingSpecs: [],
    };
  }

  const matched: string[] = [];
  const mismatched: string[] = [];
  const missing: string[] = [];

  switch (materialGroup) {
    case 'ISO_P': {
      evaluateSpindlePowerCheck(machine, 'ISO_P', matched, mismatched, missing);
      evaluateTaperCheck(machine, ISO_P_RIGID_TAPERS, 'BT40/BT50', 'ISO_P', matched, mismatched, missing);
      break;
    }
    case 'ISO_M': {
      evaluateTscCheck(machine, 'ISO_M', matched, mismatched, missing);
      evaluateSpindlePowerCheck(machine, 'ISO_M', matched, mismatched, missing);
      break;
    }
    case 'ISO_K': {
      evaluateTaperCheck(machine, ISO_K_RIGID_TAPERS, 'BT40/BT50', 'ISO_K', matched, mismatched, missing);
      if (machine.coolantTypes.length === 0) {
        missing.push(
          'Coolant specification unavailable (Air Blast / Flood coolant preference for ISO_K cast iron).',
        );
      } else {
        const present = (['AIR_BLAST', 'FLOOD'] as const).filter((c) =>
          machine.coolantTypes.includes(c),
        );
        if (present.length > 0) {
          matched.push(`Suitable cast-iron coolant preference satisfied (${present.join(', ')}).`);
        } else {
          mismatched.push(
            'Machine lacks preferred Air Blast or Flood coolant for ISO_K cast iron.',
          );
        }
      }
      break;
    }
    case 'ISO_N': {
      evaluateHighRpmCheck(machine, 'ISO_N', matched, mismatched, missing);
      break;
    }
    case 'ISO_S': {
      evaluateTscCheck(machine, 'ISO_S', matched, mismatched, missing);
      evaluateSpindlePowerCheck(machine, 'ISO_S', matched, mismatched, missing);
      evaluateTaperCheck(
        machine,
        ISO_S_RIGID_TAPERS,
        'BT40/BT50/HSK-A63/HSK-A100',
        'ISO_S',
        matched,
        mismatched,
        missing,
      );
      break;
    }
    case 'ISO_H': {
      evaluateHighRpmCheck(machine, 'ISO_H', matched, mismatched, missing);
      evaluateTaperCheck(
        machine,
        ISO_H_SUITABLE_TAPERS,
        'HSK-A63/BT40',
        'ISO_H',
        matched,
        mismatched,
        missing,
      );
      if (!machine.controllerBrand) {
        missing.push(
          'Controller brand specification unavailable (capable CNC controller preference for ISO_H hardened steels).',
        );
      } else if (CAPABLE_CONTROLLER_BRANDS.has(machine.controllerBrand)) {
        matched.push(
          `Capable CNC controller preference satisfied (${machine.controllerBrand}; controller look-ahead options are not tracked separately).`,
        );
      } else {
        mismatched.push(
          `Controller brand (${machine.controllerBrand}) is outside standard CNC controller brands preferred for ISO_H hardened steels.`,
        );
      }
      break;
    }
  }

  let materialMatchStatus: MaterialMatchStatus;
  if (mismatched.length === 0 && missing.length === 0) {
    materialMatchStatus = 'MATCH';
  } else if (matched.length > 0) {
    materialMatchStatus = 'PARTIAL_MATCH';
  } else if (mismatched.length > 0) {
    materialMatchStatus = 'MISMATCH';
  } else {
    materialMatchStatus = 'INSUFFICIENT_SPECS';
  }

  return {
    materialMatchStatus,
    materialMatchedReasons: matched,
    materialMismatchedReasons: mismatched,
    materialMissingSpecs: missing,
  };
}
