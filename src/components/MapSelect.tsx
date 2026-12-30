import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { GameMap } from "../map";
import { getTerrainSpec } from "../terrain/spec";
import { createTerrainItems } from "../terrain/layout";
import { getIslandContour } from "../terrain/coastline";
import type { IslandLobe } from "../terrain/types";
import { WORLD_H, WORLD_W } from "../game/world";
import { createFleetShips, FLEET_SCALE_ORDER, type FleetScale, type FleetSelection, type FleetShips, type FleetTeam } from "../game/fleet";
import FleetPicker from "./FleetPicker";
import { Slider } from "./Slider";

const GRID_STEPS_X = 8;
const GRID_STEPS_Y = 5;

export interface MapSelectProps {
  maps: readonly GameMap[];
  initialMapId?: string | null;
  selection: FleetSelection;
  fleetScale: FleetScale;
  fleetBudget: number;
  enableDeepSea: boolean;
  onEnableDeepSeaChange: (enabled: boolean) => void;
  enablePorts: boolean;
  onEnablePortsChange: (enabled: boolean) => void;
  onFleetScaleChange: (scale: FleetScale) => void;
  onRerollTeam: (team: FleetTeam) => void;
  onRerollAll: () => void;
  onSelect: (map: GameMap, fleets: FleetShips) => void;
}

const ISLAND_CONTOUR_SEGMENTS = 48;

function buildIslandPolygonPoints(x: number, y: number, radius: number, seed: number, rotation: number, lobes?: readonly IslandLobe[]): string {
  const contour = getIslandContour(seed, ISLAND_CONTOUR_SEGMENTS, lobes);
  const cosR = Math.cos(rotation);
  const sinR = Math.sin(rotation);
  const coords: string[] = [];
  for (const pt of contour) {
    const r = pt.rNorm * radius;
    // 局部坐标 Y 向上（与 islandSdfWorld / 3D 网格一致），转回 SVG 世界坐标（Y 向下）需取反
    const lx = pt.cos * r;
    const ly = -pt.sin * r;
    const wx = x + (cosR * lx - sinR * ly);
    const wy = y + (sinR * lx + cosR * ly);
    coords.push(`${Math.round(wx)},${Math.round(wy)}`);
  }
  return coords.join(" ");
}

function MapTerrain({ map }: { map: GameMap }) {
  const items = createTerrainItems(WORLD_W, WORLD_H, map.terrain, map.defaultSeed);
  const { minimapLand, minimapShore } = map.terrainStyle.palette;

  return (
    <g>
      {items.map((item) => {
        const spec = getTerrainSpec(item.kind);
        const radius = spec.radius * (item.scale ?? 1);
        if (item.kind === "island") {
          const points = buildIslandPolygonPoints(item.x, item.y, radius, item.seed ?? 0, item.rotation ?? 0, item.lobes);
          return <polygon key={item.id} points={points} fill={minimapLand} stroke={minimapShore} strokeWidth={14} strokeLinejoin="round" />;
        }
        if (item.kind === "shipyard") {
          const rotation = ((item.rotation ?? 0) * 180) / Math.PI;
          return (
            <rect
              key={item.id}
              x={item.x - radius * 0.1}
              y={item.y - radius * 0.65}
              width={radius * 1.1}
              height={radius * 1.3}
              rx={10}
              fill={spec.color}
              stroke="#7fe3ff"
              strokeWidth={8}
              transform={`rotate(${rotation} ${item.x} ${item.y})`}
            />
          );
        }
        return <circle key={item.id} cx={item.x} cy={item.y} r={radius} fill={spec.color} />;
      })}
    </g>
  );
}

// 用 SVG 画一张示意图：地形、限制区和出生点都来自地图数据本身。
// 比例尺使用完整世界坐标，因此示意图与实际海图布局一致。
function MapPreview({ map }: { map: GameMap }) {
  const radial = `ocean-${map.id}`;

  return (
    <svg className="map-preview" viewBox={`0 0 ${WORLD_W} ${WORLD_H}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <defs>
        <radialGradient id={radial} cx="50%" cy="48%" r="72%">
          <stop offset="0%" stopColor="#177d96" />
          <stop offset="100%" stopColor="#08303e" />
        </radialGradient>
      </defs>
      <rect width={WORLD_W} height={WORLD_H} fill={`url(#${radial})`} />
      <g stroke="rgba(190,235,255,0.12)" strokeWidth={6}>
        {Array.from({ length: GRID_STEPS_X - 1 }, (_, index) => (
          <line key={`v${index}`} x1={((index + 1) * WORLD_W) / GRID_STEPS_X} y1={0} x2={((index + 1) * WORLD_W) / GRID_STEPS_X} y2={WORLD_H} />
        ))}
        {Array.from({ length: GRID_STEPS_Y - 1 }, (_, index) => (
          <line key={`h${index}`} x1={0} y1={((index + 1) * WORLD_H) / GRID_STEPS_Y} x2={WORLD_W} y2={((index + 1) * WORLD_H) / GRID_STEPS_Y} />
        ))}
      </g>
      <MapTerrain map={map} />
    </svg>
  );
}

export default function MapSelect({
  maps,
  initialMapId,
  selection,
  fleetScale,
  fleetBudget,
  enableDeepSea,
  onEnableDeepSeaChange,
  enablePorts,
  onEnablePortsChange,
  onFleetScaleChange,
  onRerollTeam,
  onRerollAll,
  onSelect,
}: MapSelectProps) {
  const { t } = useTranslation();
  const [selectedMapId, setSelectedMapId] = useState<string | null>(() => {
    if (initialMapId && maps.some((map) => map.id === initialMapId)) return initialMapId;
    return maps[0]?.id ?? null;
  });

  useEffect(() => {
    if (initialMapId && maps.some((map) => map.id === initialMapId)) {
      setSelectedMapId(initialMapId);
    }
  }, [initialMapId, maps]);

  const selectedMap = maps.find((map) => map.id === selectedMapId) ?? maps[0] ?? null;

  const totalShips = selection.red.length + selection.blue.length;
  const ready = selection.red.length > 0 && selection.blue.length > 0;

  const startBattle = useCallback(
    (map: GameMap) => {
      if (!ready) return;
      onSelect(map, createFleetShips(selection));
    },
    [onSelect, ready, selection],
  );

  const statusText = t("mapSelect.fleetReady", { count: totalShips });

  return (
    <section className="map-select">
      <header className="map-select-header">
        <h2>{t("mapSelect.title")}</h2>
        <p>{t("mapSelect.subtitle")}</p>
      </header>

      <div className="map-select-grid" role="radiogroup" aria-label={t("mapSelect.title")}>
        {maps.map((map) => {
          const islandCount = map.terrain.filter((placement) => placement.kind === "island").length;
          const reefCount = map.terrain.filter((placement) => placement.kind === "reef").length;
          const isSelected = selectedMap?.id === map.id;
          return (
            <button
              type="button"
              role="radio"
              aria-checked={isSelected}
              className={isSelected ? "map-card is-selected" : "map-card"}
              key={map.id}
              onClick={() => setSelectedMapId(map.id)}
            >
              <div className="map-card-preview">
                <MapPreview map={map} />
                {isSelected ? <span className="map-card-badge">{t("mapSelect.selected")}</span> : null}
              </div>
              <div className="map-card-body">
                <h3>{map.name ?? t(map.nameKey, { defaultValue: map.id })}</h3>
                <p className="map-card-description">{map.description ?? t(map.descriptionKey, { defaultValue: "" })}</p>
                <div className="map-card-stats">
                  <span>{t("mapSelect.islandCount", { count: islandCount })}</span>
                  <span>{t("mapSelect.reefCount", { count: reefCount })}</span>
                  <span>{t("mapSelect.zoneCount", { count: map.zones.length })}</span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      <section className="fleet-select" aria-label={t("mapSelect.fleetTitle")}>
        <header className="fleet-select-header">
          <h3>{t("mapSelect.fleetTitle")}</h3>
          <p>{t("mapSelect.fleetSubtitle", { budget: fleetBudget })}</p>
        </header>
        <div className="fleet-select-row">
          <FleetPicker team="red" ships={selection.red} budget={fleetBudget} onReroll={() => onRerollTeam("red")} />
          <div className="fleet-center">
            <span className="fleet-vs" aria-hidden="true">
              VS
            </span>
            <div className="fleet-scale">
              <span className="fleet-scale-label">{t("mapSelect.fleetScale")}</span>
              <Slider
                orientation="vertical"
                className="fleet-scale-slider"
                value={fleetScale}
                onChange={onFleetScaleChange}
                options={FLEET_SCALE_ORDER.map((scale) => ({
                  value: scale,
                  label: t(`mapSelect.fleetScales.${scale}`),
                  ariaLabel: t(`mapSelect.fleetScales.${scale}`),
                }))}
                ariaLabel={t("mapSelect.fleetScale")}
              />
            </div>
          </div>
          <FleetPicker team="blue" ships={selection.blue} budget={fleetBudget} onReroll={() => onRerollTeam("blue")} />
        </div>
        <div className="fleet-select-footer">
          <p className={ready ? "fleet-status is-ready" : "fleet-status is-warning"} role="status">
            {statusText}
          </p>
          <div className="fleet-select-actions">
            <label className="map-select-option">
              <input type="checkbox" checked={enableDeepSea} onChange={(event) => onEnableDeepSeaChange(event.target.checked)} />
              <span>{t("mapSelect.enableDeepSea")}</span>
            </label>
            <label className="map-select-option">
              <input type="checkbox" checked={enablePorts} onChange={(event) => onEnablePortsChange(event.target.checked)} />
              <span>{t("mapSelect.enablePorts")}</span>
            </label>
            <button type="button" className="fleet-reroll-btn" onClick={onRerollAll}>
              <span>{t("mapSelect.rerollAll")}</span>
            </button>
            <button
              type="button"
              className="map-select-start"
              onClick={() => selectedMap && startBattle(selectedMap)}
              disabled={!ready || !selectedMap}
              title={ready ? undefined : statusText}
            >
              <svg className="map-select-start-icon" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path d="M5.5 3.8a1 1 0 0 1 1.52-.85l9.4 6.2a1 1 0 0 1 0 1.7l-9.4 6.2A1 1 0 0 1 5.5 16.2V3.8Z" />
              </svg>
              <span>{t("mapSelect.start")}</span>
            </button>
          </div>
        </div>
      </section>
    </section>
  );
}
