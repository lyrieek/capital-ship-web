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
  DEFAULT_TURRET_HALF_ARC,
  DEFAULT_TURRET_HALF_ARC_DEG,
  SHIP_CLASS_IDS,
  SHIP_CLASS_SPECS,
  SHIP_SPEC_SCHEMA_VERSION,
  getShipClassCost,
  getShipClassIds,
  getShipClassSpec,
  hasShipClass,
  isBuiltinShipClass,
  registerShipClass,
  resolveMountVariant,
  turretHalfArcRad,
  unregisterShipClass,
} from "./ship-class";
export type { BuiltinShipClassId, ShipActionType, ShipClassSpec, ShipTurretSpec, TurretPedestalSpec } from "./ship-class";
export {
  analyzeShipTurretArcs,
  checkShipDeckInterference,
  resolveAutoTurretPedestals,
  resolveEffectiveTurretHalfArcRad,
  resolveHullModuleAnchors,
  resolveTurretElevation,
} from "./deck-layout";
export type { DeckInterferenceItem, DeckInterferenceResult, ResolvedModuleAnchor, ResolvedTurretPedestal, TurretArcAnalysis } from "./deck-layout";
export { parseShipClassSpec, serializeShipClassSpec, validateShipClassSpec } from "./ship-spec-json";
export type { ShipSpecValidateResult } from "./ship-spec-json";
export { DEFAULT_SHIP_BOW, DEFAULT_TURRET_BARREL, DEFAULT_TURRET_RADIUS, degToRad, getTurretMountZFromHull } from "./hull-spec";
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
