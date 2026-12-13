// E 模式（单船视角）手动瞄准：把鼠标射线落到海面，判定是否落在「合理范围」，
// 并驱动被跟随舰船的炮塔按各自转速追随该点；瞄准镜 HUD 读取这里的状态绘制。
import { Matrix, Plane, Vector3, type Scene } from "@babylonjs/core";
import type { Ship } from "../ship/ship";
import { getShipCameraTarget, isShipFreeLook } from "../babylon";
import { shipCapsuleClearance } from "./utils";
import { isHudControlHovered, isUiBlocking } from "./ui-state";
import { WORLD_H, WORLD_W } from "./world";

// 离自身舰体太近（含压在船上）时不显示瞄准镜
const MIN_CLEARANCE = 28;
// 瞄准镜允许的最远距离 = 最大炮塔射程 × 该倍率（再往外就是天空 / 地平线附近）
const MAX_RANGE_FACTOR = 1.25;
// 射线几乎与海面平行（指向天空 / 地平线）时不认为命中海面
const MIN_RAY_DROP = 0.03;
const SEA_PLANE = new Plane(0, 0, 1, 0);

export interface ManualAimState {
  /** 鼠标是否落在合理的海面瞄准范围内 */
  valid: boolean;
  /** 鼠标海面落点（世界坐标，valid 时有效） */
  x: number;
  y: number;
  /** 鼠标在画布内的 CSS 像素位置 */
  screenX: number;
  screenY: number;
  /** 炮塔收敛度 0~1（1 = 已对准） */
  convergence: number;
  /** 是否至少有一门炮在射界内 */
  inArc: boolean;
  /** 至少一门炮已对准且装填完毕 */
  ready: boolean;
}

const state: ManualAimState = { valid: false, x: 0, y: 0, screenX: 0, screenY: 0, convergence: 0, inArc: false, ready: false };
let controlledShip: Ship | null = null;

export function getManualAimState(): Readonly<ManualAimState> {
  return state;
}

/** 当前有效的手动瞄准点；无效时返回 null */
export function getManualAimPoint(): { x: number; y: number } | null {
  return state.valid ? { x: state.x, y: state.y } : null;
}

function releaseControlledShip(): void {
  if (controlledShip) {
    controlledShip.manualControl = false;
    controlledShip.manualAim = null;
    controlledShip = null;
  }
  state.valid = false;
}

function maxAimRange(): number {
  // 重炮射程最大，取各舰炮塔射程的保守上限
  return 1100 * MAX_RANGE_FACTOR;
}

function pickSeaPoint(scene: Scene): { x: number; y: number } | null {
  const camera = scene.activeCamera;
  if (!camera) return null;
  const ray = scene.createPickingRay(scene.pointerX, scene.pointerY, Matrix.Identity(), camera);
  // 场景中 -Z 为上、海面 z=0：射线 z 分量必须明显朝向 +Z 才会落到海面
  if (ray.direction.z < MIN_RAY_DROP) return null;
  const distance = ray.intersectsPlane(SEA_PLANE);
  if (distance === null) return null;
  const point = ray.direction.scaleToRef(distance, new Vector3()).addInPlace(ray.origin);
  const x = point.x + WORLD_W / 2;
  const y = WORLD_H / 2 - point.y;
  if (x < 0 || x > WORLD_W || y < 0 || y > WORLD_H) return null;
  return { x, y };
}

/** 每帧调用：刷新 E 模式手动瞄准状态，并把瞄准点交给被跟随的舰船 */
export function updateManualAim(scene: Scene, enabled: boolean): void {
  const followed = enabled ? (getShipCameraTarget() as Ship | null) : null;
  if (!followed || !followed.alive) {
    releaseControlledShip();
    return;
  }
  if (controlledShip !== followed) {
    releaseControlledShip();
    controlledShip = followed;
  }
  if (isShipFreeLook()) {
    // 自由观察模式（V 键）：隐藏准星并交还火炮控制权，让舰船主炮自动自由射击
    followed.manualControl = false;
    followed.manualAim = null;
    followed.aimOrder = null;
    state.valid = false;
    state.convergence = 0;
    state.inArc = false;
    state.ready = false;
    return;
  }

  followed.manualControl = true;

  state.screenX = scene.pointerX;
  state.screenY = scene.pointerY;
  const point = pickSeaPoint(scene);
  let valid = false;
  if (point && !isHudControlHovered() && !isUiBlocking()) {
    const clearance = shipCapsuleClearance(point.x, point.y, followed);
    const dist = Math.hypot(point.x - followed.x, point.y - followed.y);
    valid = clearance >= MIN_CLEARANCE && dist <= maxAimRange();
  }
  state.valid = valid;
  if (!point || !valid) {
    followed.manualAim = null;
    state.convergence = 0;
    state.inArc = false;
    state.ready = false;
    return;
  }
  state.x = point.x;
  state.y = point.y;
  followed.manualAim = { x: point.x, y: point.y };
  const status = followed.getManualAimStatus(point.x, point.y);
  state.convergence = status.convergence;
  state.inArc = status.inArc;
  state.ready = status.ready;
}

export function resetManualAim(): void {
  releaseControlledShip();
}
