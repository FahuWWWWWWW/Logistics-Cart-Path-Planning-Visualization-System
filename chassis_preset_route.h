/**
 * @file    chassis_preset_route.h
 * @brief   2027 工创赛多路线组预设合集与 9 节点拓扑图契约（共 4 组，由上位机自动生成）
 * @date    2026-12-27T12:50:54.270Z
 * @details 坐标系约定（严格右手物理世界系）：
 *          - 原点 (0, 0) 位于场地左下角，+X 向右，+Y 向上，单位：米 (m)
 *          - +Yaw 逆时针为正（0°=+X, +90°=+Y, 180°=-X, -90°=-Y），单位：弧度 (rad)
 *          - 默认启动路线组: [0] P1 STD (8段)
 *          - 组 0: P1 STD (8段) (P1, 8段, Vmax=0.88m/s) [DEFAULT]
 *          - 组 1: P2 STD (8段) (P2, 8段, Vmax=0.88m/s)
 *          - 组 2: P1 ECO(8段) (P1, 8段, Vmax=0.88m/s)
 *          - 组 3: P1 STD · 绕障(AB-HI) (P1, 8段, Vmax=0.88m/s)
 *
 * @usage   兼容旧版固件（直接访问 g_preset_route 指向默认组），亦支持板端按索引切换：
 *          const PresetRoute_t *route = &g_preset_route_groups[route_idx];
 */

#ifndef CHASSIS_PRESET_ROUTE_H
#define CHASSIS_PRESET_ROUTE_H

#include <stdint.h>
#include <stdbool.h>
#include "chassis_path_planner.h"

/* ==================== 1. 分段业务动作与路线契约结构体 ==================== */

typedef enum {
    PRESET_ACT_NONE = 0,
    PRESET_ACT_SCAN_QR,
    PRESET_ACT_GRAB_BATCH1,
    PRESET_ACT_PLACE_ROUGH_BATCH1,
    PRESET_ACT_PLACE_TEMP_BATCH1,
    PRESET_ACT_GRAB_BATCH2,
    PRESET_ACT_PLACE_ROUGH_BATCH2,
    PRESET_ACT_PLACE_TEMP_BATCH2,
    PRESET_ACT_RETURN_PARK
} PresetAction_t;

/* 32-bit 正交工作点任务编码 task_word 解包宏（初赛自动推导 / 决赛 30s 任意魔改） */
#define SEG_TASK_IS_VALID(w)     (((w) & 0x1UL) != 0UL)
#define SEG_TASK_OP(w)           (((w) >> 1U)  & 0x7UL) /* 0=NONE 1=SCAN_QR 2=PICK 3=PLACE 4=PLACE_RECOVER */
#define SEG_TASK_SURFACE(w)      (((w) >> 4U)  & 0x3UL) /* 0=NONE/QR 1=TURNTABLE 2=GROUND_RING 3=STACK_L2 */
#define SEG_TASK_VISION(w)       (((w) >> 6U)  & 0x3UL) /* 0=OFF 1=HYBRID_SMART 2=CHASSIS_ONLY */
#define SEG_TASK_UPDATE_ODOM(w)  ((((w) >> 8U) & 0x1UL) != 0UL)
#define SEG_TASK_GRAB_DYN(w)     ((((w) >> 9U) & 0x1UL) != 0UL)
#define SEG_TASK_QR_STRICT(w)    ((((w) >> 10U) & 0x1UL) != 0UL)
#define SEG_TASK_COLOR_GRP(w)    (((w) >> 11U) & 0x7UL) /* 0=无 1..4=任务码组1..4 */
#define SEG_TASK_SLOT_GRP(w)     (((w) >> 14U) & 0x7UL) /* 0=固定123 1..4=任务码组1..4 */
#define SEG_TASK_SCARA_SLOT(w)   (((w) >> 17U) & 0xFUL) /* 0=自动 1..15=显式动作槽位 */

typedef struct {
    const char           *name;
    const PathWaypoint_t *waypoints;       /**< 目标稀疏航点序列（不含起点，T7_SetPath 自动拼当前里程计） */
    uint16_t              waypoint_count;
    float                 corner_radius_m; /**< 拐角二阶贝塞尔圆角半径 (m) */
    float                 max_vel_mps;     /**< 段内最大巡航线速度 (m/s) */
    float                 goal_yaw_rad;    /**< 终点精对齐目标朝向 (rad) */
    uint32_t              dwell_ms;        /**< 到达后建议停留/作业时间 (ms) */
    PresetAction_t        action;          /**< 到达后触发的赛程业务动作（向后兼容旧枚举） */
    uint32_t              task_word;       /**< 32-bit 正交工作点任务编码（支持决赛任意变题，0=按 action 默认） */
} PresetSegment_t;

typedef struct {
    uint8_t                start_parking;  /**< 1=启停区1(右下), 2=启停区2(左下) */
    float                  start_x_m;      /**< 初始发车世界 X (m) */
    float                  start_y_m;      /**< 初始发车世界 Y (m) */
    float                  start_yaw_rad;  /**< 初始发车航向 (rad) */
    const PresetSegment_t *segments;
    uint16_t               segment_count;
} PresetRoute_t;

#if defined(__GNUC__) || defined(__clang__)
#define PRESET_MAYBE_UNUSED __attribute__((unused))
#else
#define PRESET_MAYBE_UNUSED
#endif

#define PRESET_ROUTE_GROUP_COUNT  4U
#define PRESET_DEFAULT_ROUTE_IDX  0U

/* ==================== 2. 各路线组稀疏航点与分段定义 ==================== */

/* ---------- 路线组 0: P1 STD (8段) (8 段) ---------- */
static const PathWaypoint_t s_grp0_seg0_wps[2] = {
    { .x_m = 2.080f, .y_m = 0.250f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 1.200f, .y_m = 0.250f, .yaw_rad = 3.1416f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp0_seg1_wps[2] = {
    { .x_m = 2.080f, .y_m = 0.250f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 2.140f, .y_m = 1.160f, .yaw_rad = 0.0000f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp0_seg2_wps[1] = {
    { .x_m = 0.365f, .y_m = 1.160f, .yaw_rad = 3.1416f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp0_seg3_wps[2] = {
    { .x_m = 0.290f, .y_m = 2.110f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 1.200f, .y_m = 1.965f, .yaw_rad = 1.5708f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp0_seg4_wps[2] = {
    { .x_m = 2.110f, .y_m = 2.110f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 2.140f, .y_m = 1.160f, .yaw_rad = 0.0000f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp0_seg5_wps[1] = {
    { .x_m = 0.365f, .y_m = 1.160f, .yaw_rad = 3.1416f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp0_seg6_wps[2] = {
    { .x_m = 0.290f, .y_m = 2.110f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 1.200f, .y_m = 1.965f, .yaw_rad = 1.5708f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp0_seg7_wps[3] = {
    { .x_m = 2.110f, .y_m = 2.110f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 2.080f, .y_m = 0.250f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 2.250f, .y_m = 0.150f, .yaw_rad = 3.1416f, .has_yaw = true  },
};

static const PresetSegment_t s_grp0_segments[8] = {
    {
        .name            = "启停区 → 二维码区",
        .waypoints       = s_grp0_seg0_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.160f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 3.1416f,
        .dwell_ms        = 800U,
        .action          = PRESET_ACT_SCAN_QR,
        .task_word       = 0x00000403U, /* 扫码 (到位必有合法码+ACK) */
    },
    {
        .name            = "二维码区 → 原料区",
        .waypoints       = s_grp0_seg1_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.160f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 0.0000f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_GRAB_BATCH1,
        .task_word       = 0x00000955U, /* 原料转盘·抓→入储物盘 · 组1色 · 混合校准+重定位 */
    },
    {
        .name            = "原料区 → 粗加工区",
        .waypoints       = s_grp0_seg2_wps,
        .waypoint_count  = 1U,
        .corner_radius_m = 0.160f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 3.1416f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_PLACE_ROUGH_BATCH1,
        .task_word       = 0x00008969U, /* 地面一层圆环·放置→再抓回 · 组1色/组2位 · 混合校准+重定位 */
    },
    {
        .name            = "粗加工区 → 暂存区",
        .waypoints       = s_grp0_seg3_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.200f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 1.5708f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_PLACE_TEMP_BATCH1,
        .task_word       = 0x00008967U, /* 地面一层圆环·储物盘→放置 · 组1色/组2位 · 混合校准+重定位 */
    },
    {
        .name            = "暂存区 → 原料区 (二批)",
        .waypoints       = s_grp0_seg4_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.200f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 0.0000f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_GRAB_BATCH2,
        .task_word       = 0x00001955U, /* 原料转盘·抓→入储物盘 · 组3色 · 混合校准+重定位 */
    },
    {
        .name            = "原料区 → 粗加工区 (二批)",
        .waypoints       = s_grp0_seg5_wps,
        .waypoint_count  = 1U,
        .corner_radius_m = 0.160f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 3.1416f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_PLACE_ROUGH_BATCH2,
        .task_word       = 0x00011969U, /* 地面一层圆环·放置→再抓回 · 组3色/组4位 · 混合校准+重定位 */
    },
    {
        .name            = "粗加工区 → 暂存区 (码垛)",
        .waypoints       = s_grp0_seg6_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.200f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 1.5708f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_PLACE_TEMP_BATCH2,
        .task_word       = 0x00011977U, /* 二层物块码垛·储物盘→放置 · 组3色/组4位 · 混合校准+重定位 */
    },
    {
        .name            = "暂存区 → 启停区 (返航)",
        .waypoints       = s_grp0_seg7_wps,
        .waypoint_count  = 3U,
        .corner_radius_m = 0.200f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 3.1416f,
        .dwell_ms        = 0U,
        .action          = PRESET_ACT_RETURN_PARK,
        .task_word       = 0x00000001U, /* 仅停靠 / 入库 */
    },
};

/* ---------- 路线组 1: P2 STD (8段) (8 段) ---------- */
static const PathWaypoint_t s_grp1_seg0_wps[2] = {
    { .x_m = 0.320f, .y_m = 0.250f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 1.200f, .y_m = 0.250f, .yaw_rad = 3.1416f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp1_seg1_wps[2] = {
    { .x_m = 2.080f, .y_m = 0.250f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 2.140f, .y_m = 1.160f, .yaw_rad = 0.0000f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp1_seg2_wps[1] = {
    { .x_m = 0.365f, .y_m = 1.160f, .yaw_rad = 3.1416f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp1_seg3_wps[2] = {
    { .x_m = 0.290f, .y_m = 2.110f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 1.200f, .y_m = 1.965f, .yaw_rad = 1.5708f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp1_seg4_wps[2] = {
    { .x_m = 2.110f, .y_m = 2.110f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 2.140f, .y_m = 1.160f, .yaw_rad = 0.0000f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp1_seg5_wps[1] = {
    { .x_m = 0.365f, .y_m = 1.160f, .yaw_rad = 3.1416f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp1_seg6_wps[2] = {
    { .x_m = 0.290f, .y_m = 2.110f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 1.200f, .y_m = 1.965f, .yaw_rad = 1.5708f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp1_seg7_wps[3] = {
    { .x_m = 0.290f, .y_m = 2.110f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 0.320f, .y_m = 0.250f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 0.150f, .y_m = 0.150f, .yaw_rad = 3.1416f, .has_yaw = true  },
};

static const PresetSegment_t s_grp1_segments[8] = {
    {
        .name            = "启停区 → 二维码区",
        .waypoints       = s_grp1_seg0_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.160f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 3.1416f,
        .dwell_ms        = 800U,
        .action          = PRESET_ACT_SCAN_QR,
        .task_word       = 0x00000403U, /* 扫码 (到位必有合法码+ACK) */
    },
    {
        .name            = "二维码区 → 原料区",
        .waypoints       = s_grp1_seg1_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.160f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 0.0000f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_GRAB_BATCH1,
        .task_word       = 0x00000955U, /* 原料转盘·抓→入储物盘 · 组1色 · 混合校准+重定位 */
    },
    {
        .name            = "原料区 → 粗加工区",
        .waypoints       = s_grp1_seg2_wps,
        .waypoint_count  = 1U,
        .corner_radius_m = 0.160f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 3.1416f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_PLACE_ROUGH_BATCH1,
        .task_word       = 0x00008969U, /* 地面一层圆环·放置→再抓回 · 组1色/组2位 · 混合校准+重定位 */
    },
    {
        .name            = "粗加工区 → 暂存区",
        .waypoints       = s_grp1_seg3_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.200f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 1.5708f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_PLACE_TEMP_BATCH1,
        .task_word       = 0x00008967U, /* 地面一层圆环·储物盘→放置 · 组1色/组2位 · 混合校准+重定位 */
    },
    {
        .name            = "暂存区 → 原料区 (二批)",
        .waypoints       = s_grp1_seg4_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.200f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 0.0000f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_GRAB_BATCH2,
        .task_word       = 0x00001955U, /* 原料转盘·抓→入储物盘 · 组3色 · 混合校准+重定位 */
    },
    {
        .name            = "原料区 → 粗加工区 (二批)",
        .waypoints       = s_grp1_seg5_wps,
        .waypoint_count  = 1U,
        .corner_radius_m = 0.160f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 3.1416f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_PLACE_ROUGH_BATCH2,
        .task_word       = 0x00011969U, /* 地面一层圆环·放置→再抓回 · 组3色/组4位 · 混合校准+重定位 */
    },
    {
        .name            = "粗加工区 → 暂存区 (码垛)",
        .waypoints       = s_grp1_seg6_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.200f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 1.5708f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_PLACE_TEMP_BATCH2,
        .task_word       = 0x00011977U, /* 二层物块码垛·储物盘→放置 · 组3色/组4位 · 混合校准+重定位 */
    },
    {
        .name            = "暂存区 → 启停区 (返航)",
        .waypoints       = s_grp1_seg7_wps,
        .waypoint_count  = 3U,
        .corner_radius_m = 0.200f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 3.1416f,
        .dwell_ms        = 0U,
        .action          = PRESET_ACT_RETURN_PARK,
        .task_word       = 0x00000001U, /* 仅停靠 / 入库 */
    },
};

/* ---------- 路线组 2: P1 ECO(8段) (8 段) ---------- */
static const PathWaypoint_t s_grp2_seg0_wps[2] = {
    { .x_m = 2.080f, .y_m = 0.250f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 1.200f, .y_m = 0.250f, .yaw_rad = 3.1416f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp2_seg1_wps[2] = {
    { .x_m = 2.080f, .y_m = 0.250f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 2.140f, .y_m = 1.160f, .yaw_rad = 0.0000f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp2_seg2_wps[1] = {
    { .x_m = 0.365f, .y_m = 1.160f, .yaw_rad = 3.1416f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp2_seg3_wps[2] = {
    { .x_m = 0.290f, .y_m = 2.110f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 1.200f, .y_m = 1.965f, .yaw_rad = 1.5708f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp2_seg4_wps[2] = {
    { .x_m = 2.110f, .y_m = 2.110f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 2.140f, .y_m = 1.160f, .yaw_rad = 0.0000f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp2_seg5_wps[1] = {
    { .x_m = 0.365f, .y_m = 1.160f, .yaw_rad = 3.1416f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp2_seg6_wps[2] = {
    { .x_m = 0.290f, .y_m = 2.110f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 1.200f, .y_m = 1.965f, .yaw_rad = 1.5708f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp2_seg7_wps[3] = {
    { .x_m = 2.110f, .y_m = 2.110f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 2.080f, .y_m = 0.250f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 2.250f, .y_m = 0.150f, .yaw_rad = 3.1416f, .has_yaw = true  },
};

static const PresetSegment_t s_grp2_segments[8] = {
    {
        .name            = "启停区 → 二维码区",
        .waypoints       = s_grp2_seg0_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.220f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 3.1416f,
        .dwell_ms        = 800U,
        .action          = PRESET_ACT_SCAN_QR,
        .task_word       = 0x00000403U, /* 扫码 (到位必有合法码+ACK) */
    },
    {
        .name            = "二维码区 → 原料区",
        .waypoints       = s_grp2_seg1_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.220f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 0.0000f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_GRAB_BATCH1,
        .task_word       = 0x00000955U, /* 原料转盘·抓→入储物盘 · 组1色 · 混合校准+重定位 */
    },
    {
        .name            = "原料区 → 粗加工区",
        .waypoints       = s_grp2_seg2_wps,
        .waypoint_count  = 1U,
        .corner_radius_m = 0.220f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 3.1416f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_PLACE_ROUGH_BATCH1,
        .task_word       = 0x00008969U, /* 地面一层圆环·放置→再抓回 · 组1色/组2位 · 混合校准+重定位 */
    },
    {
        .name            = "粗加工区 → 暂存区",
        .waypoints       = s_grp2_seg3_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.220f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 1.5708f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_PLACE_TEMP_BATCH1,
        .task_word       = 0x00008967U, /* 地面一层圆环·储物盘→放置 · 组1色/组2位 · 混合校准+重定位 */
    },
    {
        .name            = "暂存区 → 原料区 (二批)",
        .waypoints       = s_grp2_seg4_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.220f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 0.0000f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_GRAB_BATCH2,
        .task_word       = 0x00001955U, /* 原料转盘·抓→入储物盘 · 组3色 · 混合校准+重定位 */
    },
    {
        .name            = "原料区 → 粗加工区 (二批)",
        .waypoints       = s_grp2_seg5_wps,
        .waypoint_count  = 1U,
        .corner_radius_m = 0.220f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 3.1416f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_PLACE_ROUGH_BATCH2,
        .task_word       = 0x00011969U, /* 地面一层圆环·放置→再抓回 · 组3色/组4位 · 混合校准+重定位 */
    },
    {
        .name            = "粗加工区 → 暂存区 (码垛)",
        .waypoints       = s_grp2_seg6_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.220f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 1.5708f,
        .dwell_ms        = 2500U,
        .action          = PRESET_ACT_PLACE_TEMP_BATCH2,
        .task_word       = 0x00011977U, /* 二层物块码垛·储物盘→放置 · 组3色/组4位 · 混合校准+重定位 */
    },
    {
        .name            = "暂存区 → 启停区 (返航)",
        .waypoints       = s_grp2_seg7_wps,
        .waypoint_count  = 3U,
        .corner_radius_m = 0.220f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 3.1416f,
        .dwell_ms        = 0U,
        .action          = PRESET_ACT_RETURN_PARK,
        .task_word       = 0x00000001U, /* 仅停靠 / 入库 */
    },
};

/* ---------- 路线组 3: P1 STD · 绕障(AB-HI) (8 段) ---------- */
static const PathWaypoint_t s_grp3_seg0_wps[4] = {
    { .x_m = 2.080f, .y_m = 0.250f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 2.080f, .y_m = 1.160f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 1.200f, .y_m = 1.160f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 1.200f, .y_m = 0.250f, .yaw_rad = 3.1416f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp3_seg1_wps[2] = {
    { .x_m = 1.200f, .y_m = 1.160f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 2.140f, .y_m = 1.160f, .yaw_rad = 0.0000f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp3_seg2_wps[1] = {
    { .x_m = 0.365f, .y_m = 1.160f, .yaw_rad = 3.1416f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp3_seg3_wps[2] = {
    { .x_m = 1.200f, .y_m = 1.160f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 1.200f, .y_m = 1.965f, .yaw_rad = 1.5708f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp3_seg4_wps[2] = {
    { .x_m = 2.110f, .y_m = 2.110f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 2.140f, .y_m = 1.160f, .yaw_rad = 0.0000f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp3_seg5_wps[1] = {
    { .x_m = 0.365f, .y_m = 1.160f, .yaw_rad = 3.1416f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp3_seg6_wps[2] = {
    { .x_m = 1.200f, .y_m = 1.160f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 1.200f, .y_m = 1.965f, .yaw_rad = 1.5708f, .has_yaw = true  },
};
static const PathWaypoint_t s_grp3_seg7_wps[3] = {
    { .x_m = 2.110f, .y_m = 2.110f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 2.080f, .y_m = 0.250f, .yaw_rad = 0.0000f, .has_yaw = false },
    { .x_m = 2.250f, .y_m = 0.150f, .yaw_rad = 3.1416f, .has_yaw = true  },
};

static const PresetSegment_t s_grp3_segments[8] = {
    {
        .name            = "启停区 → 二维码区",
        .waypoints       = s_grp3_seg0_wps,
        .waypoint_count  = 4U,
        .corner_radius_m = 0.160f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 3.1416f,
        .dwell_ms        = 300U,
        .action          = PRESET_ACT_SCAN_QR,
        .task_word       = 0x00000403U, /* 扫码 (到位必有合法码+ACK) */
    },
    {
        .name            = "二维码区 → 原料区",
        .waypoints       = s_grp3_seg1_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.160f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 0.0000f,
        .dwell_ms        = 300U,
        .action          = PRESET_ACT_GRAB_BATCH1,
        .task_word       = 0x00000955U, /* 原料转盘·抓→入储物盘 · 组1色 · 混合校准+重定位 */
    },
    {
        .name            = "原料区 → 粗加工区",
        .waypoints       = s_grp3_seg2_wps,
        .waypoint_count  = 1U,
        .corner_radius_m = 0.160f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 3.1416f,
        .dwell_ms        = 300U,
        .action          = PRESET_ACT_PLACE_ROUGH_BATCH1,
        .task_word       = 0x00008969U, /* 地面一层圆环·放置→再抓回 · 组1色/组2位 · 混合校准+重定位 */
    },
    {
        .name            = "粗加工区 → 暂存区",
        .waypoints       = s_grp3_seg3_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.160f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 1.5708f,
        .dwell_ms        = 300U,
        .action          = PRESET_ACT_PLACE_TEMP_BATCH1,
        .task_word       = 0x00008967U, /* 地面一层圆环·储物盘→放置 · 组1色/组2位 · 混合校准+重定位 */
    },
    {
        .name            = "暂存区 → 原料区 (二批)",
        .waypoints       = s_grp3_seg4_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.200f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 0.0000f,
        .dwell_ms        = 300U,
        .action          = PRESET_ACT_GRAB_BATCH2,
        .task_word       = 0x00001955U, /* 原料转盘·抓→入储物盘 · 组3色 · 混合校准+重定位 */
    },
    {
        .name            = "原料区 → 粗加工区 (二批)",
        .waypoints       = s_grp3_seg5_wps,
        .waypoint_count  = 1U,
        .corner_radius_m = 0.160f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 3.1416f,
        .dwell_ms        = 300U,
        .action          = PRESET_ACT_PLACE_ROUGH_BATCH2,
        .task_word       = 0x00011969U, /* 地面一层圆环·放置→再抓回 · 组3色/组4位 · 混合校准+重定位 */
    },
    {
        .name            = "粗加工区 → 暂存区 (码垛)",
        .waypoints       = s_grp3_seg6_wps,
        .waypoint_count  = 2U,
        .corner_radius_m = 0.160f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 1.5708f,
        .dwell_ms        = 300U,
        .action          = PRESET_ACT_PLACE_TEMP_BATCH2,
        .task_word       = 0x00011977U, /* 二层物块码垛·储物盘→放置 · 组3色/组4位 · 混合校准+重定位 */
    },
    {
        .name            = "暂存区 → 启停区 (返航)",
        .waypoints       = s_grp3_seg7_wps,
        .waypoint_count  = 3U,
        .corner_radius_m = 0.200f,
        .max_vel_mps     = 1.350f,
        .goal_yaw_rad    = 3.1416f,
        .dwell_ms        = 0U,
        .action          = PRESET_ACT_RETURN_PARK,
        .task_word       = 0x00000001U, /* 仅停靠 / 入库 */
    },
};

/* ==================== 3. 多路线组合集索引表与默认兼容别名 ==================== */

static const char *const g_preset_route_names[PRESET_ROUTE_GROUP_COUNT] PRESET_MAYBE_UNUSED = {
    "P1 STD (8段)", /* [0] */
    "P2 STD (8段)", /* [1] */
    "P1 ECO(8段)", /* [2] */
    "P1 STD · 绕障(AB-HI)", /* [3] */
};

static const PresetRoute_t g_preset_route_groups[PRESET_ROUTE_GROUP_COUNT] = {
    /* [0] P1 STD (8段) */
    {
        .start_parking = 1U,
        .start_x_m     = 2.250f,
        .start_y_m     = 0.150f,
        .start_yaw_rad = 3.1416f,
        .segments      = s_grp0_segments,
        .segment_count = 8U,
    },
    /* [1] P2 STD (8段) */
    {
        .start_parking = 2U,
        .start_x_m     = 0.150f,
        .start_y_m     = 0.150f,
        .start_yaw_rad = 3.1416f,
        .segments      = s_grp1_segments,
        .segment_count = 8U,
    },
    /* [2] P1 ECO(8段) */
    {
        .start_parking = 1U,
        .start_x_m     = 2.250f,
        .start_y_m     = 0.150f,
        .start_yaw_rad = 3.1416f,
        .segments      = s_grp2_segments,
        .segment_count = 8U,
    },
    /* [3] P1 STD · 绕障(AB-HI) */
    {
        .start_parking = 1U,
        .start_x_m     = 2.250f,
        .start_y_m     = 0.150f,
        .start_yaw_rad = 3.1416f,
        .segments      = s_grp3_segments,
        .segment_count = 8U,
    },
};

/* 兼容现有固件直接引用 g_preset_route（指向默认启动路线组） */
#ifndef CHASSIS_PRESET_NO_DEFAULT_ALIAS
#define g_preset_route (g_preset_route_groups[PRESET_DEFAULT_ROUTE_IDX])
#endif

/* ==================== 4. 9 节点拓扑路网与 Floyd-Warshall 查表（可选板端动态重规划） ==================== */

#define PRESET_TOPO_NODE_COUNT 9U
#define PRESET_TOPO_EDGE_COUNT 12U

typedef struct {
    char  id;
    float x_m;
    float y_m;
} TopoNodeCoord_t;

/* 索引顺序: 0=A, 1=B, 2=C, 3=D, 4=E, 5=F, 6=G, 7=H, 8=I */
static const TopoNodeCoord_t g_topo_nodes[PRESET_TOPO_NODE_COUNT] = {
    { .id = 'A', .x_m = 0.290f, .y_m = 2.110f }, /* A 左上路口 */
    { .id = 'B', .x_m = 1.200f, .y_m = 1.965f }, /* B 暂存区口 */
    { .id = 'C', .x_m = 2.110f, .y_m = 2.110f }, /* C 右上路口 */
    { .id = 'D', .x_m = 0.365f, .y_m = 1.160f }, /* D 粗加工口 */
    { .id = 'E', .x_m = 1.200f, .y_m = 1.160f }, /* E 中央十字 (D-F 直线中点) */
    { .id = 'F', .x_m = 2.140f, .y_m = 1.160f }, /* F 原料区口 */
    { .id = 'G', .x_m = 0.320f, .y_m = 0.250f }, /* G 启停区2口 */
    { .id = 'H', .x_m = 1.200f, .y_m = 0.250f }, /* H 二维码口 */
    { .id = 'I', .x_m = 2.080f, .y_m = 0.250f }, /* I 启停区1口 */
};

/* 12 条走廊边掩码 (bit i = 1 表示被障碍封锁): b0=A-B, b1=B-C, b2=A-D, b3=B-E, b4=C-F, b5=D-E, b6=E-F, b7=D-G, b8=E-H, b9=F-I, b10=G-H, b11=H-I */
#define PRESET_BLOCKED_EDGE_MASK 0x000U

/* 当前障碍配置下的 Floyd-Warshall 下一跳查表 (-1 表示不可达) */
static const int8_t g_topo_floyd_next[PRESET_TOPO_NODE_COUNT][PRESET_TOPO_NODE_COUNT] = {
    {   0,   1,   1,   3,   1,   1,   3,   3,   3 }, /* from A */
    {   0,   1,   2,   0,   4,   2,   0,   4,   2 }, /* from B */
    {   1,   1,   2,   1,   1,   5,   1,   5,   5 }, /* from C */
    {   0,   0,   0,   3,   4,   4,   6,   6,   6 }, /* from D */
    {   1,   1,   1,   3,   4,   5,   3,   7,   7 }, /* from E */
    {   2,   2,   2,   4,   4,   5,   8,   8,   8 }, /* from F */
    {   3,   3,   3,   3,   3,   7,   6,   7,   7 }, /* from G */
    {   6,   4,   8,   6,   4,   8,   6,   7,   8 }, /* from H */
    {   7,   5,   5,   7,   7,   5,   7,   7,   8 }, /* from I */
};

/* 对应最短加权距离表 (mm, 999999 表示不可达) */
static const uint32_t g_topo_floyd_dist_mm[PRESET_TOPO_NODE_COUNT][PRESET_TOPO_NODE_COUNT] = {
    {      0,    881,   1761,    905,   1858,   2667,   1831,   2761,   3591 }, /* from A */
    {    881,      0,    881,   1786,    977,   1787,   2711,   2072,   2713 }, /* from B */
    {   1761,    881,      0,   2667,   1858,    906,   3592,   2663,   1833 }, /* from C */
    {    905,   1786,   2667,      0,    978,   2048,    925,   1855,   2685 }, /* from D */
    {   1858,    977,   1858,    978,      0,   1070,   1903,   1094,   1924 }, /* from E */
    {   2667,   1787,    906,   2048,   1070,      0,   2686,   1756,    926 }, /* from F */
    {   1831,   2711,   3592,    925,   1903,   2686,      0,    930,   1760 }, /* from G */
    {   2761,   2072,   2663,   1855,   1094,   1756,    930,      0,    830 }, /* from H */
    {   3591,   2713,   1833,   2685,   1924,    926,   1760,    830,      0 }, /* from I */
};

#endif /* CHASSIS_PRESET_ROUTE_H */
