// 重巡洋舰：参考二战美国海军巴尔的摩级，3 座 203mm 三联装主炮、无鱼雷、远程校射精准重击主力。
import { ShipImpl } from "../ShipImpl";
import type { ShipConfig } from "../ship";

export class HeavyCruiser extends ShipImpl {
  constructor(cfg: ShipConfig) {
    super({ ...cfg, shipClass: "heavyCruiser" });
  }
}
