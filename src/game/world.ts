// 世界尺寸与视口尺寸的唯一来源。
//
// 原地图 1600 x 900（面积 1,440,000）。现在在 5120 x 2880 基础上向外扩展 30% 至 6656 x 3744：
//   面积 24,920,064 ≈ 原地图的 17.31 倍，线性边长 4.16 倍。
//
// 地图尺寸 / 性能平衡区间（基于当前渲染架构：正交相机 + 单张程序化海面 +
// 屏幕像素成本固定的着色器；GPU 主要成本是视口像素，CPU 成本只跟舰船/弹药数量有关）：
//   - 线性 2~4.5 倍：安全区间。视口基准仍是 1600 x 900，海面细分数固定，
//     世界变大只增加少量顶点与坐标范围，帧率基本不变。当前采用的 4.16 倍位于此区间。
//   - 线性 4.5~8 倍：需要视口裁剪（只渲染可见海面分块）、
//     海面 LOD 和更细的空间划分，否则顶点数与波峰细节会开始拖慢低端设备。
//   - 线性 8 倍以上：浮点精度、索敌遍历和弹道飞行时长都会成为瓶颈，
//     必须改为分块加载 / 世界原点重定位（floating origin）。
export const WORLD_W = 6656;
export const WORLD_H = 3744;

// 旧版地图 / 设计基准尺寸（16:9）。只用于表达“相对原地图的面积倍率”和
// 作为渲染视口的最低要求，不再代表实际渲染视口。
export const ORIGINAL_WORLD_W = 1600;
export const ORIGINAL_WORLD_H = 900;

// 渲染视口的最低要求（CSS 像素）。可用空间放不下时直接拒绝渲染。
export const MIN_VIEW_W = ORIGINAL_WORLD_W;
export const MIN_VIEW_H = ORIGINAL_WORLD_H;

// 固定游戏可视比例：可用空间按 16:9 等比放到最大，多出来的部分留黑边，
// 保证不同宽高比的屏幕看到的战场范围一致。
export const VIEW_ASPECT_W = 16;
export const VIEW_ASPECT_H = 9;

// 相对原地图（1600 x 900）的面积倍率，供调试/性能面板展示。
export const WORLD_AREA_RATIO = (WORLD_W * WORLD_H) / (ORIGINAL_WORLD_W * ORIGINAL_WORLD_H);
export const WORLD_LINEAR_RATIO = Math.sqrt(WORLD_AREA_RATIO);
