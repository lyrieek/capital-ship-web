// 巡洋舰与重巡洋舰精细化 3D 桅杆构建器（纯顶点色 Low-Poly，与舰体合并为单次绘制，不增加 DrawCall）。
// 包含轻巡（cruiserFore / cruiserAft）与重巡（heavyCruiserFore / heavyCruiserAft）四套分级结构：
// 三脚桁架斜撑、多层装甲观测/探照灯平台、错落多层横桁、斜桁与网框对空/对海雷达阵列。
import { Color3, MeshBuilder, Quaternion, Vector3, VertexBuffer, type Mesh, type Scene } from "@babylonjs/core";
import type { HullDetailBuilders } from "./hull-details";
import type { MastStyle } from "./hull-spec";

const MAST_POLE_COLOR = Color3.FromHexString("#c4ccd4");
const MAST_STRUT_COLOR = Color3.FromHexString("#9ea8b2");
const PLATFORM_DECK_COLOR = Color3.FromHexString("#384450");
const PLATFORM_RIM_COLOR = Color3.FromHexString("#bcc6d0");
const RADAR_BODY_COLOR = Color3.FromHexString("#4a5562");
const RADAR_FRAME_COLOR = Color3.FromHexString("#dce4ec");
const SEARCHLIGHT_LENS_COLOR = Color3.FromHexString("#eef4fa");
const WINDOW_SLIT_COLOR = Color3.FromHexString("#141b22");

const UP_AXIS = new Vector3(0, 1, 0);

export interface MastBuildOptions {
  baseX: number;
  baseY: number;
  zBase: number;
  height: number;
  baseDia: number;
  yardWidth: number;
  shipSize: number;
  style: MastStyle;
}

function paintStrutGradient(mesh: Mesh, color: Color3): void {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (!positions) return;
  const count = positions.length / 3;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < count; i++) {
    const z = positions[i * 3 + 2];
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const spanZ = Math.max(0.001, maxZ - minZ);
  const colors = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const t = (positions[i * 3 + 2] - minZ) / spanZ;
    const shade = 1.04 - 0.2 * t;
    colors[i * 4] = Math.min(1, color.r * shade);
    colors[i * 4 + 1] = Math.min(1, color.g * shade);
    colors[i * 4 + 2] = Math.min(1, color.b * shade);
    colors[i * 4 + 3] = 1;
  }
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  mesh.useVertexColors = true;
}

/** 计算斜撑中心线与水平面 z = zTarget 的精确交点 */
function intersectZPlane(p0: Vector3, p1: Vector3, zTarget: number): Vector3 {
  const dz = p1.z - p0.z;
  if (Math.abs(dz) < 1e-5) return p0.clone();
  const t = (zTarget - p0.z) / dz;
  return Vector3.Lerp(p0, p1, t);
}

/** 创建桅杆或斜撑落地的装甲法兰底座垫块，使支撑脚稳固贴合顶面 */
function makeFootPad(name: string, scene: Scene, x: number, y: number, zBase: number, dia: number, shipSize: number, b: HullDetailBuilders): Mesh {
  const padH = 0.42 * shipSize;
  return b.makeFlatCylinder(name, scene, dia * 1.16, dia * 1.32, padH, 8, x, y, zBase - padH * 0.5, RADAR_BODY_COLOR);
}

/** 创建连接任意两个 3D 端点的圆柱斜撑/桁架杆（平直着色 + 垂直明暗） */
function makeStrut(name: string, scene: Scene, p0: Vector3, p1: Vector3, diaTop: number, diaBot: number, color: Color3, tessellation = 6): Mesh {
  const delta = p1.subtract(p0);
  const len = delta.length();
  const cyl = MeshBuilder.CreateCylinder(name, { diameterTop: diaTop, diameterBottom: diaBot, height: Math.max(0.05, len), tessellation }, scene);
  if (len > 1e-4) {
    const dir = delta.scale(1 / len);
    const dot = Vector3.Dot(UP_AXIS, dir);
    if (dot < -0.9999) {
      cyl.rotationQuaternion = Quaternion.RotationAxis(new Vector3(1, 0, 0), Math.PI);
    } else if (dot < 0.9999) {
      const axis = Vector3.Cross(UP_AXIS, dir).normalize();
      const clampedDot = Math.max(-1, Math.min(1, dot));
      cyl.rotationQuaternion = Quaternion.RotationAxis(axis, Math.acos(clampedDot));
    }
  }
  cyl.position.copyFrom(p0.add(p1).scale(0.5));
  cyl.bakeCurrentTransformIntoVertices();
  cyl.convertToFlatShadedMesh();
  paintStrutGradient(cyl, color);
  return cyl;
}

/** 创建带深色甲板与亮灰防盾矮墙的桅楼/观测平台 */
function makeArmoredPlatform(
  prefix: string,
  scene: Scene,
  x: number,
  y: number,
  zBottom: number,
  lenX: number,
  widY: number,
  thick: number,
  rimH: number,
  b: HullDetailBuilders,
): Mesh[] {
  const rimT = Math.max(0.28, thick * 0.48);
  const zDeckCenter = zBottom - thick / 2;
  const zRimCenter = zBottom - thick - rimH / 2;
  return [
    // 深色平台钢板底盘
    b.makeFlatBox(`${prefix}_floor`, scene, lenX, widY, thick, x, y, zDeckCenter, PLATFORM_DECK_COLOR),
    // 四周亮灰防破片矮墙（俯视与斜视角下勾勒利落的战舰平台轮廓）
    b.makeFlatBox(`${prefix}_rimF`, scene, rimT, widY, rimH, x + lenX / 2 - rimT / 2, y, zRimCenter, PLATFORM_RIM_COLOR),
    b.makeFlatBox(`${prefix}_rimA`, scene, rimT, widY, rimH, x - lenX / 2 + rimT / 2, y, zRimCenter, PLATFORM_RIM_COLOR),
    b.makeFlatBox(`${prefix}_rimL`, scene, lenX - rimT * 2, rimT, rimH, x, y + widY / 2 - rimT / 2, zRimCenter, PLATFORM_RIM_COLOR),
    b.makeFlatBox(`${prefix}_rimR`, scene, lenX - rimT * 2, rimT, rimH, x, y - widY / 2 + rimT / 2, zRimCenter, PLATFORM_RIM_COLOR),
  ];
}

/** 创建标志性网框对空搜索雷达（SK / SC 矩形框 + 竖向偶极子栅条） */
function makeBedspringRadar(
  prefix: string,
  scene: Scene,
  x: number,
  y: number,
  zCenter: number,
  widthY: number,
  heightZ: number,
  barThick: number,
  spokes: number,
  b: HullDetailBuilders,
): Mesh[] {
  const parts: Mesh[] = [
    // 雷达基座转台与前伸支臂
    b.makeFlatBox(
      `${prefix}_ped`,
      scene,
      barThick * 3.2,
      barThick * 2.2,
      heightZ * 0.42,
      x - barThick * 1.4,
      y,
      zCenter + heightZ * 0.12,
      RADAR_BODY_COLOR,
    ),
    // 上下水平框边
    b.makeFlatBox(`${prefix}_top`, scene, barThick, widthY, barThick, x, y, zCenter - heightZ / 2, RADAR_FRAME_COLOR),
    b.makeFlatBox(`${prefix}_bot`, scene, barThick, widthY, barThick, x, y, zCenter + heightZ / 2, RADAR_FRAME_COLOR),
  ];
  // 竖向偶极子栅条
  for (let i = 0; i < spokes; i++) {
    const ratio = spokes === 1 ? 0 : i / (spokes - 1) - 0.5;
    parts.push(
      b.makeFlatBox(
        `${prefix}_v${i}`,
        scene,
        barThick * 0.85,
        barThick * 0.85,
        heightZ,
        x,
        y + ratio * (widthY - barThick),
        zCenter,
        RADAR_FRAME_COLOR,
      ),
    );
  }
  return parts;
}

/** 创建探照灯圆柱灯筒（深色外壳 + 亮色灯镜） */
function makeSearchlight(
  prefix: string,
  scene: Scene,
  x: number,
  y: number,
  zBase: number,
  radius: number,
  facingSign: 1 | -1,
  b: HullDetailBuilders,
): Mesh[] {
  const pedH = radius * 1.1;
  const zDrum = zBase - pedH - radius * 0.65;
  return [
    b.makeFlatCylinder(`${prefix}_ped`, scene, radius * 0.65, radius * 0.85, pedH, 6, x, y, zBase - pedH / 2, RADAR_BODY_COLOR),
    b.makeFlatBox(`${prefix}_body`, scene, radius * 1.6, radius * 1.35, radius * 1.3, x, y, zDrum, RADAR_BODY_COLOR),
    b.makeFlatBox(`${prefix}_lens`, scene, radius * 0.35, radius * 1.05, radius, x + facingSign * radius * 0.85, y, zDrum, SEARCHLIGHT_LENS_COLOR),
  ];
}

/** 经典单柱桅（鱼雷艇 / 护航舰 / 驱逐舰） */
function buildPoleMast(prefix: string, scene: Scene, o: MastBuildOptions, b: HullDetailBuilders): Mesh[] {
  const { baseX, baseY, zBase, height, baseDia, yardWidth, shipSize } = o;
  return [
    b.makeFlatCylinder(`${prefix}_pole`, scene, baseDia * 0.45, baseDia, height, 6, baseX, baseY, zBase - height / 2, MAST_POLE_COLOR),
    b.makeFlatBox(`${prefix}_yard`, scene, 0.7 * shipSize, yardWidth, 0.55 * shipSize, baseX, baseY, zBase - height * 0.72, MAST_POLE_COLOR),
    b.makeFlatBox(
      `${prefix}_radar`,
      scene,
      1.4 * shipSize,
      yardWidth * 0.42,
      0.9 * shipSize,
      baseX,
      baseY,
      zBase - height - 0.35 * shipSize,
      PLATFORM_RIM_COLOR,
    ),
  ];
}

/** 轻巡洋舰前桅（克利夫兰级：三脚斜撑 + 瞭望雷达平台 + 双层横桁 + 对海/对空雷达） */
function buildCruiserForeMast(prefix: string, scene: Scene, o: MastBuildOptions, b: HullDetailBuilders): Mesh[] {
  const { baseX, baseY, zBase, height, baseDia, yardWidth, shipSize: s } = o;
  const zPlat = zBase - height * 0.46;
  const zLowerTop = zBase - height * 0.72;
  const zYard1 = zBase - height * 0.62;
  const zYard2 = zBase - height * 0.82;
  const legSpreadX = 2.6 * s;
  const legSpreadY = 3.2 * s;
  const legDia = baseDia * 0.42;

  const parts: Mesh[] = [
    // 下主桅粗段 + 顶桅细段
    b.makeFlatCylinder(`${prefix}_trunk`, scene, baseDia * 0.62, baseDia, height * 0.72, 8, baseX, baseY, zBase - height * 0.36, MAST_POLE_COLOR),
    b.makeFlatCylinder(
      `${prefix}_topmast`,
      scene,
      baseDia * 0.28,
      baseDia * 0.54,
      height * 0.3,
      6,
      baseX,
      baseY,
      zLowerTop - height * 0.14,
      MAST_POLE_COLOR,
    ),
    // 瞭望/雷达平台（深灰底盘 + 亮灰防盾）
    ...makeArmoredPlatform(`${prefix}_plat`, scene, baseX + 0.5 * s, baseY, zPlat, 4.6 * s, 5.8 * s, 0.55 * s, 0.72 * s, b),
    // 平台前方火控观测圆鼓
    b.makeFlatCylinder(`${prefix}_spotting`, scene, 1.8 * s, 2.0 * s, 1.35 * s, 8, baseX + 1.4 * s, baseY, zPlat - 1.2 * s, RADAR_BODY_COLOR),
    // 下层主信号横桁 + 上层副横桁
    b.makeFlatBox(`${prefix}_yard1`, scene, 0.72 * s, yardWidth, 0.55 * s, baseX, baseY, zYard1, MAST_POLE_COLOR),
    b.makeFlatBox(`${prefix}_yard2`, scene, 0.55 * s, yardWidth * 0.56, 0.45 * s, baseX, baseY, zYard2, MAST_POLE_COLOR),
    // 前伸 SG 对海雷达小支架与天线
    b.makeFlatBox(`${prefix}_sgArm`, scene, 2.1 * s, 1.2 * s, 0.45 * s, baseX + 1.1 * s, baseY, zBase - height * 0.73, PLATFORM_RIM_COLOR),
    b.makeFlatBox(`${prefix}_sgDish`, scene, 0.75 * s, 2.6 * s, 1.15 * s, baseX + 2.0 * s, baseY, zBase - height * 0.76, RADAR_FRAME_COLOR),
    // 桅顶 SC 对空雷达网框
    ...makeBedspringRadar(`${prefix}_scRadar`, scene, baseX + 0.85 * s, baseY, zBase - height * 0.94, yardWidth * 0.28, 2.0 * s, 0.32 * s, 3, b),
  ];

  // 后向双三脚斜撑腿 + 横拉加固杆 + 横桁斜撑
  for (const side of [-1, 1] as const) {
    const pFoot = new Vector3(baseX - legSpreadX, baseY + side * legSpreadY, zBase + 0.4 * s);
    const pTop = new Vector3(baseX - 0.3 * s, baseY + side * 1.1 * s, zPlat + 0.1 * s);
    parts.push(
      makeStrut(`${prefix}_leg_${side}`, scene, pFoot, pTop, legDia * 0.8, legDia, MAST_STRUT_COLOR),
      // 下主横桁斜拉撑杆
      makeStrut(
        `${prefix}_yStay_${side}`,
        scene,
        new Vector3(baseX, baseY + side * 1.6 * s, zPlat - 0.4 * s),
        new Vector3(baseX, baseY + side * yardWidth * 0.34, zYard1 + 0.15 * s),
        0.32 * s,
        0.38 * s,
        MAST_STRUT_COLOR,
      ),
    );
  }
  // 三脚腿中段横向连杆
  const midZ = zBase - height * 0.23;
  parts.push(
    makeStrut(
      `${prefix}_tie`,
      scene,
      new Vector3(baseX - legSpreadX * 0.56, baseY - legSpreadY * 0.66, midZ),
      new Vector3(baseX - legSpreadX * 0.56, baseY + legSpreadY * 0.66, midZ),
      0.34 * s,
      0.34 * s,
      MAST_STRUT_COLOR,
    ),
  );

  return parts;
}

/** 轻巡洋舰后桅（克利夫兰级：三脚斜撑 + 中部探照灯平台 + 信号横桁 + 军舰旗斜桁） */
function buildCruiserAftMast(prefix: string, scene: Scene, o: MastBuildOptions, b: HullDetailBuilders): Mesh[] {
  const { baseX, baseY, zBase, height, baseDia, yardWidth, shipSize: s } = o;
  const zPlat = zBase - height * 0.44;
  const zYard = zBase - height * 0.68;
  const legSpreadX = 2.3 * s;
  const legSpreadY = 2.8 * s;
  const legDia = baseDia * 0.42;

  const parts: Mesh[] = [
    b.makeFlatCylinder(`${prefix}_trunk`, scene, baseDia * 0.6, baseDia, height * 0.72, 6, baseX, baseY, zBase - height * 0.36, MAST_POLE_COLOR),
    b.makeFlatCylinder(
      `${prefix}_topmast`,
      scene,
      baseDia * 0.3,
      baseDia * 0.52,
      height * 0.3,
      6,
      baseX,
      baseY,
      zBase - height * 0.85,
      MAST_POLE_COLOR,
    ),
    // 探照灯小平台 + 后向探照灯
    ...makeArmoredPlatform(`${prefix}_plat`, scene, baseX - 0.3 * s, baseY, zPlat, 3.8 * s, 4.6 * s, 0.5 * s, 0.62 * s, b),
    ...makeSearchlight(`${prefix}_sl`, scene, baseX - 0.8 * s, baseY, zPlat - 0.5 * s, 0.9 * s, -1, b),
    // 信号横桁 + 顶部副雷达杆
    b.makeFlatBox(`${prefix}_yard`, scene, 0.6 * s, yardWidth, 0.48 * s, baseX, baseY, zYard, MAST_POLE_COLOR),
    b.makeFlatBox(`${prefix}_topBar`, scene, 0.9 * s, yardWidth * 0.38, 0.7 * s, baseX, baseY, zBase - height * 0.94, RADAR_FRAME_COLOR),
    // 后倾信号斜桁（Gaff）
    makeStrut(
      `${prefix}_gaff`,
      scene,
      new Vector3(baseX - 0.3 * s, baseY, zBase - height * 0.52),
      new Vector3(baseX - 3.6 * s, baseY, zBase - height * 0.74),
      0.3 * s,
      0.44 * s,
      MAST_POLE_COLOR,
    ),
  ];

  for (const side of [-1, 1] as const) {
    parts.push(
      makeStrut(
        `${prefix}_leg_${side}`,
        scene,
        new Vector3(baseX - legSpreadX, baseY + side * legSpreadY, zBase + 0.4 * s),
        new Vector3(baseX - 0.3 * s, baseY + side * 0.9 * s, zPlat + 0.1 * s),
        legDia * 0.8,
        legDia,
        MAST_STRUT_COLOR,
      ),
    );
  }

  return parts;
}

/** 重巡洋舰前主桅（巴尔的摩级：四点重型三脚塔桅 + 双层装甲平台 + 探照灯/指挥塔 + 三层横桁 + 标志性 SK 大型网框对空雷达） */
function buildHeavyCruiserForeMast(prefix: string, scene: Scene, o: MastBuildOptions, b: HullDetailBuilders): Mesh[] {
  const { baseX, baseY, zBase, height, baseDia, yardWidth, shipSize: s } = o;
  const zTier1 = zBase - height * 0.28;
  const zTier2 = zBase - height * 0.53;
  const zTier3 = zBase - height * 0.75;
  const zYard1 = zBase - height * 0.61;
  const zYard2 = zBase - height * 0.79;
  const zYard3 = zBase - height * 0.91;
  // 收拢脚距，确保四点支腿连同法兰底座完全稳落于重巡舰桥顶面倒角内侧
  const legSpreadX = 2.5 * s;
  const legSpreadY = 4.0 * s;
  const legDia = baseDia * 0.46;
  const fwdFoot = new Vector3(baseX + 2.3 * s, baseY, zBase + 0.6 * s);
  const fwdTop = new Vector3(baseX + 0.9 * s, baseY, zTier1 + 0.1 * s);
  const fwdPadPos = intersectZPlane(fwdFoot, fwdTop, zBase);

  const parts: Mesh[] = [
    // 主桅根部法兰领圈
    makeFootPad(`${prefix}_trunkPad`, scene, baseX, baseY, zBase, baseDia, s, b),
    // 粗壮下主桅柱 + 中上段桅柱 + 细长顶桅针
    b.makeFlatCylinder(`${prefix}_trunk`, scene, baseDia * 0.66, baseDia, height * 0.66, 8, baseX, baseY, zBase - height * 0.33, MAST_POLE_COLOR),
    b.makeFlatCylinder(
      `${prefix}_topmast`,
      scene,
      baseDia * 0.26,
      baseDia * 0.56,
      height * 0.36,
      6,
      baseX,
      baseY,
      zBase - height * 0.82,
      MAST_POLE_COLOR,
    ),
    // 1. 一层信号与探照灯走廊平台（跨接三脚腿）
    ...makeArmoredPlatform(`${prefix}_t1`, scene, baseX - 0.6 * s, baseY, zTier1, 5.8 * s, 7.8 * s, 0.62 * s, 0.78 * s, b),
    // 2. 二层主战斗桅楼（宽阔装甲雷达火控平台 + 前方指挥小室 + 两侧观测炮位圆鼓）
    ...makeArmoredPlatform(`${prefix}_t2`, scene, baseX + 0.6 * s, baseY, zTier2, 6.2 * s, 7.6 * s, 0.68 * s, 0.92 * s, b),
    b.makeFlatBox(`${prefix}_t2House`, scene, 2.8 * s, 3.8 * s, 1.95 * s, baseX + 1.5 * s, baseY, zTier2 - 1.65 * s, PLATFORM_RIM_COLOR),
    // 观测暗窗后缘缩入指挥室内部、前缘凸出 0.16s，避免背面共面闪烁
    b.makeFlatBox(`${prefix}_t2Win`, scene, 2.0 * s, 3.2 * s, 0.42 * s, baseX + 2.06 * s, baseY, zTier2 - 1.9 * s, WINDOW_SLIT_COLOR),
    // 3. 三层 SG 对海雷达小巢与抛物面天线
    ...makeArmoredPlatform(`${prefix}_t3`, scene, baseX + 0.7 * s, baseY, zTier3, 3.1 * s, 3.4 * s, 0.48 * s, 0.55 * s, b),
    b.makeFlatCylinder(`${prefix}_sgPed`, scene, 0.9 * s, 1.15 * s, 1.2 * s, 6, baseX + 1.2 * s, baseY, zTier3 - 1.08 * s, RADAR_BODY_COLOR),
    b.makeFlatBox(`${prefix}_sgDish`, scene, 0.85 * s, 3.2 * s, 1.3 * s, baseX + 1.6 * s, baseY, zTier3 - 1.85 * s, RADAR_FRAME_COLOR),
    // 4. 三层错落横桁（下宽主横桁 + 中层无线电横桁 + 顶层信号短桁）
    b.makeFlatBox(`${prefix}_yard1`, scene, 0.82 * s, yardWidth * 1.06, 0.62 * s, baseX - 0.2 * s, baseY, zYard1, MAST_POLE_COLOR),
    b.makeFlatBox(`${prefix}_yard2`, scene, 0.64 * s, yardWidth * 0.68, 0.5 * s, baseX - 0.35 * s, baseY, zYard2, MAST_POLE_COLOR),
    b.makeFlatBox(`${prefix}_yard3`, scene, 0.48 * s, yardWidth * 0.38, 0.4 * s, baseX, baseY, zYard3, MAST_POLE_COLOR),
    // 5. 巴尔的摩级标志性大型 SK 矩形网框对空雷达（4 栅条，极具辨识度）
    ...makeBedspringRadar(`${prefix}_skRadar`, scene, baseX + 1.6 * s, baseY, zBase - height * 0.67, yardWidth * 0.36, 2.75 * s, 0.36 * s, 4, b),
    // 6. 顶桅 VHF/IFF 十字天线
    b.makeFlatBox(`${prefix}_topIff`, scene, 1.2 * s, yardWidth * 0.22, 0.55 * s, baseX, baseY, zBase - height * 0.97, RADAR_FRAME_COLOR),
    // 7. 前向辅助斜撑腿及落地垫块（四点受力桁架）
    makeFootPad(`${prefix}_fwdPad`, scene, fwdPadPos.x, fwdPadPos.y, zBase, legDia * 0.88, s, b),
    makeStrut(`${prefix}_fwdLeg`, scene, fwdFoot, fwdTop, legDia * 0.72, legDia * 0.88, MAST_STRUT_COLOR),
  ];

  const rearTiePoints: Vector3[] = [];
  // 重型双后三脚支腿 + 落地垫块 + 一层探照灯 + 二层侧翼观测鼓 + 双层横桁斜撑
  for (const side of [-1, 1] as const) {
    const pFoot = new Vector3(baseX - legSpreadX, baseY + side * legSpreadY, zBase + 0.6 * s);
    const pTop = new Vector3(baseX - 0.5 * s, baseY + side * 1.45 * s, zTier2 + 0.1 * s);
    const pPad = intersectZPlane(pFoot, pTop, zBase);
    const pMid = intersectZPlane(pFoot, pTop, zTier1 + 0.1 * s);
    rearTiePoints.push(intersectZPlane(pFoot, pTop, zBase - height * 0.14));
    parts.push(
      makeFootPad(`${prefix}_legPad_${side}`, scene, pPad.x, pPad.y, zBase, legDia, s, b),
      makeStrut(`${prefix}_leg_${side}`, scene, pFoot, pTop, legDia * 0.82, legDia, MAST_STRUT_COLOR),
      // 一层平台两侧探照灯
      ...makeSearchlight(`${prefix}_sl_${side}`, scene, baseX - 1.1 * s, baseY + side * 3.1 * s, zTier1 - 0.62 * s, 0.92 * s, -1, b),
      // 二层平台外侧火控/防空观测圆桶
      b.makeFlatCylinder(
        `${prefix}_tub_${side}`,
        scene,
        2.05 * s,
        1.85 * s,
        1.2 * s,
        8,
        baseX + 0.4 * s,
        baseY + side * 3.8 * s,
        zTier2 - 0.85 * s,
        PLATFORM_RIM_COLOR,
      ),
      // 一层横桁强固斜拉杆
      makeStrut(
        `${prefix}_y1Stay_${side}`,
        scene,
        new Vector3(baseX - 0.2 * s, baseY + side * 2.2 * s, zTier2 - 0.5 * s),
        new Vector3(baseX - 0.2 * s, baseY + side * yardWidth * 0.38, zYard1 + 0.2 * s),
        0.36 * s,
        0.44 * s,
        MAST_STRUT_COLOR,
      ),
      // 二层横桁斜拉杆
      makeStrut(
        `${prefix}_y2Stay_${side}`,
        scene,
        new Vector3(baseX - 0.2 * s, baseY + side * 1.1 * s, zTier3 - 0.2 * s),
        new Vector3(baseX - 0.35 * s, baseY + side * yardWidth * 0.24, zYard2 + 0.15 * s),
        0.28 * s,
        0.34 * s,
        MAST_STRUT_COLOR,
      ),
      // 腿间交叉斜撑（X 型桁架感，精确连接支腿中心线）
      makeStrut(
        `${prefix}_xBrace_${side}`,
        scene,
        pMid,
        new Vector3(baseX - 0.5 * s, baseY - side * 1.45 * s, zTier2 + 0.1 * s),
        0.32 * s,
        0.32 * s,
        MAST_STRUT_COLOR,
      ),
    );
  }

  // 三脚腿下段横梁（精确对齐两腿轴心）
  parts.push(makeStrut(`${prefix}_lowTie`, scene, rearTiePoints[0], rearTiePoints[1], 0.4 * s, 0.4 * s, MAST_STRUT_COLOR));

  return parts;
}

/** 重巡洋舰后主桅（巴尔的摩级：重型三脚支腿 + 双探照灯/指挥平台 + 双层横桁 + 斜桁 + 后部网框雷达） */
function buildHeavyCruiserAftMast(prefix: string, scene: Scene, o: MastBuildOptions, b: HullDetailBuilders): Mesh[] {
  const { baseX, baseY, zBase, height, baseDia, yardWidth, shipSize: s } = o;
  const zPlat = zBase - height * 0.46;
  const zYard1 = zBase - height * 0.63;
  const zYard2 = zBase - height * 0.83;
  const legSpreadX = 3.3 * s;
  const legSpreadY = 3.9 * s;
  const legDia = baseDia * 0.44;

  const parts: Mesh[] = [
    makeFootPad(`${prefix}_trunkPad`, scene, baseX, baseY, zBase, baseDia, s, b),
    b.makeFlatCylinder(`${prefix}_trunk`, scene, baseDia * 0.64, baseDia, height * 0.68, 8, baseX, baseY, zBase - height * 0.34, MAST_POLE_COLOR),
    b.makeFlatCylinder(
      `${prefix}_topmast`,
      scene,
      baseDia * 0.28,
      baseDia * 0.54,
      height * 0.34,
      6,
      baseX,
      baseY,
      zBase - height * 0.83,
      MAST_POLE_COLOR,
    ),
    // 宽阔后部探照灯与雷达平台 + 中央火控盒
    ...makeArmoredPlatform(`${prefix}_plat`, scene, baseX - 0.5 * s, baseY, zPlat, 5.2 * s, 6.8 * s, 0.6 * s, 0.78 * s, b),
    b.makeFlatBox(`${prefix}_aftDir`, scene, 2.2 * s, 2.4 * s, 1.5 * s, baseX + 0.5 * s, baseY, zPlat - 1.35 * s, PLATFORM_RIM_COLOR),
    // 双层横桁
    b.makeFlatBox(`${prefix}_yard1`, scene, 0.72 * s, yardWidth, 0.56 * s, baseX, baseY, zYard1, MAST_POLE_COLOR),
    b.makeFlatBox(`${prefix}_yard2`, scene, 0.54 * s, yardWidth * 0.54, 0.44 * s, baseX, baseY, zYard2, MAST_POLE_COLOR),
    // 重型后倾斜桁（Gaff）
    makeStrut(
      `${prefix}_gaff`,
      scene,
      new Vector3(baseX - 0.4 * s, baseY, zBase - height * 0.5),
      new Vector3(baseX - 4.6 * s, baseY, zBase - height * 0.75),
      0.34 * s,
      0.5 * s,
      MAST_POLE_COLOR,
    ),
    // 后桅顶网框雷达
    ...makeBedspringRadar(`${prefix}_aftRadar`, scene, baseX - 0.8 * s, baseY, zBase - height * 0.93, yardWidth * 0.3, 2.0 * s, 0.32 * s, 3, b),
  ];

  const aftTiePoints: Vector3[] = [];
  for (const side of [-1, 1] as const) {
    const pFoot = new Vector3(baseX - legSpreadX, baseY + side * legSpreadY, zBase + 0.6 * s);
    const pTop = new Vector3(baseX - 0.4 * s, baseY + side * 1.3 * s, zPlat + 0.1 * s);
    const pPad = intersectZPlane(pFoot, pTop, zBase);
    aftTiePoints.push(intersectZPlane(pFoot, pTop, zBase - height * 0.23));
    parts.push(
      makeFootPad(`${prefix}_legPad_${side}`, scene, pPad.x, pPad.y, zBase, legDia, s, b),
      makeStrut(`${prefix}_leg_${side}`, scene, pFoot, pTop, legDia * 0.82, legDia, MAST_STRUT_COLOR),
      // 左右双探照灯
      ...makeSearchlight(`${prefix}_sl_${side}`, scene, baseX - 1.3 * s, baseY + side * 2.1 * s, zPlat - 0.6 * s, 0.95 * s, -1, b),
      // 主横桁斜撑
      makeStrut(
        `${prefix}_yStay_${side}`,
        scene,
        new Vector3(baseX, baseY + side * 1.8 * s, zPlat - 0.45 * s),
        new Vector3(baseX, baseY + side * yardWidth * 0.35, zYard1 + 0.18 * s),
        0.32 * s,
        0.4 * s,
        MAST_STRUT_COLOR,
      ),
    );
  }

  // 三脚腿横向连杆
  parts.push(makeStrut(`${prefix}_tie`, scene, aftTiePoints[0], aftTiePoints[1], 0.38 * s, 0.38 * s, MAST_STRUT_COLOR));

  return parts;
}

/** 按桅杆样式分派构建对应的 Low-Poly 3D 桅杆部件 */
export function buildDetailedMastParts(prefix: string, scene: Scene, o: MastBuildOptions, b: HullDetailBuilders): Mesh[] {
  if (o.style === "cruiserFore") return buildCruiserForeMast(prefix, scene, o, b);
  if (o.style === "cruiserAft") return buildCruiserAftMast(prefix, scene, o, b);
  if (o.style === "heavyCruiserFore") return buildHeavyCruiserForeMast(prefix, scene, o, b);
  if (o.style === "heavyCruiserAft") return buildHeavyCruiserAftMast(prefix, scene, o, b);
  return buildPoleMast(prefix, scene, o, b);
}
