import { expect, test } from "@playwright/test";
import {
  ARCHIPELAGO_MAP_SPEC,
  DEFAULT_MAP_SPEC,
  STRAIT_MAP_SPEC,
  getMap,
  getMaps,
  hasMap,
  isBuiltinMap,
  parseGameMap,
  parseMapSpec,
  serializeMapSpec,
  unregisterMap,
  validateMapSpec,
} from "../src/map";
import {
  autoFixMapIssues,
  cloneMapSpec,
  createCustomMapFromBase,
  deleteCustomMap,
  estimateMapMetrics,
  exportMapJson,
  findSmartTerrainPlacement,
  getIslandSkeletonPoints,
  importMapJson,
  mirrorRedToBlue,
  nextSeedWithSameSkeleton,
  removeTerrainAt,
  saveCustomMap,
  setIslandSkeletonPoints,
} from "../src/map-editor";
import { analyzeShipTurretArcs, checkShipDeckInterference, resolveAutoTurretPedestals, resolveTurretElevation } from "../src/ship/deck-layout";
import {
  SHIP_CLASS_IDS,
  SHIP_SPEC_SCHEMA_VERSION,
  getShipClassSpec,
  hasShipClass,
  resolveMountVariant,
  type ShipClassSpec,
  type ShipTurretSpec,
} from "../src/ship/ship-class";
import { ShipManager } from "../src/ship/ship-manager";
import { parseShipClassSpec, serializeShipClassSpec, validateShipClassSpec } from "../src/ship/ship-spec-json";
import {
  createCustomBlueprintFromBase,
  deleteCustomBlueprint,
  estimateShipMetrics,
  exportShipBlueprintJson,
  importShipBlueprintJson,
  saveCustomBlueprint,
} from "../src/shipyard/blueprint-store";
import { autoFixDeckConflict, findSmartTurretMount } from "../src/shipyard/shipyard-helpers";
import { getIslandContour } from "../src/terrain/coastline";
import { buildShipSideSvgMarkup, getShipSideSpec } from "../src/components/ship-side-svg";

function withTurretPatch(spec: ShipClassSpec, index: number, patch: Partial<ShipTurretSpec>): ShipClassSpec {
  const next = structuredClone(spec);
  const turrets = [...next.turrets];
  turrets[index] = { ...turrets[index], ...patch };
  return { ...next, turrets };
}

test.describe("海军造船局：纯数据 Spec JSON 往返与几何去耦校验", () => {
  test("全部内置舰种（5 种）可 100% JSON.stringify / parse 无损往返且甲板零干涉", () => {
    expect(SHIP_CLASS_IDS).toEqual(["torpedoBoat", "frigate", "destroyer", "lightCruiser", "heavyCruiser"]);

    for (const id of SHIP_CLASS_IDS) {
      const spec = getShipClassSpec(id);
      expect(spec.schemaVersion).toBe(SHIP_SPEC_SCHEMA_VERSION);

      const check = validateShipClassSpec(spec);
      expect(check.errors).toEqual([]);
      expect(check.ok).toBe(true);

      const interference = checkShipDeckInterference(spec);
      expect(interference.conflicts).toEqual([]);
      expect(interference.ok).toBe(true);

      const arcs = analyzeShipTurretArcs(spec);
      expect(arcs).toHaveLength(spec.turrets.length);
      for (const arc of arcs) {
        expect(arc.effectiveHalfArcDeg).toBe(126);
      }

      const json = serializeShipClassSpec(spec);
      const restored = parseShipClassSpec(json);
      expect(restored).toEqual(spec);
    }
  });

  test("背负炮塔自动生成装甲座台，且 mountOn 甲板室高度继承与射界遮挡自动裁剪生效", () => {
    const cl = getShipClassSpec("lightCruiser");
    const clPedestals = resolveAutoTurretPedestals(cl);
    // 克利夫兰级 B 炮塔与 X 炮塔自动生成 2 座背负装甲座台，无需在 hull.modules 手写底座 Box
    expect(clPedestals.map((p) => p.turretIndex)).toEqual([1, 2]);
    expect(clPedestals[0].height).toBeCloseTo(4.6, 5);

    // 弗莱彻级 3 号 (Q) 与 4 号 (X) 主炮挂载在 aftHouse 上，修改 aftHouse.height 自动同步抬升炮塔高度
    const dd = structuredClone(getShipClassSpec("destroyer"));
    const elevBefore = resolveTurretElevation(dd.hull, dd.len, dd.wid, dd.turrets[2]);
    expect(elevBefore.totalLiftAboveDeck).toBeCloseTo(4.2, 5);

    const aftHouse = dd.hull.modules.find((m) => m.id === "aftHouse");
    if (aftHouse && aftHouse.kind === "box") {
      aftHouse.height = 5.6;
    }
    const elevAfter = resolveTurretElevation(dd.hull, dd.len, dd.wid, dd.turrets[2]);
    expect(elevAfter.totalLiftAboveDeck).toBeCloseTo(5.6, 5);

    // 将 B 炮塔向后推近高大前舰桥前缘（尚不穿模但紧贴舰桥），后向有效射界自动从 126° 收缩以避免炮管穿舰桥
    const ddNearBridge = withTurretPatch(dd, 1, { offsetRatio: 0.228 });
    expect(checkShipDeckInterference(ddNearBridge).ok).toBe(true);
    const arcsNearBridge = analyzeShipTurretArcs(ddNearBridge);
    expect(arcsNearBridge[1].effectiveHalfArcDeg).toBeLessThan(126);
    expect(arcsNearBridge[1].effectiveHalfArcDeg).toBeGreaterThan(95);
  });

  test("非法舰船 JSON（炮圈重叠、同向背负未抬高、与舰桥穿模、悬空 mountOn）会被拦截", () => {
    const base = getShipClassSpec("destroyer");

    // 1) 同向紧邻 B 炮塔取消 zLift 背负抬高 -> 触发 superfiring_clearance 拦截
    const noSuperfire = withTurretPatch(base, 1, { zLift: 0 });
    const noSuperfireCheck = validateShipClassSpec(noSuperfire);
    expect(noSuperfireCheck.ok).toBe(false);
    expect(noSuperfireCheck.errors.some((e) => e.includes("背负抬升"))).toBe(true);

    // 2) 两座主炮位置几乎重合 -> 触发 turret_overlap 拦截
    const overlappingTurrets = withTurretPatch(base, 1, { offsetRatio: 0.335 });
    expect(validateShipClassSpec(overlappingTurrets).ok).toBe(false);

    // 3) 主炮直接塞进前舰桥中心 -> 触发 module_overlap 拦截
    const insideBridge = withTurretPatch(base, 1, { offsetRatio: 0.145, zLift: 0 });
    expect(validateShipClassSpec(insideBridge).ok).toBe(false);

    // 4) 炮塔 mountOn 指向不存在的甲板模块 id -> 拦截
    const badTurretMount = withTurretPatch(base, 2, { mountOn: "nonExistentDeck" });
    expect(() => parseShipClassSpec(JSON.stringify(badTurretMount))).toThrow(/舰船蓝图 JSON 校验失败/u);
  });

  test("全部内置海图（3 张）使用 attachTo + coastAngleDeg 无损往返且岛屿缩放/换种子后自动贴岸", () => {
    const builtinSpecs = [DEFAULT_MAP_SPEC, STRAIT_MAP_SPEC, ARCHIPELAGO_MAP_SPEC];
    const maps = getMaps();
    expect(maps).toHaveLength(3);

    for (let i = 0; i < maps.length; i++) {
      const map = maps[i];
      const expectedSpec = builtinSpecs[i];

      const check = validateMapSpec(expectedSpec);
      expect(check.errors).toEqual([]);
      expect(check.ok).toBe(true);

      const json = serializeMapSpec(map);
      const parsedSpec = parseMapSpec(json);
      expect(parsedSpec).toEqual(expectedSpec);

      const rebuiltMap = parseGameMap(json);
      expect(rebuiltMap.validate().ok).toBe(true);
      expect(rebuiltMap.toSpec()).toEqual(expectedSpec);
    }

    // 修改宿主基地岛的 scale、u/v 与轮廓 seed（1/2/3 点岛切换），不改任何船厂坐标依然 100% 自动贴岸通过校验
    for (const seed of [0, 1, 4, 6, 9]) {
      const mutated = structuredClone(DEFAULT_MAP_SPEC);
      mutated.terrain = mutated.terrain.map((item) => (item.id === "red_base" ? { ...item, u: 0.23, v: 0.38, scale: 1.65, seed } : item));
      const check = validateMapSpec(mutated);
      expect(check.errors).toEqual([]);
      expect(check.ok).toBe(true);

      const mapInstance = parseGameMap(JSON.stringify(mutated));
      expect(mapInstance.findTeamZone("red")?.shipyard).toBeDefined();
    }
  });

  test("非法海图 JSON（attachTo 指向不存在岛屿或未知地形风格）会被校验拦截", () => {
    const badAttach = structuredClone(DEFAULT_MAP_SPEC);
    badAttach.terrain = badAttach.terrain.map((item) =>
      item.kind === "shipyard" && item.team === "red" ? { ...item, attachTo: "ghost_island" } : item,
    );
    expect(validateMapSpec(badAttach).ok).toBe(false);

    const badStyle = { ...structuredClone(DEFAULT_MAP_SPEC), styleId: "desert-mars" };
    expect(validateMapSpec(badStyle).ok).toBe(false);
  });
});

test.describe("海军造船局：蓝图存储、改舰辅助与动态侧视剪影", () => {
  test("海军造船局蓝图指标估算、自定义蓝图注册与导入冲突自动转副本生效", () => {
    const ptMetrics = estimateShipMetrics(getShipClassSpec("torpedoBoat"));
    const caMetrics = estimateShipMetrics(getShipClassSpec("heavyCruiser"));
    expect(caMetrics.tonnage).toBeGreaterThan(ptMetrics.tonnage * 5);
    expect(caMetrics.steelCost).toBeGreaterThan(ptMetrics.steelCost * 3);
    expect(caMetrics.totalBarrels).toBe(9);
    expect(caMetrics.gunDps).toBeGreaterThan(0);

    // 基于驱逐舰创建自定义蓝图 -> 保存入全局注册表 -> 导入内置 id JSON 自动派生副本 -> 清理注销
    const custom = createCustomBlueprintFromBase(getShipClassSpec("destroyer"), "弗莱彻·海试型");
    const saved = saveCustomBlueprint(custom);
    expect(saved.ok).toBe(true);
    expect(hasShipClass(custom.id)).toBe(true);

    const exportedBuiltin = exportShipBlueprintJson(getShipClassSpec("lightCruiser"));
    const importedAsCopy = importShipBlueprintJson(exportedBuiltin);
    expect(importedAsCopy.id).not.toBe("lightCruiser");
    expect(importedAsCopy.id.startsWith("custom_")).toBe(true);

    expect(deleteCustomBlueprint(custom.id)).toBe(true);
    expect(hasShipClass(custom.id)).toBe(false);
  });

  test("清理项校验：炮塔型号推断、自定义蓝图连续派生不叠加后缀、删除回退与冲突 i18n 字段", () => {
    expect(resolveMountVariant()).toBe("heavy");
    expect(resolveMountVariant({ scale: 0.9 })).toBe("heavy");
    expect(resolveMountVariant({ scale: 0.85 })).toBe("light");
    expect(resolveMountVariant({ scale: 0.72, variant: "triple203" })).toBe("triple203");

    const base = getShipClassSpec("destroyer");
    const first = createCustomBlueprintFromBase(base, "驱逐甲");
    const second = createCustomBlueprintFromBase(first, "驱逐乙");
    expect(first.id).toMatch(/^custom_destroyer_[a-z0-9]{4,8}$/u);
    expect(second.id).toMatch(/^custom_destroyer_[a-z0-9]{4,8}$/u);
    expect(second.id).not.toBe(first.id);

    const noSuperfire = withTurretPatch(base, 1, { zLift: 0 });
    const result = checkShipDeckInterference(noSuperfire);
    expect(result.ok).toBe(false);
    expect(result.conflicts[0].messageKey).toBe("shipyard.conflictSuperfiringClearance");
    expect(result.conflicts[0].messageParams.rear).toBe(2);

    const manager = new ShipManager();
    const added = manager.add({ shipClass: first.id, team: "blue" });
    expect(manager.fallbackRemovedClass(first.id, "torpedoBoat")).toBe(1);
    expect(manager.findById(added.id)?.shipClass).toBe("torpedoBoat");
    expect(manager.fallbackRemovedClass(first.id, "torpedoBoat")).toBe(0);

    // 小幅 zLift (< 0.6) 不生成高出炮座的自动座台；zLift = 0.6 时座台高度不超过 zLift
    const tinyLift = withTurretPatch(base, 1, { zLift: 0.4, pedestal: "auto" });
    expect(resolveAutoTurretPedestals(tinyLift)).toHaveLength(0);
    const smallLift = withTurretPatch(base, 1, { zLift: 0.6, pedestal: "auto" });
    const smallPeds = resolveAutoTurretPedestals(smallLift);
    expect(smallPeds).toHaveLength(1);
    expect(smallPeds[0].height).toBeLessThanOrEqual(0.6);

    // serializeShipClassSpec 始终写入最新 schemaVersion，不被旧值/undefined 覆盖
    const serialized = serializeShipClassSpec({ ...base, schemaVersion: undefined });
    expect(JSON.parse(serialized).schemaVersion).toBe(SHIP_SPEC_SCHEMA_VERSION);

    // 宽松校验模式允许跳过甲板干涉检查（供本地旧蓝图读取修复），默认严格模式仍拦截
    expect(validateShipClassSpec(noSuperfire).ok).toBe(false);
    expect(validateShipClassSpec(noSuperfire, { skipInterference: true }).ok).toBe(true);
  });

  test("优化与增强校验：智能加炮、一键冲突修复、指标延迟字节缓存与自定义蓝图动态侧视 SVG", () => {
    const cl = getShipClassSpec("lightCruiser");
    const smartMount = findSmartTurretMount(cl);
    expect(checkShipDeckInterference({ ...cl, turrets: [...cl.turrets, smartMount] }).ok).toBe(true);

    // 背负高度不足 -> 一键自动抬升修复
    const dd = getShipClassSpec("destroyer");
    const brokenSuperfire = withTurretPatch(dd, 1, { zLift: 0 });
    const fixedSuperfire = autoFixDeckConflict(brokenSuperfire);
    expect(fixedSuperfire.fixed).toBe(true);
    expect(checkShipDeckInterference(fixedSuperfire.spec).ok).toBe(true);

    // 炮圈重叠 -> 一键自动挪位修复
    const overlapping = withTurretPatch(dd, 1, { offsetRatio: 0.335 });
    const fixedOverlap = autoFixDeckConflict(overlapping);
    expect(fixedOverlap.fixed).toBe(true);
    expect(checkShipDeckInterference(fixedOverlap.spec).conflicts.length).toBeLessThan(checkShipDeckInterference(overlapping).conflicts.length);

    // 延迟计算 jsonBytes 且命中 WeakMap 缓存
    const freshClone = structuredClone(dd);
    const fastMetrics = estimateShipMetrics(freshClone, false);
    expect(fastMetrics.jsonBytes).toBe(0);
    const fullMetrics = estimateShipMetrics(freshClone, true);
    expect(fullMetrics.jsonBytes).toBeGreaterThan(200);
    expect(estimateShipMetrics(freshClone, false).jsonBytes).toBe(fullMetrics.jsonBytes);

    // 自定义蓝图动态生成侧视 SVG 剪影
    const custom = createCustomBlueprintFromBase({ ...dd, len: 340 }, "超长试航型");
    const saved = saveCustomBlueprint(custom);
    expect(saved.ok).toBe(true);
    const sideSpec = getShipSideSpec(custom.id);
    expect(sideSpec.shapes.length).toBeGreaterThan(8);
    const svg = buildShipSideSvgMarkup(custom.id, "#9cc9ff", "#2a5d99");
    expect(svg.startsWith("<svg ")).toBe(true);
    expect(deleteCustomBlueprint(custom.id)).toBe(true);
  });

  test("海图局阶段 1：自定义海图注册/注销、名称简介无损往返、导入自动改名与指标延迟缓存", () => {
    // 内置海图受保护，不可覆盖或注销
    expect(isBuiltinMap("default")).toBe(true);
    expect(unregisterMap("default")).toBe(false);
    expect(saveCustomMap(DEFAULT_MAP_SPEC).ok).toBe(false);

    // 基于内置海图派生自定义副本，连续派生不叠加随机后缀
    const first = createCustomMapFromBase(DEFAULT_MAP_SPEC, "自定义双子岛", "测试用自定义简介");
    const second = createCustomMapFromBase(first, "二次派生双子岛");
    expect(first.id).toMatch(/^custom_default_[a-z0-9]{4,8}$/u);
    expect(second.id).toMatch(/^custom_default_[a-z0-9]{4,8}$/u);
    expect(second.id).not.toBe(first.id);

    // 保存后自动注册进 mapManager，且 name / description 无损往返
    const saved = saveCustomMap(first);
    expect(saved.ok).toBe(true);
    expect(hasMap(first.id)).toBe(true);
    const registered = getMap(first.id);
    expect(registered?.name).toBe("自定义双子岛");
    expect(registered?.description).toBe("测试用自定义简介");
    expect(cloneMapSpec(first.id)).toEqual(first);

    // 导入内置海图 JSON 时自动转为自定义海图 id
    const exportedBuiltin = exportMapJson(STRAIT_MAP_SPEC);
    const importedAsCopy = importMapJson(exportedBuiltin);
    expect(importedAsCopy.id).not.toBe("strait");
    expect(importedAsCopy.id.startsWith("custom_")).toBe(true);

    // 指标估算与延迟 jsonBytes 缓存
    const freshClone = structuredClone(DEFAULT_MAP_SPEC);
    const fastMetrics = estimateMapMetrics(freshClone, false);
    expect(fastMetrics.islandCount).toBe(2);
    expect(fastMetrics.reefCount).toBe(6);
    expect(fastMetrics.shipyardCount).toBe(2);
    expect(fastMetrics.zoneCount).toBe(2);
    expect(fastMetrics.landCoveragePct).toBeGreaterThan(0);
    expect(fastMetrics.openWaterPct).toBeCloseTo(100 - fastMetrics.landCoveragePct, 5);
    expect(fastMetrics.spawnDistance).toBeGreaterThan(500);
    expect(fastMetrics.jsonBytes).toBe(0);

    const fullMetrics = estimateMapMetrics(freshClone, true);
    expect(fullMetrics.jsonBytes).toBeGreaterThan(200);
    expect(estimateMapMetrics(freshClone, false).jsonBytes).toBe(fullMetrics.jsonBytes);

    // 删除自定义海图后从全局注册表注销
    expect(deleteCustomMap(first.id)).toBe(true);
    expect(hasMap(first.id)).toBe(false);
  });

  test("海图局阶段 3：智能新增岛/礁/贴岸船厂、安全删岛级联清理与一键修复冲突", () => {
    expect(getIslandSkeletonPoints(0)).toBe(1);
    expect(getIslandSkeletonPoints(1)).toBe(2);
    expect(getIslandSkeletonPoints(2)).toBe(3);

    // 岛屿 1/2/3 点骨架切换与同点型换形态
    expect(getIslandSkeletonPoints(setIslandSkeletonPoints(27, 1))).toBe(1);
    expect(getIslandSkeletonPoints(setIslandSkeletonPoints(20, 2))).toBe(2);
    expect(getIslandSkeletonPoints(setIslandSkeletonPoints(21, 3))).toBe(3);
    const next3Pt = nextSeedWithSameSkeleton(22);
    expect(next3Pt).not.toBe(22);
    expect(getIslandSkeletonPoints(next3Pt)).toBe(3);

    // 1) 智能新增岛屿、礁石、船厂均保持整张海图校验通过
    let draft = structuredClone(DEFAULT_MAP_SPEC);
    const newIsland = findSmartTerrainPlacement(draft, "island");
    draft = { ...draft, terrain: [...draft.terrain, newIsland] };
    expect(validateMapSpec(draft).ok).toBe(true);

    const newReef = findSmartTerrainPlacement(draft, "reef");
    draft = { ...draft, terrain: [...draft.terrain, newReef] };
    expect(validateMapSpec(draft).ok).toBe(true);

    const newShipyard = findSmartTerrainPlacement(draft, "shipyard");
    draft = { ...draft, terrain: [...draft.terrain, newShipyard] };
    expect(validateMapSpec(draft).ok).toBe(true);

    // 2) 安全删除宿主岛屿时，自动清理挂载其上的 attachTo 船厂
    const islandIdx = draft.terrain.findIndex((t) => t.id === newIsland.id);
    const afterRemove = removeTerrainAt(draft, islandIdx);
    expect(afterRemove.terrain.some((t) => t.attachTo === newIsland.id)).toBe(false);

    // 3) 破坏限制区边界与出生点越界 -> 一键自动修复通过校验
    const brokenZone = structuredClone(DEFAULT_MAP_SPEC);
    brokenZone.zones = brokenZone.zones.map((z, idx) =>
      idx === 0 ? { ...z, bounds: { minX: -200, maxX: 900, minY: 0, maxY: 1600 }, spawn: { x: 1800, y: 1200 } } : z,
    );
    expect(validateMapSpec(brokenZone).ok).toBe(false);
    const fixed = autoFixMapIssues(brokenZone);
    expect(fixed.fixed).toBe(true);
    expect(validateMapSpec(fixed.spec).ok).toBe(true);

    // 4) 阶段 4：中心对称镜像（红 -> 蓝）自动对称生成蓝方岛屿、船厂与限制区且整图校验通过
    const mirrored = mirrorRedToBlue(DEFAULT_MAP_SPEC);
    expect(validateMapSpec(mirrored).ok).toBe(true);
    expect(mirrored.terrain.some((t) => t.kind === "shipyard" && t.team === "blue")).toBe(true);
    expect(mirrored.terrain.some((t) => t.id === "red_base_mirror")).toBe(true);

    // 5) 自定义岛屿控制点（lobes）：JSON 无损往返、非法范围拦截与轮廓几何联动
    const customLobes = [
      { x: -0.6, y: 0.1, r: 0.72, peakHeight: 1.2 },
      { x: 0.65, y: -0.15, r: 0.58, peakHeight: 0.85 },
    ];
    const sculptedSpec = structuredClone(DEFAULT_MAP_SPEC);
    sculptedSpec.terrain = sculptedSpec.terrain.map((t, idx) => (idx === 0 ? { ...t, lobes: customLobes } : t));
    const sculptedJson = serializeMapSpec(sculptedSpec);
    const restoredSculpted = parseMapSpec(sculptedJson);
    expect(restoredSculpted.terrain[0].lobes).toEqual(customLobes);

    const contourDefault = getIslandContour(2, 24);
    const contourCustom = getIslandContour(2, 24, customLobes);
    expect(contourCustom[0].rNorm).not.toBeCloseTo(contourDefault[0].rNorm, 2);

    const invalidLobeSpec = structuredClone(DEFAULT_MAP_SPEC);
    invalidLobeSpec.terrain = invalidLobeSpec.terrain.map((t, idx) =>
      idx === 0 ? { ...t, lobes: [{ x: 0, y: 0, r: 9.9, peakHeight: 1 }] } : t,
    );
    expect(validateMapSpec(invalidLobeSpec).ok).toBe(false);
  });
});
