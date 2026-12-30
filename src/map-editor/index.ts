export {
  autoFixMapIssues,
  findSmartTerrainPlacement,
  findValidCoastAngleForIsland,
  getIslandSkeletonPoints,
  listHostIslandIds,
  mirrorRedToBlue,
  nextSeedWithSameSkeleton,
  removeTerrainAt,
  setIslandSkeletonPoints,
} from "./map-editor-helpers";
export { mountMapEditorController, type MapEditorControllerHandle, type MapEditorControllerOptions } from "./map-editor-controller";
export {
  cloneMapSpec,
  createCustomMapFromBase,
  deleteCustomMap,
  estimateMapMetrics,
  exportMapJson,
  hydrateCustomMaps,
  importMapJson,
  listCustomMaps,
  saveCustomMap,
  type MapDesignMetrics,
} from "./map-store";
