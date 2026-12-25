import { getShipClassCode, type ShipClassId } from "../ship/ship-class";
import { getShipSideSpec, SHIP_SIDE_VIEW_HEIGHT, SHIP_SIDE_VIEW_WIDTH } from "./ship-side-svg";

const FIT_MARGIN_X = 2;

export interface ShipSideSvgProps {
  shipClass: ShipClassId;
  light: string;
  dark: string;
  className?: string;
  /** 裁剪两侧留白以紧凑贴合舰体（保持与完整视口一致的纵向比例尺，适合横向胶囊标签） */
  fitWidth?: boolean;
  /** 是否在剪影前方显示舰种简称代号（默认 true） */
  showCode?: boolean;
}

export default function ShipSideSvg({ shipClass, light, dark, className = "fleet-chip-svg", fitWidth = false, showCode = true }: ShipSideSvgProps) {
  const { shapes, xRange } = getShipSideSpec(shipClass);
  const viewX = fitWidth ? Math.max(0, xRange[0] - FIT_MARGIN_X) : 0;
  const viewW = fitWidth ? Math.min(SHIP_SIDE_VIEW_WIDTH, xRange[1] + FIT_MARGIN_X) - viewX : SHIP_SIDE_VIEW_WIDTH;

  const svg = (
    <svg
      className={fitWidth ? `${className} fleet-chip-svg-fit` : className}
      viewBox={`${viewX} 0 ${viewW} ${SHIP_SIDE_VIEW_HEIGHT}`}
      style={fitWidth ? { aspectRatio: `${viewW} / ${SHIP_SIDE_VIEW_HEIGHT}` } : undefined}
      aria-hidden="true"
    >
      {shapes.map((shape, index) => {
        const fill = shape.fill === "light" ? light : dark;
        if (shape.tag === "path") {
          return <path key={index} d={shape.d} fill={fill} opacity={shape.opacity} />;
        }
        return (
          <rect key={index} x={shape.x} y={shape.y} width={shape.width} height={shape.height} rx={shape.rx} fill={fill} opacity={shape.opacity} />
        );
      })}
    </svg>
  );

  if (!showCode) return svg;

  return (
    <span className="ship-side-badge">
      <span className="ship-class-code">{getShipClassCode(shipClass)}</span>
      {svg}
    </span>
  );
}
