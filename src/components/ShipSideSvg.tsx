import { getShipClassSpec, type ShipClassId } from "../ship/ship-class";

export interface ShipSideSvgProps {
  shipClass: ShipClassId;
  light: string;
  dark: string;
  className?: string;
}

export default function ShipSideSvg({ shipClass, light, dark, className = "fleet-chip-svg" }: ShipSideSvgProps) {
  const isFrigateStyle = shipClass === "frigate" || getShipClassSpec(shipClass).actionType === "frigate";
  if (isFrigateStyle) {
    return (
      <svg className={className} viewBox="0 0 72 21" aria-hidden="true">
        {/* 水线下深色船体与龙骨 */}
        <path d="M4 15.5 L69 15.5 L63.5 19.5 L7 19.5 Z" fill={dark} />
        {/* 主甲板与抬高舰首 */}
        <path d="M5 13 L46 13 L48 11.5 L67 11.5 L69 15.5 L4 15.5 Z" fill={light} />
        {/* 船舷装甲带/舷窗装饰 */}
        <rect x="10" y="13.8" width="32" height="0.9" fill={dark} opacity="0.55" />
        {/* 鱼雷发射管 */}
        <rect x="16.5" y="11.7" width="3.5" height="1.3" rx="0.4" fill={dark} />
        {/* 舰桥与上层建筑 */}
        <path d="M20 13 L22 7.5 L33 7.5 L35.5 9.8 L42 9.8 L44 13 Z" fill={light} />
        <rect x="33.5" y="8.3" width="4.5" height="1.3" fill={dark} />
        {/* 烟囱与深色烟囱帽 */}
        <path d="M24 7.5 L25 4.3 L28.5 4.3 L29.5 7.5 Z" fill={light} />
        <rect x="24.8" y="3.8" width="3.9" height="1" fill={dark} />
        {/* 雷达桅杆 */}
        <rect x="30.8" y="2.2" width="1.4" height="5.3" fill={light} />
        <rect x="29" y="3.2" width="5" height="0.9" fill={light} />
        {/* 舰首双联主炮、舯部主炮、舰尾副炮 */}
        <path d="M53 11.5 L53.5 9.2 L58 9.2 L59 11.5 Z" fill={light} />
        <rect x="58" y="9.5" width="7.5" height="0.85" fill={light} />
        <rect x="58" y="10.65" width="6.5" height="0.75" fill={light} />
        <path d="M42.5 11.5 L43 9.4 L47 9.4 L48 11.5 Z" fill={light} />
        <rect x="47" y="9.8" width="6" height="0.85" fill={light} />
        <path d="M10 13 L10.8 10.8 L14.5 10.8 L15.2 13 Z" fill={light} />
        <rect x="6" y="11.3" width="4.5" height="0.8" fill={light} />
      </svg>
    );
  }

  return (
    <svg className={className} viewBox="0 0 72 21" aria-hidden="true">
      {/* 高速滑行艇深色水线下船体 */}
      <path d="M6 16 L66 16 L60.5 19.5 L8.5 19.5 Z" fill={dark} />
      {/* 细长流线型甲板与尖锐舰首 */}
      <path d="M7 14 L64.5 14 L66 16 L6 16 Z" fill={light} />
      {/* 船体水线装饰 */}
      <rect x="11" y="14.7" width="46" height="0.7" fill={dark} opacity="0.45" />
      {/* 甲板鱼雷发射管 */}
      <rect x="20" y="12.3" width="6.5" height="1.7" rx="0.5" fill={dark} />
      {/* 低矮流线型舰桥 */}
      <path d="M27 14 L29.5 10 L39.5 10 L43 14 Z" fill={light} />
      <path d="M38.2 10.6 L40.5 10.6 L41.8 12.2 L38.2 12.2 Z" fill={dark} />
      {/* 紧凑桅杆与天线 */}
      <rect x="33.2" y="5.8" width="1.3" height="4.2" fill={light} />
      <rect x="31.5" y="6.8" width="4.6" height="0.9" fill={light} />
      {/* 舰首主炮与舰尾副炮 */}
      <path d="M48 14 L48.5 11.6 L52.5 11.6 L53.5 14 Z" fill={light} />
      <rect x="52.5" y="12.1" width="7" height="0.9" fill={light} />
      <path d="M11.5 14 L12.2 12.1 L15.5 12.1 L16.2 14 Z" fill={light} />
      <rect x="8" y="12.5" width="4" height="0.8" fill={light} />
    </svg>
  );
}
