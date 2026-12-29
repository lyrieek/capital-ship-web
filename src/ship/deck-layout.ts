// 舰船甲板布局解算器（纯数学，不依赖 Babylon）：
// 1. 解析模块 mountOn 层级锚点高度，支撑炮塔直接挂载于甲板室顶面（如驱逐舰后高台 aftHouse）；
// 2. 为背负式高位炮塔（zLift > 0）自动推算并生成下方同色装甲座台（消除手工补 Box 底座的耦合）；
// 3. 检测甲板炮塔间、炮塔与上层建筑间的物理穿模干涉，并自动计算高层建筑对炮塔后向射界的几何遮挡角。
import { DEFAULT_TURRET_BARREL, DEFAULT_TURRET_RADIUS, getDeckSurfaceZAtX, type ShipHullModuleSpec, type ShipHullSpec } from "./hull-spec";
import { DEFAULT_TURRET_HALF_ARC_DEG, type ShipClassSpec, type ShipTurretSpec, type TurretPedestalSpec } from "./ship-class";

/** 已解析的甲板模块锚点与包围盒（舰体局部坐标，shipSize = 1，高度 h 以海平面向上为正） */
export interface ResolvedModuleAnchor {
  id?: string;
  kind: ShipHullModuleSpec["kind"];
  x: number;
  minX: number;
  maxX: number;
  minAbsY: number;
  maxAbsY: number;
  hBase: number;
  hTop: number;
  /** 作为碰撞/遮挡体时的有效顶部高度 */
  hObstacleTop: number;
}

/** 自动生成的背负式炮塔装甲座台几何参数（shipSize = 1） */
export interface ResolvedTurretPedestal {
  turretIndex: number;
  x: number;
  len: number;
  wid: number;
  height: number;
  zDeck: number;
}

/** 甲板干涉冲突项 */
export interface DeckInterferenceItem {
  kind: "turret_overlap" | "superfiring_clearance" | "module_overlap";
  message: string;
  messageKey: string;
  messageParams: Record<string, string | number>;
  turretIndex: number;
  otherIndex?: number;
  moduleId?: string;
}

export interface DeckInterferenceResult {
  ok: boolean;
  conflicts: DeckInterferenceItem[];
}

/** 单座炮塔的射界几何遮挡分析结果 */
export interface TurretArcAnalysis {
  turretIndex: number;
  configuredHalfArcDeg: number;
  /** 受后向高层建筑/同层炮塔限制的最大无遮挡单侧半射界（度） */
  maxUnobstructedHalfArcDeg: number;
  /** 实际生效的单侧半射界（度） = min(configured, maxUnobstructed) */
  effectiveHalfArcDeg: number;
  /** 若正前方存在高于耳轴的烟囱/塔桅，记录前向狭窄遮挡半角（度，仅供编辑器 Gizmo 提示） */
  forwardShadowHalfDeg: number;
}

/** 计算指定纵向比例处甲板顶面相对海平面的正高度（shipSize = 1） */
export function getDeckHeightAboveSea(hull: Pick<ShipHullSpec, "freeboard" | "deckThick" | "forecastle">, xRatio: number): number {
  return -getDeckSurfaceZAtX(hull, xRatio, 1);
}

/** 解析全部甲板模块的世界尺度锚点与三维包围范围（shipSize = 1） */
export function resolveHullModuleAnchors(
  hull: ShipHullSpec,
  len: number,
  wid: number,
): {
  list: ResolvedModuleAnchor[];
  byId: Map<string, ResolvedModuleAnchor>;
} {
  const list: ResolvedModuleAnchor[] = [];
  const byId = new Map<string, ResolvedModuleAnchor>();

  for (const mod of hull.modules) {
    const parent = mod.mountOn ? byId.get(mod.mountOn) : undefined;
    const x = (parent ? parent.x : 0) + mod.xRatio * len;
    const hBase = parent ? parent.hTop : getDeckHeightAboveSea(hull, mod.xRatio);
    const centerAbsY = Math.abs(mod.yRatio ?? 0) * wid;

    let halfLen = 2;
    let halfWid = 2;
    let hTop = hBase;
    let hObstacleTop = hBase;

    if (mod.kind === "bridge") {
      halfLen = mod.lenRatio * len * 0.5;
      halfWid = mod.widRatio * wid * 0.5;
      hTop = hBase + mod.height;
      hObstacleTop = hTop;
    } else if (mod.kind === "funnel") {
      const r = mod.widRatio * wid * 0.5;
      halfLen = r;
      halfWid = r;
      hTop = hBase + mod.height + mod.capHeight;
      hObstacleTop = hTop;
    } else if (mod.kind === "mast") {
      const r = mod.baseDia * 0.5;
      halfLen = r;
      halfWid = r;
      hTop = hBase + mod.height;
      hObstacleTop = hTop;
    } else if (mod.kind === "torpedoPod") {
      halfLen = mod.tubeLen * 0.48;
      halfWid = mod.tubeDia * mod.tubeCount * 0.55;
      hObstacleTop = hBase + mod.tubeDia * 1.35;
    } else if (mod.kind === "secondaryTurret") {
      halfLen = mod.radius * 1.05;
      halfWid = mod.radius * 1.05;
      hObstacleTop = hBase + mod.radius * 0.85;
    } else if (mod.kind === "floatplane") {
      halfLen = mod.scale * 0.45;
      halfWid = mod.scale * 0.45;
      hObstacleTop = hBase + mod.scale * 0.18;
    } else if (mod.kind === "breakwater") {
      halfLen = 1.5;
      halfWid = mod.halfSpanWidRatio * wid;
      hObstacleTop = hBase + 1.2;
    } else {
      const boxLen = mod.len === undefined ? (mod.lenRatio ?? 0.1) * len : mod.len;
      const boxWid = mod.wid === undefined ? (mod.widRatio ?? 0.2) * wid : mod.wid;
      halfLen = boxLen * 0.5;
      halfWid = boxWid * 0.5;
      const hCenter = mod.zLift === undefined ? hBase + mod.height * 0.5 : hBase + mod.zLift;
      hTop = hCenter + mod.height * 0.5;
      hObstacleTop = hTop;
    }

    const entry: ResolvedModuleAnchor = {
      id: mod.id,
      kind: mod.kind,
      x,
      minX: x - halfLen,
      maxX: x + halfLen,
      minAbsY: Math.max(0, centerAbsY - halfWid),
      maxAbsY: centerAbsY + halfWid,
      hBase,
      hTop,
      hObstacleTop,
    };
    list.push(entry);
    if (mod.id) byId.set(mod.id, entry);
  }

  return { list, byId };
}

/**
 * 解析单座炮塔的挂载基准面高度与总抬升量（shipSize = 1）：
 * - hMountSurface：炮圈底座落地平面相对海平面的高度（主/首楼甲板，或 mountOn 模块顶面）；
 * - extraLift：炮圈在此基准面之上的额外背负抬升（mount.zLift ?? 0）；
 * - totalLiftAboveDeck：相对该处主/首楼甲板的总抬升高度。
 */
export function resolveTurretElevation(
  hull: ShipHullSpec,
  len: number,
  wid: number,
  mount: ShipTurretSpec,
  anchorsById?: ReadonlyMap<string, ResolvedModuleAnchor>,
): { hDeck: number; hMountSurface: number; extraLift: number; totalLiftAboveDeck: number; hPivot: number } {
  const hDeck = getDeckHeightAboveSea(hull, mount.offsetRatio);
  const map = anchorsById ?? resolveHullModuleAnchors(hull, len, wid).byId;
  const host = mount.mountOn ? map.get(mount.mountOn) : undefined;
  const hMountSurface = host ? Math.max(hDeck, host.hTop) : hDeck;
  const extraLift = mount.zLift ?? 0;
  const totalLiftAboveDeck = hMountSurface - hDeck + extraLift;
  const hPivot = hMountSurface + hull.barbetteHeight + extraLift;
  return { hDeck, hMountSurface, extraLift, totalLiftAboveDeck, hPivot };
}

/** 为启用自动背负底座的炮塔推算装甲座台尺寸（未指定 mountOn 且 zLift > 0 且 pedestal !== "none"） */
export function resolveAutoTurretPedestals(spec: Pick<ShipClassSpec, "len" | "wid" | "hull" | "turrets">): ResolvedTurretPedestal[] {
  const turretRadius = spec.hull.turretRadius ?? DEFAULT_TURRET_RADIUS;
  const pedestals: ResolvedTurretPedestal[] = [];

  for (let i = 0; i < spec.turrets.length; i++) {
    const mount = spec.turrets[i];
    const zLift = mount.zLift ?? 0;
    if (mount.mountOn || zLift <= 0 || mount.pedestal === "none") continue;

    const custom: TurretPedestalSpec | undefined = typeof mount.pedestal === "object" ? mount.pedestal : undefined;
    // 极小背负抬升（< 0.6）由炮圈圆柱本身承托即可，避免生成高于 zLift 的装甲座台穿出炮座
    if (custom?.height === undefined && zLift < 0.6) continue;
    const effRadius = turretRadius * mount.scale;
    const pedLen = custom?.len ?? effRadius * 2.22;
    const pedWid =
      custom?.widRatio === undefined ? Math.min(spec.wid * 0.5, Math.max(spec.wid * 0.44, effRadius * 2.26)) : custom.widRatio * spec.wid;
    const pedHeight = custom?.height ?? Math.min(zLift, Math.max(0.4, zLift - 0.4));

    pedestals.push({
      turretIndex: i,
      x: mount.offsetRatio * spec.len,
      len: pedLen,
      wid: pedWid,
      height: pedHeight,
      zDeck: getDeckSurfaceZAtX(spec.hull, mount.offsetRatio, 1),
    });
  }

  return pedestals;
}

interface TurretCheckInfo {
  idx: number;
  mount: ShipTurretSpec;
  x: number;
  barbRadius: number;
  effRadius: number;
  hMountSurface: number;
  hPivot: number;
}

function checkTurretPair(a: TurretCheckInfo, b: TurretCheckInfo, barrelLen: number, barbetteHeight: number): DeckInterferenceItem | null {
  const dx = Math.abs(a.x - b.x);
  const minTrunkDist = (a.barbRadius + b.barbRadius) * 0.92;
  if (dx < minTrunkDist) {
    const dist = Number(dx.toFixed(1));
    const minDist = Number(minTrunkDist.toFixed(1));
    return {
      kind: "turret_overlap",
      turretIndex: a.idx,
      otherIndex: b.idx,
      messageKey: "shipyard.conflictTurretOverlap",
      messageParams: { a: a.idx + 1, b: b.idx + 1, dist, minDist },
      message: `炮塔 #${a.idx + 1} 与 #${b.idx + 1} 炮圈距离 ${dx.toFixed(1)} 小于最小净空 ${minTrunkDist.toFixed(1)}`,
    };
  }

  const aFacing = a.mount.facing ?? "forward";
  const bFacing = b.mount.facing ?? "forward";
  if (aFacing !== bFacing) return null;

  const dir = aFacing === "aft" ? -1 : 1;
  const [front, rear] = (a.x - b.x) * dir >= 0 ? [a, b] : [b, a];
  const barrelReach = rear.effRadius * 0.4 + barrelLen * rear.mount.scale * 0.92 + front.effRadius * 0.85;
  const minSuperfireLift = front.effRadius * 0.35;
  if (dx < barrelReach && rear.hPivot < front.hPivot + minSuperfireLift) {
    const requiredLift = front.hPivot + minSuperfireLift - rear.hMountSurface - barbetteHeight;
    const dist = Number(dx.toFixed(1));
    const lift = Number(requiredLift.toFixed(1));
    return {
      kind: "superfiring_clearance",
      turretIndex: rear.idx,
      otherIndex: front.idx,
      messageKey: "shipyard.conflictSuperfiringClearance",
      messageParams: { rear: rear.idx + 1, front: front.idx + 1, dist, requiredLift: lift },
      message: `后位同向炮塔 #${rear.idx + 1} 距前炮 #${front.idx + 1} 仅 ${dx.toFixed(1)}，需设置背负抬升 (zLift >= ${requiredLift.toFixed(1)}) 才能越过前炮室`,
    };
  }
  return null;
}

/** 检查舰船甲板上的主炮塔之间、主炮塔与上层建筑之间是否存在物理穿模或背负净空不足 */
export function checkShipDeckInterference(spec: Pick<ShipClassSpec, "len" | "wid" | "hull" | "turrets">): DeckInterferenceResult {
  const conflicts: DeckInterferenceItem[] = [];
  const turretRadius = spec.hull.turretRadius ?? DEFAULT_TURRET_RADIUS;
  const barrelLen = spec.hull.turretBarrelLen ?? DEFAULT_TURRET_BARREL;
  const { list: modules, byId } = resolveHullModuleAnchors(spec.hull, spec.len, spec.wid);

  const turretInfos: TurretCheckInfo[] = spec.turrets.map((mount, idx) => {
    const elev = resolveTurretElevation(spec.hull, spec.len, spec.wid, mount, byId);
    return {
      idx,
      mount,
      x: mount.offsetRatio * spec.len,
      barbRadius: turretRadius * mount.scale * 1.04,
      effRadius: turretRadius * mount.scale,
      hMountSurface: elev.hMountSurface,
      hPivot: elev.hPivot,
    };
  });

  // 1. 主炮塔两两干涉与同向背负高度差检查
  for (let i = 0; i < turretInfos.length; i++) {
    for (let j = i + 1; j < turretInfos.length; j++) {
      const pairConflict = checkTurretPair(turretInfos[i], turretInfos[j], barrelLen, spec.hull.barbetteHeight);
      if (pairConflict) conflicts.push(pairConflict);
    }
  }

  // 2. 主炮塔与高于炮座基准面的上层建筑穿模检查
  for (const t of turretInfos) {
    const rCheck = t.barbRadius * 0.88;
    for (const mod of modules) {
      if (mod.kind === "breakwater" || mod.kind === "floatplane") continue;
      if (t.mount.mountOn && mod.id === t.mount.mountOn) continue;
      // 仅检查突出于炮圈落地面之上的立体障碍物（低于炮塔落地面的是底座甲板室）
      if (mod.hObstacleTop <= t.hMountSurface + 0.25) continue;
      if (mod.minAbsY > rCheck) continue;

      const nearestX = Math.max(mod.minX, Math.min(t.x, mod.maxX));
      const nearestY = mod.minAbsY;
      if (Math.hypot(t.x - nearestX, nearestY) < rCheck) {
        const moduleId = mod.id ?? mod.kind;
        conflicts.push({
          kind: "module_overlap",
          turretIndex: t.idx,
          moduleId,
          messageKey: "shipyard.conflictModuleOverlap",
          messageParams: { turret: t.idx + 1, module: moduleId },
          message: `炮塔 #${t.idx + 1} 与上层建筑模块 "${moduleId}" 发生几何穿模`,
        });
      }
    }
  }

  return { ok: conflicts.length === 0, conflicts };
}

/** 自动计算舰船各主炮塔受上层建筑与同层相邻炮塔遮挡后的有效射界角 */
export function analyzeShipTurretArcs(spec: Pick<ShipClassSpec, "len" | "wid" | "hull" | "turrets">): TurretArcAnalysis[] {
  const turretRadius = spec.hull.turretRadius ?? DEFAULT_TURRET_RADIUS;
  const { list: modules, byId } = resolveHullModuleAnchors(spec.hull, spec.len, spec.wid);

  const turrets = spec.turrets.map((mount, idx) => {
    const elev = resolveTurretElevation(spec.hull, spec.len, spec.wid, mount, byId);
    const effR = turretRadius * mount.scale;
    return {
      idx,
      mount,
      x: mount.offsetRatio * spec.len,
      effR,
      hBarrelLine: elev.hPivot + effR * 0.46,
      hRoof: elev.hPivot + effR * 0.68,
    };
  });

  return turrets.map((t) => {
    const configured = t.mount.halfArcDeg ?? DEFAULT_TURRET_HALF_ARC_DEG;
    const dir = t.mount.facing === "aft" ? -1 : 1;
    let maxUnobstructed = 180;
    let forwardShadow = 0;

    const considerObstacle = (minX: number, maxX: number, minAbsY: number, maxAbsY: number, hTop: number) => {
      if (hTop <= t.hBarrelLine) return;
      // 仅中轴线附近障碍物会整体截断左右对称后射界
      if (minAbsY > t.effR * 0.65) return;

      const obsCenterRel = ((minX + maxX) * 0.5 - t.x) * dir;
      if (obsCenterRel < 0) {
        // 位于炮塔停靠朝向的后半球：计算近端切角上限
        const nearFaceDist = Math.max(0.1, (t.x - (dir > 0 ? maxX : minX)) * dir);
        const halfAngleDeg = 180 - (Math.atan2(maxAbsY, nearFaceDist) * 180) / Math.PI;
        if (halfAngleDeg < maxUnobstructed) {
          maxUnobstructed = halfAngleDeg;
        }
      } else if (minAbsY <= 0.5) {
        // 位于炮塔正前向中线（如弗莱彻级 Q 炮前方的烟囱）：记录狭窄前向遮挡提示角
        const nearFaceDist = Math.max(0.1, ((dir > 0 ? minX : maxX) - t.x) * dir);
        const shadowDeg = (Math.atan2(maxAbsY, nearFaceDist) * 180) / Math.PI;
        if (shadowDeg < 45 && shadowDeg > forwardShadow) {
          forwardShadow = shadowDeg;
        }
      }
    };

    for (const mod of modules) {
      if (mod.kind === "breakwater" || mod.kind === "floatplane" || mod.kind === "mast") continue;
      considerObstacle(mod.minX, mod.maxX, mod.minAbsY, mod.maxAbsY, mod.hObstacleTop);
    }

    for (const other of turrets) {
      if (other.idx === t.idx) continue;
      considerObstacle(other.x - other.effR, other.x + other.effR, 0, other.effR, other.hRoof);
    }

    const clampedMax = Math.max(30, Math.round(maxUnobstructed * 10) / 10);
    return {
      turretIndex: t.idx,
      configuredHalfArcDeg: configured,
      maxUnobstructedHalfArcDeg: clampedMax,
      effectiveHalfArcDeg: Math.min(configured, clampedMax),
      forwardShadowHalfDeg: Math.round(forwardShadow * 10) / 10,
    };
  });
}

const ARC_CACHE = new WeakMap<object, readonly TurretArcAnalysis[]>();

/** 获取指定炮塔经上层建筑几何遮挡裁剪后的实际生效单侧半射界（弧度；按 spec 对象弱引用缓存，帧循环 O(1) 零分配） */
export function resolveEffectiveTurretHalfArcRad(spec: Pick<ShipClassSpec, "len" | "wid" | "hull" | "turrets">, turretIndex: number): number {
  let analyses = ARC_CACHE.get(spec);
  if (!analyses) {
    analyses = analyzeShipTurretArcs(spec);
    ARC_CACHE.set(spec, analyses);
  }
  const item = analyses[turretIndex];
  const deg = item ? item.effectiveHalfArcDeg : (spec.turrets[turretIndex]?.halfArcDeg ?? DEFAULT_TURRET_HALF_ARC_DEG);
  return (deg * Math.PI) / 180;
}
