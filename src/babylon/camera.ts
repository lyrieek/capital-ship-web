import { Camera, FreeCamera, Vector3, type Scene } from "@babylonjs/core";
import { MIN_VIEW_H, MIN_VIEW_W, WORLD_H, WORLD_W } from "../game/world";

export interface OrthoCameraOptions {
  width: number;
  height: number;
  positionZ?: number;
  minZ?: number;
  maxZ?: number;
}

/**
 * 最大缩放限制（视口最大可覆盖全地图范围的比例，0.40 = 最多显示全地图的 40%）。
 * 说明：本模块中 `zoom` 越小，正交视口 `baseWidth / zoom` 越大、看到的地图范围越广；
 * 因此「限制最大缩放到全地图 40%」等价于动态约束 `zoom >= baseWidth / (WORLD_W * MAX_MAP_VIEW_RATIO)`，
 * 确保任意分辨率下视口都不会超过全地图的 40%。
 */
export const MAX_MAP_VIEW_RATIO = 0.4;

/** 开局初始视口覆盖全地图的比例（60%，仅用于开局过场动画起点，随后 900ms 内自动缩放到目标比例）。 */
export const INITIAL_MAP_VIEW_RATIO = 0.6;

/** 开局自动缩放动画的目标视口比例（全地图的 30%）。 */
export const AUTO_ZOOM_TARGET_MAP_RATIO = 0.3;

/** 开局自动缩放动画时长（秒，900ms）。 */
export const INTRO_ZOOM_DURATION_SEC = 0.9;

/** 最大放大倍率上限（视口缩小时的 zoom 上限）。 */
export const MAX_ZOOM = 3;

let baseWidth = MIN_VIEW_W;
let baseHeight = MIN_VIEW_H;
let zoom = 1;
let introZoomActive = false;
let introZoomElapsed = 0;

/** 根据当前视口基准尺寸计算允许的最小 zoom（对应最大可见全地图比例 MAX_MAP_VIEW_RATIO）。 */
export function getMinZoom(): number {
  return Math.max(baseWidth / (WORLD_W * MAX_MAP_VIEW_RATIO), baseHeight / (WORLD_H * MAX_MAP_VIEW_RATIO));
}

/** 计算使视口恰好覆盖全地图指定比例（如 0.6 / 0.4 / 0.3）所需的 zoom 值。 */
export function getZoomForMapRatio(ratio: number): number {
  const safeRatio = Math.min(1, Math.max(0.05, ratio));
  return Math.max(baseWidth / (WORLD_W * safeRatio), baseHeight / (WORLD_H * safeRatio));
}

function applyClampedZoom(value: number): number {
  const minZoom = getMinZoom();
  const maxZoom = Math.max(MAX_ZOOM, minZoom);
  zoom = value < minZoom ? minZoom : value > maxZoom ? maxZoom : value;
  return zoom;
}

/** 取消开局自动缩放动画，并将当前缩放夹紧到允许的 40% 最大视口范围内。 */
export function cancelIntroZoom(): void {
  if (!introZoomActive) return;
  introZoomActive = false;
  applyClampedZoom(zoom);
}

export function getZoom(): number {
  return zoom;
}

/** 更新正交相机的基准视口（CSS 像素，未除 zoom）；窗口尺寸变化后调用。 */
export function setCameraBaseSize(width: number, height: number): void {
  if (width <= 0 || height <= 0) return;
  baseWidth = width;
  baseHeight = height;
  if (!introZoomActive) {
    applyClampedZoom(zoom);
  }
}

export function getViewWidth(): number {
  return baseWidth / zoom;
}

export function getViewHeight(): number {
  return baseHeight / zoom;
}

export function setZoom(value: number): number {
  introZoomActive = false;
  return applyClampedZoom(value);
}

export function zoomBy(factor: number): number {
  return setZoom(zoom * factor);
}

export type CameraViewMode = "ortho" | "autoOverview";
export type ShipCameraHeadingMode = "muzzle" | "hull";

export interface ShipCameraTarget {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly len: number;
  readonly alive: boolean;
  readonly turretAngles?: readonly number[];
  readonly gunMode?: "all" | "aftOnly";
}

const DEFAULT_OVERVIEW_PITCH_RAD = (32 * Math.PI) / 180;
const ELEVATED_OVERVIEW_PITCH_RAD = (20 * Math.PI) / 180;
const ELEVATED_OVERVIEW_ZOOM = 0.65;
const MIN_OVERVIEW_PITCH_RAD = (8 * Math.PI) / 180;
const MAX_OVERVIEW_PITCH_RAD = (62 * Math.PI) / 180;
const MAX_OVERVIEW_YAW_RAD = (45 * Math.PI) / 180;
const AUTO_OVERVIEW_FOV = 0.8;
const SHIP_VIEW_FOV = 0.85;
const MAX_SHIP_YAW_OFFSET_RAD = (60 * Math.PI) / 180;
const MIN_SHIP_PITCH_OFFSET_RAD = (-15 * Math.PI) / 180;
const MAX_SHIP_PITCH_OFFSET_RAD = (35 * Math.PI) / 180;
const MIN_SHIP_DISTANCE_SCALE = 0.65;
const MAX_SHIP_DISTANCE_SCALE = 1.8;
const TILT_DAMPING = 18;

let cameraViewMode: CameraViewMode = "ortho";
let overviewPitch = DEFAULT_OVERVIEW_PITCH_RAD;
let overviewYaw = 0;
let cameraHeading = 0;
let targetOverviewPitch = DEFAULT_OVERVIEW_PITCH_RAD;
let targetOverviewYaw = 0;
let targetCameraHeading = 0;
let shipCameraTarget: ShipCameraTarget | null = null;
let shipCameraHeadingMode: ShipCameraHeadingMode = "muzzle";
let shipYawOffset = 0;
let shipPitchOffset = 0;
let targetShipYawOffset = 0;
let targetShipPitchOffset = 0;
let shipDistanceScale = 1;
let lastTargetX = 0;
let lastTargetY = 0;

type CameraViewModeListener = (mode: CameraViewMode) => void;
const viewModeListeners = new Set<CameraViewModeListener>();

function clampAngle(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function dampAngle(current: number, target: number, dt: number): number {
  if (dt <= 0) return target;
  const k = 1 - Math.exp(-TILT_DAMPING * dt);
  return current + (target - current) * k;
}

function applyPerspectivePosition(camera: FreeCamera, sceneX: number, sceneY: number): void {
  const distance = getViewHeight() / 2 / Math.tan(camera.fov / 2);
  const cosPitch = Math.cos(overviewPitch);
  const localX = -distance * cosPitch * Math.sin(overviewYaw);
  const localY = -distance * Math.sin(overviewPitch);
  const sinH = Math.sin(cameraHeading);
  const cosH = Math.cos(cameraHeading);
  camera.position.set(sceneX + localX * cosH + localY * sinH, sceneY - localX * sinH + localY * cosH, -distance * cosPitch * Math.cos(overviewYaw));
  camera.setTarget(new Vector3(sceneX, sceneY, 0));
}

export function applyZoomToCamera(camera: FreeCamera): void {
  const w = getViewWidth();
  const h = getViewHeight();
  camera.orthoLeft = -w / 2;
  camera.orthoRight = w / 2;
  camera.orthoTop = h / 2;
  camera.orthoBottom = -h / 2;
  if (camera.mode === Camera.PERSPECTIVE_CAMERA && !shipCameraTarget) {
    applyPerspectivePosition(camera, lastTargetX, lastTargetY);
  }
}

/** 相机轻微倾斜与摆动效果（可选项，默认关闭） */
export interface CameraEffect {
  /** 是否开启倾斜摆动 */
  enabled: boolean;
  /** 基础倾斜角度（度），绕 X 轴，使画面稍微俯仰 */
  tiltAngle: number;
  /** 摆动角度幅度（度） */
  swayAngle: number;
  /** 摆动速度（弧度/秒） */
  swaySpeed: number;
}

/** 默认：关闭，20° 倾斜，25° 上下摆动幅度，2.5 弧度/秒上下摆动速度；左右摆动更轻微、更缓慢 */
export const DEFAULT_CAMERA_EFFECT: CameraEffect = {
  enabled: false,
  tiltAngle: 20,
  swayAngle: 25,
  swaySpeed: 2.5,
};

// 全局相机效果状态（与 expanse/ocean-state 同风格：模块级单例，供任意页面读写）。
// 对象仅被替换，从不原地改写，故可安全持有 DEFAULT_CAMERA_EFFECT 的引用。
let cameraEffect: CameraEffect = DEFAULT_CAMERA_EFFECT;

export function getCameraEffect(): CameraEffect {
  return cameraEffect;
}

export function setCameraEffect(patch: Partial<CameraEffect>): void {
  cameraEffect = {
    enabled: patch.enabled ?? cameraEffect.enabled,
    tiltAngle: patch.tiltAngle ?? cameraEffect.tiltAngle,
    swayAngle: patch.swayAngle ?? cameraEffect.swayAngle,
    swaySpeed: patch.swaySpeed ?? cameraEffect.swaySpeed,
  };
}

export function resetCameraEffect(): void {
  cameraEffect = DEFAULT_CAMERA_EFFECT;
}

export function createOrthoCamera(scene: Scene, options: OrthoCameraOptions): FreeCamera {
  const camera = new FreeCamera("camera", new Vector3(0, 0, options.positionZ ?? -100), scene);
  camera.setTarget(Vector3.Zero());
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  baseWidth = options.width;
  baseHeight = options.height;
  applyZoomToCamera(camera);
  // 正交俯视只用到相机到场景的一小段深度：收紧 near/far 能显著提高深度精度。
  // 相机在 positionZ（默认 -100），场景对象大概在 z = [-34, 0]，所以 [1, 200] 足够。
  camera.minZ = options.minZ ?? 1;
  camera.maxZ = options.maxZ ?? 200;
  scene.activeCamera = camera;
  return camera;
}

export function getCameraViewMode(): CameraViewMode {
  return cameraViewMode;
}

export function setCameraViewMode(mode: CameraViewMode): void {
  shipCameraTarget = null;
  if (cameraViewMode === mode) return;
  cameraViewMode = mode;
  for (const listener of viewModeListeners) listener(mode);
}

export function getShipCameraTarget(): ShipCameraTarget | null {
  return shipCameraTarget;
}

export function getShipCameraHeadingMode(): ShipCameraHeadingMode {
  return shipCameraHeadingMode;
}

export function setShipCameraHeadingMode(mode: ShipCameraHeadingMode): void {
  shipCameraHeadingMode = mode;
  shipYawOffset = 0;
  targetShipYawOffset = 0;
}

export function toggleShipCameraHeadingMode(): ShipCameraHeadingMode {
  shipCameraHeadingMode = shipCameraHeadingMode === "muzzle" ? "hull" : "muzzle";
  shipYawOffset = 0;
  targetShipYawOffset = 0;
  return shipCameraHeadingMode;
}

export function adjustShipCameraDistance(factor: number): void {
  shipDistanceScale = clampAngle(shipDistanceScale * factor, MIN_SHIP_DISTANCE_SCALE, MAX_SHIP_DISTANCE_SCALE);
}

export function setShipCameraTarget(target: ShipCameraTarget | null): void {
  shipCameraTarget = target;
  shipCameraHeadingMode = "muzzle";
  shipYawOffset = 0;
  shipPitchOffset = 0;
  targetShipYawOffset = 0;
  targetShipPitchOffset = 0;
  shipDistanceScale = 1;
  if (target && cameraViewMode !== "autoOverview") {
    cameraViewMode = "autoOverview";
    for (const listener of viewModeListeners) listener("autoOverview");
  }
}

export function elevateOverviewCamera(): void {
  shipCameraTarget = null;
  overviewYaw = 0;
  overviewPitch = ELEVATED_OVERVIEW_PITCH_RAD;
  targetOverviewYaw = 0;
  targetOverviewPitch = ELEVATED_OVERVIEW_PITCH_RAD;
  setZoom(Math.min(zoom, ELEVATED_OVERVIEW_ZOOM));
  if (cameraViewMode !== "autoOverview") {
    cameraViewMode = "autoOverview";
    for (const listener of viewModeListeners) listener("autoOverview");
  }
}

export function subscribeCameraViewMode(listener: CameraViewModeListener): () => void {
  viewModeListeners.add(listener);
  return () => {
    viewModeListeners.delete(listener);
  };
}

export function getCameraHeading(): number {
  return cameraHeading;
}

/** 围绕海平面法线（Z 轴）旋转镜头 Y 轴朝向，使画面向左 / 向右旋转。 */
export function adjustCameraHeading(deltaRad: number): void {
  if (shipCameraTarget) {
    targetShipYawOffset = clampAngle(targetShipYawOffset + deltaRad, -MAX_SHIP_YAW_OFFSET_RAD, MAX_SHIP_YAW_OFFSET_RAD);
    return;
  }
  targetCameraHeading += deltaRad;
}

export function adjustCameraTilt(deltaYawRad: number, deltaPitchRad: number): void {
  if (shipCameraTarget) {
    targetShipYawOffset = clampAngle(targetShipYawOffset + deltaYawRad, -MAX_SHIP_YAW_OFFSET_RAD, MAX_SHIP_YAW_OFFSET_RAD);
    targetShipPitchOffset = clampAngle(targetShipPitchOffset + deltaPitchRad, MIN_SHIP_PITCH_OFFSET_RAD, MAX_SHIP_PITCH_OFFSET_RAD);
    return;
  }
  targetOverviewYaw = clampAngle(targetOverviewYaw + deltaYawRad, -MAX_OVERVIEW_YAW_RAD, MAX_OVERVIEW_YAW_RAD);
  targetOverviewPitch = clampAngle(targetOverviewPitch + deltaPitchRad, MIN_OVERVIEW_PITCH_RAD, MAX_OVERVIEW_PITCH_RAD);
}

/** 复位当前视角的偏航与俯仰角（舰船视角复位偏移，全局俯视复位到默认角度）。 */
export function resetCameraTilt(): void {
  if (shipCameraTarget) {
    targetShipYawOffset = 0;
    targetShipPitchOffset = 0;
    return;
  }
  targetOverviewYaw = 0;
  targetOverviewPitch = DEFAULT_OVERVIEW_PITCH_RAD;
  targetCameraHeading = 0;
}

export function resetCameraViewState(): void {
  zoom = getZoomForMapRatio(INITIAL_MAP_VIEW_RATIO);
  introZoomActive = true;
  introZoomElapsed = 0;
  overviewPitch = DEFAULT_OVERVIEW_PITCH_RAD;
  overviewYaw = 0;
  cameraHeading = 0;
  targetOverviewPitch = DEFAULT_OVERVIEW_PITCH_RAD;
  targetOverviewYaw = 0;
  targetCameraHeading = 0;
  shipCameraTarget = null;
  shipCameraHeadingMode = "muzzle";
  shipYawOffset = 0;
  shipPitchOffset = 0;
  targetShipYawOffset = 0;
  targetShipPitchOffset = 0;
  shipDistanceScale = 1;
  lastTargetX = 0;
  lastTargetY = 0;
}

function getShipCameraBaseHeading(target: ShipCameraTarget): number {
  if (shipCameraHeadingMode === "muzzle" && target.turretAngles && target.turretAngles.length > 0) {
    const turretIndex = target.gunMode === "aftOnly" ? target.turretAngles.length - 1 : 0;
    return target.angle + (target.turretAngles[turretIndex] ?? 0);
  }
  return target.angle;
}

function applyShipPerspective(camera: FreeCamera, target: ShipCameraTarget): void {
  if (camera.mode !== Camera.PERSPECTIVE_CAMERA) {
    camera.mode = Camera.PERSPECTIVE_CAMERA;
  }
  camera.upVector.set(0, 0, -1);
  camera.fov = SHIP_VIEW_FOV;
  camera.minZ = 2;
  camera.maxZ = 6000;

  const shipSceneX = target.x - WORLD_W / 2;
  const shipSceneY = WORLD_H / 2 - target.y;
  const heading = getShipCameraBaseHeading(target) + shipYawOffset;
  const fwdX = Math.cos(heading);
  const fwdY = -Math.sin(heading);

  const backDist = target.len * 0.72 * shipDistanceScale;
  const height = Math.max(42, target.len * 0.42) * shipDistanceScale;
  camera.position.set(shipSceneX - fwdX * backDist, shipSceneY - fwdY * backDist, -height);

  const lookDist = target.len * 2.6;
  const pitchDrop = Math.sin(shipPitchOffset) * lookDist * 0.6;
  const targetZ = clampAngle(-4 - pitchDrop, -height * 0.8, 40);
  camera.setTarget(new Vector3(shipSceneX + fwdX * lookDist, shipSceneY + fwdY * lookDist, targetZ));
}

/** 每帧调用：在正交俯视、舰船视角与透视俯视之间切换，并基于焦点坐标定位相机。 */
export function updateCameraViewMode(camera: FreeCamera | null, focusX: number, focusY: number, dt = 0): void {
  if (!camera) return;
  const sceneX = focusX - WORLD_W / 2;
  const sceneY = WORLD_H / 2 - focusY;
  lastTargetX = sceneX;
  lastTargetY = sceneY;

  if (introZoomActive && dt > 0 && !shipCameraTarget) {
    introZoomElapsed = Math.min(INTRO_ZOOM_DURATION_SEC, introZoomElapsed + dt);
    const p = introZoomElapsed / INTRO_ZOOM_DURATION_SEC;
    const eased = 1 - (1 - p) ** 3;
    const startZoom = getZoomForMapRatio(INITIAL_MAP_VIEW_RATIO);
    const targetZoom = getZoomForMapRatio(AUTO_ZOOM_TARGET_MAP_RATIO);
    if (p >= 1) {
      applyClampedZoom(targetZoom);
      introZoomActive = false;
    } else {
      zoom = startZoom + (targetZoom - startZoom) * eased;
    }
    if (camera.mode === Camera.ORTHOGRAPHIC_CAMERA) {
      applyZoomToCamera(camera);
    }
  }

  if (shipCameraTarget && shipCameraTarget.alive) {
    shipYawOffset = dampAngle(shipYawOffset, targetShipYawOffset, dt);
    shipPitchOffset = dampAngle(shipPitchOffset, targetShipPitchOffset, dt);
    applyShipPerspective(camera, shipCameraTarget);
    return;
  }

  cameraHeading = dampAngle(cameraHeading, targetCameraHeading, dt);
  camera.upVector.set(Math.sin(cameraHeading), Math.cos(cameraHeading), 0);

  if (cameraViewMode === "ortho") {
    if (camera.mode !== Camera.ORTHOGRAPHIC_CAMERA) {
      camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
      applyZoomToCamera(camera);
    }
    camera.position.set(sceneX, sceneY, -100);
    camera.minZ = 1;
    camera.maxZ = 200;
    camera.setTarget(new Vector3(sceneX, sceneY, 0));
    return;
  }

  overviewYaw = dampAngle(overviewYaw, targetOverviewYaw, dt);
  overviewPitch = dampAngle(overviewPitch, targetOverviewPitch, dt);
  if (camera.mode !== Camera.PERSPECTIVE_CAMERA) {
    camera.mode = Camera.PERSPECTIVE_CAMERA;
  }
  camera.fov = AUTO_OVERVIEW_FOV;
  camera.minZ = 50;
  camera.maxZ = 6000;
  applyPerspectivePosition(camera, sceneX, sceneY);
}

/** 每帧调用：根据时间给相机施加轻微倾斜与摆动；enabled 为 false 时保持当前镜头朝向。 */
export function updateCameraEffect(camera: FreeCamera | null, time: number): void {
  if (!camera) return;
  if (shipCameraTarget && shipCameraTarget.alive) return;
  const eff = cameraEffect;
  if (!eff.enabled) {
    if (cameraViewMode === "ortho") {
      camera.rotation.x = 0;
      if (cameraHeading === 0) {
        camera.rotation.z = 0;
      }
    }
    return;
  }
  const tilt = (eff.tiltAngle * Math.PI) / 180;
  // 上下（X 轴）：速度保持，幅度稍大
  const pitch = Math.sin(time * eff.swaySpeed) * ((eff.swayAngle * Math.PI) / 180);
  // 左右（Z 轴）：速度减半、幅度缩小，更轻微缓慢
  const yaw = Math.sin(time * eff.swaySpeed * 0.5) * ((eff.swayAngle * 0.35 * Math.PI) / 180);
  camera.rotation.x = tilt + pitch;
  camera.rotation.z = yaw;
}
