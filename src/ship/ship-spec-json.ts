// 舰种规格（ShipClassSpec）的 JSON 校验、序列化与反序列化工具。
// 用于确保所有内置舰种与未来编辑器/数据库中的自定义蓝图均可 100% 无损 JSON 往返并拦截脏数据。
import { checkShipDeckInterference } from "./deck-layout";
import type { ShipHullModuleSpec } from "./hull-spec";
import { SHIP_SPEC_SCHEMA_VERSION, type ShipClassSpec, type ShipTurretVariant } from "./ship-class";

export interface ShipSpecValidateResult {
  ok: boolean;
  errors: string[];
}

const VALID_TURRET_VARIANTS = new Set<ShipTurretVariant>(["heavy", "twin", "light", "single127", "twin127", "triple152", "triple203"]);

const VALID_MODULE_KINDS = new Set<ShipHullModuleSpec["kind"]>([
  "bridge",
  "funnel",
  "mast",
  "torpedoPod",
  "breakwater",
  "secondaryTurret",
  "floatplane",
  "box",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFinitePositive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function validateTurrets(turrets: unknown, moduleIds: ReadonlySet<string>, errors: string[]): void {
  if (!Array.isArray(turrets)) {
    errors.push("[ShipSpec] turrets 必须是数组");
    return;
  }
  for (let i = 0; i < turrets.length; i++) {
    const t = turrets[i];
    if (!isRecord(t)) {
      errors.push(`[ShipSpec] turrets[${i}] 必须是对象`);
      continue;
    }
    if (!isFiniteNumber(t.offsetRatio) || Math.abs(t.offsetRatio) > 0.6) {
      errors.push(`[ShipSpec] turrets[${i}].offsetRatio 必须在 [-0.6, 0.6] 内`);
    }
    if (!isFinitePositive(t.scale)) {
      errors.push(`[ShipSpec] turrets[${i}].scale 必须是正数`);
    }
    if (t.variant !== undefined && (typeof t.variant !== "string" || !VALID_TURRET_VARIANTS.has(t.variant as ShipTurretVariant))) {
      errors.push(`[ShipSpec] turrets[${i}].variant "${String(t.variant)}" 非法`);
    }
    if (t.halfArcDeg !== undefined && (!isFinitePositive(t.halfArcDeg) || t.halfArcDeg > 180)) {
      errors.push(`[ShipSpec] turrets[${i}].halfArcDeg 必须在 (0, 180] 度内`);
    }
    if (t.facing !== undefined && t.facing !== "forward" && t.facing !== "aft") {
      errors.push(`[ShipSpec] turrets[${i}].facing "${String(t.facing)}" 非法`);
    }
    if (t.mountOn !== undefined && (typeof t.mountOn !== "string" || !moduleIds.has(t.mountOn))) {
      errors.push(`[ShipSpec] turrets[${i}].mountOn "${String(t.mountOn)}" 未找到对应甲板模块 id`);
    }
    if (t.pedestal !== undefined && t.pedestal !== "auto" && t.pedestal !== "none" && !isRecord(t.pedestal)) {
      errors.push(`[ShipSpec] turrets[${i}].pedestal 必须是 "auto" | "none" 或微调参数对象`);
    }
  }
}

function validateHull(hull: unknown, errors: string[]): Set<string> {
  const declaredIds = new Set<string>();
  if (!isRecord(hull)) {
    errors.push("[ShipSpec] hull 必须是对象");
    return declaredIds;
  }
  for (const field of ["bowLength", "draft", "waterlineHeight", "freeboard", "deckThick", "barbetteHeight"] as const) {
    if (!isFinitePositive(hull[field])) {
      errors.push(`[ShipSpec] hull.${field} 必须是正数`);
    }
  }
  if (!Array.isArray(hull.modules)) {
    errors.push("[ShipSpec] hull.modules 必须是数组");
    return declaredIds;
  }

  for (let i = 0; i < hull.modules.length; i++) {
    const mod = hull.modules[i];
    if (!isRecord(mod)) {
      errors.push(`[ShipSpec] hull.modules[${i}] 必须是对象`);
      continue;
    }
    if (typeof mod.kind !== "string" || !VALID_MODULE_KINDS.has(mod.kind as ShipHullModuleSpec["kind"])) {
      errors.push(`[ShipSpec] hull.modules[${i}].kind "${String(mod.kind)}" 非法`);
    }
    if (!isFiniteNumber(mod.xRatio)) {
      errors.push(`[ShipSpec] hull.modules[${i}].xRatio 必须是有限数字`);
    }
    if (typeof mod.id === "string" && mod.id.length > 0) {
      if (declaredIds.has(mod.id)) {
        errors.push(`[ShipSpec] hull.modules[${i}].id "${mod.id}" 重复`);
      }
      declaredIds.add(mod.id);
    }
    if (mod.mountOn !== undefined && (typeof mod.mountOn !== "string" || !declaredIds.has(mod.mountOn))) {
      errors.push(`[ShipSpec] hull.modules[${i}].mountOn "${String(mod.mountOn)}" 必须引用前序已声明的模块 id`);
    }
  }
  return declaredIds;
}

export interface ShipSpecValidateOptions {
  /** 跳过甲板几何干涉检查（用于宽松读取历史本地存档，避免规则收紧后静默丢失用户蓝图） */
  skipInterference?: boolean;
}

/** 校验任意未知数据是否为合法的 ShipClassSpec */
export function validateShipClassSpec(raw: unknown, options?: ShipSpecValidateOptions): ShipSpecValidateResult {
  const errors: string[] = [];
  if (!isRecord(raw)) {
    return { ok: false, errors: ["[ShipSpec] 顶层数据必须是 JSON 对象"] };
  }

  if (raw.schemaVersion !== undefined && raw.schemaVersion !== SHIP_SPEC_SCHEMA_VERSION) {
    errors.push(`[ShipSpec] 不支持的 schemaVersion: ${String(raw.schemaVersion)}（期望 ${SHIP_SPEC_SCHEMA_VERSION}）`);
  }
  if (typeof raw.id !== "string" || raw.id.trim().length === 0) {
    errors.push("[ShipSpec] id 必须是非空字符串");
  }
  if (typeof raw.nameKey !== "string" || raw.nameKey.trim().length === 0) {
    errors.push("[ShipSpec] nameKey 必须是非空字符串");
  }
  for (const field of ["len", "wid", "maxHp", "cruiseFactor", "gunCooldownFactor", "sinkDuration"] as const) {
    if (!isFinitePositive(raw[field])) {
      errors.push(`[ShipSpec] ${field} 必须是正数`);
    }
  }
  if (!isFiniteNonNegative(raw.torpedoSalvoMin) || !isFiniteNonNegative(raw.torpedoSalvoMax)) {
    errors.push("[ShipSpec] torpedoSalvoMin / torpedoSalvoMax 必须是非负数");
  } else if ((raw.torpedoSalvoMin as number) > (raw.torpedoSalvoMax as number)) {
    errors.push("[ShipSpec] torpedoSalvoMin 不能大于 torpedoSalvoMax");
  }

  const moduleIds = validateHull(raw.hull, errors);
  validateTurrets(raw.turrets, moduleIds, errors);

  if (errors.length === 0 && !options?.skipInterference) {
    const interference = checkShipDeckInterference(raw as unknown as ShipClassSpec);
    for (const item of interference.conflicts) {
      errors.push(`[ShipSpec] ${item.message}`);
    }
  }

  return { ok: errors.length === 0, errors };
}

/** 将 ShipClassSpec 序列化为带最新 schemaVersion 的纯 JSON 字符串 */
export function serializeShipClassSpec(spec: ShipClassSpec): string {
  const normalized: ShipClassSpec = {
    ...spec,
    schemaVersion: SHIP_SPEC_SCHEMA_VERSION,
  };
  return JSON.stringify(normalized, null, 2);
}

/** 从 JSON 字符串解析并校验 ShipClassSpec；格式或数值非法时抛出 Error */
export function parseShipClassSpec(json: string): ShipClassSpec {
  const raw: unknown = JSON.parse(json);
  const check = validateShipClassSpec(raw);
  if (!check.ok) {
    throw new Error(`舰船蓝图 JSON 校验失败:\n${check.errors.join("\n")}`);
  }
  const parsed = raw as ShipClassSpec;
  return {
    ...parsed,
    schemaVersion: SHIP_SPEC_SCHEMA_VERSION,
  };
}
