import type { ShipClassId } from "../ship/ship-class";
import { getShipSideShapes, SHIP_SIDE_VIEW_HEIGHT, SHIP_SIDE_VIEW_WIDTH } from "./ship-side-svg";

export interface ShipSideSvgProps {
  shipClass: ShipClassId;
  light: string;
  dark: string;
  className?: string;
}

export default function ShipSideSvg({ shipClass, light, dark, className = "fleet-chip-svg" }: ShipSideSvgProps) {
  const shapes = getShipSideShapes(shipClass);
  return (
    <svg className={className} viewBox={`0 0 ${SHIP_SIDE_VIEW_WIDTH} ${SHIP_SIDE_VIEW_HEIGHT}`} aria-hidden="true">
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
}
