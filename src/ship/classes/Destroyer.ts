// 驱逐舰：参考弗莱彻级，高速修长，5 门 127mm 单装主炮与双座五联装鱼雷管。
import { ShipImpl } from "../ShipImpl";
import type { ShipConfig } from "../ship";

export class Destroyer extends ShipImpl {
  constructor(cfg: ShipConfig) {
    super({ ...cfg, shipClass: "destroyer" });
  }
}
