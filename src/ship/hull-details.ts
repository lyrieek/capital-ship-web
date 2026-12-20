// 舰船程序化甲板与船体细节构建（纯顶点色 Low-Poly 几何，与舰体合并为单次绘制）。
// 包含：甲板拼缝/走道板、锚机与锚链、系缆桩、侧舷防擦条、舰桥舷窗带、甲板舱盖。
import { Color3, type Mesh, type Scene } from "@babylonjs/core";

export interface HullDetailBuilders {
  makeFlatBox: (
    name: string,
    scene: Scene,
    width: number,
    depthY: number,
    heightZ: number,
    x: number,
    y: number,
    zCenter: number,
    color: Color3,
  ) => Mesh;
  makeFlatCylinder: (
    name: string,
    scene: Scene,
    diameterTop: number,
    diameterBottom: number,
    height: number,
    tessellation: number,
    x: number,
    y: number,
    zCenter: number,
    color: Color3,
  ) => Mesh;
}

const DECK_PANEL_DARK = Color3.FromHexString("#384048");
const DECK_PANEL_LIGHT = Color3.FromHexString("#525c66");
const CHAIN_COLOR = Color3.FromHexString("#262d34");
const HARDWARE_COLOR = Color3.FromHexString("#66707a");
const HATCH_COLOR = Color3.FromHexString("#59636d");
const RUB_RAIL_COLOR = Color3.FromHexString("#646f7a");
const WINDOW_SLIT_COLOR = Color3.FromHexString("#161d24");

/** 创建甲板表面肌理：防滑走道板、舰首锚机与锚链、系缆桩、舷侧护板、舱盖 */
export function buildDeckAndHullDetails(
  name: string,
  scene: Scene,
  len: number,
  wid: number,
  bow: number,
  zDeckTop: number,
  zFreeboardTop: number,
  shipSize: number,
  b: HullDetailBuilders,
): Mesh[] {
  const plateH = 0.14 * shipSize;
  const plateZ = zDeckTop - plateH / 2;
  const parts: Mesh[] = [];

  // 1. 纵向中线防滑钢板与左右舷行走步道（打破大面积单一纯灰甲板）
  const walkwayLen = len * 0.62;
  const walkwayX = -len * 0.04;
  parts.push(b.makeFlatBox(`${name}_dCenterStrip`, scene, walkwayLen, wid * 0.1, plateH, walkwayX, 0, plateZ, DECK_PANEL_DARK));
  for (const side of [-1, 1] as const) {
    parts.push(
      b.makeFlatBox(`${name}_dWalk_${side}`, scene, len * 0.44, wid * 0.075, plateH, -len * 0.05, side * wid * 0.28, plateZ, DECK_PANEL_LIGHT),
    );
  }

  // 2. 横向甲板接缝暗线（营造钢板分段焊接质感）
  const seamRatios = [-0.36, -0.22, -0.08, 0.08, 0.22, 0.34];
  for (let i = 0; i < seamRatios.length; i++) {
    const sx = seamRatios[i] * len;
    const widthScale = sx > len / 2 - bow ? 0.45 : 0.78;
    parts.push(b.makeFlatBox(`${name}_dSeam_${i}`, scene, 0.55 * shipSize, wid * widthScale, plateH * 0.9, sx, 0, plateZ, DECK_PANEL_DARK));
  }

  // 3. 舰首锚机（绞盘鼓）与双侧锚链
  const capstanX = len * 0.355;
  parts.push(
    b.makeFlatBox(
      `${name}_windlassBase`,
      scene,
      3.2 * shipSize,
      wid * 0.28,
      0.55 * shipSize,
      capstanX,
      0,
      zDeckTop - 0.275 * shipSize,
      HARDWARE_COLOR,
    ),
    b.makeFlatCylinder(
      `${name}_capstanL`,
      scene,
      1.3 * shipSize,
      1.5 * shipSize,
      0.95 * shipSize,
      8,
      capstanX,
      wid * 0.08,
      zDeckTop - 0.85 * shipSize,
      CHAIN_COLOR,
    ),
    b.makeFlatCylinder(
      `${name}_capstanR`,
      scene,
      1.3 * shipSize,
      1.5 * shipSize,
      0.95 * shipSize,
      8,
      capstanX,
      -wid * 0.08,
      zDeckTop - 0.85 * shipSize,
      CHAIN_COLOR,
    ),
  );
  for (const side of [-1, 1] as const) {
    parts.push(
      b.makeFlatBox(
        `${name}_chain_${side}`,
        scene,
        len * 0.08,
        0.75 * shipSize,
        0.22 * shipSize,
        len * 0.395,
        side * wid * 0.09,
        zDeckTop - 0.11 * shipSize,
        CHAIN_COLOR,
      ),
    );
  }

  // 4. 左右舷系缆桩（船肩与船尾各一对）
  const bollardX = [len * 0.24, -len * 0.42];
  for (let i = 0; i < bollardX.length; i++) {
    for (const side of [-1, 1] as const) {
      parts.push(
        b.makeFlatCylinder(
          `${name}_bollard_${i}_${side}`,
          scene,
          1.1 * shipSize,
          1.25 * shipSize,
          0.72 * shipSize,
          6,
          bollardX[i],
          side * wid * 0.39,
          zDeckTop - 0.36 * shipSize,
          HARDWARE_COLOR,
        ),
      );
    }
  }

  // 5. 舷侧水平防擦装甲条（在斜视角下切出清晰明暗棱线）
  const railZ = zFreeboardTop + 0.55 * shipSize;
  const railLen = len - bow - 4 * shipSize;
  const railX = -bow / 2;
  for (const side of [-1, 1] as const) {
    parts.push(
      b.makeFlatBox(
        `${name}_rubRail_${side}`,
        scene,
        railLen,
        0.42 * shipSize,
        0.38 * shipSize,
        railX,
        side * (wid / 2 + 0.08 * shipSize),
        railZ,
        RUB_RAIL_COLOR,
      ),
    );
  }

  // 6. 甲板检修小舱盖（增强船体机械感）
  const hatchX = [len * 0.08, -len * 0.31];
  for (let i = 0; i < hatchX.length; i++) {
    for (const side of [-1, 1] as const) {
      parts.push(
        b.makeFlatBox(
          `${name}_hatch_${i}_${side}`,
          scene,
          3.4 * shipSize,
          2.6 * shipSize,
          0.42 * shipSize,
          hatchX[i],
          side * wid * 0.2,
          zDeckTop - 0.21 * shipSize,
          HATCH_COLOR,
        ),
      );
    }
  }

  return parts;
}

/** 创建舰桥观测舷窗暗带（包裹顶层指挥塔前缘与两侧） */
export function buildBridgeWindowSlit(
  name: string,
  scene: Scene,
  x: number,
  y: number,
  zCenter: number,
  len: number,
  wid: number,
  height: number,
  b: HullDetailBuilders,
): Mesh[] {
  const slitH = Math.max(0.32, height * 0.24);
  const slitZ = zCenter - height * 0.12;
  return [
    b.makeFlatBox(`${name}_winFront`, scene, len + 0.16, wid * 0.92, slitH, x + 0.08, y, slitZ, WINDOW_SLIT_COLOR),
    b.makeFlatBox(`${name}_winSide`, scene, len * 0.78, wid + 0.16, slitH, x - len * 0.04, y, slitZ, WINDOW_SLIT_COLOR),
  ];
}

/** 创建烟囱后侧细排汽管 */
export function buildFunnelSteamPipe(
  name: string,
  scene: Scene,
  baseX: number,
  baseY: number,
  zBase: number,
  funnelD: number,
  funnelH: number,
  shipSize: number,
  b: HullDetailBuilders,
): Mesh {
  return b.makeFlatCylinder(
    `${name}_steamPipe`,
    scene,
    0.45 * shipSize,
    0.58 * shipSize,
    funnelH * 0.92,
    6,
    baseX - funnelD * 0.56,
    baseY,
    zBase - funnelH * 0.46,
    CHAIN_COLOR,
  );
}
