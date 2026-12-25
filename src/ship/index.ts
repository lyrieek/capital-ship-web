// 舰船模块入口：对外只暴露类型、建船工厂和具体舰种类。
// 实现在 ShipImpl.ts，舰种参数在 ship-class.ts，具体舰种类在 classes/。
export { ShipImpl } from "./ShipImpl";
export type { Ship, ShipConfig, SailOrder, ThreatItem, ShipClassId, TorpedoVolley, Bounds, SpawnableShip } from "./ship";
export { createShip, getTeamColors } from "./create-ship";
export { shipBounds } from "./bounds";
export { TorpedoBoat } from "./classes/TorpedoBoat";
export { Frigate } from "./classes/Frigate";
export { Destroyer } from "./classes/Destroyer";
export { LightCruiser } from "./classes/LightCruiser";
export { HeavyCruiser } from "./classes/HeavyCruiser";
export {
  SHIP_CLASS_IDS,
  SHIP_CLASS_SPECS,
  getShipClassCost,
  getShipClassIds,
  getShipClassSpec,
  hasShipClass,
  isBuiltinShipClass,
  registerShipClass,
  unregisterShipClass,
} from "./ship-class";
export type { BuiltinShipClassId, ShipActionType, ShipClassSpec, ShipTurretSpec } from "./ship-class";
export { DEFAULT_SHIP_BOW, DEFAULT_TURRET_BARREL, DEFAULT_TURRET_RADIUS, getTurretMountZFromHull } from "./hull-spec";
export type {
  BoxModuleSpec,
  BreakwaterModuleSpec,
  BridgeModuleSpec,
  BridgeTier2Spec,
  BridgeWingsSpec,
  FunnelModuleSpec,
  HullBoxColorRole,
  MastModuleSpec,
  ShipHullModuleSpec,
  ShipHullSpec,
  TorpedoPodModuleSpec,
} from "./hull-spec";
