import { Color3, StandardMaterial, type Scene } from "@babylonjs/core";
import { worldToScene } from "../babylon";
import { DEFAULT_TURRET_BARREL, DEFAULT_TURRET_RADIUS } from "../ship/hull-spec";
import { createLitShipMaterial, createShipHullMesh, createShipTorpedoTubeMesh, getTurretPivotOffset } from "../ship/model-3d";
import { RG_SHIP } from "../ship/render-visual";
import { getShipClassSpec, turretRestAngle } from "../ship/ship-class";
import { getTeamColors } from "../ship/create-ship";
import { getTerrainSpec } from "../terrain/spec";
import { toShipyardWorld } from "../terrain/shipyard-zone";
import { createTurret3D, type Turret3DObject } from "../weapons";
import type { Port } from "./port";

const SILHOUETTE_ALPHA = 0.3;
const SILHOUETTE_RED = Color3.FromHexString("#ff7b6b");
const SILHOUETTE_BLUE = Color3.FromHexString("#7cc4ff");

export interface PortBuildVisual {
  sync(port: Port): void;
  dispose(): void;
}

export function createPortBuildVisual(port: Port, scene: Scene): PortBuildVisual {
  const classSpec = getShipClassSpec("torpedoBoat");
  const { light, dark } = getTeamColors(port.team);
  const previewShip = {
    shipClass: "torpedoBoat" as const,
    len: classSpec.len,
    wid: classSpec.wid,
    light,
    dark,
  };

  const silhouetteColor = port.team === "red" ? SILHOUETTE_RED : SILHOUETTE_BLUE;

  const silhouetteMat = new StandardMaterial(`portBuildSilhouetteMat_${port.id}`, scene);
  silhouetteMat.diffuseColor = Color3.Black();
  silhouetteMat.specularColor = Color3.Black();
  silhouetteMat.emissiveColor = silhouetteColor;
  silhouetteMat.alpha = SILHOUETTE_ALPHA;
  silhouetteMat.needDepthPrePass = true;

  const hullMat = createLitShipMaterial(`portBuildHullMat_${port.id}`, scene);

  const hull = createShipHullMesh(`portBuildHull_${port.id}`, previewShip, scene, 1, { includeTorpedoTubes: false });
  hull.material = hullMat;
  hull.renderingGroupId = RG_SHIP;
  hull.alphaIndex = 1;
  hull.isPickable = false;

  const torpTubes = createShipTorpedoTubeMesh(`portBuildTorps_${port.id}`, previewShip, scene, 1);
  torpTubes.material = hullMat;
  torpTubes.renderingGroupId = RG_SHIP;
  torpTubes.alphaIndex = 1;
  torpTubes.isPickable = false;
  torpTubes.parent = hull;

  const turretMat = createLitShipMaterial(`portBuildTurretMat_${port.id}`, scene);
  const turrets: Turret3DObject[] = classSpec.turrets.map((mount, i) => {
    const variant = mount.variant ?? (mount.scale >= 0.9 ? "heavy" : "light");
    const turret = createTurret3D({
      name: `portBuildTurret_${port.id}_${i}`,
      scene,
      variant,
      radius: classSpec.hull.turretRadius ?? DEFAULT_TURRET_RADIUS,
      barrelLen: classSpec.hull.turretBarrelLen ?? DEFAULT_TURRET_BARREL,
      lightHex: light,
      darkHex: dark,
      scale: mount.scale,
      material: turretMat,
      renderingGroupId: RG_SHIP,
    });
    turret.pivot.parent = hull;
    turret.pivot.position.copyFrom(getTurretPivotOffset(previewShip, mount.offsetRatio, 1));
    turret.setAimAngle(turretRestAngle(mount));
    return turret;
  });

  const shipyardSpec = getTerrainSpec("shipyard");
  const scale = port.item.scale ?? 1;
  const dock = toShipyardWorld(port.item, 1.65 * shipyardSpec.radius * scale, 0);
  const launchAngle = port.team === "red" ? 0 : Math.PI;
  hull.position.copyFrom(worldToScene(dock.x, dock.y, 0));
  hull.rotation.z = -launchAngle;

  const setWeaponsVisible = (visible: boolean) => {
    torpTubes.isVisible = visible;
    for (const turret of turrets) {
      turret.pivot.setEnabled(visible);
    }
  };

  const sync = (current: Port) => {
    if (!current.alive) {
      hull.isVisible = false;
      setWeaponsVisible(false);
      return;
    }

    const progress = current.buildProgress;

    // 0% ~ 10%：空船坞
    if (progress < 0.1) {
      hull.isVisible = false;
      setWeaponsVisible(false);
      return;
    }

    hull.isVisible = true;

    // 10% ~ 30%：纯色半透明剪影（70% 透明度），切换专用纯色材质避免动态改 useVertexColors 导致着色器未重编译
    if (progress < 0.3) {
      hull.material = silhouetteMat;
      setWeaponsVisible(false);
      return;
    }

    // 30% 以后切回真实顶点色船体材质
    hull.material = hullMat;

    // 30% ~ 80%：无武器真实模型，透明度从 70% 渐变到 0%（alpha 0.3 -> 1.0）
    if (progress < 0.8) {
      const t = (progress - 0.3) / 0.5;
      hullMat.alpha = SILHOUETTE_ALPHA + (1 - SILHOUETTE_ALPHA) * t;
      hullMat.needDepthPrePass = true;
      setWeaponsVisible(false);
      return;
    }

    // 80% 以后完全不透明
    hullMat.alpha = 1;
    hullMat.needDepthPrePass = false;

    // 90% ~ 100%：显示武器（仅展示，不可开火），100% 时正式下水
    setWeaponsVisible(progress >= 0.9);
  };

  sync(port);

  return {
    sync,
    dispose: () => {
      for (const turret of turrets) turret.dispose();
      turretMat.dispose();
      torpTubes.dispose();
      hull.dispose();
      hullMat.dispose();
      silhouetteMat.dispose();
    },
  };
}
