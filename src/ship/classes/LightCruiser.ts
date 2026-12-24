// 轻巡洋舰：参考二战美国海军克利夫兰级，4 座 152mm 三联装主炮、无鱼雷、中远程炮战主力。
import { ShipImpl } from "../ShipImpl";
import type { ShipConfig } from "../ship";

export class LightCruiser extends ShipImpl {
  constructor(cfg: ShipConfig) {
    super({ ...cfg, shipClass: "lightCruiser" });
  }
}
