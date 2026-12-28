"""产品级配置。产品名称、试点组织和引导步骤只在这里定义。"""

PRODUCT_NAME = "校园 AI 创作平台"

PILOT_TOTAL_QUOTA = 20_000_000
DEFAULT_MEMBER_QUOTA = 100_000

V1_PRODUCT_NAME = "浣溪AI Lab"
V1_INITIAL_MEMBER_QUOTA = 1_000_000
V1_DAILY_MEMBER_LIMIT = 200_000
V1_INCENTIVE_POOL_TOTAL = 20_000_000
V1_WARN_THRESHOLD_PCT = 80
V1_MAX_24H_IPS = 8
V1_ALLOWED_MODELS = [
    {"id": "deepseek-flash", "label": "DeepSeek-V4.1-Flash (日常编码 / 实验主力)"},
    {"id": "deepseek-v4-pro", "label": "DeepSeek-V4-Pro (深度思考 / 复杂推理)"},
    {"id": "deepseek-v4.1-flash-1214", "label": "DeepSeek-V4.1-Flash-1214 (1214 快照)"},
    {"id": "deepseek-v4.1-flash-1017", "label": "DeepSeek-V4.1-Flash-1017 (1017 快照)"},
    {"id": "glm-5.4", "label": "GLM-5.4 (智谱旗舰)"},
    {"id": "glm-5.3", "label": "GLM-5.3 (智谱通用主力)"},
    {"id": "glm-5.3-flash", "label": "GLM-5.3-Flash (智谱极速轻量)"},
]
PILOT_EMAIL_SUFFIX = "@hust.edu.cn"
WHU_ORG = {
    "slug": "whu-cs",
    "name": "武汉大学计算机学院",
    "admin_label": "教师",
    "member_label": "学生",
    "quota_limit": 100_000_000,
    "email_suffix": "@whu.edu.cn",
}

REWARD_TIERS = [
    {"code": "tier_10x", "label": "一等奖", "multiplier": 10, "slots": 1},
    {"code": "tier_5x", "label": "二等奖", "multiplier": 5, "slots": 5},
    {"code": "tier_1x", "label": "三等奖", "multiplier": 1, "slots": 10},
]

PILOT_ORG = {
    "id": "org_hust_software",
    "slug": "hust-software",
    "name": "华中科技大学软件学院",
    "admin_label": "教师",
    "member_label": "学生",
}

ONBOARDING_FLOW_ID = "student-start"
ONBOARDING_FLOW_VERSION = 1
ONBOARDING_MAX_DRAFT = 16 * 1024

ONBOARDING_STEPS = [
    {
        "step_id": "team-basics",
        "title": "认识团队",
        "estimated_minutes": 2,
        "skippable": True,
        "blocks": [{"kind": "role-map"}, {"kind": "task-template"}],
        "primary_action": "confirm-team-template",
        "completion_rule": "team-template-confirmed",
    },
    {
        "step_id": "reuse-teams",
        "title": "选择工具",
        "estimated_minutes": 2,
        "skippable": True,
        "blocks": [{"kind": "product-choice"}],
        "primary_action": "confirm-product-choice",
        "completion_rule": "product-or-demo-selected",
    },
    {
        "step_id": "first-work",
        "title": "做出作品",
        "estimated_minutes": 7,
        "skippable": True,
        "blocks": [{"kind": "practice"}, {"kind": "video"}],
        "primary_action": "accept-practice",
        "completion_rule": "demo-checks-and-edit-confirmed",
    },
    {
        "step_id": "explore",
        "title": "探索平台",
        "estimated_minutes": 2,
        "skippable": True,
        "blocks": [{"kind": "destination-choice"}],
        "primary_action": "finish-and-open",
        "completion_rule": "destination-confirmed",
    },
]

ONBOARDING_VIDEO_URL = ""

SEED_WORKS = [
    {
        "work_id": "demo-campus-events",
        "title": "校园活动清单",
        "summary": "用虚构活动练习筛选和收藏。",
        "category": "活动",
        "preview_id": "campus-events-v1",
    },
    {
        "work_id": "demo-homework-list",
        "title": "小组作业清单",
        "summary": "添加事项、标记完成并查看剩余任务。",
        "category": "学习",
        "preview_id": "homework-list-v1",
    },
    {
        "work_id": "demo-focus-timer",
        "title": "自习番茄钟",
        "summary": "开始、暂停和重置一个专注计时器。",
        "category": "效率",
        "preview_id": "focus-timer-v1",
    },
    {
        "work_id": "demo-club-poster",
        "title": "社团活动海报页",
        "summary": "编辑标题、时间和活动介绍，预览窄屏布局。",
        "category": "活动",
        "preview_id": "club-poster-v1",
    },
]
