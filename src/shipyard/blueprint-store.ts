// 海军造船局：自定义舰船蓝图持久化（localStorage）、舰种注册表联动，以及排水量/石油/钢铁造价估算。
// 纯数据模块，不依赖 Babylon 或 React，方便后续直接替换为后端 DB API。
import { P } from "../game/utils";
import {
  SHIP_SPEC_SCHEMA_VERSION,
  getShipClassSpec,
  hasShipClass,
  isBuiltinShipClass,
  registerShipClass,
  resolveMountVariant,
  unregisterShipClass,
  type ShipClassId,
  type ShipClassSpec,
} from "../ship/ship-class";
import { parseShipClassSpec, serializeShipClassSpec, validateShipClassSpec } from "../ship/ship-spec-json";
import { getTurretSpec } from "../weapons/turret-3d";
import type { TurretVariant } from "../weapons/launcher";

const STORAGE_KEY = "capital-ship-web:shipyard-blueprints:v1";

/** 舰船综合工程与战斗估算指标（衔接 PLAN.md 石油/钢铁经济与编队预算） */
export interface ShipDesignMetrics {
  /** 估算标准排水量（吨） */
  tonnage: number;
  /** 建议钢铁造价（船体装甲 + 主炮重量） */
  steelCost: number;
  /** 建议石油造价（动力轮机 + 鱼雷装填） */
  oilCost: number;
  /** 建议编队预算点（对齐内置 10/15/25/40/50 档位） */
  recommendedBudget: number;
  /** 全舰主炮炮管总数 */
  totalBarrels: number;
  /** 单轮全舰主炮齐射伤害 */
  salvoDamage: number;
  /** 理论持续主炮 DPS */
  gunDps: number;
  /** 最大主炮射程（像素） */
  maxGunRange: number;
  /** 巡航航速（世界像素/秒） */
  cruiseSpeed: number;
  /** 序列化后 JSON 字节数 */
  jsonBytes: number;
}

const TURRET_TONNAGE_BY_VARIANT: Record<TurretVariant, number> = {
  light: 18,
  heavy: 28,
  twin: 48,
  single127: 42,
  twin127: 78,
  triple152: 165,
  triple203: 295,
};

const METRICS_CACHE = new WeakMap<object, ShipDesignMetrics>();

/** 估算舰船的排水量、石油/钢铁造价、建议预算与理论火力指标（按 spec 引用弱缓存，支持延迟计算 jsonBytes） */
export function estimateShipMetrics(spec: ShipClassSpec, includeBytes = true): ShipDesignMetrics {
  const cached = METRICS_CACHE.get(spec);
  if (cached) {
    if (!includeBytes || cached.jsonBytes > 0) return cached;
    const withBytes: ShipDesignMetrics = { ...cached, jsonBytes: serializeShipClassSpec(spec).length };
    METRICS_CACHE.set(spec, withBytes);
    return withBytes;
  }

  const hullVolume = spec.len * spec.wid * (spec.hull.draft + spec.hull.freeboard * 0.55);
  let turretTonnage = 0;
  let totalBarrels = 0;
  let salvoDamage = 0;
  let gunDps = 0;
  let maxGunRange = 0;

  for (const mount of spec.turrets) {
    const variant = resolveMountVariant(mount);
    const tSpec = getTurretSpec(variant);
    const scaleFactor = mount.scale * mount.scale;
    turretTonnage += (TURRET_TONNAGE_BY_VARIANT[variant] ?? 40) * scaleFactor;
    totalBarrels += tSpec.barrels;
    const turretSalvo = tSpec.damage * tSpec.barrels;
    salvoDamage += turretSalvo;
    const avgCd = Math.max(0.25, (tSpec.cooldownMin + tSpec.cooldownMax) * 0.5 * spec.gunCooldownFactor);
    gunDps += turretSalvo / avgCd;
    if (tSpec.range > maxGunRange) maxGunRange = tSpec.range;
  }

  const torpedoTonnage = spec.torpedoSalvoMax * 22;
  const tonnage = Math.max(60, Math.round(hullVolume * 0.055 + turretTonnage + torpedoTonnage));

  // 钢铁侧重船体排水量、生命值装甲与火炮吨位；石油侧重主机巡航功率与鱼雷突击配置
  const steelCost = Math.max(20, Math.round(tonnage * 0.08 + spec.maxHp * 0.14 + turretTonnage * 0.18));
  const oilCost = Math.max(15, Math.round(tonnage * 0.04 * (spec.cruiseFactor / 0.4) + spec.torpedoSalvoMax * 12 + spec.len * 0.15));

  // 对齐内置 5 舰预算曲线（PT≈10, DE≈15, DD≈25, CL≈40, CA≈50）
  const rawBudget = spec.maxHp * 0.015 + gunDps * 0.36 + spec.torpedoSalvoMax * 1.1 + spec.cruiseFactor * 6;
  const recommendedBudget = Math.max(5, Math.round(rawBudget / 5) * 5);

  const jsonBytes = includeBytes ? serializeShipClassSpec(spec).length : 0;

  const result: ShipDesignMetrics = {
    tonnage,
    steelCost,
    oilCost,
    recommendedBudget,
    totalBarrels,
    salvoDamage,
    gunDps: Math.round(gunDps * 10) / 10,
    maxGunRange,
    cruiseSpeed: Math.round(P.moveSpeed * spec.cruiseFactor),
    jsonBytes,
  };
  METRICS_CACHE.set(spec, result);
  return result;
}

function getBrowserStorage(): Storage | null {
  if (globalThis.window === undefined) return null;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readStorageRaw(): ShipClassSpec[] {
  const storage = getBrowserStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: ShipClassSpec[] = [];
    for (const item of parsed) {
      // 宽松读取：只要数据结构合法就保留，避免甲板干涉规则微调后静默丢失玩家已存蓝图（打开造船局时再由状态栏提示修复）
      if (!validateShipClassSpec(item, { skipInterference: true }).ok) continue;
      const spec = item as ShipClassSpec;
      if (!isBuiltinShipClass(spec.id)) {
        valid.push({ ...spec, schemaVersion: SHIP_SPEC_SCHEMA_VERSION });
      }
    }
    return valid;
  } catch {
    return [];
  }
}

function writeStorage(list: readonly ShipClassSpec[]): void {
  const storage = getBrowserStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // 忽略无痕模式或配额溢出
  }
}

let hydrated = false;

/** 将本地持久化保存的自定义舰船蓝图同步注册进全局 shipClassRegistry（幂等） */
export function hydrateCustomBlueprints(): ShipClassSpec[] {
  const list = readStorageRaw();
  for (const spec of list) {
    registerShipClass(spec);
  }
  hydrated = true;
  return list;
}

/** 读取全部本地保存的自定义舰船蓝图 */
export function listCustomBlueprints(): ShipClassSpec[] {
  if (!hydrated) return hydrateCustomBlueprints();
  return readStorageRaw();
}

/** 保存自定义舰船蓝图到本地并立即注册进全局 shipClassRegistry（不允许覆盖内置舰种 id） */
export function saveCustomBlueprint(spec: ShipClassSpec): { ok: true; spec: ShipClassSpec } | { ok: false; errors: string[] } {
  const normalized: ShipClassSpec = {
    ...structuredClone(spec),
    schemaVersion: SHIP_SPEC_SCHEMA_VERSION,
  };
  if (isBuiltinShipClass(normalized.id)) {
    return { ok: false, errors: [`不能直接覆盖内置舰种 "${normalized.id}"，请先另存为自定义蓝图`] };
  }
  const check = validateShipClassSpec(normalized);
  if (!check.ok) {
    return { ok: false, errors: check.errors };
  }

  const list = readStorageRaw().filter((item) => item.id !== normalized.id);
  list.push(normalized);
  writeStorage(list);
  registerShipClass(normalized);
  return { ok: true, spec: normalized };
}

/** 删除自定义舰船蓝图并从全局 shipClassRegistry 注销 */
export function deleteCustomBlueprint(id: ShipClassId): boolean {
  if (isBuiltinShipClass(id)) return false;
  const before = readStorageRaw();
  const after = before.filter((item) => item.id !== id);
  writeStorage(after);
  return unregisterShipClass(id) || after.length < before.length;
}

function extractBaseSlug(baseId: string): string {
  const stripped = baseId.replace(/^custom_/u, "");
  // 去掉已有的随机后缀（如 destroyer_ab12 -> destroyer），避免连续另存时出现 _ab12_cd34 叠加
  const match = /^(?<slug>.+)_[a-z0-9]{4,8}$/u.exec(stripped);
  return match?.groups?.slug ?? stripped;
}

function generateCustomBlueprintId(baseId: string): string {
  const slug = extractBaseSlug(baseId) || "ship";
  const storedIds = new Set(readStorageRaw().map((item) => item.id));
  for (let attempt = 0; attempt < 32; attempt++) {
    const suffix = attempt < 16 ? Math.random().toString(36).slice(2, 6) : Math.random().toString(36).slice(2, 10);
    const candidate = `custom_${slug}_${suffix}`;
    if (!hasShipClass(candidate) && !storedIds.has(candidate)) return candidate;
  }
  return `custom_${slug}_${Date.now().toString(36)}`;
}

/** 基于当前舰种生成一份可编辑、可持久化入库的新自定义蓝图副本 */
export function createCustomBlueprintFromBase(base: ShipClassSpec, displayName: string): ShipClassSpec {
  const baseCode = base.code ?? "CS";
  const nextId = generateCustomBlueprintId(base.id);
  const clone = structuredClone(base);
  return {
    ...clone,
    schemaVersion: SHIP_SPEC_SCHEMA_VERSION,
    id: nextId,
    code: baseCode,
    nameKey: `ship.custom.${nextId}`,
    name: displayName,
  };
}

/** 校验并解析外部导入的舰船 JSON（若与内置 id 冲突自动转为自定义蓝图 id） */
export function importShipBlueprintJson(json: string): ShipClassSpec {
  const parsed = parseShipClassSpec(json);
  if (!isBuiltinShipClass(parsed.id)) return parsed;
  const fallbackName = parsed.name ?? `${parsed.code ?? parsed.id}-改`;
  return createCustomBlueprintFromBase(parsed, fallbackName);
}

/** 导出标准带 schemaVersion 的舰船 JSON 字符串 */
export function exportShipBlueprintJson(spec: ShipClassSpec): string {
  return serializeShipClassSpec(spec);
}

/** 获取指定舰种的干净深拷贝（供造船局编辑缓冲区使用） */
export function cloneShipClassSpec(id: ShipClassId): ShipClassSpec {
  const base = getShipClassSpec(id);
  return {
    ...structuredClone(base),
    schemaVersion: SHIP_SPEC_SCHEMA_VERSION,
  };
}
