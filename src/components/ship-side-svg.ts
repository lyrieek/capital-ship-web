import { getShipClassSpec, type ShipClassId } from "../ship/ship-class";

export const SHIP_SIDE_VIEW_WIDTH = 72;
export const SHIP_SIDE_VIEW_HEIGHT = 21;

type ShipSideTone = "light" | "dark";

export type ShipSideShape =
  | { readonly tag: "path"; readonly d: string; readonly fill: ShipSideTone; readonly opacity?: number }
  | {
      readonly tag: "rect";
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly rx?: number;
      readonly fill: ShipSideTone;
      readonly opacity?: number;
    };

const LIGHT_CRUISER_SHAPES: readonly ShipSideShape[] = [
  // 水线下厚重巡洋舰船体与龙骨
  { tag: "path", d: "M1 15.8 L71 15.8 L66.5 19.8 L4.5 19.8 Z", fill: "dark" },
  // 克利夫兰级高干舷平甲板微抬首
  { tag: "path", d: "M2 13.0 L47 13.0 L49 12.1 L69.5 12.1 L71 15.8 L1 15.8 Z", fill: "light" },
  // 水线主装甲带装饰
  { tag: "rect", x: 5, y: 14.1, width: 60, height: 0.9, fill: "dark", opacity: 0.5 },
  // 前背负 2 号 (B) 炮塔座台
  { tag: "rect", x: 48.2, y: 10.2, width: 7.4, height: 2.0, fill: "light" },
  // 后背负 3 号 (X) 炮塔座台
  { tag: "rect", x: 14.6, y: 10.9, width: 7.4, height: 2.1, fill: "light" },
  // 前阶梯式高大舰桥与翼桥
  { tag: "path", d: "M38.2 13.0 L39.2 6.8 L45.8 6.8 L47.0 9.6 L48.2 12.1 Z", fill: "light" },
  { tag: "rect", x: 43.2, y: 7.6, width: 2.8, height: 1.2, fill: "dark" },
  // 前 Mk 37 指挥仪
  { tag: "rect", x: 41.8, y: 5.2, width: 2.8, height: 1.6, fill: "light" },
  // 高大前主桅与横桁
  { tag: "rect", x: 40.0, y: 1.4, width: 1.2, height: 5.4, fill: "light" },
  { tag: "rect", x: 38.0, y: 2.6, width: 5.2, height: 0.85, fill: "light" },
  // 克利夫兰级间距拉开的双烟囱
  { tag: "path", d: "M34.0 13.0 L34.6 4.6 L37.5 4.6 L38.0 13.0 Z", fill: "light" },
  { tag: "rect", x: 34.4, y: 3.9, width: 3.3, height: 0.9, fill: "dark" },
  { tag: "path", d: "M27.6 13.0 L28.2 5.1 L31.0 5.1 L31.5 13.0 Z", fill: "light" },
  { tag: "rect", x: 28.0, y: 4.4, width: 3.2, height: 0.9, fill: "dark" },
  // 后舰桥指挥塔 + 后指挥仪 + 后桅
  { tag: "path", d: "M22.2 13.0 L22.8 8.2 L27.0 8.2 L27.6 13.0 Z", fill: "light" },
  { tag: "rect", x: 23.6, y: 6.9, width: 2.4, height: 1.3, fill: "light" },
  { tag: "rect", x: 25.0, y: 3.4, width: 1.0, height: 4.8, fill: "light" },
  { tag: "rect", x: 23.6, y: 4.6, width: 3.8, height: 0.75, fill: "light" },
  // 1 号 (A) 舰首 152mm 三联主炮（朝前）
  { tag: "path", d: "M56.2 12.1 L56.8 9.8 L61.2 9.8 L61.9 12.1 Z", fill: "light" },
  { tag: "rect", x: 61.2, y: 10.1, width: 6.8, height: 0.75, fill: "light" },
  { tag: "rect", x: 61.2, y: 11.0, width: 6.2, height: 0.65, fill: "light" },
  // 2 号 (B) 舰首背负 152mm 三联主炮（朝前）
  { tag: "path", d: "M49.2 10.2 L49.8 7.9 L54.2 7.9 L54.9 10.2 Z", fill: "light" },
  { tag: "rect", x: 54.2, y: 8.2, width: 6.8, height: 0.75, fill: "light" },
  { tag: "rect", x: 54.2, y: 9.1, width: 6.2, height: 0.65, fill: "light" },
  // 3 号 (X) 舰尾背负 152mm 三联主炮（朝后）
  { tag: "path", d: "M15.6 10.9 L16.2 8.6 L20.6 8.6 L21.3 10.9 Z", fill: "light" },
  { tag: "rect", x: 9.4, y: 8.9, width: 6.8, height: 0.75, fill: "light" },
  { tag: "rect", x: 10.0, y: 9.8, width: 6.2, height: 0.65, fill: "light" },
  // 4 号 (Y) 舰尾 152mm 三联主炮（朝后）
  { tag: "path", d: "M7.6 13.0 L8.2 10.7 L12.6 10.7 L13.3 13.0 Z", fill: "light" },
  { tag: "rect", x: 1.4, y: 11.0, width: 6.8, height: 0.75, fill: "light" },
  { tag: "rect", x: 2.0, y: 11.9, width: 6.2, height: 0.65, fill: "light" },
];

const DESTROYER_SHAPES: readonly ShipSideShape[] = [
  // 水线下修长船体与龙骨
  { tag: "path", d: "M2 15.8 L70 15.8 L65.5 19.5 L5 19.5 Z", fill: "dark" },
  // 弗莱彻级平甲板微抬首
  { tag: "path", d: "M3 13.6 L48 13.6 L50 12.6 L68.5 12.6 L70 15.8 L2 15.8 Z", fill: "light" },
  // 水线装甲带装饰
  { tag: "rect", x: 6, y: 14.4, width: 58, height: 0.7, fill: "dark", opacity: 0.48 },
  // 前背负 2 号 (B) 炮塔座台
  { tag: "rect", x: 49, y: 10.8, width: 6.5, height: 2, fill: "light" },
  // 后高台（承载 3 号 Q 与 4 号 X 炮塔）
  { tag: "rect", x: 13, y: 11.4, width: 13.5, height: 2.2, fill: "light" },
  // 军舰旗小高台与副桅
  { tag: "rect", x: 18.8, y: 8.8, width: 2.4, height: 2.6, fill: "light" },
  { tag: "rect", x: 19.6, y: 6.6, width: 0.8, height: 2.2, fill: "light" },
  // 舰中线双座五联装鱼雷发射管
  { tag: "rect", x: 27.2, y: 11.9, width: 4.4, height: 1.6, rx: 0.4, fill: "dark" },
  { tag: "rect", x: 33.4, y: 11.9, width: 4.4, height: 1.6, rx: 0.4, fill: "dark" },
  // 前阶梯式方正舰桥与翼桥
  { tag: "path", d: "M40.5 13.6 L41.5 8.2 L47.2 8.2 L48.2 10.6 L49 12.6 Z", fill: "light" },
  { tag: "rect", x: 44.8, y: 8.9, width: 2.4, height: 1.1, fill: "dark" },
  // Mk 37 指挥仪
  { tag: "rect", x: 43.5, y: 6.7, width: 2.6, height: 1.5, fill: "light" },
  // 高大前主桅与横桁
  { tag: "rect", x: 41.8, y: 2.0, width: 1.1, height: 6.2, fill: "light" },
  { tag: "rect", x: 40.0, y: 3.2, width: 4.7, height: 0.8, fill: "light" },
  // 标志性双烟囱（前高后略矮）
  { tag: "path", d: "M36.0 12.6 L36.6 5.2 L39.2 5.2 L39.7 12.6 Z", fill: "light" },
  { tag: "rect", x: 36.4, y: 4.5, width: 3.0, height: 0.9, fill: "dark" },
  { tag: "path", d: "M29.8 12.6 L30.4 5.9 L32.8 5.9 L33.3 12.6 Z", fill: "light" },
  { tag: "rect", x: 30.2, y: 5.2, width: 2.8, height: 0.9, fill: "dark" },
  // 1 号 (A) 舰首主炮（朝前）
  { tag: "path", d: "M57.2 12.6 L57.7 10.6 L61.2 10.6 L61.8 12.6 Z", fill: "light" },
  { tag: "rect", x: 61.2, y: 11.0, width: 5.6, height: 0.7, fill: "light" },
  // 2 号 (B) 舰首背负炮（朝前）
  { tag: "path", d: "M50.2 10.8 L50.7 8.8 L54.1 8.8 L54.7 10.8 Z", fill: "light" },
  { tag: "rect", x: 54.1, y: 9.2, width: 5.6, height: 0.7, fill: "light" },
  // 3 号 (Q) 后高台前炮（朝前）
  { tag: "path", d: "M21.8 11.4 L22.2 9.5 L25.4 9.5 L26.0 11.4 Z", fill: "light" },
  { tag: "rect", x: 25.4, y: 9.9, width: 5.0, height: 0.7, fill: "light" },
  // 4 号 (X) 后高台后炮（朝后）
  { tag: "path", d: "M13.8 11.4 L14.3 9.5 L17.6 9.5 L18.1 11.4 Z", fill: "light" },
  { tag: "rect", x: 9.1, y: 9.9, width: 5.0, height: 0.7, fill: "light" },
  // 5 号 (Y) 舰尾主炮（朝后）
  { tag: "path", d: "M6.8 13.6 L7.3 11.6 L10.7 11.6 L11.2 13.6 Z", fill: "light" },
  { tag: "rect", x: 2.2, y: 12.0, width: 5.0, height: 0.7, fill: "light" },
];

const FRIGATE_SHAPES: readonly ShipSideShape[] = [
  // 水线下深色船体与龙骨
  { tag: "path", d: "M4 15.5 L69 15.5 L63.5 19.5 L7 19.5 Z", fill: "dark" },
  // 主甲板与抬高舰首
  { tag: "path", d: "M5 13 L46 13 L48 11.5 L67 11.5 L69 15.5 L4 15.5 Z", fill: "light" },
  // 船舷装甲带/舷窗装饰
  { tag: "rect", x: 10, y: 13.8, width: 32, height: 0.9, fill: "dark", opacity: 0.55 },
  // 鱼雷发射管
  { tag: "rect", x: 16.5, y: 11.7, width: 3.5, height: 1.3, rx: 0.4, fill: "dark" },
  // 舰桥与上层建筑
  { tag: "path", d: "M20 13 L22 7.5 L33 7.5 L35.5 9.8 L42 9.8 L44 13 Z", fill: "light" },
  { tag: "rect", x: 33.5, y: 8.3, width: 4.5, height: 1.3, fill: "dark" },
  // 烟囱与深色烟囱帽
  { tag: "path", d: "M24 7.5 L25 4.3 L28.5 4.3 L29.5 7.5 Z", fill: "light" },
  { tag: "rect", x: 24.8, y: 3.8, width: 3.9, height: 1, fill: "dark" },
  // 雷达桅杆
  { tag: "rect", x: 30.8, y: 2.2, width: 1.4, height: 5.3, fill: "light" },
  { tag: "rect", x: 29, y: 3.2, width: 5, height: 0.9, fill: "light" },
  // 舰首双联主炮、舯部主炮、舰尾副炮
  { tag: "path", d: "M53 11.5 L53.5 9.2 L58 9.2 L59 11.5 Z", fill: "light" },
  { tag: "rect", x: 58, y: 9.5, width: 7.5, height: 0.85, fill: "light" },
  { tag: "rect", x: 58, y: 10.65, width: 6.5, height: 0.75, fill: "light" },
  { tag: "path", d: "M42.5 11.5 L43 9.4 L47 9.4 L48 11.5 Z", fill: "light" },
  { tag: "rect", x: 47, y: 9.8, width: 6, height: 0.85, fill: "light" },
  { tag: "path", d: "M10 13 L10.8 10.8 L14.5 10.8 L15.2 13 Z", fill: "light" },
  { tag: "rect", x: 6, y: 11.3, width: 4.5, height: 0.8, fill: "light" },
];

const TORPEDO_BOAT_SHAPES: readonly ShipSideShape[] = [
  // 高速滑行艇深色水线下船体
  { tag: "path", d: "M6 16 L66 16 L60.5 19.5 L8.5 19.5 Z", fill: "dark" },
  // 细长流线型甲板与尖锐舰首
  { tag: "path", d: "M7 14 L64.5 14 L66 16 L6 16 Z", fill: "light" },
  // 船体水线装饰
  { tag: "rect", x: 11, y: 14.7, width: 46, height: 0.7, fill: "dark", opacity: 0.45 },
  // 甲板鱼雷发射管
  { tag: "rect", x: 20, y: 12.3, width: 6.5, height: 1.7, rx: 0.5, fill: "dark" },
  // 低矮流线型舰桥
  { tag: "path", d: "M27 14 L29.5 10 L39.5 10 L43 14 Z", fill: "light" },
  { tag: "path", d: "M38.2 10.6 L40.5 10.6 L41.8 12.2 L38.2 12.2 Z", fill: "dark" },
  // 紧凑桅杆与天线
  { tag: "rect", x: 33.2, y: 5.8, width: 1.3, height: 4.2, fill: "light" },
  { tag: "rect", x: 31.5, y: 6.8, width: 4.6, height: 0.9, fill: "light" },
  // 舰首主炮与舰尾副炮
  { tag: "path", d: "M48 14 L48.5 11.6 L52.5 11.6 L53.5 14 Z", fill: "light" },
  { tag: "rect", x: 52.5, y: 12.1, width: 7, height: 0.9, fill: "light" },
  { tag: "path", d: "M11.5 14 L12.2 12.1 L15.5 12.1 L16.2 14 Z", fill: "light" },
  { tag: "rect", x: 8, y: 12.5, width: 4, height: 0.8, fill: "light" },
];

function escapeAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function getShipSideShapes(shipClass: ShipClassId): readonly ShipSideShape[] {
  if (shipClass === "lightCruiser") return LIGHT_CRUISER_SHAPES;
  if (shipClass === "destroyer") return DESTROYER_SHAPES;
  if (shipClass === "frigate" || getShipClassSpec(shipClass).actionType === "frigate") return FRIGATE_SHAPES;
  return TORPEDO_BOAT_SHAPES;
}

function resolveStyleKey(shipClass: ShipClassId): "lightCruiser" | "destroyer" | "frigate" | "torpedoBoat" {
  if (shipClass === "lightCruiser") return "lightCruiser";
  if (shipClass === "destroyer") return "destroyer";
  if (shipClass === "frigate" || getShipClassSpec(shipClass).actionType === "frigate") return "frigate";
  return "torpedoBoat";
}

export function buildShipSideSvgMarkup(
  shipClass: ShipClassId,
  light: string,
  dark: string,
  width = SHIP_SIDE_VIEW_WIDTH * 2,
  height = SHIP_SIDE_VIEW_HEIGHT * 2,
): string {
  const safeLight = escapeAttr(light);
  const safeDark = escapeAttr(dark);
  const shapes = getShipSideShapes(shipClass);
  const body = shapes
    .map((shape) => {
      const fill = shape.fill === "light" ? safeLight : safeDark;
      const opacity = shape.opacity === undefined ? "" : ` opacity="${shape.opacity}"`;
      if (shape.tag === "path") {
        return `<path d="${shape.d}" fill="${fill}"${opacity}/>`;
      }
      const rx = shape.rx === undefined ? "" : ` rx="${shape.rx}"`;
      return `<rect x="${shape.x}" y="${shape.y}" width="${shape.width}" height="${shape.height}"${rx} fill="${fill}"${opacity}/>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${SHIP_SIDE_VIEW_WIDTH} ${SHIP_SIDE_VIEW_HEIGHT}">${body}</svg>`;
}

const svgUrlCache = new Map<string, string>();

/**
 * 生成带缓存的船体侧面 SVG Data URL（默认 2× 像素尺寸），供 Babylon GUI Image 使用。
 */
export function getShipSideSvgUrl(shipClass: ShipClassId, light: string, dark: string): string {
  const styleKey = resolveStyleKey(shipClass);
  const cacheKey = `${styleKey}|${light}|${dark}`;
  const cached = svgUrlCache.get(cacheKey);
  if (cached) return cached;

  const markup = buildShipSideSvgMarkup(styleKey, light, dark);
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  svgUrlCache.set(cacheKey, url);
  return url;
}
