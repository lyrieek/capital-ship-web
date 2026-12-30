// 地图定义：一套限制区 + 一份地形摆位，就是一张可玩的战场。
// 这里只做数据与校验，不创建 Babylon 对象；渲染与舰队初始化由 game 层读取本类。
//
// 当限制区未显式手写 shipyard 世界坐标、而地形摆位中存在同阵营船厂（含 attachTo 自动贴岸船厂）时，
// GameMap 会在构造期自动从解算后的地形地物中绑定该阵营船厂坐标，彻底消除手工重复填写小数坐标的耦合。
import { WORLD_H, WORLD_W } from "../game/world";
import { createTerrainItems, type TerrainPlacement } from "../terrain/layout";
import { validateTerrainLayout } from "../terrain/shipyard-check";
import type { TerrainStyle } from "../terrain/style";
import { getTerrainStyle, isTerrainStyleId } from "../terrain/style-registry";
import { TROPICAL_STYLE } from "../terrain/style-tropical";
import { MapConfigError } from "./errors";
import { validateMapZone } from "./RestrictArea";
import { MAP_SPEC_SCHEMA_VERSION, MIN_ZONE_COUNT, type MapSpec, type MapTeam, type MapValidateResult, type MapZone } from "./types";

function cloneZone(zone: MapZone): MapZone {
  return {
    ...zone,
    bounds: { ...zone.bounds },
    spawn: { ...zone.spawn },
    ...(zone.shipyard ? { shipyard: { ...zone.shipyard } } : {}),
  };
}

/** 从地形摆位解算各阵营船厂的世界坐标，自动回填未显式指定 shipyard 的限制区 */
export function hydrateZonesWithTerrainShipyards(
  zones: readonly MapZone[],
  terrain: readonly TerrainPlacement[],
  defaultSeed: number,
  worldWidth = WORLD_W,
  worldHeight = WORLD_H,
): MapZone[] {
  let shipyardByTeam: Map<MapTeam, { x: number; y: number }> | null = null;
  const ensureShipyards = (): Map<MapTeam, { x: number; y: number }> => {
    if (shipyardByTeam) return shipyardByTeam;
    shipyardByTeam = new Map();
    try {
      const items = createTerrainItems(worldWidth, worldHeight, terrain, defaultSeed);
      for (const item of items) {
        if (item.kind !== "shipyard") continue;
        const team: MapTeam = item.team ?? (item.x < worldWidth * 0.5 ? "red" : "blue");
        if (!shipyardByTeam.has(team)) {
          shipyardByTeam.set(team, { x: item.x, y: item.y });
        }
      }
    } catch {
      // 地形摆位本身非法时交由后续 validateTerrainLayout 统一报告详细错误
    }
    return shipyardByTeam;
  };

  return zones.map((zone) => {
    const copy = cloneZone(zone);
    if (!copy.shipyard) {
      const autoShipyard = ensureShipyards().get(copy.team);
      if (autoShipyard) {
        copy.shipyard = { ...autoShipyard };
      }
    }
    return copy;
  });
}

/** 一张地图 */
export class GameMap {
  /** 地图唯一 id，用于注册、选择和重开 */
  readonly id: string;
  /** 地图名的 i18n key */
  readonly nameKey: string;
  /** 地图简介的 i18n key */
  readonly descriptionKey: string;
  /** 自定义地图直显名称（无 i18n key 时使用） */
  readonly name?: string;
  /** 自定义地图直显简介（无 i18n key 时使用） */
  readonly description?: string;
  /** 限制区（红蓝双方；已自动回填同阵营地形船厂坐标） */
  readonly zones: readonly MapZone[];
  /** 原始限制区声明（保留供 toSpec 无损导出） */
  private readonly rawZones: readonly MapZone[];
  /** 地形摆位：归一化坐标或岸线极坐标锚定，与世界尺寸解耦 */
  readonly terrain: readonly TerrainPlacement[];
  /** 地形渲染风格（由地图决定，不下放给单个摆位） */
  readonly terrainStyle: TerrainStyle;
  /** 地图级默认随机种子：驱动未单独指定 seed 的岛屿形态、植被与岩石细节 */
  readonly defaultSeed: number;

  constructor(
    id: string,
    nameKey: string,
    descriptionKey: string,
    zones: readonly MapZone[],
    terrain: readonly TerrainPlacement[],
    terrainStyle: TerrainStyle = TROPICAL_STYLE,
    defaultSeed = 1,
    name?: string,
    description?: string,
  ) {
    this.id = id;
    this.nameKey = nameKey;
    this.descriptionKey = descriptionKey;
    this.name = name;
    this.description = description;
    this.rawZones = zones.map((zone) => cloneZone(zone));
    this.terrain = terrain.map((item) => ({ ...item }));
    this.terrainStyle = terrainStyle;
    this.defaultSeed = defaultSeed;
    this.zones = hydrateZonesWithTerrainShipyards(this.rawZones, this.terrain, this.defaultSeed);
    this.assertValid();
  }

  /** 由纯数据 MapSpec 构造并校验 GameMap 实例 */
  static fromSpec(spec: MapSpec): GameMap {
    return new GameMap(
      spec.id,
      spec.nameKey,
      spec.descriptionKey,
      spec.zones,
      spec.terrain,
      getTerrainStyle(spec.styleId),
      spec.defaultSeed,
      spec.name,
      spec.description,
    );
  }

  /** 导出为 100% JSON 可序列化的纯数据 MapSpec */
  toSpec(): MapSpec {
    const styleId = isTerrainStyleId(this.terrainStyle.id) ? this.terrainStyle.id : "tropical";
    return {
      schemaVersion: MAP_SPEC_SCHEMA_VERSION,
      id: this.id,
      nameKey: this.nameKey,
      descriptionKey: this.descriptionKey,
      ...(this.name === undefined ? {} : { name: this.name }),
      ...(this.description === undefined ? {} : { description: this.description }),
      styleId,
      defaultSeed: this.defaultSeed,
      zones: this.rawZones.map((zone) => cloneZone(zone)),
      terrain: this.terrain.map((item) => ({ ...item })),
    };
  }

  /** 按 id 查找限制区 */
  findZone(zoneId: string): MapZone | undefined {
    return this.zones.find((zone) => zone.id === zoneId);
  }

  /** 按阵营查找限制区；主游戏每方只使用一个限制区 */
  findTeamZone(team: MapTeam): MapZone | undefined {
    return this.zones.find((zone) => zone.team === team);
  }

  /**
   * 校验地图配置：
   *  1. 至少有两个限制区，且红蓝阵营各恰好一个
   *  2. 每个限制区的边界、出生地、船厂位置合法
   *  3. 限制区 id 不重复
   *  4. 船厂陆域在陆、船坞在水、接缝贴岸
   */
  validate(): MapValidateResult {
    const errors: string[] = [];
    const ids = new Set<string>();
    const teams = new Map<MapTeam, number>();

    if (this.zones.length < MIN_ZONE_COUNT) {
      errors.push(`[Map] "${this.id}" 限制区数量 ${this.zones.length} < 最少 ${MIN_ZONE_COUNT} 个`);
    }

    for (const zone of this.zones) {
      if (ids.has(zone.id)) {
        errors.push(`[Map] "${this.id}" 限制区 id "${zone.id}" 重复`);
      }
      ids.add(zone.id);
      teams.set(zone.team, (teams.get(zone.team) ?? 0) + 1);
      for (const error of validateMapZone(zone)) {
        errors.push(`[Map] "${this.id}" ${error}`);
      }
    }

    for (const team of ["red", "blue"] as const) {
      const count = teams.get(team) ?? 0;
      if (count !== 1) errors.push(`[Map] "${this.id}" ${team} 方限制区数量为 ${count}，应为 1`);
    }

    // 船厂必须同时靠陆 + 靠海：在加载地图时检查陆域、船坞与岸线接缝
    try {
      const terrainCheck = validateTerrainLayout(this.terrain, WORLD_W, WORLD_H, {}, this.defaultSeed);
      for (const error of terrainCheck.errors) {
        errors.push(`[Map] "${this.id}" ${error}`);
      }
    } catch (err) {
      errors.push(`[Map] "${this.id}" ${err instanceof Error ? err.message : String(err)}`);
    }

    return { ok: errors.length === 0, errors };
  }

  /** 构造时断言；失败直接阻止地图加载 */
  private assertValid(): void {
    const result = this.validate();
    if (!result.ok) throw new MapConfigError(`地图 "${this.id}"`, result.errors);
  }
}
