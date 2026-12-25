// 统一的舰船工厂函数：替代之前分散在 Game.ts（mkShip）和 TestShip.tsx（createShip）的两套建船逻辑。
// 阵营决定默认颜色；行动限制区不再由建船函数设置，而是由 RestrictArea 类在画船前统一管理。
// restrictArea 为 false 时可完全取消限制，缺省启用（由 RestrictArea 决定是否限制）。
import type { ShipConfig, SpawnableShip } from "./ship";
import type { ShipClassId } from "./ship-class";
import { ShipImpl } from "./ShipImpl";
import { TorpedoBoat } from "./classes/TorpedoBoat";
import { Frigate } from "./classes/Frigate";
import { Destroyer } from "./classes/Destroyer";
import { LightCruiser } from "./classes/LightCruiser";
import { HeavyCruiser } from "./classes/HeavyCruiser";

// 按阵营的舰船亮/暗面颜色
const TEAM_COLORS: Record<"red" | "blue", { light: string; dark: string }> = {
  red: { light: "#ff7b6b", dark: "#b8322a" },
  blue: { light: "#7cc4ff", dark: "#1d5c9e" },
};

// 获取指定阵营的默认颜色
export function getTeamColors(team: "red" | "blue"): { light: string; dark: string } {
  return TEAM_COLORS[team];
}

// 按舰种创建对应的舰船类；自定义/直传 spec 舰种直接由 ShipImpl 实例化
function createShipByClass(cfg: ShipConfig): SpawnableShip {
  const shipClass: ShipClassId = cfg.spec?.id ?? cfg.shipClass ?? "torpedoBoat";
  if (!cfg.spec) {
    if (shipClass === "heavyCruiser") return new HeavyCruiser(cfg);
    if (shipClass === "lightCruiser") return new LightCruiser(cfg);
    if (shipClass === "destroyer") return new Destroyer(cfg);
    if (shipClass === "frigate") return new Frigate(cfg);
    if (shipClass === "torpedoBoat") return new TorpedoBoat(cfg);
  }
  return new ShipImpl({ ...cfg, shipClass });
}

// 统一建船：缺省按阵营分配颜色，bounds 默认 null（不受限），由 RestrictArea 后续绑定
export function createShip(cfg: ShipConfig): SpawnableShip {
  const team = cfg.team;
  const colors = TEAM_COLORS[team];

  return createShipByClass({
    ...cfg,
    team,
    baseY: cfg.baseY ?? cfg.y,
    light: cfg.light ?? colors.light,
    dark: cfg.dark ?? colors.dark,
  });
}
