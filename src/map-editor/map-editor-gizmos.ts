// 海图局 3D 辅助视觉 Gizmo：海图外框与经纬网、红蓝限制区与出生点标旗、船厂贴岸检测框、选中高亮环。
import { Color3, MeshBuilder, TransformNode, type LinesMesh, type Scene, type Vector3 } from "@babylonjs/core";
import { worldToScene } from "../babylon";
import { WORLD_H, WORLD_W } from "../game/world";
import { MAP_TEAM_COLORS, resolveZoneSpawn, type MapZone } from "../map";
import { resolveIslandLobes } from "../terrain/coastline";
import { checkShipyardPlacement } from "../terrain/shipyard-check";
import { SHIPYARD_LAND_BOXES, shipyardZoneLocal, toShipyardWorld, type LocalRect } from "../terrain/shipyard-zone";
import { getTerrainSpec } from "../terrain/spec";
import type { IslandLobe, TerrainItem } from "../terrain/types";

export const MAP_RG_OCEAN = 0;
export const MAP_RG_TERRAIN = 1;
export const MAP_RG_GIZMO = 2;

const GIZMO_Z = -4;

function makeLines(name: string, points: Vector3[], scene: Scene, colorHex: string, alpha: number): LinesMesh {
  const line = MeshBuilder.CreateLines(name, { points, updatable: false }, scene);
  line.color = Color3.FromHexString(colorHex);
  line.alpha = alpha;
  line.isPickable = false;
  line.renderingGroupId = MAP_RG_GIZMO;
  return line;
}

function makeWorldRectLines(
  name: string,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  scene: Scene,
  colorHex: string,
  alpha: number,
  z = GIZMO_Z,
): LinesMesh {
  const pts = [
    worldToScene(minX, minY, z),
    worldToScene(maxX, minY, z),
    worldToScene(maxX, maxY, z),
    worldToScene(minX, maxY, z),
    worldToScene(minX, minY, z),
  ];
  return makeLines(name, pts, scene, colorHex, alpha);
}

function makeWorldCircleLines(
  name: string,
  cx: number,
  cy: number,
  radius: number,
  scene: Scene,
  colorHex: string,
  alpha: number,
  segments = 40,
  z = GIZMO_Z,
): LinesMesh {
  const pts: Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(worldToScene(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, z));
  }
  return makeLines(name, pts, scene, colorHex, alpha);
}

function makeLocalRectWorldLines(
  name: string,
  shipyard: TerrainItem,
  rect: LocalRect,
  scene: Scene,
  colorHex: string,
  alpha: number,
  z = GIZMO_Z - 2,
): LinesMesh {
  const corners = [
    toShipyardWorld(shipyard, rect.minX, rect.minY),
    toShipyardWorld(shipyard, rect.maxX, rect.minY),
    toShipyardWorld(shipyard, rect.maxX, rect.maxY),
    toShipyardWorld(shipyard, rect.minX, rect.maxY),
    toShipyardWorld(shipyard, rect.minX, rect.minY),
  ];
  return makeLines(
    name,
    corners.map((c) => worldToScene(c.x, c.y, z)),
    scene,
    colorHex,
    alpha,
  );
}

/** 递归释放 TransformNode 及其所有子网格与材质 */
export function disposeMapGizmoNode(node: TransformNode | null): void {
  if (!node) return;
  for (const mesh of node.getChildMeshes()) {
    mesh.material?.dispose();
    mesh.dispose();
  }
  node.dispose();
}

/** 创建海图世界边界框与 8×5 经纬参考线 */
export function buildWorldGridGizmo(scene: Scene): TransformNode {
  const root = new TransformNode("mapEditorWorldGrid", scene);
  const border = makeWorldRectLines("worldBorder", 0, WORLD_W, 0, WORLD_H, scene, "#7fd4ff", 0.65, GIZMO_Z);
  border.parent = root;

  const stepsX = 8;
  const stepsY = 5;
  for (let i = 1; i < stepsX; i++) {
    const x = (WORLD_W * i) / stepsX;
    const isCenter = i * 2 === stepsX;
    const line = makeLines(
      `gridV_${i}`,
      [worldToScene(x, 0, GIZMO_Z), worldToScene(x, WORLD_H, GIZMO_Z)],
      scene,
      isCenter ? "#66c2ff" : "#3a7ca5",
      isCenter ? 0.34 : 0.18,
    );
    line.parent = root;
  }
  for (let j = 1; j < stepsY; j++) {
    const y = (WORLD_H * j) / stepsY;
    const line = makeLines(`gridH_${j}`, [worldToScene(0, y, GIZMO_Z), worldToScene(WORLD_W, y, GIZMO_Z)], scene, "#3a7ca5", 0.18);
    line.parent = root;
  }
  return root;
}

/** 绘制红蓝限制区边界框、角标与出生点菱形标记 */
export function buildZonesGizmo(scene: Scene, zones: readonly MapZone[]): TransformNode {
  const root = new TransformNode("mapEditorZonesGizmo", scene);
  for (const zone of zones) {
    const colorHex = MAP_TEAM_COLORS[zone.team];
    const { minX, maxX, minY, maxY } = zone.bounds;
    const rect = makeWorldRectLines(`zoneRect_${zone.id}`, minX, maxX, minY, maxY, scene, colorHex, 0.88, GIZMO_Z - 1);
    rect.parent = root;

    // 内缩辅助线，增强限制区边界辨识度
    const inset = 10;
    if (maxX - minX > inset * 3 && maxY - minY > inset * 3) {
      const inner = makeWorldRectLines(
        `zoneInner_${zone.id}`,
        minX + inset,
        maxX - inset,
        minY + inset,
        maxY - inset,
        scene,
        colorHex,
        0.28,
        GIZMO_Z - 1,
      );
      inner.parent = root;
    }

    const spawn = resolveZoneSpawn(zone);
    if (spawn) {
      const r = 42;
      const diamond = makeLines(
        `zoneSpawn_${zone.id}`,
        [
          worldToScene(spawn.x, spawn.y - r, GIZMO_Z - 3),
          worldToScene(spawn.x + r, spawn.y, GIZMO_Z - 3),
          worldToScene(spawn.x, spawn.y + r, GIZMO_Z - 3),
          worldToScene(spawn.x - r, spawn.y, GIZMO_Z - 3),
          worldToScene(spawn.x, spawn.y - r, GIZMO_Z - 3),
        ],
        scene,
        colorHex,
        0.95,
      );
      diamond.parent = root;

      const crossH = makeLines(
        `zoneSpawnH_${zone.id}`,
        [worldToScene(spawn.x - r * 0.55, spawn.y, GIZMO_Z - 3), worldToScene(spawn.x + r * 0.55, spawn.y, GIZMO_Z - 3)],
        scene,
        "#ffffff",
        0.85,
      );
      crossH.parent = root;

      const crossV = makeLines(
        `zoneSpawnV_${zone.id}`,
        [worldToScene(spawn.x, spawn.y - r * 0.55, GIZMO_Z - 3), worldToScene(spawn.x, spawn.y + r * 0.55, GIZMO_Z - 3)],
        scene,
        "#ffffff",
        0.85,
      );
      crossV.parent = root;
    }
  }
  return root;
}

/** 绘制所有船厂的陆域框与船坞水域检测框（绿色合规 / 红色错位） */
export function buildShipyardCheckGizmo(scene: Scene, items: readonly TerrainItem[]): TransformNode {
  const root = new TransformNode("mapEditorShipyardCheck", scene);
  for (const item of items) {
    if (item.kind !== "shipyard") continue;
    const check = checkShipyardPlacement(item, items);
    const landColor = check.ok ? "#66e8a0" : "#ff6b6b";
    const dockColor = check.ok ? "#5cc8ff" : "#ff9b54";

    for (let i = 0; i < SHIPYARD_LAND_BOXES.length; i++) {
      const box = SHIPYARD_LAND_BOXES[i];
      const line = makeLocalRectWorldLines(`syLand_${item.id}_${i}`, item, box, scene, landColor, 0.85, GIZMO_Z - 2);
      line.parent = root;
    }

    const dockRect = shipyardZoneLocal(item.scale ?? 1);
    const dockLine = makeLocalRectWorldLines(`syDock_${item.id}`, item, dockRect, scene, dockColor, 0.9, GIZMO_Z - 2);
    dockLine.parent = root;
  }
  return root;
}

/** 绘制当前选中地物的高亮双圈 */
export function buildSelectedTerrainGizmo(scene: Scene, item: TerrainItem | null): TransformNode | null {
  if (!item) return null;
  const root = new TransformNode("mapEditorSelection", scene);
  const baseRadius = getTerrainSpec(item.kind).radius * (item.scale ?? 1);
  const radius = Math.max(48, baseRadius + 18);

  const outer = makeWorldCircleLines("selOuter", item.x, item.y, radius, scene, "#ffe169", 0.95, 48, GIZMO_Z - 4);
  outer.parent = root;
  const inner = makeWorldCircleLines("selInner", item.x, item.y, radius * 0.86, scene, "#ffffff", 0.45, 48, GIZMO_Z - 4);
  inner.parent = root;
  return root;
}

/** 将岛屿归一化控制点坐标（局部 Y 向上）换算到世界坐标（Y 向下） */
export function islandLobeToWorld(item: TerrainItem, lobe: IslandLobe): { x: number; y: number; radius: number } {
  const r = Math.max(1, getTerrainSpec("island").radius * (item.scale ?? 1));
  const rot = item.rotation ?? 0;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const lx = lobe.x * r;
  const ly = -lobe.y * r;
  return {
    x: item.x + cos * lx - sin * ly,
    y: item.y + sin * lx + cos * ly,
    radius: lobe.r * r,
  };
}

function clampLobeCoord(v: number): number {
  return Math.max(-1.6, Math.min(1.6, Math.round(v * 50) / 50));
}

/** 将世界坐标（Y 向下）逆变换为岛屿归一化局部控制点坐标（局部 Y 向上） */
export function worldToIslandLobeLocal(item: TerrainItem, worldX: number, worldY: number): { x: number; y: number } {
  const r = Math.max(1, getTerrainSpec("island").radius * (item.scale ?? 1));
  const rot = item.rotation ?? 0;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const dx = worldX - item.x;
  const dy = worldY - item.y;
  const lx = (cos * dx + sin * dy) / r;
  const ly = -(-sin * dx + cos * dy) / r;
  return { x: clampLobeCoord(lx), y: clampLobeCoord(ly) };
}

/** 绘制选中岛屿的 1~3 个骨架控制点手柄与影响范围圈 */
export function buildIslandLobesGizmo(scene: Scene, item: TerrainItem | null, selectedLobeIndex: number): TransformNode | null {
  if (!item || item.kind !== "island") return null;
  const lobes = resolveIslandLobes(item.seed ?? 0, item.lobes);
  const root = new TransformNode("mapEditorIslandLobes", scene);

  for (let i = 0; i < lobes.length; i++) {
    const lobe = lobes[i];
    const world = islandLobeToWorld(item, lobe);
    const isSel = i === selectedLobeIndex;
    const color = isSel ? "#5cf2ff" : "#ffd166";

    // 控制点影响范围圈
    const reachRing = makeWorldCircleLines(`lobeReach_${i}`, world.x, world.y, world.radius, scene, color, isSel ? 0.55 : 0.28, 36, GIZMO_Z - 5);
    reachRing.parent = root;

    // 可拖拽控制点中心手柄圈 + 十字准星
    const handleR = isSel ? 28 : 22;
    const handleRing = makeWorldCircleLines(`lobeHandle_${i}`, world.x, world.y, handleR, scene, color, 0.96, 24, GIZMO_Z - 6);
    handleRing.parent = root;

    const cross = handleR * 0.65;
    const hLine = makeLines(
      `lobeCrossH_${i}`,
      [worldToScene(world.x - cross, world.y, GIZMO_Z - 6), worldToScene(world.x + cross, world.y, GIZMO_Z - 6)],
      scene,
      "#ffffff",
      0.9,
    );
    hLine.parent = root;
    const vLine = makeLines(
      `lobeCrossV_${i}`,
      [worldToScene(world.x, world.y - cross, GIZMO_Z - 6), worldToScene(world.x, world.y + cross, GIZMO_Z - 6)],
      scene,
      "#ffffff",
      0.9,
    );
    vLine.parent = root;

    // 骨架连线（岛心 -> 控制点）
    if (Math.hypot(world.x - item.x, world.y - item.y) > 8) {
      const bone = makeLines(
        `lobeBone_${i}`,
        [worldToScene(item.x, item.y, GIZMO_Z - 5), worldToScene(world.x, world.y, GIZMO_Z - 5)],
        scene,
        color,
        0.5,
      );
      bone.parent = root;
    }
  }
  return root;
}

/** 绘制拖拽过程中的轻量实时预览指示器（圆环 + 十字准星，可选附着连线） */
export function buildDragPreviewGizmo(
  scene: Scene,
  x: number,
  y: number,
  radius: number,
  colorHex: string,
  anchor?: { x: number; y: number },
): TransformNode {
  const root = new TransformNode("mapEditorDragPreview", scene);
  const ring = makeWorldCircleLines("dragRing", x, y, Math.max(42, radius), scene, colorHex, 0.95, 40, GIZMO_Z - 6);
  ring.parent = root;

  const cross = Math.max(24, Math.min(60, radius * 0.35));
  const hLine = makeLines("dragCrossH", [worldToScene(x - cross, y, GIZMO_Z - 6), worldToScene(x + cross, y, GIZMO_Z - 6)], scene, colorHex, 0.85);
  hLine.parent = root;
  const vLine = makeLines("dragCrossV", [worldToScene(x, y - cross, GIZMO_Z - 6), worldToScene(x, y + cross, GIZMO_Z - 6)], scene, colorHex, 0.85);
  vLine.parent = root;

  if (anchor) {
    const ray = makeLines("dragRay", [worldToScene(anchor.x, anchor.y, GIZMO_Z - 6), worldToScene(x, y, GIZMO_Z - 6)], scene, colorHex, 0.85);
    ray.parent = root;
  }
  return root;
}
