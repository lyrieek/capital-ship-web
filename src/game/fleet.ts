// 出战舰队：按预算为红蓝双方随机抽取舰船，不限制舰种与数量。
import type { ShipConfig } from "../ship/ship";
import { getShipClassCost, getShipClassIds, type ShipClassId } from "../ship/ship-class";
import { type ShipEntry, ShipManager, toShipConfig } from "../ship/ship-manager";

export type FleetTeam = "red" | "blue";

/** 舰队规模档位：速战 / 会战 / 决战 */
export type FleetScale = "skirmish" | "battle" | "decisive";

/** 滑杆顺序（从小到大） */
export const FLEET_SCALE_ORDER: readonly FleetScale[] = ["skirmish", "battle", "decisive"];

/** 每队出战预算 */
export const FLEET_SCALE_BUDGETS: Record<FleetScale, number> = {
  skirmish: 40,
  battle: 90,
  decisive: 180,
};

export const DEFAULT_FLEET_SCALE: FleetScale = "skirmish";

export function getFleetBudget(scale: FleetScale): number {
  return FLEET_SCALE_BUDGETS[scale];
}

export function getShipCost(shipClass: ShipClassId): number {
  return getShipClassCost(shipClass);
}

/** 编队中单艘出战舰船（随机生成，不受舰船列表数量与阵营限制） */
export interface FleetShipEntry extends ShipEntry {
  team: FleetTeam;
  cost: number;
}

/** 选图页维护的双方舰队名单 */
export interface FleetSelection {
  red: FleetShipEntry[];
  blue: FleetShipEntry[];
}

/** 传给游戏层的建船配置 */
export interface FleetShips {
  red: ShipConfig[];
  blue: ShipConfig[];
}

export function getFleetCost(entries: readonly FleetShipEntry[]): number {
  let total = 0;
  for (const entry of entries) total += entry.cost;
  return total;
}

function pickAffordableCandidates(classPool: readonly { id: ShipClassId; cost: number }[], remaining: number, minCost: number) {
  const affordable = classPool.filter((item) => item.cost <= remaining);
  if (affordable.length === 0) return [];
  const exactFit = affordable.filter((item) => remaining - item.cost === 0 || remaining - item.cost >= minCost);
  return exactFit.length > 0 ? exactFit : affordable;
}

/** 为单方按预算随机抽船：优先避免留下无法再买任何舰船的零头预算 */
export function generateRandomTeamFleet(team: FleetTeam, budget: number, usedNames = new Set<string>()): FleetShipEntry[] {
  const classPool = getShipClassIds().map((id) => ({ id, cost: getShipClassCost(id) }));
  if (classPool.length === 0) return [];

  let minCost = classPool[0].cost;
  for (const item of classPool) {
    if (item.cost < minCost) minCost = item.cost;
  }

  const fleet: FleetShipEntry[] = [];
  let remaining = budget;

  while (remaining >= minCost) {
    const candidates = pickAffordableCandidates(classPool, remaining, minCost);
    if (candidates.length === 0) break;
    const picked = candidates[Math.floor(Math.random() * candidates.length)];

    const name = ShipManager.randomName(usedNames);
    usedNames.add(name);
    fleet.push({
      id: crypto.randomUUID(),
      name,
      shipClass: picked.id,
      cost: picked.cost,
      colorOffset: ShipManager.randomColorOffset(),
      team,
    });
    remaining -= picked.cost;
  }

  // 按造价从高到低展示（驱逐舰 -> 护航舰 -> 鱼雷艇）
  fleet.sort((a, b) => b.cost - a.cost);
  return fleet;
}

/** 为红蓝双方各生成一套随机编队 */
export function createRandomFleetSelection(budget: number): FleetSelection {
  const usedNames = new Set<string>();
  return {
    red: generateRandomTeamFleet("red", budget, usedNames),
    blue: generateRandomTeamFleet("blue", budget, usedNames),
  };
}

function toTeamConfigs(entries: readonly FleetShipEntry[], team: FleetTeam): ShipConfig[] {
  return entries.map((entry) => {
    const config = toShipConfig(entry);
    config.team = team;
    return config;
  });
}

/** 把选中的舰队转成带阵营的建船配置 */
export function createFleetShips(selection: FleetSelection): FleetShips {
  return {
    red: toTeamConfigs(selection.red, "red"),
    blue: toTeamConfigs(selection.blue, "blue"),
  };
}
