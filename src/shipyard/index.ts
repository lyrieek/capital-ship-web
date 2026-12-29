// 海军造船局模块入口：对外暴露蓝图存储、3D 干船坞场景、纯 Babylon GUI 面板及独立路由页。
export {
  cloneShipClassSpec,
  createCustomBlueprintFromBase,
  deleteCustomBlueprint,
  estimateShipMetrics,
  exportShipBlueprintJson,
  hydrateCustomBlueprints,
  importShipBlueprintJson,
  listCustomBlueprints,
  saveCustomBlueprint,
} from "./blueprint-store";
export type { ShipDesignMetrics } from "./blueprint-store";
export { createShipyardScene } from "./shipyard-scene";
export type { ShipyardCameraPreset, ShipyardRebuildMode, ShipyardSceneCallbacks, ShipyardSceneHandle, ShipyardTeam } from "./shipyard-scene";
export { autoFixDeckConflict, findSmartTurretMount } from "./shipyard-helpers";
export { createShipyardGui } from "./shipyard-gui";
export type { ShipyardGuiCallbacks, ShipyardGuiHandle, ShipyardGuiState, ShipyardTab } from "./shipyard-gui";
export { mountShipyardController } from "./shipyard-controller";
export type { ShipyardControllerHandle, ShipyardControllerOptions } from "./shipyard-controller";
