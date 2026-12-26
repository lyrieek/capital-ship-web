// 程序化圆角/倒角棱柱与无 Z-Fighting 凹陷舷窗舰桥构建器（纯顶点色 Low-Poly，合并绘制零额外 DrawCall）。
import { Mesh, VertexData, type Color3, type Scene } from "@babylonjs/core";

export interface BeveledBoxOptions {
  width: number;
  depthY: number;
  heightZ: number;
  x: number;
  y: number;
  zCenter: number;
  color: Color3;
  /** 垂直四角圆角半径（<= 0 时退化为直角矩形） */
  cornerRadius?: number;
  /** 顶缘 45° 倒角尺寸（<= 0 时保持平顶） */
  topBevel?: number;
  /** 底缘 45° 倒角尺寸（<= 0 时保持平底） */
  bottomBevel?: number;
  /** 每个圆角的弧段数（默认 2，兼顾柔和圆边与 Low-Poly 面数） */
  cornerSegments?: number;
  /** 可选：用于垂直 AO 渐变的全局 Z 范围（堆叠多层时保持无缝明暗过渡） */
  shadeMinZ?: number;
  shadeMaxZ?: number;
  /** 可选：顶部/底部明暗倍率（默认 1.04 / 0.84） */
  topTint?: number;
  bottomTint?: number;
  /** 可选：单独控制前后四角的圆角开关（供凹陷舷窗后墙与上下层严密贴合） */
  roundFront?: boolean;
  roundAft?: boolean;
}

export interface RecessedBridgeOptions {
  x: number;
  y: number;
  zCenter: number;
  len: number;
  wid: number;
  height: number;
  shipSize: number;
  wallColor: Color3;
  windowColor: Color3;
  cornerRadius?: number;
  topBevel?: number;
  /** 实心后墙占总长度的比例（默认 0.22，保证前部与两侧形成贯通凹槽暗窗） */
  aftSolidRatio?: number;
}

/**
 * 生成绕 Z 轴逆时针（CCW）排列的圆角矩形 2D 轮廓点。
 * roundFront 控制 +X 端两角，roundAft 控制 -X 端两角。
 */
export function buildRoundedRectPolygon(
  cx: number,
  cy: number,
  width: number,
  depthY: number,
  radius: number,
  cornerSegments = 2,
  roundFront = true,
  roundAft = true,
): [number, number][] {
  const hw = width * 0.5;
  const hd = depthY * 0.5;
  const r = Math.max(0, Math.min(radius, hw * 0.9, hd * 0.9));
  const segs = Math.max(1, Math.floor(cornerSegments));

  if (r <= 1e-4 || (!roundFront && !roundAft)) {
    return [
      [cx - hw, cy - hd],
      [cx + hw, cy - hd],
      [cx + hw, cy + hd],
      [cx - hw, cy + hd],
    ];
  }

  const pts: [number, number][] = [];
  const pushCorner = (cornerX: number, cornerY: number, centerX: number, centerY: number, startAngle: number, endAngle: number, rounded: boolean) => {
    if (!rounded) {
      pts.push([cornerX, cornerY]);
      return;
    }
    for (let i = 0; i <= segs; i++) {
      const a = startAngle + ((endAngle - startAngle) * i) / segs;
      pts.push([centerX + Math.cos(a) * r, centerY + Math.sin(a) * r]);
    }
  };

  // 逆时针四角：后右(-X,-Y) -> 前右(+X,-Y) -> 前左(+X,+Y) -> 后左(-X,+Y)
  pushCorner(cx - hw, cy - hd, cx - hw + r, cy - hd + r, Math.PI, Math.PI * 1.5, roundAft);
  pushCorner(cx + hw, cy - hd, cx + hw - r, cy - hd + r, Math.PI * 1.5, Math.PI * 2, roundFront);
  pushCorner(cx + hw, cy + hd, cx + hw - r, cy + hd - r, 0, Math.PI * 0.5, roundFront);
  pushCorner(cx - hw, cy + hd, cx - hw + r, cy + hd - r, Math.PI * 0.5, Math.PI, roundAft);
  return pts;
}

/** 根据上下两圈或多圈同顶点数轮廓，生成平直着色 + 垂直 AO 渐变的封闭棱柱网格 */
function buildMultiRingPrism(
  name: string,
  scene: Scene,
  rings: readonly { poly: readonly [number, number][]; z: number }[],
  color: Color3,
  shadeMinZ: number,
  shadeMaxZ: number,
  topTint: number,
  bottomTint: number,
): Mesh {
  const n = rings[0].poly.length;
  const spanZ = Math.max(0.001, shadeMaxZ - shadeMinZ);
  const positions: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];

  const pushVert = (x: number, y: number, z: number, extraShade = 1) => {
    const t = Math.max(0, Math.min(1, (z - shadeMinZ) / spanZ));
    const shade = (topTint + (bottomTint - topTint) * t) * extraShade;
    positions.push(x, y, z);
    colors.push(Math.min(1, color.r * shade), Math.min(1, color.g * shade), Math.min(1, color.b * shade), 1);
  };

  // 1. 顶盖（朝 -Z，与 model-3d.ts createPrismMesh 保持完全一致的绕序）
  const topRing = rings[0];
  let cxT = 0;
  let cyT = 0;
  for (let i = 0; i < n; i++) {
    cxT += topRing.poly[i][0];
    cyT += topRing.poly[i][1];
  }
  cxT /= n;
  cyT /= n;
  const topStart = positions.length / 3;
  pushVert(cxT, cyT, topRing.z, 1.02);
  for (let i = 0; i < n; i++) {
    pushVert(topRing.poly[i][0], topRing.poly[i][1], topRing.z, 1.0);
  }
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    indices.push(topStart, topStart + 1 + i, topStart + 1 + next);
  }

  // 2. 底盖（朝 +Z）
  const botRing = rings.at(-1)!;
  let cxB = 0;
  let cyB = 0;
  for (let i = 0; i < n; i++) {
    cxB += botRing.poly[i][0];
    cyB += botRing.poly[i][1];
  }
  cxB /= n;
  cyB /= n;
  const botStart = positions.length / 3;
  pushVert(cxB, cyB, botRing.z, 0.9);
  for (let i = 0; i < n; i++) {
    pushVert(botRing.poly[i][0], botRing.poly[i][1], botRing.z, 0.92);
  }
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    indices.push(botStart, botStart + 1 + next, botStart + 1 + i);
  }

  // 3. 各环间侧面（每面独立 4 顶点，保留清脆 Low-Poly 倒角与圆边高光）
  for (let r = 0; r < rings.length - 1; r++) {
    const upper = rings[r];
    const lower = rings[r + 1];
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      const [x0t, y0t] = upper.poly[i];
      const [x1t, y1t] = upper.poly[next];
      const [x0b, y0b] = lower.poly[i];
      const [x1b, y1b] = lower.poly[next];
      const base = positions.length / 3;
      pushVert(x0t, y0t, upper.z, 1.0);
      pushVert(x1t, y1t, upper.z, 1.0);
      pushVert(x1b, y1b, lower.z, 1.0);
      pushVert(x0b, y0b, lower.z, 1.0);
      indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.colors = colors;

  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  mesh.useVertexColors = true;
  return mesh;
}

/** 创建带轻微垂直圆角与可选上下 45° 倒角的 Low-Poly 箱体网格 */
export function createBeveledBoxMesh(name: string, scene: Scene, o: BeveledBoxOptions): Mesh {
  const { width, depthY, heightZ, x, y, zCenter, color } = o;
  const segs = o.cornerSegments ?? 2;
  const roundFront = o.roundFront ?? true;
  const roundAft = o.roundAft ?? true;
  const rOuter = Math.max(0, Math.min(o.cornerRadius ?? Math.min(width, depthY) * 0.08, width * 0.44, depthY * 0.44));

  const maxBevel = Math.min(heightZ * 0.42, width * 0.25, depthY * 0.25);
  const topBev = Math.max(0, Math.min(o.topBevel ?? 0, maxBevel));
  const botBev = Math.max(0, Math.min(o.bottomBevel ?? 0, Math.max(0, heightZ - topBev - 0.05), maxBevel));

  const zTop = zCenter - heightZ * 0.5;
  const zBot = zCenter + heightZ * 0.5;

  const outerPoly = buildRoundedRectPolygon(x, y, width, depthY, rOuter, segs, roundFront, roundAft);
  const rings: { poly: [number, number][]; z: number }[] = [];

  if (topBev > 1e-3) {
    const rTop = Math.max(0, rOuter - topBev);
    rings.push(
      { poly: buildRoundedRectPolygon(x, y, width - topBev * 2, depthY - topBev * 2, rTop, segs, roundFront, roundAft), z: zTop },
      { poly: outerPoly, z: zTop + topBev },
    );
  } else {
    rings.push({ poly: outerPoly, z: zTop });
  }

  if (botBev > 1e-3) {
    rings.push({ poly: outerPoly, z: zBot - botBev });
    const rBot = Math.max(0, rOuter - botBev);
    rings.push({
      poly: buildRoundedRectPolygon(x, y, width - botBev * 2, depthY - botBev * 2, rBot, segs, roundFront, roundAft),
      z: zBot,
    });
  } else {
    rings.push({ poly: outerPoly, z: zBot });
  }

  return buildMultiRingPrism(name, scene, rings, color, o.shadeMinZ ?? zTop, o.shadeMaxZ ?? zBot, o.topTint ?? 1.04, o.bottomTint ?? 0.84);
}

/**
 * 构建三层零重叠（彻底杜绝 Z-Fighting）的圆角舰桥指挥塔：
 * 下墙层 + 中间凹陷舷窗层（后部实心壁 + 前/侧内缩深色玻璃带）+ 上部帽檐倒角层。
 */
export function buildRecessedBridgeTower(name: string, scene: Scene, o: RecessedBridgeOptions): Mesh[] {
  const { x, y, zCenter, len, wid, height, shipSize, wallColor, windowColor } = o;
  const zTop = zCenter - height * 0.5;
  const zBot = zCenter + height * 0.5;

  const cornerR = Math.max(0, Math.min(o.cornerRadius ?? Math.min(len, wid) * 0.08, len * 0.35, wid * 0.35));
  const rawSlitH = Math.max(0.32, height * 0.24);
  const slitH = Math.min(rawSlitH, height * 0.44);
  const minUpperH = Math.max(0.28, height * 0.18);
  const minLowerH = Math.max(0.32, height * 0.22);

  const desiredSlitCenter = zCenter - height * 0.12;
  const zSlitTop = Math.max(zTop + minUpperH, Math.min(zBot - minLowerH - slitH, desiredSlitCenter - slitH * 0.5));
  const zSlitBot = zSlitTop + slitH;
  const upperH = zSlitTop - zTop;
  const lowerH = zBot - zSlitBot;
  const topBevel = Math.max(0, Math.min(o.topBevel ?? Math.min(upperH * 0.24, cornerR * 0.42), upperH * 0.35));

  // 后部实心壁长度至少包住圆角半径，确保与上下层的后侧圆角完全齐平无缝
  const xMin = x - len * 0.5;
  const xMax = x + len * 0.5;
  const aftLen = Math.min(len * 0.45, Math.max(len * (o.aftSolidRatio ?? 0.22), cornerR + 0.35 * shipSize));
  const xSplit = xMin + aftLen;

  // 内缩玻璃带：前缘与两侧均显著退入墙面内侧，无任何共面三角形
  const inset = Math.min(len * 0.1, wid * 0.1, Math.max(0.28, 0.55 * shipSize));
  const glassRearOverlap = Math.min(aftLen * 0.4, inset);
  const glassMinX = xSplit - glassRearOverlap;
  const glassMaxX = xMax - inset;
  const glassLen = Math.max(0.4, glassMaxX - glassMinX);
  const glassWid = Math.max(0.4, wid - inset * 2);
  const glassR = Math.max(0, cornerR - inset);

  return [
    // 1. 下部墙体（平顶无倒角，作为清晰窗台下沿）
    createBeveledBoxMesh(`${name}_lower`, scene, {
      width: len,
      depthY: wid,
      heightZ: lowerH,
      x,
      y,
      zCenter: zSlitBot + lowerH * 0.5,
      color: wallColor,
      cornerRadius: cornerR,
      shadeMinZ: zTop,
      shadeMaxZ: zBot,
    }),
    // 2a. 中层后部实心壁（后角圆角与上下层完全一致，前侧平直隐藏于内缩接缝处）
    createBeveledBoxMesh(`${name}_midAft`, scene, {
      width: aftLen,
      depthY: wid,
      heightZ: slitH,
      x: xMin + aftLen * 0.5,
      y,
      zCenter: zSlitTop + slitH * 0.5,
      color: wallColor,
      cornerRadius: cornerR,
      roundFront: false,
      roundAft: true,
      shadeMinZ: zTop,
      shadeMaxZ: zBot,
    }),
    // 2b. 中层内缩深色舷窗带（严格位于上下墙体边界之内，数学上不可能发生 Z-Fighting）
    createBeveledBoxMesh(`${name}_winCore`, scene, {
      width: glassLen,
      depthY: glassWid,
      heightZ: slitH,
      x: glassMinX + glassLen * 0.5,
      y,
      zCenter: zSlitTop + slitH * 0.5,
      color: windowColor,
      cornerRadius: glassR,
      topTint: 0.78,
      bottomTint: 0.96,
    }),
    // 3. 上部帽檐与舰桥顶（顶缘带柔和 45° 倒角高光，底沿利落压暗凹窗）
    createBeveledBoxMesh(`${name}_upper`, scene, {
      width: len,
      depthY: wid,
      heightZ: upperH,
      x,
      y,
      zCenter: zTop + upperH * 0.5,
      color: wallColor,
      cornerRadius: cornerR,
      topBevel,
      shadeMinZ: zTop,
      shadeMaxZ: zBot,
    }),
  ];
}

export interface StandardBridgeOptions {
  x: number;
  y: number;
  zBase: number;
  shipWid: number;
  bridgeLen: number;
  bridgeWid: number;
  totalH: number;
  shipSize: number;
  bridgeColor: Color3;
  roofColor: Color3;
  seamColor: Color3;
  windowColor: Color3;
  tier1Ratio?: number;
  wings?: { lenScale: number; widRatio: number; height: number; xShiftRatio: number; zOffset: number };
  tier2?: { lenScale: number; widScale: number; xShiftRatio: number };
}

/** 构建圆角倒角阶梯式舰桥（底座嵌边 + 一层主体 + 露天翼桥 + 带无 Z-Fighting 凹陷舷窗的二层指挥塔） */
export function buildStandardBridgeParts(name: string, scene: Scene, o: StandardBridgeOptions): Mesh[] {
  const s = o.shipSize;
  const tier1Ratio = o.tier2 ? (o.tier1Ratio ?? 0.64) : 1;
  const tier1H = o.totalH * tier1Ratio;
  const tier2H = o.totalH * (1 - tier1Ratio);
  const b1Radius = Math.min(1.25 * s, Math.min(o.bridgeLen, o.bridgeWid) * 0.085);

  const parts: Mesh[] = [
    createBeveledBoxMesh(`${name}_bridgeSeam`, scene, {
      width: o.bridgeLen + 0.9 * s,
      depthY: o.bridgeWid + 0.9 * s,
      heightZ: 0.34 * s,
      x: o.x,
      y: o.y,
      zCenter: o.zBase - 0.17 * s,
      color: o.seamColor,
      cornerRadius: b1Radius + 0.45 * s,
    }),
    createBeveledBoxMesh(`${name}_bridge1`, scene, {
      width: o.bridgeLen,
      depthY: o.bridgeWid,
      heightZ: tier1H,
      x: o.x,
      y: o.y,
      zCenter: o.zBase - tier1H / 2,
      color: o.bridgeColor,
      cornerRadius: b1Radius,
      topBevel: Math.min(0.38 * s, tier1H * 0.14, b1Radius * 0.4),
    }),
  ];

  if (o.wings) {
    const wingLen = o.bridgeLen * o.wings.lenScale;
    const wingWid = o.shipWid * o.wings.widRatio;
    const wingH = o.wings.height * s;
    const wingR = Math.min(1.05 * s, Math.min(wingLen, wingWid) * 0.12);
    parts.push(
      createBeveledBoxMesh(`${name}_wings`, scene, {
        width: wingLen,
        depthY: wingWid,
        heightZ: wingH,
        x: o.x + o.bridgeLen * o.wings.xShiftRatio,
        y: o.y,
        zCenter: o.zBase - tier1H + o.wings.zOffset * s,
        color: o.roofColor,
        cornerRadius: wingR,
        topBevel: Math.min(0.26 * s, wingH * 0.18, wingR * 0.35),
      }),
    );
  }

  if (o.tier2 && tier2H > 0) {
    const t2Len = o.bridgeLen * o.tier2.lenScale;
    const t2Wid = o.bridgeWid * o.tier2.widScale;
    const t2X = o.x + o.bridgeLen * o.tier2.xShiftRatio;
    const t2Z = o.zBase - tier1H - tier2H / 2;
    const t2Radius = Math.min(1.2 * s, Math.min(t2Len, t2Wid) * 0.08);
    parts.push(
      ...buildRecessedBridgeTower(`${name}_b2`, scene, {
        x: t2X,
        y: o.y,
        zCenter: t2Z,
        len: t2Len,
        wid: t2Wid,
        height: tier2H,
        shipSize: s,
        wallColor: o.roofColor,
        windowColor: o.windowColor,
        cornerRadius: t2Radius,
        topBevel: Math.min(0.42 * s, tier2H * 0.12, t2Radius * 0.4),
      }),
    );
  }

  return parts;
}
