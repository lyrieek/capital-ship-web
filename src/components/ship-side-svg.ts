import { resolveAutoTurretPedestals, resolveHullModuleAnchors, resolveTurretElevation } from "../ship/deck-layout";
import { DEFAULT_TURRET_BARREL, DEFAULT_TURRET_RADIUS } from "../ship/hull-spec";
import { getShipClassSpec, isBuiltinShipClass, type ShipClassId, type ShipClassSpec } from "../ship/ship-class";

/**
 * 统一侧面剪影视口与舰长分级比例（居中于 x = 60，统一水线 y = 19.0）：
 * - PT 鱼雷艇 (len 100):   船体长 44  (x: 38..82)
 * - DE 护航舰 (len 156):   船体长 54  (x: 33..87)
 * - DD 驱逐舰 (len 194):   船体长 64  (x: 28..92)
 * - CL 轻巡洋舰 (len 272): 船体长 76  (x: 22..98)
 * - CA 重巡洋舰 (len 316): 船体长 88  (x: 16..104)
 * - [预留] BB 战列舰:       船体长 ~102 (x: 9..111)
 * - [预留] SBB 超级战列舰:  船体长 ~116 (x: 2..118)
 */
export const SHIP_SIDE_VIEW_WIDTH = 120;
export const SHIP_SIDE_VIEW_HEIGHT = 24;

type ShipSideTone = "light" | "dark";
type ShipSideStyleKey = "heavyCruiser" | "lightCruiser" | "destroyer" | "frigate" | "torpedoBoat";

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

export interface ShipSideSpec {
  readonly shapes: readonly ShipSideShape[];
  /** 船体水平范围 [xMin, xMax]（位于 0..SHIP_SIDE_VIEW_WIDTH 内），供紧凑模式按同比例裁剪两侧留白 */
  readonly xRange: readonly [number, number];
}

const HEAVY_CRUISER_SHAPES: readonly ShipSideShape[] = [
  // 水线下厚重重巡洋舰船体与深龙骨（x: 16..104，右首左尾，船长 88）
  { tag: "path", d: "M16.6 19.0 L100.4 19.0 L96.4 23.0 L20.4 23.0 Z", fill: "dark" },
  // 巴尔的摩级高干舷飞剪首舰体（右端明显前倾飞剪首微翘，左端平直巡洋舰尾）
  { tag: "path", d: "M16.0 16.0 L67.0 16.0 L70.0 14.9 L95.5 14.9 L104.0 13.7 L100.4 19.0 L16.6 19.0 Z", fill: "light" },
  // 厚重主装甲带装饰
  { tag: "rect", x: 21.0, y: 17.0, width: 74.5, height: 1.05, fill: "dark", opacity: 0.55 },
  // 舯部集中式重巡上层建筑基座
  { tag: "rect", x: 38.6, y: 14.7, width: 27.6, height: 1.3, fill: "light" },
  // 前背负 2 号 (B) 203mm 主炮高座台
  { tag: "rect", x: 68.4, y: 12.3, width: 8.6, height: 2.6, fill: "light" },
  // 后 3 号 (X) 203mm 主炮座台
  { tag: "rect", x: 27.6, y: 14.6, width: 8.6, height: 1.4, fill: "light" },
  // 高大阶梯式前舰桥（显著高于 B 炮塔，前缘朝右阶梯递降）
  { tag: "path", d: "M56.4 14.7 L57.2 6.6 L63.6 6.6 L64.8 9.6 L66.4 12.2 L66.4 14.7 Z", fill: "light" },
  { tag: "rect", x: 61.2, y: 7.6, width: 2.7, height: 1.15, fill: "dark" },
  // 前 Mk 37 主炮指挥仪
  { tag: "rect", x: 60.4, y: 5.2, width: 2.8, height: 1.4, fill: "light" },
  // 重巡复杂三脚前主桅（后斜腿 + 战斗桅楼平台 + 双层横桁 + SK 对空雷达）
  { tag: "rect", x: 57.6, y: 1.9, width: 1.4, height: 4.9, fill: "light" },
  { tag: "path", d: "M54.6 6.8 L55.6 6.8 L57.8 4.0 L56.9 4.0 Z", fill: "light" },
  { tag: "rect", x: 56.0, y: 3.9, width: 4.4, height: 0.95, fill: "light" },
  { tag: "rect", x: 54.0, y: 3.1, width: 8.2, height: 0.65, fill: "light" },
  { tag: "rect", x: 55.8, y: 2.2, width: 4.8, height: 0.55, fill: "light" },
  { tag: "rect", x: 59.0, y: 2.6, width: 1.6, height: 1.1, fill: "dark", opacity: 0.65 },
  // 巴尔的摩级微后倾紧凑双烟囱（向舰尾微倾强化舰首朝右动势）
  { tag: "path", d: "M51.4 14.7 L50.5 7.4 L53.9 7.4 L54.8 14.7 Z", fill: "light" },
  { tag: "rect", x: 50.3, y: 6.7, width: 3.8, height: 0.85, fill: "dark" },
  { tag: "path", d: "M45.8 14.7 L44.9 7.8 L48.1 7.8 L49.0 14.7 Z", fill: "light" },
  { tag: "rect", x: 44.7, y: 7.1, width: 3.6, height: 0.85, fill: "dark" },
  // 后舰桥指挥塔 + 后指挥仪 + 重巡三脚后桅（带探照灯平台）
  { tag: "path", d: "M38.8 14.7 L39.5 10.6 L43.8 10.6 L44.4 14.7 Z", fill: "light" },
  { tag: "rect", x: 40.3, y: 9.2, width: 2.4, height: 1.4, fill: "light" },
  { tag: "rect", x: 41.6, y: 5.2, width: 1.2, height: 5.4, fill: "light" },
  { tag: "path", d: "M39.5 10.6 L40.3 10.6 L42.0 7.6 L41.2 7.6 Z", fill: "light" },
  { tag: "rect", x: 40.0, y: 7.4, width: 3.6, height: 0.85, fill: "light" },
  { tag: "rect", x: 39.2, y: 6.2, width: 5.6, height: 0.65, fill: "light" },
  // 1 号 (A) 舰首 203mm 三联重炮（朝右，前方留出优雅飞剪首甲板）
  { tag: "path", d: "M79.0 14.9 L80.0 12.1 L86.6 12.1 L87.4 14.9 Z", fill: "light" },
  { tag: "rect", x: 86.2, y: 12.45, width: 10.2, height: 0.9, fill: "light" },
  { tag: "rect", x: 86.2, y: 13.65, width: 9.2, height: 0.8, fill: "light" },
  // 2 号 (B) 舰首背负 203mm 三联重炮（朝右，清晰叠在 A 炮上方且低于前舰桥）
  { tag: "path", d: "M68.8 12.3 L69.8 9.5 L76.4 9.5 L77.2 12.3 Z", fill: "light" },
  { tag: "rect", x: 76.0, y: 9.85, width: 10.2, height: 0.9, fill: "light" },
  { tag: "rect", x: 76.0, y: 11.05, width: 9.2, height: 0.8, fill: "light" },
  // 3 号 (X) 舰尾单座 203mm 三联重炮（朝左，后方留出宽敞航空甲板）
  { tag: "path", d: "M28.0 14.6 L28.8 11.8 L35.4 11.8 L36.4 14.6 Z", fill: "light" },
  { tag: "rect", x: 18.8, y: 12.15, width: 10.2, height: 0.9, fill: "light" },
  { tag: "rect", x: 19.8, y: 13.35, width: 9.2, height: 0.8, fill: "light" },
  // 舰尾航空吊车与水上侦察机剪影
  { tag: "path", d: "M17.2 16.0 L18.2 14.4 L21.8 14.8 L22.2 16.0 Z", fill: "dark", opacity: 0.62 },
];

const LIGHT_CRUISER_SHAPES: readonly ShipSideShape[] = [
  // 水线下巡洋舰船体与龙骨（x: 22..98，右首左尾，船长 76）
  { tag: "path", d: "M22.5 19.0 L95.4 19.0 L91.8 22.6 L25.8 22.6 Z", fill: "dark" },
  // 克利夫兰级修长飞剪首舰体（右端前倾飞剪首，左端平直舰尾）
  { tag: "path", d: "M22.0 16.4 L72.6 16.4 L74.8 15.6 L92.6 15.6 L98.0 14.8 L95.4 19.0 L22.5 19.0 Z", fill: "light" },
  // 水线主装甲带装饰
  { tag: "rect", x: 26.2, y: 17.45, width: 64.5, height: 0.8, fill: "dark", opacity: 0.5 },
  // 前背负 2 号 (B) 炮塔紧凑座台
  { tag: "rect", x: 74.0, y: 13.7, width: 6.0, height: 1.9, fill: "light" },
  // 后背负 3 号 (X) 炮塔紧凑座台
  { tag: "rect", x: 37.0, y: 14.3, width: 6.0, height: 2.1, fill: "light" },
  // 前阶梯式舰桥与翼桥（显著高于 B 炮塔，朝右递降）
  { tag: "path", d: "M61.6 16.4 L62.4 10.2 L68.8 10.2 L70.2 13.0 L71.6 15.6 Z", fill: "light" },
  { tag: "rect", x: 66.4, y: 11.1, width: 2.7, height: 1.05, fill: "dark" },
  // 前 Mk 37 指挥仪
  { tag: "rect", x: 65.2, y: 8.8, width: 2.6, height: 1.4, fill: "light" },
  // 轻巡三脚前主桅（斜撑 + 瞭望平台 + 双层横桁）
  { tag: "rect", x: 63.3, y: 5.0, width: 1.15, height: 5.2, fill: "light" },
  { tag: "path", d: "M61.2 10.2 L62.0 10.2 L63.7 7.4 L63.0 7.4 Z", fill: "light" },
  { tag: "rect", x: 62.2, y: 7.2, width: 3.4, height: 0.85, fill: "light" },
  { tag: "rect", x: 60.8, y: 6.35, width: 6.0, height: 0.65, fill: "light" },
  { tag: "rect", x: 62.1, y: 5.4, width: 3.4, height: 0.55, fill: "light" },
  // 克利夫兰级间距拉开、微后倾双烟囱
  { tag: "path", d: "M57.6 16.4 L57.0 8.8 L59.8 8.8 L60.4 16.4 Z", fill: "light" },
  { tag: "rect", x: 56.8, y: 8.15, width: 3.2, height: 0.8, fill: "dark" },
  { tag: "path", d: "M51.2 16.4 L50.6 9.2 L53.3 9.2 L53.9 16.4 Z", fill: "light" },
  { tag: "rect", x: 50.4, y: 8.55, width: 3.1, height: 0.8, fill: "dark" },
  // 后舰桥指挥塔 + 后指挥仪 + 轻巡后桅（带小探照灯平台）
  { tag: "path", d: "M45.0 16.4 L45.6 12.1 L49.8 12.1 L50.4 16.4 Z", fill: "light" },
  { tag: "rect", x: 46.4, y: 10.9, width: 2.3, height: 1.2, fill: "light" },
  { tag: "rect", x: 47.8, y: 7.5, width: 1.0, height: 4.6, fill: "light" },
  { tag: "rect", x: 46.7, y: 9.5, width: 2.8, height: 0.7, fill: "light" },
  { tag: "rect", x: 46.2, y: 8.5, width: 3.9, height: 0.65, fill: "light" },
  // 1 号 (A) 舰首 152mm 紧凑三联小炮（朝右，前 2 后 2 共 4 座轻快速射炮）
  { tag: "path", d: "M82.4 15.6 L82.9 13.75 L86.8 13.75 L87.3 15.6 Z", fill: "light" },
  { tag: "rect", x: 86.7, y: 14.0, width: 5.2, height: 0.55, fill: "light" },
  { tag: "rect", x: 86.7, y: 14.75, width: 4.6, height: 0.5, fill: "light" },
  // 2 号 (B) 舰首背负 152mm 紧凑三联小炮（朝右）
  { tag: "path", d: "M74.5 13.7 L75.0 11.85 L78.9 11.85 L79.4 13.7 Z", fill: "light" },
  { tag: "rect", x: 78.8, y: 12.1, width: 5.2, height: 0.55, fill: "light" },
  { tag: "rect", x: 78.8, y: 12.85, width: 4.6, height: 0.5, fill: "light" },
  // 3 号 (X) 舰尾背负 152mm 紧凑三联小炮（朝左）
  { tag: "path", d: "M37.5 14.3 L38.0 12.45 L41.9 12.45 L42.4 14.3 Z", fill: "light" },
  { tag: "rect", x: 32.9, y: 12.7, width: 5.2, height: 0.55, fill: "light" },
  { tag: "rect", x: 33.5, y: 13.45, width: 4.6, height: 0.5, fill: "light" },
  // 4 号 (Y) 舰尾 152mm 紧凑三联小炮（朝左）
  { tag: "path", d: "M29.4 16.4 L29.9 14.55 L33.8 14.55 L34.3 16.4 Z", fill: "light" },
  { tag: "rect", x: 24.8, y: 14.8, width: 5.2, height: 0.55, fill: "light" },
  { tag: "rect", x: 25.4, y: 15.55, width: 4.6, height: 0.5, fill: "light" },
];

const DESTROYER_SHAPES: readonly ShipSideShape[] = [
  // 水线下修长船体与龙骨（x: 28..92，船长 64）
  { tag: "path", d: "M28 19.0 L92 19.0 L87.8 22.2 L30.8 22.2 Z", fill: "dark" },
  // 弗莱彻级平甲板微抬首
  { tag: "path", d: "M29.0 17.1 L71.3 17.1 L73.2 16.2 L90.6 16.2 L92 19.0 L28 19.0 Z", fill: "light" },
  // 水线装甲带装饰
  { tag: "rect", x: 31.8, y: 17.8, width: 54.6, height: 0.65, fill: "dark", opacity: 0.48 },
  // 前背负 2 号 (B) 炮塔座台
  { tag: "rect", x: 72.2, y: 14.65, width: 6.1, height: 1.75, fill: "light" },
  // 后高台（承载 3 号 Q 与 4 号 X 炮塔）
  { tag: "rect", x: 38.4, y: 15.2, width: 12.7, height: 1.9, fill: "light" },
  // 军舰旗小高台与副桅
  { tag: "rect", x: 43.8, y: 12.95, width: 2.3, height: 2.25, fill: "light" },
  { tag: "rect", x: 44.55, y: 11.05, width: 0.75, height: 1.9, fill: "light" },
  // 舰中线双座五联装鱼雷发射管
  { tag: "rect", x: 51.7, y: 15.65, width: 4.1, height: 1.4, rx: 0.35, fill: "dark" },
  { tag: "rect", x: 57.5, y: 15.65, width: 4.1, height: 1.4, rx: 0.35, fill: "dark" },
  // 前阶梯式方正舰桥与翼桥
  { tag: "path", d: "M64.2 17.1 L65.2 12.4 L70.5 12.4 L71.5 14.5 L72.2 16.2 Z", fill: "light" },
  { tag: "rect", x: 68.3, y: 13.05, width: 2.3, height: 0.95, fill: "dark" },
  // Mk 37 指挥仪
  { tag: "rect", x: 67.1, y: 11.1, width: 2.4, height: 1.3, fill: "light" },
  // 高大前主桅与横桁
  { tag: "rect", x: 65.5, y: 7.0, width: 1.05, height: 5.4, fill: "light" },
  { tag: "rect", x: 63.8, y: 8.1, width: 4.4, height: 0.7, fill: "light" },
  // 标志性双烟囱（前高后略矮）
  { tag: "path", d: "M60.0 16.2 L60.6 9.8 L63.0 9.8 L63.5 16.2 Z", fill: "light" },
  { tag: "rect", x: 60.4, y: 9.2, width: 2.8, height: 0.8, fill: "dark" },
  { tag: "path", d: "M54.2 16.2 L54.7 10.4 L57.0 10.4 L57.5 16.2 Z", fill: "light" },
  { tag: "rect", x: 54.5, y: 9.8, width: 2.7, height: 0.8, fill: "dark" },
  // 1 号 (A) 舰首主炮（朝前）
  { tag: "path", d: "M80.0 16.2 L80.4 14.5 L83.7 14.5 L84.3 16.2 Z", fill: "light" },
  { tag: "rect", x: 83.7, y: 14.85, width: 5.3, height: 0.65, fill: "light" },
  // 2 号 (B) 舰首背负炮（朝前）
  { tag: "path", d: "M73.4 14.65 L73.8 12.95 L77.0 12.95 L77.6 14.65 Z", fill: "light" },
  { tag: "rect", x: 77.0, y: 13.3, width: 5.3, height: 0.65, fill: "light" },
  // 3 号 (Q) 后高台前炮（朝前）
  { tag: "path", d: "M46.6 15.2 L47.0 13.55 L50.0 13.55 L50.6 15.2 Z", fill: "light" },
  { tag: "rect", x: 50.0, y: 13.9, width: 4.7, height: 0.65, fill: "light" },
  // 4 号 (X) 后高台后炮（朝后）
  { tag: "path", d: "M39.1 15.2 L39.6 13.55 L42.7 13.55 L43.2 15.2 Z", fill: "light" },
  { tag: "rect", x: 34.7, y: 13.9, width: 4.7, height: 0.65, fill: "light" },
  // 5 号 (Y) 舰尾主炮（朝后）
  { tag: "path", d: "M32.5 17.1 L33.0 15.4 L36.2 15.4 L36.7 17.1 Z", fill: "light" },
  { tag: "rect", x: 28.2, y: 15.75, width: 4.7, height: 0.65, fill: "light" },
];

const FRIGATE_SHAPES: readonly ShipSideShape[] = [
  // 水线下深色船体与龙骨（x: 33..87，船长 54）
  { tag: "path", d: "M33 19.0 L87 19.0 L82.4 22.1 L35.5 22.1 Z", fill: "dark" },
  // 主甲板与抬高舰首
  { tag: "path", d: "M33.8 16.9 L67.8 16.9 L69.5 15.7 L85.3 15.7 L87 19.0 L33 19.0 Z", fill: "light" },
  // 船舷装甲带/舷窗装饰
  { tag: "rect", x: 38.0, y: 17.6, width: 26.6, height: 0.75, fill: "dark", opacity: 0.55 },
  // 鱼雷发射管
  { tag: "rect", x: 43.4, y: 15.85, width: 3.1, height: 1.05, rx: 0.35, fill: "dark" },
  // 舰桥与上层建筑
  { tag: "path", d: "M46.3 16.9 L48.0 12.4 L57.2 12.4 L59.2 14.3 L64.6 14.3 L66.3 16.9 Z", fill: "light" },
  { tag: "rect", x: 57.5, y: 13.1, width: 3.8, height: 1.05, fill: "dark" },
  // 烟囱与深色烟囱帽
  { tag: "path", d: "M49.6 12.4 L50.4 9.7 L53.4 9.7 L54.2 12.4 Z", fill: "light" },
  { tag: "rect", x: 50.3, y: 9.25, width: 3.3, height: 0.85, fill: "dark" },
  // 雷达桅杆
  { tag: "rect", x: 55.3, y: 7.9, width: 1.2, height: 4.5, fill: "light" },
  { tag: "rect", x: 53.8, y: 8.8, width: 4.2, height: 0.75, fill: "light" },
  // 舰首双联主炮、舯部主炮、舰尾副炮
  { tag: "path", d: "M73.7 15.7 L74.2 13.8 L77.9 13.8 L78.7 15.7 Z", fill: "light" },
  { tag: "rect", x: 77.9, y: 14.05, width: 6.2, height: 0.7, fill: "light" },
  { tag: "rect", x: 77.9, y: 14.95, width: 5.4, height: 0.65, fill: "light" },
  { tag: "path", d: "M65.0 15.7 L65.5 13.9 L68.8 13.9 L69.6 15.7 Z", fill: "light" },
  { tag: "rect", x: 68.8, y: 14.25, width: 5.0, height: 0.7, fill: "light" },
  { tag: "path", d: "M38.0 16.9 L38.6 15.1 L41.7 15.1 L42.3 16.9 Z", fill: "light" },
  { tag: "rect", x: 34.6, y: 15.5, width: 3.8, height: 0.65, fill: "light" },
];

const TORPEDO_BOAT_SHAPES: readonly ShipSideShape[] = [
  // 高速滑行艇深色水线下船体（x: 38..82，船长 44）
  { tag: "path", d: "M38 19.0 L82 19.0 L78.0 21.7 L40.0 21.7 Z", fill: "dark" },
  // 细长流线型甲板与尖锐舰首
  { tag: "path", d: "M38.8 17.4 L80.8 17.4 L82 19.0 L38 19.0 Z", fill: "light" },
  // 船体水线装饰
  { tag: "rect", x: 41.5, y: 17.95, width: 34.0, height: 0.6, fill: "dark", opacity: 0.45 },
  // 甲板鱼雷发射管
  { tag: "rect", x: 48.2, y: 16.0, width: 5.0, height: 1.4, rx: 0.4, fill: "dark" },
  // 低矮流线型舰桥
  { tag: "path", d: "M53.4 17.4 L55.2 14.2 L62.6 14.2 L65.2 17.4 Z", fill: "light" },
  { tag: "path", d: "M61.6 14.7 L63.3 14.7 L64.3 16.0 L61.6 16.0 Z", fill: "dark" },
  // 紧凑桅杆与天线
  { tag: "rect", x: 58.0, y: 10.8, width: 1.1, height: 3.4, fill: "light" },
  { tag: "rect", x: 56.6, y: 11.7, width: 3.9, height: 0.75, fill: "light" },
  // 舰首主炮与舰尾副炮
  { tag: "path", d: "M68.8 17.4 L69.2 15.5 L72.2 15.5 L72.9 17.4 Z", fill: "light" },
  { tag: "rect", x: 72.2, y: 15.9, width: 5.2, height: 0.75, fill: "light" },
  { tag: "path", d: "M42.0 17.4 L42.5 15.9 L45.0 15.9 L45.5 17.4 Z", fill: "light" },
  { tag: "rect", x: 39.2, y: 16.25, width: 3.2, height: 0.65, fill: "light" },
];

const SHIP_SIDE_SPECS: Record<ShipSideStyleKey, ShipSideSpec> = {
  heavyCruiser: { shapes: HEAVY_CRUISER_SHAPES, xRange: [16, 104] },
  lightCruiser: { shapes: LIGHT_CRUISER_SHAPES, xRange: [22, 98] },
  destroyer: { shapes: DESTROYER_SHAPES, xRange: [28, 92] },
  frigate: { shapes: FRIGATE_SHAPES, xRange: [33, 87] },
  torpedoBoat: { shapes: TORPEDO_BOAT_SHAPES, xRange: [38, 82] },
};

function escapeAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function resolveStyleKey(shipClass: ShipClassId): ShipSideStyleKey {
  if (shipClass === "heavyCruiser") return "heavyCruiser";
  if (shipClass === "lightCruiser") return "lightCruiser";
  if (shipClass === "destroyer") return "destroyer";
  const actionType = getShipClassSpec(shipClass).actionType;
  if (actionType === "heavyCruiser") return "heavyCruiser";
  if (actionType === "destroyer") return "destroyer";
  if (shipClass === "frigate" || actionType === "frigate") return "frigate";
  return "torpedoBoat";
}

function clampNum(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/** 按自定义蓝图真实尺寸、首楼、上层建筑与主炮布局动态生成侧面剪影 SVG 形状 */
function buildDynamicShipSideSpec(spec: ShipClassSpec): ShipSideSpec {
  const hullPx = clampNum(24 + spec.len * 0.203, 34, 112);
  const cx = SHIP_SIDE_VIEW_WIDTH * 0.5;
  const xMin = round1(cx - hullPx * 0.5);
  const xMax = round1(cx + hullPx * 0.5);
  const wlY = 19.0;
  const pxPerX = hullPx / Math.max(1, spec.len);
  const pxPerZ = clampNum(pxPerX * 1.12, 0.2, 0.36);

  const toX = (localX: number) => round1(cx + localX * pxPerX);
  const toY = (hAboveSea: number) => round1(clampNum(wlY - hAboveSea * pxPerZ, 1.2, wlY));

  const keelH = round1(clampNum(spec.hull.draft * pxPerZ * 1.15, 2.2, 4.0));
  const deckH = spec.hull.freeboard + spec.hull.deckThick;
  const yDeck = toY(deckH);
  const shapes: ShipSideShape[] = [
    // 水线下船体与龙骨
    {
      tag: "path",
      d: `M${xMin} ${wlY} L${round1(xMax - 1.5)} ${wlY} L${round1(xMax - 4.5)} ${round1(wlY + keelH)} L${round1(xMin + 3)} ${round1(wlY + keelH)} Z`,
      fill: "dark",
    },
  ];

  // 干舷 + 可选首楼阶差
  const fc = spec.hull.forecastle;
  if (fc && fc.height > 0.05) {
    const fcX = toX(fc.startXRatio * spec.len);
    const yFc = toY(deckH + fc.height);
    shapes.push({
      tag: "path",
      d: `M${xMin} ${yDeck} L${fcX} ${yDeck} L${round1(fcX + 2)} ${yFc} L${round1(xMax - 2.5)} ${yFc} L${xMax} ${round1(yFc - 0.6)} L${round1(xMax - 1.5)} ${wlY} L${xMin} ${wlY} Z`,
      fill: "light",
    });
  } else {
    shapes.push({
      tag: "path",
      d: `M${xMin} ${yDeck} L${round1(xMax - 2)} ${yDeck} L${xMax} ${wlY} L${xMin} ${wlY} Z`,
      fill: "light",
    });
  }

  // 上层建筑与甲板模块
  const { list: modules, byId } = resolveHullModuleAnchors(spec.hull, spec.len, spec.wid);
  for (const mod of modules) {
    if (mod.kind === "breakwater" || mod.kind === "floatplane" || mod.kind === "secondaryTurret") continue;
    const mx1 = toX(mod.minX);
    const mx2 = toX(mod.maxX);
    const mw = round1(Math.max(mod.kind === "mast" ? 0.9 : 1.8, mx2 - mx1));
    const myTop = toY(mod.hTop);
    const myBot = toY(mod.hBase);
    const mh = round1(Math.max(0.8, myBot - myTop));
    const fill: ShipSideTone = mod.kind === "torpedoPod" ? "dark" : "light";
    shapes.push({ tag: "rect", x: round1((mx1 + mx2 - mw) * 0.5), y: myTop, width: mw, height: mh, fill });
  }

  // 背负式自动装甲座台
  for (const ped of resolveAutoTurretPedestals(spec)) {
    const px1 = toX(ped.x - ped.len * 0.5);
    const pw = round1(Math.max(2.2, ped.len * pxPerX));
    const pyBot = toY(-ped.zDeck);
    const pyTop = toY(-ped.zDeck + ped.height);
    shapes.push({ tag: "rect", x: px1, y: pyTop, width: pw, height: round1(Math.max(0.8, pyBot - pyTop)), fill: "light" });
  }

  // 全舰主炮塔与炮管朝向
  const tRadius = spec.hull.turretRadius ?? DEFAULT_TURRET_RADIUS;
  const tBarrel = spec.hull.turretBarrelLen ?? DEFAULT_TURRET_BARREL;
  for (const mount of spec.turrets) {
    const elev = resolveTurretElevation(spec.hull, spec.len, spec.wid, mount, byId);
    const tx = toX(mount.offsetRatio * spec.len);
    const houseW = round1(clampNum(tRadius * mount.scale * 1.45 * pxPerX, 2.4, 7.2));
    const houseH = round1(clampNum(tRadius * mount.scale * 0.72 * pxPerZ, 1.3, 3.0));
    const yBase = toY(elev.hPivot - spec.hull.barbetteHeight * 0.5);
    const yTop = round1(Math.max(1.2, yBase - houseH));
    shapes.push({ tag: "rect", x: round1(tx - houseW * 0.5), y: yTop, width: houseW, height: round1(yBase - yTop), fill: "light" });

    const barrelW = round1(clampNum(tBarrel * mount.scale * pxPerX * 0.75, 2.8, 9.8));
    const barrelH = round1(clampNum(houseH * 0.34, 0.55, 0.95));
    const barrelX = mount.facing === "aft" ? round1(tx - houseW * 0.45 - barrelW) : round1(tx + houseW * 0.45);
    shapes.push({ tag: "rect", x: barrelX, y: round1(yTop + houseH * 0.28), width: barrelW, height: barrelH, fill: "light" });
  }

  return { shapes, xRange: [xMin, xMax] };
}

function getCustomSvgSignature(spec: ShipClassSpec): string {
  const turrets = spec.turrets.map((t) => `${t.offsetRatio},${t.scale},${t.facing ?? "f"},${t.zLift ?? 0},${t.mountOn ?? ""}`).join(";");
  return `${spec.id}|${spec.len}|${spec.wid}|${spec.hull.freeboard}|${spec.hull.draft}|${spec.hull.forecastle?.height ?? 0}|${spec.hull.modules.length}|${turrets}`;
}

export function getShipSideSpec(shipClass: ShipClassId): ShipSideSpec {
  if (isBuiltinShipClass(shipClass)) {
    return SHIP_SIDE_SPECS[resolveStyleKey(shipClass)];
  }
  return buildDynamicShipSideSpec(getShipClassSpec(shipClass));
}

export function getShipSideShapes(shipClass: ShipClassId): readonly ShipSideShape[] {
  return getShipSideSpec(shipClass).shapes;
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
  const cacheKey = isBuiltinShipClass(shipClass)
    ? `${resolveStyleKey(shipClass)}|${light}|${dark}`
    : `${getCustomSvgSignature(getShipClassSpec(shipClass))}|${light}|${dark}`;
  const cached = svgUrlCache.get(cacheKey);
  if (cached) return cached;

  const markup = buildShipSideSvgMarkup(shipClass, light, dark);
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  svgUrlCache.set(cacheKey, url);
  return url;
}
