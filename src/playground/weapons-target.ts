// 武器调试页的 3D 移动靶船：复用主游戏 3D 船体、受击闪白、沉船动画与尾流/黑烟粒子逻辑。
import type { Mesh, Scene, StandardMaterial } from "@babylonjs/core";
import { emitDarkSmoke, emitWake } from "../game/fx";
import { createShipFlags } from "../ship/flags-3d";
import { applyShipMaterialState, createLitShipMaterial, createShipHullMesh, createShipShadowMesh } from "../ship/model-3d";
import type { Ship } from "../ship/ship";
import { getShipClassSpec } from "../ship/ship-class";
import type { ProjectileTarget } from "../weapons";
import { playgroundToScene, type PlaygroundViewport } from "./viewport";
import type { DebugTeam } from "./weapons-gui";

const TARGET_SPEED = 75;
const RESPAWN_DELAY = 2.2;

export interface DebugTargetShip extends ProjectileTarget {
  setEnabled(enabled: boolean): void;
  update(dt: number, viewport: PlaygroundViewport): void;
  reset(viewport: PlaygroundViewport): void;
  dispose(): void;
}

export function createDebugTargetShip(scene: Scene, viewport: PlaygroundViewport, attackerTeam: DebugTeam): DebugTargetShip {
  const enemyTeam: DebugTeam = attackerTeam === "blue" ? "red" : "blue";
  const light = enemyTeam === "red" ? "#ff7b6b" : "#7cc4ff";
  const dark = enemyTeam === "red" ? "#b8322a" : "#1d5c9e";
  const spec = getShipClassSpec("frigate");

  // 构造最小 Ship 描述以复用 createShipHullMesh / createShipShadowMesh
  const shipStub = {
    shipClass: "frigate",
    len: spec.len,
    wid: spec.wid,
    light,
    dark,
    team: enemyTeam,
  } as Ship;

  const mesh: Mesh = createShipHullMesh("weaponsDebugTarget", shipStub, scene, 1);
  const material: StandardMaterial = createLitShipMaterial("weaponsDebugTargetMat", scene);
  mesh.material = material;
  mesh.renderingGroupId = 1;
  mesh.isPickable = false;

  const shadowMesh = createShipShadowMesh("weaponsDebugTargetShadow", shipStub, scene, 1, 1);
  const flags = createShipFlags("weaponsDebugTarget", { ...shipStub, name: "weaponsDebugTarget" }, mesh, scene, 1, 1);

  let enabled = false;
  let dirY: 1 | -1 = 1;
  let hitFlash = 0;
  let sinkTimer = 0;
  let wakeTimer = 0;
  let smokeTimer = 0;

  const target: DebugTargetShip = {
    x: viewport.width * 0.74,
    y: viewport.height * 0.5,
    vx: 0,
    vy: TARGET_SPEED,
    hp: spec.maxHp,
    sinking: false,
    len: spec.len,
    wid: spec.wid,
    angle: Math.PI / 2,
    takeDamage(dmg: number) {
      if (target.hp <= 0) return;
      target.hp = Math.max(0, target.hp - dmg);
      hitFlash = 1;
      if (target.hp <= 0) {
        target.sinking = true;
        sinkTimer = 0;
      }
    },
    setEnabled(next: boolean) {
      enabled = next;
      mesh.setEnabled(next);
      shadowMesh.setEnabled(next && !target.sinking);
    },
    reset(vp: PlaygroundViewport) {
      target.x = vp.width * 0.74;
      target.y = vp.height * 0.5;
      dirY = 1;
      target.vx = 0;
      target.vy = TARGET_SPEED;
      target.angle = Math.PI / 2;
      target.hp = spec.maxHp;
      target.sinking = false;
      hitFlash = 0;
      sinkTimer = 0;
      mesh.position.copyFrom(playgroundToScene(target.x, target.y, vp));
      mesh.rotation.set(0, 0, -(target.angle ?? 0));
      mesh.scaling.setAll(1);
      applyShipMaterialState(material, 1, 0, 1);
      shadowMesh.setEnabled(enabled);
    },
    update(dt: number, vp: PlaygroundViewport) {
      if (!enabled) return;

      hitFlash = Math.max(0, hitFlash - dt * 5);

      if (target.sinking) {
        sinkTimer += dt;
        const p = Math.min(1, sinkTimer / RESPAWN_DELAY);
        mesh.position.copyFrom(playgroundToScene(target.x, target.y, vp));
        mesh.position.z = p * 7;
        mesh.rotation.x = p * 0.28;
        mesh.rotation.y = p * 0.16;
        mesh.rotation.z = -(target.angle ?? 0);
        mesh.scaling.setAll(1 - p * 0.25);

        const darken = Math.max(0.1, 1 - p ** 0.75 * 0.9);
        const alpha = p < 0.64 ? 1 : Math.max(0, 1 - (p - 0.64) / 0.36);
        const flash = hitFlash * 0.6 * (1 - p);
        applyShipMaterialState(material, darken, flash, alpha);
        flags.sync(performance.now() * 0.001, 0, darken, flash, alpha);
        shadowMesh.setEnabled(false);

        smokeTimer += dt;
        if (smokeTimer >= 0.16) {
          smokeTimer = 0;
          emitDarkSmoke(target.x, target.y, 2);
        }

        if (sinkTimer >= RESPAWN_DELAY) {
          target.reset(vp);
        }
        return;
      }

      // 在右侧海域上下往返巡航
      const minY = vp.height * 0.22;
      const maxY = vp.height * 0.78;
      target.x = vp.width * 0.74;
      target.vy = dirY * TARGET_SPEED;
      target.y += target.vy * dt;
      if (target.y >= maxY) {
        target.y = maxY;
        dirY = -1;
      } else if (target.y <= minY) {
        target.y = minY;
        dirY = 1;
      }
      target.angle = dirY > 0 ? Math.PI / 2 : -Math.PI / 2;

      mesh.position.copyFrom(playgroundToScene(target.x, target.y, vp));
      mesh.rotation.set(0, 0, -target.angle);
      mesh.scaling.setAll(1);
      const flash = hitFlash * 0.85;
      applyShipMaterialState(material, 1, flash, 1);
      flags.sync(performance.now() * 0.001, 0, 1, flash, 1);

      shadowMesh.setEnabled(true);
      shadowMesh.position.copyFrom(mesh.position);
      shadowMesh.position.z = -0.06;
      shadowMesh.rotation.z = -target.angle;

      const curAngle = target.angle ?? 0;
      wakeTimer += dt;
      if (wakeTimer >= 0.14) {
        wakeTimer = 0;
        const sternX = target.x - Math.cos(curAngle) * (spec.len * 0.48);
        const sternY = target.y - Math.sin(curAngle) * (spec.len * 0.48);
        emitWake(sternX, sternY, curAngle, TARGET_SPEED);
      }
    },
    dispose() {
      flags.dispose();
      shadowMesh.material?.dispose();
      shadowMesh.dispose();
      material.dispose();
      mesh.dispose();
    },
  };

  target.reset(viewport);
  target.setEnabled(false);
  return target;
}
