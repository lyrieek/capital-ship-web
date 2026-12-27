// 舰船选择、选中圈与手动攻击：主游戏和 playground 共用
import { Color3, KeyboardEventTypes, MeshBuilder, PointerEventTypes, StandardMaterial, type Mesh, type Scene } from "@babylonjs/core";
import type { Ship } from "../ship/ship";
import type { Port } from "./port";
import { getShipCameraTarget, isShipFreeLook } from "../babylon";
import { cancelTorpedoAim, isTorpedoAiming, setTorpedoAimPoint, triggerTorpedoCancelHintPulse } from "./torpedo-aim";
import { scenePointToWorld } from "./camera-focus";
import { isUiBlocking } from "./ui-state";
import { getManualAimPoint, getManualAimState } from "./manual-aim";

export interface AttackOrder {
  ship: Ship;
  target: Ship;
}

export interface ShipInteractionOptions {
  // 右键落点（世界像素坐标）；不传则不启用右键指令
  onMove?: (x: number, y: number) => void;
}

export interface SelectionRing {
  mesh: Mesh;
  dispose(): void;
}

// 选中状态：只维护舰船列表，通过 onChange 同步外部 UI
export class ShipSelection {
  private ships: Ship[] = [];
  private hovered: Ship | null = null;
  private hoveredPort: Port | null = null;
  private readonly onChange?: (ships: readonly Ship[]) => void;

  constructor(onChange?: (ships: readonly Ship[]) => void) {
    this.onChange = onChange;
  }

  get list(): readonly Ship[] {
    return this.ships;
  }

  get count(): number {
    return this.ships.length;
  }

  has(ship: Ship): boolean {
    return this.ships.includes(ship);
  }

  setHovered(ship: Ship | null): void {
    this.hovered = ship && ship.alive ? ship : null;
  }

  isHovered(ship: Ship): boolean {
    return this.hovered === ship;
  }

  setHoveredPort(port: Port | null): void {
    this.hoveredPort = port && port.alive ? port : null;
  }

  isPortHovered(port: Port): boolean {
    return this.hoveredPort === port;
  }

  select(ship: Ship, additive = false): void {
    if (!ship.alive) return;
    if (!additive) {
      this.set([ship]);
      return;
    }
    this.set(this.has(ship) ? this.ships.filter((item) => item !== ship) : [...this.ships, ship]);
  }

  selectMany(ships: readonly Ship[]): void {
    this.set(ships.filter((ship) => ship.alive));
  }

  clear(): void {
    this.set([]);
  }

  // 清理已死亡或已不在战场上的舰船（重开一局后旧对象会全部失效）
  retain(ships: readonly Ship[]): void {
    if (this.hovered && (!this.hovered.alive || !ships.includes(this.hovered))) {
      this.hovered = null;
    }
    if (this.hoveredPort && !this.hoveredPort.alive) {
      this.hoveredPort = null;
    }
    const next = this.ships.filter((ship) => ship.alive && ships.includes(ship));
    if (next.length !== this.ships.length) this.set(next);
  }

  private set(ships: Ship[]): void {
    this.ships = ships;
    this.onChange?.(ships);
  }
}

// 每艘选中舰船各自寻找最近的存活敌舰
export function nearestEnemyOrders(ships: readonly Ship[], selected: readonly Ship[]): AttackOrder[] {
  const orders: AttackOrder[] = [];
  for (const ship of selected) {
    if (!ship.alive) continue;

    let target: Ship | null = null;
    let nearest = Number.POSITIVE_INFINITY;
    for (const candidate of ships) {
      if (!candidate.alive || candidate.team === ship.team) continue;
      const distance = (candidate.x - ship.x) ** 2 + (candidate.y - ship.y) ** 2;
      if (distance < nearest) {
        nearest = distance;
        target = candidate;
      }
    }

    if (target) orders.push({ ship, target });
  }
  return orders;
}

// 创建贴在海面、舰船下方的选中圈：使用 Babylon 原生 Torus 网格，作为舰船下方的绿色椭圆环
// 默认 Torus 立于 XZ 平面，rotation.x = PI/2 将其躺平到 XY 平面面对正交相机；
// X 轴保持完整直径（宽，对应舰船长度方向），Y 轴按舰船宽度缩放（窄），形成“宽长高窄”的椭圆；
// 单面朝相机 + 轻微透明，保持完整不闪烁，不做任何动画。
const ringMaterials = new WeakMap<Scene, StandardMaterial>();

function getSelectionRingMaterial(scene: Scene): StandardMaterial {
  const cached = ringMaterials.get(scene);
  if (cached) return cached;
  const material = new StandardMaterial("shipRingMaterial", scene);
  material.diffuseColor = Color3.FromHexString("#4ade80");
  material.emissiveColor = Color3.FromHexString("#4ade80");
  material.alpha = 0.6;
  // 单面朝相机，避免正反面透明叠加在薄环上产生深度闪烁
  // separateCullingPass：先渲染背面再渲染正面，修复单网格内自透明导致的三角形排序瑕疵
  // disableDepthWrite：选中圈不写入深度缓冲，不遮挡其上的舰船与血条
  material.separateCullingPass = true;
  material.disableDepthWrite = true;
  ringMaterials.set(scene, material);
  scene.onDisposeObservable.addOnce(() => {
    ringMaterials.delete(scene);
  });
  return material;
}

export function createSelectionRing(scene: Scene, ship: Ship, renderingGroupId: number): SelectionRing {
  const diameter = ship.len * 1.3;
  const mesh = MeshBuilder.CreateTorus(
    `shipRing_${ship.name}`,
    {
      diameter,
      thickness: 4,
      tessellation: 64,
    },
    scene,
  );
  // 躺平到 XY 平面面对相机。世界矩阵是 Scale→Rotation→Translation，
  // rotation.x = PI/2 后本地 Z → 世界 Y，所以「按船宽压扁」要改 scaling.z。
  mesh.rotation.x = Math.PI / 2;
  mesh.scaling.set(1, 1, (ship.wid * 2) / diameter);
  mesh.renderingGroupId = renderingGroupId;
  mesh.isPickable = false;
  // 与舰体同组内靠 alphaIndex 排在舰体下面（0 → 1 → 炮塔 2）
  mesh.alphaIndex = 0;

  mesh.material = getSelectionRingMaterial(scene);
  mesh.setEnabled(false);

  return {
    mesh,
    dispose: () => {
      mesh.dispose();
    },
  };
}

// 拾取当前指针下的舰船：只有挂到舰体上的 metadata 才算可点对象。
// 海面 / 地形 / 炮塔都不参与，避免给每个 Mesh 挂 ActionManager。
function pickShip(scene: Scene): Ship | null {
  const picked = scene.pick(scene.pointerX, scene.pointerY, (mesh) => mesh.isPickable && mesh.metadata !== null && mesh.metadata !== undefined);
  const meta = picked?.pickedMesh?.metadata;
  if (meta && typeof meta === "object" && "shipClass" in meta) {
    return meta as Ship;
  }
  return null;
}

function pickPort(scene: Scene): Port | null {
  const picked = scene.pick(scene.pointerX, scene.pointerY, (mesh) => mesh.isPickable && mesh.metadata !== null && mesh.metadata !== undefined);
  const meta = picked?.pickedMesh?.metadata;
  if (meta && typeof meta === "object" && "kind" in meta && meta.kind === "port") {
    const port = (meta as { kind: "port"; port: Port }).port;
    return port.alive ? port : null;
  }
  return null;
}

/**
 * 场景级指针输入：左键选择（Shift 多选）、右键移动、悬停光标。
 * 用 POINTERDOWN 而不是 ActionManager 的 PICK/TAP：
 * - 快速连点/Shift 多选不会被 Babylon 的双击分类吞掉；
 * - 以后加框选/拖拽/指令队列时，可以直接在这一个状态机里扩展。
 * 返回解绑函数。
 */
export function bindPointerInput(scene: Scene, selection: ShipSelection, options: ShipInteractionOptions = {}): () => void {
  const observer = scene.onPointerObservable.add((info) => {
    // Modal / 遮罩打开时暂停场景输入
    if (isUiBlocking()) {
      if (info.type === PointerEventTypes.POINTERMOVE) {
        scene.defaultCursor = "default";
        scene.hoverCursor = "default";
        selection.setHovered(null);
        selection.setHoveredPort(null);
      }
      return;
    }

    if (info.type === PointerEventTypes.POINTERMOVE) {
      if (getShipCameraTarget()) {
        // 自由观察模式（V 键）隐藏准星并显示抓取手型；瞄准模式在准星有效时隐藏系统光标，避免双重准星
        const cursor = isShipFreeLook() ? "grab" : getManualAimState().valid ? "none" : "crosshair";
        scene.defaultCursor = cursor;
        scene.defaultCursor = cursor;
        scene.hoverCursor = cursor;
        selection.setHovered(null);
        selection.setHoveredPort(null);
        if (isTorpedoAiming()) {
          const point = scenePointToWorld(scene, scene.pointerX, scene.pointerY);
          if (point) setTorpedoAimPoint(point.x, point.y);
        }
        return;
      }
      if (isTorpedoAiming()) {
        scene.defaultCursor = "crosshair";
        scene.hoverCursor = "crosshair";
        selection.setHovered(null);
        selection.setHoveredPort(null);
        const point = scenePointToWorld(scene, scene.pointerX, scene.pointerY);
        if (point) setTorpedoAimPoint(point.x, point.y);
        return;
      }
      const ship = pickShip(scene);
      const port = ship ? null : pickPort(scene);
      scene.defaultCursor = "default";
      scene.hoverCursor = ship ? "pointer" : "default";
      selection.setHovered(ship);
      selection.setHoveredPort(port);
      return;
    }

    if (info.type !== PointerEventTypes.POINTERDOWN) return;
    const event = info.event as PointerEvent;

    if (event.button === 2 && isTorpedoAiming()) {
      cancelTorpedoAim();
      return;
    }

    const currentShipTarget = getShipCameraTarget() as Ship | null;
    if (currentShipTarget) {
      if (event.button === 0 && currentShipTarget.alive) {
        const hasReadyGun = currentShipTarget.turretCDs.some((cd) => cd <= 0);
        if (hasReadyGun) {
          // 只在瞄准镜有效（鼠标落在合理海面范围）时才下达射击指令
          const point = getManualAimPoint();
          if (point) currentShipTarget.aimOrder = point;
        }
      }
      return;
    }

    if (event.button === 0) {
      if (isTorpedoAiming()) {
        triggerTorpedoCancelHintPulse();
        return;
      }
      const ship = pickShip(scene);
      if (ship) selection.select(ship, event.shiftKey);
      else selection.clear();
      return;
    }

    if (event.button === 2 && options.onMove) {
      const point = scenePointToWorld(scene, scene.pointerX, scene.pointerY);
      if (point) options.onMove(point.x, point.y);
    }
  });

  return () => {
    scene.onPointerObservable.remove(observer);
    scene.defaultCursor = "default";
    scene.hoverCursor = "default";
    selection.setHovered(null);
    selection.setHoveredPort(null);
  };
}

// F 键：对当前选择执行一次攻击指令（兼容中文输入法，优先匹配物理键码 KeyF）
export function bindAttackKey(scene: Scene, attack: () => void): void {
  scene.onKeyboardObservable.add((info) => {
    if (info.type !== KeyboardEventTypes.KEYDOWN) return;
    if (info.event.repeat || (info.event.code !== "KeyF" && info.event.key.toLowerCase() !== "f")) return;

    info.event.preventDefault();
    attack();
  });
}
