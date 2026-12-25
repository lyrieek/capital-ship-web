import { useTranslation } from "react-i18next";
import { getFleetCost, type FleetShipEntry, type FleetTeam } from "../game/fleet";
import { getShipColors } from "../ship/ship-manager";
import { getShipClassSpec } from "../ship/ship-class";
import ShipSideSvg from "./ShipSideSvg";

interface FleetPickerProps {
  team: FleetTeam;
  ships: readonly FleetShipEntry[];
  budget: number;
  onReroll: () => void;
}

/** 一个阵营的随机舰队卡片：显示当前随机编队、造价与预算，点击可重新随机 */
export default function FleetPicker({ team, ships, budget, onReroll }: FleetPickerProps) {
  const { t } = useTranslation();
  const teamName = t(team === "red" ? "mapSelect.redFleet" : "mapSelect.blueFleet");
  const totalCost = getFleetCost(ships);

  return (
    <div className={`fleet-picker fleet-picker-${team}`}>
      <button type="button" className="fleet-trigger" onClick={onReroll} title={t("mapSelect.rerollTeamHint")}>
        <span className="fleet-trigger-head">
          <span className="fleet-team">{teamName}</span>
          <span className="fleet-count">
            {totalCost} / {budget}
          </span>
        </span>
        <span className="fleet-chips">
          {ships.map((ship) => {
            const colors = getShipColors({ ...ship, team });
            const spec = getShipClassSpec(ship.shipClass);
            const className = t(spec.nameKey, { defaultValue: spec.name ?? ship.shipClass });
            return (
              <span className="fleet-chip" key={ship.id} title={`${ship.name} · ${className} (${ship.cost})`}>
                <ShipSideSvg shipClass={ship.shipClass} light={colors.light} dark={colors.dark} fitWidth />
                <span>{ship.name}</span>
                <span className="fleet-chip-cost">{ship.cost}</span>
              </span>
            );
          })}
        </span>
        <span className="fleet-trigger-hint">{t("mapSelect.rerollTeamHint")}</span>
      </button>
    </div>
  );
}
