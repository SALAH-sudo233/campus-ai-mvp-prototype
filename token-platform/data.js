(function () {
  "use strict";

  var DATES_14D = [
    "12-04", "12-05", "12-06", "12-07", "12-08", "12-09", "12-10",
    "12-11", "12-12", "12-13", "12-14", "12-15", "12-16", "12-17"
  ];

  function buildTrend(pairs) {
    return DATES_14D.map(function (date, idx) {
      var pair = pairs[idx] || [0, 0];
      var prompt = pair[0];
      var completion = pair[1];
      return {
        date: date,
        prompt: prompt,
        completion: completion,
        total: prompt + completion
      };
    });
  }

  function buildZeroTrend() {
    return DATES_14D.map(function (date) {
      return { date: date, prompt: 0, completion: 0, total: 0 };
    });
  }

  function aggregateClassTrend(students, avgTokensPerCall) {
    return DATES_14D.map(function (date, idx) {
      var prompt = 0;
      var completion = 0;
      var total = 0;
      var activeStudents = 0;
      students.forEach(function (stu) {
        var d = stu.dailyTrend14d[idx];
        if (d) {
          prompt += d.prompt;
          completion += d.completion;
          total += d.total;
          if (d.total > 0) activeStudents += 1;
        }
      });
      var calls = total > 0 ? Math.max(activeStudents, Math.round(total / avgTokensPerCall)) : 0;
      return {
        date: date,
        prompt: prompt,
        completion: completion,
        total: total,
        activeStudents: activeStudents,
        calls: calls
      };
    });
  }

  var rosterByClass = {
    cls_se2401: [
      {
        id: "stu_se_01",
        classId: "cls_se2401",
        studentNo: "202401001",
        name: "周子昂",
        email: "ziang.zhou@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-11 14:20",
        baseQuota: 10500000,
        rewardQuotaTotal: 500000,
        totalQuota: 11000000,
        usedTokens: 4280000,
        todayUsedTokens: 126400,
        promptTokensTotal: 2680000,
        completionTokensTotal: 1600000,
        callCount: 312,
        lastCallAt: "2026-12-17 16:42",
        apiKeyPlain: "sk-demo-se2401-9f8a7c6b5d4e3f2a1b0c",
        apiKeyMasked: "sk-demo-****...1b0c",
        modelUsage: { "deepseek-chat": 2950000, "deepseek-reasoner": 1330000 },
        dailyTrend14d: buildTrend([
          [92000, 54000], [110000, 64000], [68000, 40000], [84000, 49000],
          [118000, 70000], [105000, 62000], [132000, 78000], [98000, 58000],
          [142000, 84000], [76000, 44000], [115000, 68000], [124000, 74000],
          [136000, 80000], [78400, 48000]
        ]),
        rewardRecords: [
          { id: "rw_01", time: "2026-11-28 18:10", amount: 300000, reason: "实验 2：需求建模与接口契约按时完成奖励", operator: "周明哲" },
          { id: "rw_02", time: "2026-12-12 20:05", amount: 200000, reason: "实验 3：微服务幂等测试覆盖率达标奖励", operator: "周明哲" }
        ],
        recentCalls: [
          { id: "call_se_101", time: "2026-12-17 16:42:18", model: "deepseek-reasoner", clientApp: "Cursor IDE", promptTokens: 4120, completionTokens: 2380, totalTokens: 6500, latencyMs: 1840, status: 200 },
          { id: "call_se_102", time: "2026-12-17 15:18:04", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 6200, completionTokens: 3400, totalTokens: 9600, latencyMs: 1120, status: 200 },
          { id: "call_se_103", time: "2026-12-17 11:09:45", model: "deepseek-chat", clientApp: "Claude Code", promptTokens: 8900, completionTokens: 4100, totalTokens: 13000, latencyMs: 1480, status: 200 },
          { id: "call_se_104", time: "2026-12-17 09:34:12", model: "deepseek-reasoner", clientApp: "Python SDK", promptTokens: 5400, completionTokens: 3600, totalTokens: 9000, latencyMs: 2150, status: 200 },
          { id: "call_se_105", time: "2026-12-16 21:15:33", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 7400, completionTokens: 4200, totalTokens: 11600, latencyMs: 1290, status: 200 },
          { id: "call_se_106", time: "2026-12-16 19:48:20", model: "deepseek-reasoner", clientApp: "Claude Code", promptTokens: 6800, completionTokens: 4500, totalTokens: 11300, latencyMs: 2310, status: 200 },
          { id: "call_se_107", time: "2026-12-16 14:22:09", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 4300, completionTokens: 2100, totalTokens: 6400, latencyMs: 960, status: 200 },
          { id: "call_se_108", time: "2026-12-15 20:06:51", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 9200, completionTokens: 4800, totalTokens: 14000, latencyMs: 1520, status: 200 },
          { id: "call_se_109", time: "2026-12-15 16:40:17", model: "deepseek-reasoner", clientApp: "Python SDK", promptTokens: 5100, completionTokens: 3300, totalTokens: 8400, latencyMs: 1980, status: 200 },
          { id: "call_se_110", time: "2026-12-14 22:03:11", model: "deepseek-chat", clientApp: "Claude Code", promptTokens: 7800, completionTokens: 3900, totalTokens: 11700, latencyMs: 1360, status: 200 },
          { id: "call_se_111", time: "2026-12-14 15:11:29", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 3900, completionTokens: 2200, totalTokens: 6100, latencyMs: 890, status: 200 },
          { id: "call_se_112", time: "2026-12-13 19:27:44", model: "deepseek-reasoner", clientApp: "Cursor IDE", promptTokens: 6400, completionTokens: 3800, totalTokens: 10200, latencyMs: 2040, status: 200 }
        ]
      },
      {
        id: "stu_se_02",
        classId: "cls_se2401",
        studentNo: "202401002",
        name: "林若溪",
        email: "ruoxi.lin@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-11 15:02",
        baseQuota: 10500000,
        rewardQuotaTotal: 300000,
        totalQuota: 10800000,
        usedTokens: 5120000,
        todayUsedTokens: 148000,
        promptTokensTotal: 3200000,
        completionTokensTotal: 1920000,
        callCount: 368,
        lastCallAt: "2026-12-17 16:15",
        apiKeyPlain: "sk-demo-se2401-4a2b8c1d9e0f3a4b5c6d",
        apiKeyMasked: "sk-demo-****...5c6d",
        modelUsage: { "deepseek-chat": 3620000, "deepseek-reasoner": 1500000 },
        dailyTrend14d: buildTrend([
          [110000, 65000], [125000, 72000], [95000, 56000], [108000, 64000],
          [130000, 78000], [116000, 68000], [140000, 84000], [122000, 72000],
          [134000, 80000], [90000, 54000], [128000, 76000], [136000, 82000],
          [144000, 86000], [92000, 56000]
        ]),
        rewardRecords: [
          { id: "rw_03", time: "2026-11-28 18:10", amount: 300000, reason: "实验 2：需求建模与接口契约按时完成奖励", operator: "周明哲" }
        ],
        recentCalls: [
          { id: "call_se_201", time: "2026-12-17 16:15:08", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 5800, completionTokens: 3200, totalTokens: 9000, latencyMs: 1180, status: 200 },
          { id: "call_se_202", time: "2026-12-17 14:40:22", model: "deepseek-reasoner", clientApp: "VS Code", promptTokens: 4600, completionTokens: 2900, totalTokens: 7500, latencyMs: 1920, status: 200 },
          { id: "call_se_203", time: "2026-12-16 20:19:40", model: "deepseek-chat", clientApp: "Claude Code", promptTokens: 8200, completionTokens: 4400, totalTokens: 12600, latencyMs: 1410, status: 200 },
          { id: "call_se_204", time: "2026-12-15 17:05:13", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 6100, completionTokens: 3500, totalTokens: 9600, latencyMs: 1240, status: 200 }
        ]
      },
      {
        id: "stu_se_03",
        classId: "cls_se2401",
        studentNo: "202401003",
        name: "郑浩宇",
        email: "haoyu.zheng@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-11 16:10",
        baseQuota: 10500000,
        rewardQuotaTotal: 0,
        totalQuota: 10500000,
        usedTokens: 9580000,
        todayUsedTokens: 215000,
        promptTokensTotal: 5980000,
        completionTokensTotal: 3600000,
        callCount: 642,
        lastCallAt: "2026-12-17 16:55",
        apiKeyPlain: "sk-demo-se2401-7e3f1a9c2b4d6e8f0a1c",
        apiKeyMasked: "sk-demo-****...0a1c",
        modelUsage: { "deepseek-chat": 5680000, "deepseek-reasoner": 3900000 },
        dailyTrend14d: buildTrend([
          [185000, 112000], [210000, 128000], [160000, 96000], [195000, 118000],
          [224000, 134000], [202000, 122000], [240000, 145000], [198000, 118000],
          [236000, 142000], [174000, 105000], [220000, 132000], [238000, 142000],
          [246000, 148000], [134000, 81000]
        ]),
        rewardRecords: [],
        recentCalls: [
          { id: "call_se_301", time: "2026-12-17 16:55:19", model: "deepseek-reasoner", clientApp: "Claude Code", promptTokens: 9400, completionTokens: 5600, totalTokens: 15000, latencyMs: 2480, status: 200 },
          { id: "call_se_302", time: "2026-12-17 15:42:07", model: "deepseek-reasoner", clientApp: "Cursor IDE", promptTokens: 7800, completionTokens: 4200, totalTokens: 12000, latencyMs: 2120, status: 200 },
          { id: "call_se_303", time: "2026-12-17 11:28:54", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 6900, completionTokens: 3800, totalTokens: 10700, latencyMs: 1320, status: 200 },
          { id: "call_se_304", time: "2026-12-16 22:18:30", model: "deepseek-chat", clientApp: "Python SDK", promptTokens: 8100, completionTokens: 4500, totalTokens: 12600, latencyMs: 1450, status: 200 },
          { id: "call_se_305", time: "2026-12-16 18:04:11", model: "deepseek-reasoner", clientApp: "Claude Code", promptTokens: 7200, completionTokens: 4900, totalTokens: 12100, latencyMs: 2290, status: 200 }
        ]
      },
      {
        id: "stu_se_04",
        classId: "cls_se2401",
        studentNo: "202401004",
        name: "许思源",
        email: "siyuan.xu@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-12 09:30",
        baseQuota: 10500000,
        rewardQuotaTotal: 200000,
        totalQuota: 10700000,
        usedTokens: 3840000,
        todayUsedTokens: 96000,
        promptTokensTotal: 2410000,
        completionTokensTotal: 1430000,
        callCount: 275,
        lastCallAt: "2026-12-17 15:48",
        apiKeyPlain: "sk-demo-se2401-2c4e6a8b0d1f3e5a7c9b",
        apiKeyMasked: "sk-demo-****...7c9b",
        modelUsage: { "deepseek-chat": 2840000, "deepseek-reasoner": 1000000 },
        dailyTrend14d: buildTrend([
          [78000, 46000], [88000, 52000], [64000, 38000], [72000, 42000],
          [94000, 56000], [86000, 50000], [102000, 60000], [80000, 48000],
          [98000, 58000], [68000, 40000], [92000, 54000], [96000, 58000],
          [104000, 62000], [60000, 36000]
        ]),
        rewardRecords: [
          { id: "rw_04", time: "2026-12-12 20:05", amount: 200000, reason: "实验 3：微服务幂等测试覆盖率达标奖励", operator: "周明哲" }
        ],
        recentCalls: [
          { id: "call_se_401", time: "2026-12-17 15:48:11", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 4900, completionTokens: 2700, totalTokens: 7600, latencyMs: 1080, status: 200 },
          { id: "call_se_402", time: "2026-12-17 10:15:39", model: "deepseek-reasoner", clientApp: "Cursor IDE", promptTokens: 5200, completionTokens: 3100, totalTokens: 8300, latencyMs: 1960, status: 200 },
          { id: "call_se_403", time: "2026-12-16 19:40:02", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 6400, completionTokens: 3600, totalTokens: 10000, latencyMs: 1210, status: 200 }
        ]
      },
      {
        id: "stu_se_05",
        classId: "cls_se2401",
        studentNo: "202401005",
        name: "张语桐",
        email: "yutong.zhang@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-12 10:14",
        baseQuota: 10500000,
        rewardQuotaTotal: 0,
        totalQuota: 10500000,
        usedTokens: 9180000,
        todayUsedTokens: 184000,
        promptTokensTotal: 5720000,
        completionTokensTotal: 3460000,
        callCount: 589,
        lastCallAt: "2026-12-17 16:30",
        apiKeyPlain: "sk-demo-se2401-6f1d8b3e5a7c9d2f4b6e",
        apiKeyMasked: "sk-demo-****...4b6e",
        modelUsage: { "deepseek-chat": 6120000, "deepseek-reasoner": 3060000 },
        dailyTrend14d: buildTrend([
          [164000, 98000], [178000, 108000], [142000, 86000], [158000, 94000],
          [192000, 116000], [174000, 104000], [208000, 124000], [182000, 110000],
          [214000, 128000], [152000, 92000], [188000, 112000], [204000, 122000],
          [216000, 130000], [114000, 70000]
        ]),
        rewardRecords: [],
        recentCalls: [
          { id: "call_se_501", time: "2026-12-17 16:30:44", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 7600, completionTokens: 4300, totalTokens: 11900, latencyMs: 1390, status: 200 },
          { id: "call_se_502", time: "2026-12-17 13:55:18", model: "deepseek-reasoner", clientApp: "Claude Code", promptTokens: 6900, completionTokens: 4400, totalTokens: 11300, latencyMs: 2180, status: 200 },
          { id: "call_se_503", time: "2026-12-16 21:08:25", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 8400, completionTokens: 4800, totalTokens: 13200, latencyMs: 1470, status: 200 }
        ]
      },
      {
        id: "stu_se_06",
        classId: "cls_se2401",
        studentNo: "202401006",
        name: "孙嘉豪",
        email: "jiahao.sun@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-14 19:22",
        baseQuota: 10500000,
        rewardQuotaTotal: 0,
        totalQuota: 10500000,
        usedTokens: 0,
        todayUsedTokens: 0,
        promptTokensTotal: 0,
        completionTokensTotal: 0,
        callCount: 0,
        lastCallAt: null,
        apiKeyPlain: "sk-demo-se2401-8a9b0c1d2e3f4a5b6c7d",
        apiKeyMasked: "sk-demo-****...6c7d",
        modelUsage: { "deepseek-chat": 0, "deepseek-reasoner": 0 },
        dailyTrend14d: buildZeroTrend(),
        rewardRecords: [],
        recentCalls: []
      },
      {
        id: "stu_se_07",
        classId: "cls_se2401",
        studentNo: "202401007",
        name: "吴梦琪",
        email: "mengqi.wu@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-11 17:45",
        baseQuota: 10500000,
        rewardQuotaTotal: 300000,
        totalQuota: 10800000,
        usedTokens: 6450000,
        todayUsedTokens: 162000,
        promptTokensTotal: 4050000,
        completionTokensTotal: 2400000,
        callCount: 430,
        lastCallAt: "2026-12-17 16:08",
        apiKeyPlain: "sk-demo-se2401-3b5d7f9a1c3e5b7d9f1a",
        apiKeyMasked: "sk-demo-****...9f1a",
        modelUsage: { "deepseek-chat": 4250000, "deepseek-reasoner": 2200000 },
        dailyTrend14d: buildTrend([
          [130000, 78000], [146000, 86000], [112000, 66000], [128000, 76000],
          [154000, 92000], [138000, 82000], [164000, 98000], [142000, 84000],
          [168000, 100000], [118000, 70000], [150000, 90000], [160000, 96000],
          [172000, 102000], [102000, 60000]
        ]),
        rewardRecords: [
          { id: "rw_05", time: "2026-11-28 18:10", amount: 300000, reason: "实验 2：需求建模与接口契约按时完成奖励", operator: "周明哲" }
        ],
        recentCalls: [
          { id: "call_se_701", time: "2026-12-17 16:08:52", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 6700, completionTokens: 3900, totalTokens: 10600, latencyMs: 1260, status: 200 },
          { id: "call_se_702", time: "2026-12-17 11:44:16", model: "deepseek-reasoner", clientApp: "Python SDK", promptTokens: 5900, completionTokens: 3800, totalTokens: 9700, latencyMs: 2050, status: 200 },
          { id: "call_se_703", time: "2026-12-16 20:32:09", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 7100, completionTokens: 4100, totalTokens: 11200, latencyMs: 1310, status: 200 }
        ]
      },
      {
        id: "stu_se_08",
        classId: "cls_se2401",
        studentNo: "202401008",
        name: "黄俊逸",
        email: "junyi.huang@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-13 11:05",
        baseQuota: 10500000,
        rewardQuotaTotal: 0,
        totalQuota: 10500000,
        usedTokens: 2150000,
        todayUsedTokens: 64000,
        promptTokensTotal: 1360000,
        completionTokensTotal: 790000,
        callCount: 154,
        lastCallAt: "2026-12-17 14:26",
        apiKeyPlain: "sk-demo-se2401-1a3c5e7f9b2d4f6a8c0e",
        apiKeyMasked: "sk-demo-****...8c0e",
        modelUsage: { "deepseek-chat": 1750000, "deepseek-reasoner": 400000 },
        dailyTrend14d: buildTrend([
          [42000, 24000], [50000, 28000], [34000, 20000], [46000, 26000],
          [56000, 32000], [48000, 28000], [62000, 36000], [44000, 26000],
          [58000, 34000], [38000, 22000], [52000, 30000], [54000, 32000],
          [60000, 34000], [40000, 24000]
        ]),
        rewardRecords: [],
        recentCalls: [
          { id: "call_se_801", time: "2026-12-17 14:26:33", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 4200, completionTokens: 2400, totalTokens: 6600, latencyMs: 980, status: 200 },
          { id: "call_se_802", time: "2026-12-16 16:50:19", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 5300, completionTokens: 2900, totalTokens: 8200, latencyMs: 1150, status: 200 },
          { id: "call_se_803", time: "2026-12-15 19:14:07", model: "deepseek-reasoner", clientApp: "Python SDK", promptTokens: 3800, completionTokens: 2500, totalTokens: 6300, latencyMs: 1890, status: 200 }
        ]
      },
      {
        id: "stu_se_09",
        classId: "cls_se2401",
        studentNo: "202401009",
        name: "陈俊杰",
        email: "junjie.chen@hust.edu.cn",
        status: "pending_claim",
        claimedAt: null,
        baseQuota: 10500000,
        rewardQuotaTotal: 0,
        totalQuota: 10500000,
        usedTokens: 0,
        todayUsedTokens: 0,
        promptTokensTotal: 0,
        completionTokensTotal: 0,
        callCount: 0,
        lastCallAt: null,
        apiKeyPlain: null,
        apiKeyMasked: null,
        modelUsage: { "deepseek-chat": 0, "deepseek-reasoner": 0 },
        dailyTrend14d: buildZeroTrend(),
        rewardRecords: [],
        recentCalls: []
      },
      {
        id: "stu_se_10",
        classId: "cls_se2401",
        studentNo: "202401010",
        name: "徐诗涵",
        email: "shihan.xu@hust.edu.cn",
        status: "pending_claim",
        claimedAt: null,
        baseQuota: 10500000,
        rewardQuotaTotal: 0,
        totalQuota: 10500000,
        usedTokens: 0,
        todayUsedTokens: 0,
        promptTokensTotal: 0,
        completionTokensTotal: 0,
        callCount: 0,
        lastCallAt: null,
        apiKeyPlain: null,
        apiKeyMasked: null,
        modelUsage: { "deepseek-chat": 0, "deepseek-reasoner": 0 },
        dailyTrend14d: buildZeroTrend(),
        rewardRecords: [],
        recentCalls: []
      },
      {
        id: "stu_se_11",
        classId: "cls_se2401",
        studentNo: "202401011",
        name: "赵一鸣",
        email: "yiming.zhao@hust.edu.cn",
        status: "paused",
        claimedAt: "2026-09-11 18:10",
        baseQuota: 10500000,
        rewardQuotaTotal: 0,
        totalQuota: 10500000,
        usedTokens: 4860000,
        todayUsedTokens: 0,
        promptTokensTotal: 3060000,
        completionTokensTotal: 1800000,
        callCount: 298,
        lastCallAt: "2026-12-16 22:14",
        apiKeyPlain: "sk-demo-se2401-5e7a9c1e3b5d7f9a1c3e",
        apiKeyMasked: "sk-demo-****...1c3e",
        modelUsage: { "deepseek-chat": 3960000, "deepseek-reasoner": 900000 },
        dailyTrend14d: buildTrend([
          [82000, 48000], [94000, 56000], [72000, 42000], [88000, 52000],
          [102000, 60000], [96000, 56000], [112000, 66000], [90000, 54000],
          [108000, 64000], [84000, 50000], [104000, 62000], [116000, 68000],
          [320000, 180000], [0, 0]
        ]),
        rewardRecords: [],
        recentCalls: [
          { id: "call_se_1101", time: "2026-12-16 22:14:55", model: "deepseek-chat", clientApp: "Python SDK", promptTokens: 16200, completionTokens: 9800, totalTokens: 26000, latencyMs: 1680, status: 429 },
          { id: "call_se_1102", time: "2026-12-16 22:14:41", model: "deepseek-chat", clientApp: "Python SDK", promptTokens: 15800, completionTokens: 9200, totalTokens: 25000, latencyMs: 1590, status: 200 },
          { id: "call_se_1103", time: "2026-12-16 22:14:28", model: "deepseek-chat", clientApp: "Python SDK", promptTokens: 15400, completionTokens: 9600, totalTokens: 25000, latencyMs: 1620, status: 200 }
        ]
      },
      {
        id: "stu_se_12",
        classId: "cls_se2401",
        studentNo: "202401012",
        name: "刘奕辰",
        email: "yichen.liu@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-12 13:40",
        baseQuota: 10500000,
        rewardQuotaTotal: 200000,
        totalQuota: 10700000,
        usedTokens: 5490000,
        todayUsedTokens: 118000,
        promptTokensTotal: 3440000,
        completionTokensTotal: 2050000,
        callCount: 382,
        lastCallAt: "2026-12-17 15:52",
        apiKeyPlain: "sk-demo-se2401-9c1e3a5b7d9f1a3c5e7b",
        apiKeyMasked: "sk-demo-****...5e7b",
        modelUsage: { "deepseek-chat": 3890000, "deepseek-reasoner": 1600000 },
        dailyTrend14d: buildTrend([
          [116000, 68000], [130000, 76000], [98000, 58000], [112000, 66000],
          [138000, 82000], [122000, 72000], [146000, 88000], [126000, 74000],
          [142000, 84000], [104000, 62000], [134000, 80000], [140000, 84000],
          [148000, 88000], [74000, 44000]
        ]),
        rewardRecords: [
          { id: "rw_06", time: "2026-12-12 20:05", amount: 200000, reason: "实验 3：微服务幂等测试覆盖率达标奖励", operator: "周明哲" }
        ],
        recentCalls: [
          { id: "call_se_1201", time: "2026-12-17 15:52:10", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 6100, completionTokens: 3400, totalTokens: 9500, latencyMs: 1180, status: 200 },
          { id: "call_se_1202", time: "2026-12-17 10:42:03", model: "deepseek-reasoner", clientApp: "Claude Code", promptTokens: 5700, completionTokens: 3600, totalTokens: 9300, latencyMs: 2010, status: 200 },
          { id: "call_se_1203", time: "2026-12-16 18:15:47", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 5300, completionTokens: 3000, totalTokens: 8300, latencyMs: 1090, status: 200 }
        ]
      },
      {
        id: "stu_se_13",
        classId: "cls_se2401",
        studentNo: "202401013",
        name: "高子墨",
        email: "zimo.gao@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-15 11:20",
        baseQuota: 10500000,
        rewardQuotaTotal: 0,
        totalQuota: 10500000,
        usedTokens: 0,
        todayUsedTokens: 0,
        promptTokensTotal: 0,
        completionTokensTotal: 0,
        callCount: 0,
        lastCallAt: null,
        apiKeyPlain: "sk-demo-se2401-2d4f6a8c0e2a4c6e8a0c",
        apiKeyMasked: "sk-demo-****...8a0c",
        modelUsage: { "deepseek-chat": 0, "deepseek-reasoner": 0 },
        dailyTrend14d: buildZeroTrend(),
        rewardRecords: [],
        recentCalls: []
      },
      {
        id: "stu_se_14",
        classId: "cls_se2401",
        studentNo: "202401014",
        name: "杨景天",
        email: "jingtian.yang@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-11 16:48",
        baseQuota: 11000000,
        rewardQuotaTotal: 0,
        totalQuota: 11000000,
        usedTokens: 3290000,
        todayUsedTokens: 88000,
        promptTokensTotal: 2070000,
        completionTokensTotal: 1220000,
        callCount: 226,
        lastCallAt: "2026-12-17 14:55",
        apiKeyPlain: "sk-demo-se2401-4f6a8c0e2b4d6f8a0c2e",
        apiKeyMasked: "sk-demo-****...0c2e",
        modelUsage: { "deepseek-chat": 2490000, "deepseek-reasoner": 800000 },
        dailyTrend14d: buildTrend([
          [68000, 40000], [76000, 44000], [54000, 32000], [64000, 38000],
          [82000, 48000], [74000, 44000], [88000, 52000], [70000, 42000],
          [84000, 50000], [60000, 36000], [78000, 46000], [82000, 48000],
          [90000, 54000], [55000, 33000]
        ]),
        rewardRecords: [],
        recentCalls: [
          { id: "call_se_1401", time: "2026-12-17 14:55:21", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 4800, completionTokens: 2700, totalTokens: 7500, latencyMs: 1040, status: 200 },
          { id: "call_se_1402", time: "2026-12-17 09:48:15", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 4100, completionTokens: 2300, totalTokens: 6400, latencyMs: 920, status: 200 },
          { id: "call_se_1403", time: "2026-12-16 20:10:04", model: "deepseek-reasoner", clientApp: "Python SDK", promptTokens: 5200, completionTokens: 3100, totalTokens: 8300, latencyMs: 1910, status: 200 }
        ]
      },
      {
        id: "stu_se_15",
        classId: "cls_se2401",
        studentNo: "202401021",
        name: "程子轩",
        email: "zixuan.cheng@hust.edu.cn",
        status: "pending_claim",
        claimedAt: null,
        baseQuota: 0,
        rewardQuotaTotal: 0,
        totalQuota: 0,
        usedTokens: 0,
        todayUsedTokens: 0,
        promptTokensTotal: 0,
        completionTokensTotal: 0,
        callCount: 0,
        lastCallAt: null,
        apiKeyPlain: null,
        apiKeyMasked: null,
        modelUsage: { "deepseek-chat": 0, "deepseek-reasoner": 0 },
        dailyTrend14d: buildZeroTrend(),
        rewardRecords: [],
        recentCalls: []
      }
    ],

    cls_cl2504: [
      {
        id: "stu_cl_01",
        classId: "cls_cl2504",
        studentNo: "202504001",
        name: "马文博",
        email: "wenbo.ma@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-13 10:15",
        baseQuota: 700000,
        rewardQuotaTotal: 100000,
        totalQuota: 800000,
        usedTokens: 412000,
        todayUsedTokens: 16500,
        promptTokensTotal: 258000,
        completionTokensTotal: 154000,
        callCount: 94,
        lastCallAt: "2026-12-17 15:40",
        apiKeyPlain: "sk-demo-cl2504-112233445566778899aa",
        apiKeyMasked: "sk-demo-****...99aa",
        modelUsage: { "deepseek-chat": 412000 },
        dailyTrend14d: buildTrend([
          [8500, 5000], [9200, 5500], [7400, 4400], [8800, 5200],
          [10400, 6200], [9600, 5800], [11200, 6600], [9000, 5400],
          [10800, 6400], [7800, 4600], [9800, 5800], [10200, 6000],
          [11600, 6800], [10300, 6200]
        ]),
        rewardRecords: [
          { id: "rw_cl_01", time: "2026-12-08 19:20", amount: 100000, reason: "指针与链表综合实验满分激励", operator: "周明哲" }
        ],
        recentCalls: [
          { id: "call_cl_101", time: "2026-12-17 15:40:12", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 2100, completionTokens: 1300, totalTokens: 3400, latencyMs: 780, status: 200 },
          { id: "call_cl_102", time: "2026-12-17 10:18:45", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 2400, completionTokens: 1500, totalTokens: 3900, latencyMs: 820, status: 200 },
          { id: "call_cl_103", time: "2026-12-16 19:05:33", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 2900, completionTokens: 1700, totalTokens: 4600, latencyMs: 890, status: 200 }
        ]
      },
      {
        id: "stu_cl_02",
        classId: "cls_cl2504",
        studentNo: "202504002",
        name: "朱晓彤",
        email: "xiaotong.zhu@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-13 11:02",
        baseQuota: 700000,
        rewardQuotaTotal: 0,
        totalQuota: 700000,
        usedTokens: 628000,
        todayUsedTokens: 22400,
        promptTokensTotal: 394000,
        completionTokensTotal: 234000,
        callCount: 148,
        lastCallAt: "2026-12-17 16:22",
        apiKeyPlain: "sk-demo-cl2504-2233445566778899aabb",
        apiKeyMasked: "sk-demo-****...aabb",
        modelUsage: { "deepseek-chat": 628000 },
        dailyTrend14d: buildTrend([
          [12800, 7600], [14200, 8400], [11400, 6800], [13200, 7800],
          [15600, 9200], [14400, 8600], [16800, 10000], [13800, 8200],
          [16200, 9600], [12000, 7200], [15000, 9000], [15800, 9400],
          [17200, 10200], [14000, 8400]
        ]),
        rewardRecords: [],
        recentCalls: [
          { id: "call_cl_201", time: "2026-12-17 16:22:08", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 2800, completionTokens: 1700, totalTokens: 4500, latencyMs: 840, status: 200 },
          { id: "call_cl_202", time: "2026-12-17 14:11:29", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 3100, completionTokens: 1900, totalTokens: 5000, latencyMs: 910, status: 200 },
          { id: "call_cl_203", time: "2026-12-16 20:44:15", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 3400, completionTokens: 2000, totalTokens: 5400, latencyMs: 950, status: 200 }
        ]
      },
      {
        id: "stu_cl_03",
        classId: "cls_cl2504",
        studentNo: "202504003",
        name: "胡明远",
        email: "mingyuan.hu@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-13 13:25",
        baseQuota: 700000,
        rewardQuotaTotal: 100000,
        totalQuota: 800000,
        usedTokens: 356000,
        todayUsedTokens: 14200,
        promptTokensTotal: 224000,
        completionTokensTotal: 132000,
        callCount: 82,
        lastCallAt: "2026-12-17 15:10",
        apiKeyPlain: "sk-demo-cl2504-33445566778899aabbcc",
        apiKeyMasked: "sk-demo-****...bbcc",
        modelUsage: { "deepseek-chat": 356000 },
        dailyTrend14d: buildTrend([
          [7200, 4200], [8000, 4800], [6400, 3800], [7600, 4500],
          [9000, 5400], [8200, 4800], [9600, 5600], [7800, 4600],
          [9200, 5400], [6800, 4000], [8400, 5000], [8800, 5200],
          [9800, 5800], [8900, 5300]
        ]),
        rewardRecords: [
          { id: "rw_cl_02", time: "2026-12-08 19:20", amount: 100000, reason: "指针与链表综合实验满分激励", operator: "周明哲" }
        ],
        recentCalls: [
          { id: "call_cl_301", time: "2026-12-17 15:10:41", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 2300, completionTokens: 1400, totalTokens: 3700, latencyMs: 790, status: 200 },
          { id: "call_cl_302", time: "2026-12-16 18:32:17", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 2600, completionTokens: 1500, totalTokens: 4100, latencyMs: 850, status: 200 },
          { id: "call_cl_303", time: "2026-12-15 16:45:02", model: "deepseek-chat", clientApp: "Python SDK", promptTokens: 2200, completionTokens: 1300, totalTokens: 3500, latencyMs: 760, status: 200 }
        ]
      },
      {
        id: "stu_cl_04",
        classId: "cls_cl2504",
        studentNo: "202504004",
        name: "郭宇航",
        email: "yuhang.guo@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-14 09:50",
        baseQuota: 700000,
        rewardQuotaTotal: 0,
        totalQuota: 700000,
        usedTokens: 248000,
        todayUsedTokens: 9800,
        promptTokensTotal: 156000,
        completionTokensTotal: 92000,
        callCount: 58,
        lastCallAt: "2026-12-17 13:55",
        apiKeyPlain: "sk-demo-cl2504-445566778899aabbccdd",
        apiKeyMasked: "sk-demo-****...ccdd",
        modelUsage: { "deepseek-chat": 248000 },
        dailyTrend14d: buildTrend([
          [5000, 3000], [5600, 3300], [4500, 2700], [5200, 3100],
          [6200, 3700], [5800, 3400], [6800, 4000], [5400, 3200],
          [6400, 3800], [4800, 2800], [6000, 3500], [6200, 3600],
          [6800, 4000], [6200, 3600]
        ]),
        rewardRecords: [],
        recentCalls: [
          { id: "call_cl_401", time: "2026-12-17 13:55:24", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 1900, completionTokens: 1100, totalTokens: 3000, latencyMs: 740, status: 200 },
          { id: "call_cl_402", time: "2026-12-16 17:19:50", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 2100, completionTokens: 1200, totalTokens: 3300, latencyMs: 770, status: 200 },
          { id: "call_cl_403", time: "2026-12-15 15:08:11", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 1800, completionTokens: 1100, totalTokens: 2900, latencyMs: 720, status: 200 }
        ]
      },
      {
        id: "stu_cl_05",
        classId: "cls_cl2504",
        studentNo: "202504005",
        name: "何思远",
        email: "siyuan.he@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-15 16:40",
        baseQuota: 700000,
        rewardQuotaTotal: 0,
        totalQuota: 700000,
        usedTokens: 0,
        todayUsedTokens: 0,
        promptTokensTotal: 0,
        completionTokensTotal: 0,
        callCount: 0,
        lastCallAt: null,
        apiKeyPlain: "sk-demo-cl2504-5566778899aabbccddee",
        apiKeyMasked: "sk-demo-****...ddee",
        modelUsage: { "deepseek-chat": 0 },
        dailyTrend14d: buildZeroTrend(),
        rewardRecords: [],
        recentCalls: []
      },
      {
        id: "stu_cl_06",
        classId: "cls_cl2504",
        studentNo: "202504006",
        name: "梁雨欣",
        email: "yuxin.liang@hust.edu.cn",
        status: "pending_claim",
        claimedAt: null,
        baseQuota: 700000,
        rewardQuotaTotal: 0,
        totalQuota: 700000,
        usedTokens: 0,
        todayUsedTokens: 0,
        promptTokensTotal: 0,
        completionTokensTotal: 0,
        callCount: 0,
        lastCallAt: null,
        apiKeyPlain: null,
        apiKeyMasked: null,
        modelUsage: { "deepseek-chat": 0 },
        dailyTrend14d: buildZeroTrend(),
        rewardRecords: [],
        recentCalls: []
      },
      {
        id: "stu_cl_07",
        classId: "cls_cl2504",
        studentNo: "202504007",
        name: "宋佳妮",
        email: "jiani.song@hust.edu.cn",
        status: "pending_claim",
        claimedAt: null,
        baseQuota: 700000,
        rewardQuotaTotal: 0,
        totalQuota: 700000,
        usedTokens: 0,
        todayUsedTokens: 0,
        promptTokensTotal: 0,
        completionTokensTotal: 0,
        callCount: 0,
        lastCallAt: null,
        apiKeyPlain: null,
        apiKeyMasked: null,
        modelUsage: { "deepseek-chat": 0 },
        dailyTrend14d: buildZeroTrend(),
        rewardRecords: [],
        recentCalls: []
      },
      {
        id: "stu_cl_08",
        classId: "cls_cl2504",
        studentNo: "202504008",
        name: "韩子轩",
        email: "zixuan.han@hust.edu.cn",
        status: "paused",
        claimedAt: "2026-09-13 14:12",
        baseQuota: 700000,
        rewardQuotaTotal: 0,
        totalQuota: 700000,
        usedTokens: 389000,
        todayUsedTokens: 0,
        promptTokensTotal: 244000,
        completionTokensTotal: 145000,
        callCount: 89,
        lastCallAt: "2026-12-15 21:30",
        apiKeyPlain: "sk-demo-cl2504-66778899aabbccddeeff",
        apiKeyMasked: "sk-demo-****...eeff",
        modelUsage: { "deepseek-chat": 389000 },
        dailyTrend14d: buildTrend([
          [8000, 4800], [9200, 5400], [7400, 4400], [8400, 5000],
          [9800, 5800], [8600, 5100], [10400, 6200], [8200, 4900],
          [9600, 5600], [7200, 4300], [9400, 5600], [62000, 38000],
          [0, 0], [0, 0]
        ]),
        rewardRecords: [],
        recentCalls: [
          { id: "call_cl_801", time: "2026-12-15 21:30:18", model: "deepseek-chat", clientApp: "Python SDK", promptTokens: 5400, completionTokens: 3200, totalTokens: 8600, latencyMs: 1120, status: 429 },
          { id: "call_cl_802", time: "2026-12-15 21:30:04", model: "deepseek-chat", clientApp: "Python SDK", promptTokens: 5100, completionTokens: 3100, totalTokens: 8200, latencyMs: 1090, status: 200 },
          { id: "call_cl_803", time: "2026-12-15 21:29:48", model: "deepseek-chat", clientApp: "Python SDK", promptTokens: 4900, completionTokens: 2900, totalTokens: 7800, latencyMs: 1040, status: 200 }
        ]
      },
      {
        id: "stu_cl_09",
        classId: "cls_cl2504",
        studentNo: "202504009",
        name: "冯浩然",
        email: "haoran.feng@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-13 15:30",
        baseQuota: 700000,
        rewardQuotaTotal: 50000,
        totalQuota: 750000,
        usedTokens: 512000,
        todayUsedTokens: 18600,
        promptTokensTotal: 322000,
        completionTokensTotal: 190000,
        callCount: 118,
        lastCallAt: "2026-12-17 16:04",
        apiKeyPlain: "sk-demo-cl2504-778899aabbccddeeff00",
        apiKeyMasked: "sk-demo-****...ff00",
        modelUsage: { "deepseek-chat": 512000 },
        dailyTrend14d: buildTrend([
          [10400, 6200], [11600, 6800], [9200, 5400], [10800, 6400],
          [12600, 7400], [11200, 6600], [13400, 8000], [11000, 6500],
          [12800, 7600], [9600, 5700], [12000, 7100], [12600, 7400],
          [13800, 8200], [11600, 7000]
        ]),
        rewardRecords: [
          { id: "rw_cl_03", time: "2026-12-11 17:45", amount: 50000, reason: "文件读写综合测试提前提交奖励", operator: "周明哲" }
        ],
        recentCalls: [
          { id: "call_cl_901", time: "2026-12-17 16:04:19", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 2700, completionTokens: 1600, totalTokens: 4300, latencyMs: 810, status: 200 },
          { id: "call_cl_902", time: "2026-12-17 11:22:08", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 2900, completionTokens: 1700, totalTokens: 4600, latencyMs: 860, status: 200 },
          { id: "call_cl_903", time: "2026-12-16 19:50:44", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 2500, completionTokens: 1500, totalTokens: 4000, latencyMs: 790, status: 200 }
        ]
      },
      {
        id: "stu_cl_10",
        classId: "cls_cl2504",
        studentNo: "202504010",
        name: "董一凡",
        email: "yifan.dong@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-14 14:08",
        baseQuota: 700000,
        rewardQuotaTotal: 0,
        totalQuota: 700000,
        usedTokens: 185000,
        todayUsedTokens: 7400,
        promptTokensTotal: 117000,
        completionTokensTotal: 68000,
        callCount: 42,
        lastCallAt: "2026-12-17 12:18",
        apiKeyPlain: "sk-demo-cl2504-8899aabbccddeeff0011",
        apiKeyMasked: "sk-demo-****...0011",
        modelUsage: { "deepseek-chat": 185000 },
        dailyTrend14d: buildTrend([
          [3800, 2200], [4200, 2500], [3400, 2000], [4000, 2300],
          [4800, 2800], [4400, 2600], [5200, 3000], [4200, 2400],
          [5000, 2900], [3600, 2100], [4600, 2700], [4800, 2800],
          [5400, 3200], [4600, 2800]
        ]),
        rewardRecords: [],
        recentCalls: [
          { id: "call_cl_1001", time: "2026-12-17 12:18:35", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 1800, completionTokens: 1000, totalTokens: 2800, latencyMs: 710, status: 200 },
          { id: "call_cl_1002", time: "2026-12-16 15:40:22", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 2000, completionTokens: 1200, totalTokens: 3200, latencyMs: 750, status: 200 },
          { id: "call_cl_1003", time: "2026-12-14 20:05:19", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 1700, completionTokens: 1000, totalTokens: 2700, latencyMs: 690, status: 200 }
        ]
      }
    ],

    cls_tr2601: [
      {
        id: "stu_tr_01",
        classId: "cls_tr2601",
        studentNo: "202401001",
        name: "周子昂",
        email: "ziang.zhou@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-03 10:15",
        baseQuota: 500000,
        rewardQuotaTotal: 150000,
        totalQuota: 650000,
        usedTokens: 284000,
        todayUsedTokens: 15200,
        promptTokensTotal: 178000,
        completionTokensTotal: 106000,
        callCount: 46,
        lastCallAt: "2026-12-17 15:05",
        apiKeyPlain: "sk-demo-tr2601-a1b2c3d4e5f60718293a",
        apiKeyMasked: "sk-demo-****...293a",
        modelUsage: { "deepseek-chat": 134000, "deepseek-reasoner": 150000 },
        dailyTrend14d: buildTrend([
          [6000, 3600], [7200, 4200], [5400, 3200], [6400, 3800],
          [8200, 4800], [7000, 4100], [9000, 5400], [7400, 4400],
          [8600, 5100], [6200, 3700], [8000, 4700], [8800, 5200],
          [9400, 5600], [9500, 5700]
        ]),
        rewardRecords: [
          { id: "rw_tr_01", time: "2026-11-19 21:00", amount: 150000, reason: "动态规划与图论专题竞赛优胜奖励", operator: "周明哲" }
        ],
        recentCalls: [
          { id: "call_tr_101", time: "2026-12-17 15:05:14", model: "deepseek-reasoner", clientApp: "Cursor IDE", promptTokens: 3400, completionTokens: 2200, totalTokens: 5600, latencyMs: 1760, status: 200 },
          { id: "call_tr_102", time: "2026-12-17 11:30:40", model: "deepseek-chat", clientApp: "Python SDK", promptTokens: 2800, completionTokens: 1600, totalTokens: 4400, latencyMs: 980, status: 200 },
          { id: "call_tr_103", time: "2026-12-16 20:14:22", model: "deepseek-reasoner", clientApp: "Claude Code", promptTokens: 3900, completionTokens: 2500, totalTokens: 6400, latencyMs: 1940, status: 200 },
          { id: "call_tr_104", time: "2026-12-15 18:48:09", model: "deepseek-reasoner", clientApp: "Cursor IDE", promptTokens: 3100, completionTokens: 1900, totalTokens: 5000, latencyMs: 1650, status: 200 }
        ]
      },
      {
        id: "stu_tr_02",
        classId: "cls_tr2601",
        studentNo: "202401015",
        name: "沈知行",
        email: "zhixing.shen@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-03 11:40",
        baseQuota: 500000,
        rewardQuotaTotal: 100000,
        totalQuota: 600000,
        usedTokens: 365000,
        todayUsedTokens: 18400,
        promptTokensTotal: 229000,
        completionTokensTotal: 136000,
        callCount: 62,
        lastCallAt: "2026-12-17 16:12",
        apiKeyPlain: "sk-demo-tr2601-b2c3d4e5f60718293a4b",
        apiKeyMasked: "sk-demo-****...3a4b",
        modelUsage: { "deepseek-chat": 185000, "deepseek-reasoner": 180000 },
        dailyTrend14d: buildTrend([
          [8200, 4800], [9400, 5600], [7000, 4200], [8600, 5000],
          [10400, 6200], [9000, 5400], [11200, 6600], [9600, 5700],
          [10800, 6400], [7800, 4600], [10000, 6000], [10600, 6300],
          [11600, 6900], [11400, 7000]
        ]),
        rewardRecords: [
          { id: "rw_tr_02", time: "2026-11-19 21:00", amount: 100000, reason: "启发式搜索实验报告优秀奖励", operator: "周明哲" }
        ],
        recentCalls: [
          { id: "call_tr_201", time: "2026-12-17 16:12:30", model: "deepseek-reasoner", clientApp: "Claude Code", promptTokens: 4200, completionTokens: 2800, totalTokens: 7000, latencyMs: 1890, status: 200 },
          { id: "call_tr_202", time: "2026-12-17 13:25:11", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 3100, completionTokens: 1800, totalTokens: 4900, latencyMs: 1010, status: 200 },
          { id: "call_tr_203", time: "2026-12-16 19:40:05", model: "deepseek-reasoner", clientApp: "Python SDK", promptTokens: 3600, completionTokens: 2300, totalTokens: 5900, latencyMs: 1740, status: 200 }
        ]
      },
      {
        id: "stu_tr_03",
        classId: "cls_tr2601",
        studentNo: "202401016",
        name: "唐雨泽",
        email: "yuze.tang@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-04 09:20",
        baseQuota: 500000,
        rewardQuotaTotal: 0,
        totalQuota: 500000,
        usedTokens: 438000,
        todayUsedTokens: 21000,
        promptTokensTotal: 274000,
        completionTokensTotal: 164000,
        callCount: 74,
        lastCallAt: "2026-12-17 16:38",
        apiKeyPlain: "sk-demo-tr2601-c3d4e5f60718293a4b5c",
        apiKeyMasked: "sk-demo-****...4b5c",
        modelUsage: { "deepseek-chat": 218000, "deepseek-reasoner": 220000 },
        dailyTrend14d: buildTrend([
          [9800, 5800], [11000, 6500], [8400, 5000], [10200, 6000],
          [12200, 7200], [10800, 6400], [13000, 7800], [11200, 6600],
          [12600, 7500], [9200, 5500], [11800, 7000], [12400, 7400],
          [13400, 8000], [13100, 7900]
        ]),
        rewardRecords: [],
        recentCalls: [
          { id: "call_tr_301", time: "2026-12-17 16:38:04", model: "deepseek-reasoner", clientApp: "Cursor IDE", promptTokens: 4500, completionTokens: 2900, totalTokens: 7400, latencyMs: 1920, status: 200 },
          { id: "call_tr_302", time: "2026-12-17 14:15:52", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 3200, completionTokens: 1900, totalTokens: 5100, latencyMs: 1050, status: 200 },
          { id: "call_tr_303", time: "2026-12-16 21:02:18", model: "deepseek-reasoner", clientApp: "Claude Code", promptTokens: 4100, completionTokens: 2600, totalTokens: 6700, latencyMs: 1850, status: 200 }
        ]
      },
      {
        id: "stu_tr_04",
        classId: "cls_tr2601",
        studentNo: "202401017",
        name: "陆星宇",
        email: "xingyu.lu@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-04 14:10",
        baseQuota: 500000,
        rewardQuotaTotal: 0,
        totalQuota: 500000,
        usedTokens: 192000,
        todayUsedTokens: 8600,
        promptTokensTotal: 121000,
        completionTokensTotal: 71000,
        callCount: 33,
        lastCallAt: "2026-12-17 14:05",
        apiKeyPlain: "sk-demo-tr2601-d4e5f60718293a4b5c6d",
        apiKeyMasked: "sk-demo-****...5c6d",
        modelUsage: { "deepseek-chat": 122000, "deepseek-reasoner": 70000 },
        dailyTrend14d: buildTrend([
          [4200, 2500], [4800, 2800], [3600, 2100], [4400, 2600],
          [5400, 3200], [4600, 2700], [5800, 3400], [4800, 2800],
          [5600, 3300], [4000, 2400], [5000, 3000], [5200, 3100],
          [5800, 3500], [5400, 3200]
        ]),
        rewardRecords: [],
        recentCalls: [
          { id: "call_tr_401", time: "2026-12-17 14:05:19", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 2400, completionTokens: 1400, totalTokens: 3800, latencyMs: 880, status: 200 },
          { id: "call_tr_402", time: "2026-12-16 16:40:33", model: "deepseek-reasoner", clientApp: "Cursor IDE", promptTokens: 2900, completionTokens: 1900, totalTokens: 4800, latencyMs: 1620, status: 200 },
          { id: "call_tr_403", time: "2026-12-15 19:22:47", model: "deepseek-chat", clientApp: "Python SDK", promptTokens: 2100, completionTokens: 1200, totalTokens: 3300, latencyMs: 820, status: 200 }
        ]
      },
      {
        id: "stu_tr_05",
        classId: "cls_tr2601",
        studentNo: "202401018",
        name: "谢安琪",
        email: "anqi.xie@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-05 15:30",
        baseQuota: 500000,
        rewardQuotaTotal: 0,
        totalQuota: 500000,
        usedTokens: 0,
        todayUsedTokens: 0,
        promptTokensTotal: 0,
        completionTokensTotal: 0,
        callCount: 0,
        lastCallAt: null,
        apiKeyPlain: "sk-demo-tr2601-e5f60718293a4b5c6d7e",
        apiKeyMasked: "sk-demo-****...6d7e",
        modelUsage: { "deepseek-chat": 0, "deepseek-reasoner": 0 },
        dailyTrend14d: buildZeroTrend(),
        rewardRecords: [],
        recentCalls: []
      },
      {
        id: "stu_tr_06",
        classId: "cls_tr2601",
        studentNo: "202401019",
        name: "罗志远",
        email: "zhiyuan.luo@hust.edu.cn",
        status: "pending_claim",
        claimedAt: null,
        baseQuota: 500000,
        rewardQuotaTotal: 0,
        totalQuota: 500000,
        usedTokens: 0,
        todayUsedTokens: 0,
        promptTokensTotal: 0,
        completionTokensTotal: 0,
        callCount: 0,
        lastCallAt: null,
        apiKeyPlain: null,
        apiKeyMasked: null,
        modelUsage: { "deepseek-chat": 0, "deepseek-reasoner": 0 },
        dailyTrend14d: buildZeroTrend(),
        rewardRecords: [],
        recentCalls: []
      },
      {
        id: "stu_tr_07",
        classId: "cls_tr2601",
        studentNo: "202401020",
        name: "苏晚晴",
        email: "wanqing.su@hust.edu.cn",
        status: "active",
        claimedAt: "2026-09-05 16:45",
        baseQuota: 500000,
        rewardQuotaTotal: 0,
        totalQuota: 500000,
        usedTokens: 241000,
        todayUsedTokens: 11200,
        promptTokensTotal: 152000,
        completionTokensTotal: 89000,
        callCount: 41,
        lastCallAt: "2026-12-17 15:28",
        apiKeyPlain: "sk-demo-tr2601-f60718293a4b5c6d7e8f",
        apiKeyMasked: "sk-demo-****...7e8f",
        modelUsage: { "deepseek-chat": 151000, "deepseek-reasoner": 90000 },
        dailyTrend14d: buildTrend([
          [5200, 3100], [6000, 3500], [4600, 2700], [5600, 3300],
          [6800, 4000], [6000, 3500], [7400, 4400], [6200, 3600],
          [7200, 4200], [5400, 3100], [6600, 3900], [7000, 4100],
          [7600, 4500], [7000, 4200]
        ]),
        rewardRecords: [],
        recentCalls: [
          { id: "call_tr_701", time: "2026-12-17 15:28:12", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 2800, completionTokens: 1600, totalTokens: 4400, latencyMs: 920, status: 200 },
          { id: "call_tr_702", time: "2026-12-16 20:11:45", model: "deepseek-reasoner", clientApp: "Cursor IDE", promptTokens: 3200, completionTokens: 2000, totalTokens: 5200, latencyMs: 1710, status: 200 },
          { id: "call_tr_703", time: "2026-12-15 17:39:08", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 2300, completionTokens: 1300, totalTokens: 3600, latencyMs: 840, status: 200 }
        ]
      }
    ],

    cls_ds26sp: [
      {
        id: "stu_ds_01",
        classId: "cls_ds26sp",
        studentNo: "202401001",
        name: "周子昂",
        email: "ziang.zhou@hust.edu.cn",
        status: "archived",
        claimedAt: "2026-03-03 10:20",
        baseQuota: 4000000,
        rewardQuotaTotal: 300000,
        originalTotalQuota: 4300000,
        reclaimedQuota: 650000,
        totalQuota: 3650000,
        usedTokens: 3650000,
        todayUsedTokens: 0,
        promptTokensTotal: 2290000,
        completionTokensTotal: 1360000,
        callCount: 284,
        lastCallAt: "2026-07-04 21:18",
        apiKeyPlain: "sk-demo-ds26sp-archived-1001",
        apiKeyMasked: "sk-demo-****...1001",
        modelUsage: { "deepseek-chat": 2150000, "deepseek-reasoner": 1500000 },
        dailyTrend14d: buildZeroTrend(),
        rewardRecords: [
          { id: "rw_ds_01", time: "2026-06-20 19:30", amount: 300000, reason: "红黑树与 B+ 树索引课设答辩优秀奖励", operator: "周明哲" }
        ],
        recentCalls: [
          { id: "call_ds_101", time: "2026-07-04 21:18:10", model: "deepseek-reasoner", clientApp: "Cursor IDE", promptTokens: 5400, completionTokens: 3200, totalTokens: 8600, latencyMs: 1820, status: 200 },
          { id: "call_ds_102", time: "2026-07-03 19:45:02", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 4800, completionTokens: 2600, totalTokens: 7400, latencyMs: 1090, status: 200 },
          { id: "call_ds_103", time: "2026-07-02 15:12:40", model: "deepseek-chat", clientApp: "Python SDK", promptTokens: 4200, completionTokens: 2400, totalTokens: 6600, latencyMs: 960, status: 200 }
        ]
      },
      {
        id: "stu_ds_02",
        classId: "cls_ds26sp",
        studentNo: "202402001",
        name: "顾明轩",
        email: "mingxuan.gu@hust.edu.cn",
        status: "archived",
        claimedAt: "2026-03-03 11:05",
        baseQuota: 4000000,
        rewardQuotaTotal: 200000,
        originalTotalQuota: 4200000,
        reclaimedQuota: 780000,
        totalQuota: 3420000,
        usedTokens: 3420000,
        todayUsedTokens: 0,
        promptTokensTotal: 2150000,
        completionTokensTotal: 1270000,
        callCount: 256,
        lastCallAt: "2026-07-05 14:30",
        apiKeyPlain: "sk-demo-ds26sp-archived-2001",
        apiKeyMasked: "sk-demo-****...2001",
        modelUsage: { "deepseek-chat": 2220000, "deepseek-reasoner": 1200000 },
        dailyTrend14d: buildZeroTrend(),
        rewardRecords: [
          { id: "rw_ds_02", time: "2026-06-28 17:15", amount: 200000, reason: "图算法最短路径性能调优满分奖励", operator: "周明哲" }
        ],
        recentCalls: [
          { id: "call_ds_201", time: "2026-07-05 14:30:22", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 4600, completionTokens: 2700, totalTokens: 7300, latencyMs: 1120, status: 200 },
          { id: "call_ds_202", time: "2026-07-04 20:10:15", model: "deepseek-reasoner", clientApp: "Python SDK", promptTokens: 5100, completionTokens: 3100, totalTokens: 8200, latencyMs: 1940, status: 200 }
        ]
      },
      {
        id: "stu_ds_03",
        classId: "cls_ds26sp",
        studentNo: "202402002",
        name: "林嘉怡",
        email: "jiayi.lin@hust.edu.cn",
        status: "archived",
        claimedAt: "2026-03-03 14:40",
        baseQuota: 4000000,
        rewardQuotaTotal: 0,
        originalTotalQuota: 4000000,
        reclaimedQuota: 820000,
        totalQuota: 3180000,
        usedTokens: 3180000,
        todayUsedTokens: 0,
        promptTokensTotal: 1990000,
        completionTokensTotal: 1190000,
        callCount: 238,
        lastCallAt: "2026-07-04 18:50",
        apiKeyPlain: "sk-demo-ds26sp-archived-2002",
        apiKeyMasked: "sk-demo-****...2002",
        modelUsage: { "deepseek-chat": 2080000, "deepseek-reasoner": 1100000 },
        dailyTrend14d: buildZeroTrend(),
        rewardRecords: [],
        recentCalls: [
          { id: "call_ds_301", time: "2026-07-04 18:50:11", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 3900, completionTokens: 2300, totalTokens: 6200, latencyMs: 980, status: 200 }
        ]
      },
      {
        id: "stu_ds_04",
        classId: "cls_ds26sp",
        studentNo: "202402003",
        name: "陈致远",
        email: "zhiyuan.chen@hust.edu.cn",
        status: "archived",
        claimedAt: "2026-03-04 09:15",
        baseQuota: 4000000,
        rewardQuotaTotal: 500000,
        originalTotalQuota: 4500000,
        reclaimedQuota: 610000,
        totalQuota: 3890000,
        usedTokens: 3890000,
        todayUsedTokens: 0,
        promptTokensTotal: 2440000,
        completionTokensTotal: 1450000,
        callCount: 304,
        lastCallAt: "2026-07-05 16:05",
        apiKeyPlain: "sk-demo-ds26sp-archived-2003",
        apiKeyMasked: "sk-demo-****...2003",
        modelUsage: { "deepseek-chat": 2390000, "deepseek-reasoner": 1500000 },
        dailyTrend14d: buildZeroTrend(),
        rewardRecords: [
          { id: "rw_ds_03", time: "2026-06-20 19:30", amount: 300000, reason: "红黑树与 B+ 树索引课设答辩优秀奖励", operator: "周明哲" },
          { id: "rw_ds_04", time: "2026-07-02 16:00", amount: 200000, reason: "开源存储引擎源码剖析加分奖励", operator: "周明哲" }
        ],
        recentCalls: [
          { id: "call_ds_401", time: "2026-07-05 16:05:33", model: "deepseek-reasoner", clientApp: "Claude Code", promptTokens: 6100, completionTokens: 3700, totalTokens: 9800, latencyMs: 2040, status: 200 }
        ]
      },
      {
        id: "stu_ds_05",
        classId: "cls_ds26sp",
        studentNo: "202402004",
        name: "苏可馨",
        email: "kexin.su@hust.edu.cn",
        status: "archived",
        claimedAt: "2026-03-04 13:20",
        baseQuota: 4000000,
        rewardQuotaTotal: 0,
        originalTotalQuota: 4000000,
        reclaimedQuota: 1260000,
        totalQuota: 2740000,
        usedTokens: 2740000,
        todayUsedTokens: 0,
        promptTokensTotal: 1720000,
        completionTokensTotal: 1020000,
        callCount: 202,
        lastCallAt: "2026-07-03 22:10",
        apiKeyPlain: "sk-demo-ds26sp-archived-2004",
        apiKeyMasked: "sk-demo-****...2004",
        modelUsage: { "deepseek-chat": 1940000, "deepseek-reasoner": 800000 },
        dailyTrend14d: buildZeroTrend(),
        rewardRecords: [],
        recentCalls: [
          { id: "call_ds_501", time: "2026-07-03 22:10:48", model: "deepseek-chat", clientApp: "Cursor IDE", promptTokens: 4200, completionTokens: 2500, totalTokens: 6700, latencyMs: 1050, status: 200 }
        ]
      },
      {
        id: "stu_ds_06",
        classId: "cls_ds26sp",
        studentNo: "202402005",
        name: "方泽宇",
        email: "zeyu.fang@hust.edu.cn",
        status: "archived",
        claimedAt: "2026-03-05 16:10",
        baseQuota: 4000000,
        rewardQuotaTotal: 0,
        originalTotalQuota: 4000000,
        reclaimedQuota: 2380000,
        totalQuota: 1620000,
        usedTokens: 1620000,
        todayUsedTokens: 0,
        promptTokensTotal: 1020000,
        completionTokensTotal: 600000,
        callCount: 124,
        lastCallAt: "2026-07-02 19:25",
        apiKeyPlain: "sk-demo-ds26sp-archived-2005",
        apiKeyMasked: "sk-demo-****...2005",
        modelUsage: { "deepseek-chat": 1220000, "deepseek-reasoner": 400000 },
        dailyTrend14d: buildZeroTrend(),
        rewardRecords: [],
        recentCalls: [
          { id: "call_ds_601", time: "2026-07-02 19:25:19", model: "deepseek-chat", clientApp: "VS Code", promptTokens: 3200, completionTokens: 1900, totalTokens: 5100, latencyMs: 890, status: 200 }
        ]
      }
    ]
  };

  var TEACHER_TOKEN_PLATFORM_DATA = {
    platformConfig: {
      productName: "课程算力管理平台",
      teacherAppName: "教师端 · 课程 Token 管理后台",
      studentAppName: "学生端 · 额度认领与用量中心",
      brandWatermark: "Powered by 浣溪 Labs",
      defaultTrialQuota: 5000000,
      apiBaseUrl: "http://14.103.80.52/v1",
      quotaRefHint: "经验参考：基础编程实验课约 70 万 Token/人/学期，软件工程或综合课设约 1,000 万 Token/人/学期。",
      supportedModels: [
        { id: "deepseek-chat", label: "DeepSeek-V3（日常编码 / 实验主力）", badge: "主力对话" },
        { id: "deepseek-reasoner", label: "DeepSeek-R1（复杂算法 / 深度推理）", badge: "深度推理" }
      ]
    },

    teachers: [
      {
        id: "t_zhou",
        name: "周明哲",
        title: "副教授",
        school: "华中科技大学 · 计算机科学与技术学院",
        email: "mz.zhou@hust.edu.cn",
        password: "demo",
        walletGrantedTotal: 366500000,
        createdAt: "2026-03-01"
      },
      {
        id: "t_new",
        name: "林凯文",
        title: "讲师",
        school: "武汉大学 · 计算机学院",
        email: "kw.lin@whu.edu.cn",
        password: "demo",
        walletGrantedTotal: 5000000,
        createdAt: "2026-12-17"
      }
    ],

    studentUsers: [
      {
        id: "suser_202401001",
        studentNo: "202401001",
        name: "周子昂",
        email: "ziang.zhou@hust.edu.cn",
        school: "华中科技大学 · 计算机科学与技术学院",
        password: "demo",
        createdAt: "2026-03-03"
      },
      {
        id: "suser_202401009",
        studentNo: "202401009",
        name: "陈俊杰",
        email: "junjie.chen@hust.edu.cn",
        school: "华中科技大学 · 计算机科学与技术学院",
        password: "demo",
        createdAt: "2026-12-17"
      },
      {
        id: "suser_202401003",
        studentNo: "202401003",
        name: "郑浩宇",
        email: "haoyu.zheng@hust.edu.cn",
        school: "华中科技大学 · 计算机科学与技术学院",
        password: "demo",
        createdAt: "2026-09-11"
      },
      {
        id: "suser_202401006",
        studentNo: "202401006",
        name: "孙嘉豪",
        email: "jiahao.sun@hust.edu.cn",
        school: "华中科技大学 · 计算机科学与技术学院",
        password: "demo",
        createdAt: "2026-09-14"
      },
      {
        id: "suser_202401002",
        studentNo: "202401002",
        name: "林若溪",
        email: "ruoxi.lin@hust.edu.cn",
        school: "华中科技大学 · 计算机科学与技术学院",
        password: "demo",
        createdAt: "2026-09-11"
      },
      {
        id: "suser_202401011",
        studentNo: "202401011",
        name: "赵一鸣",
        email: "yiming.zhao@hust.edu.cn",
        school: "华中科技大学 · 计算机科学与技术学院",
        password: "demo",
        createdAt: "2026-09-11"
      },
      {
        id: "suser_202504001",
        studentNo: "202504001",
        name: "马文博",
        email: "wenbo.ma@hust.edu.cn",
        school: "华中科技大学 · 电子信息与通信学院",
        password: "demo",
        createdAt: "2026-09-13"
      },
      {
        id: "suser_202504006",
        studentNo: "202504006",
        name: "梁雨欣",
        email: "yuxin.liang@hust.edu.cn",
        school: "华中科技大学 · 电子信息与通信学院",
        password: "demo",
        createdAt: "2026-12-16"
      }
    ],

    classes: [
      {
        id: "cls_se2401",
        teacherId: "t_zhou",
        className: "软工 2401 班",
        courseName: "软件工程",
        termTag: "2026 秋季",
        claimCode: "SE2401",
        lifecycle: "active",
        suggestedPerStudent: 10500000,
        dailyLimitPerStudent: 500000,
        lowBalanceWarnPct: 15,
        allowedModels: ["deepseek-chat", "deepseek-reasoner"],
        expectedHeadcount: 30,
        createdAt: "2026-09-10",
        archivedAt: null,
        originalAllocatedBeforeArchive: null,
        reclaimedOnArchive: null
      },
      {
        id: "cls_cl2504",
        teacherId: "t_zhou",
        className: "电类 2504 班",
        courseName: "C 语言程序设计",
        termTag: "2026 秋季",
        claimCode: "CL2504",
        lifecycle: "active",
        suggestedPerStudent: 700000,
        dailyLimitPerStudent: 100000,
        lowBalanceWarnPct: 15,
        allowedModels: ["deepseek-chat"],
        expectedHeadcount: 40,
        createdAt: "2026-09-12",
        archivedAt: null,
        originalAllocatedBeforeArchive: null,
        reclaimedOnArchive: null
      },
      {
        id: "cls_tr2601",
        teacherId: "t_zhou",
        className: "算法创新试点小组",
        courseName: "算法设计与分析实验",
        termTag: "2026 秋季",
        claimCode: "TR2601",
        lifecycle: "active",
        suggestedPerStudent: 500000,
        dailyLimitPerStudent: 150000,
        lowBalanceWarnPct: 20,
        allowedModels: ["deepseek-chat", "deepseek-reasoner"],
        expectedHeadcount: 10,
        createdAt: "2026-09-02",
        archivedAt: null,
        originalAllocatedBeforeArchive: null,
        reclaimedOnArchive: null
      },
      {
        id: "cls_ds26sp",
        teacherId: "t_zhou",
        className: "计科 2402 班",
        courseName: "数据结构课程设计",
        termTag: "2026 春季",
        claimCode: "DJ2602",
        lifecycle: "archived",
        suggestedPerStudent: 4000000,
        dailyLimitPerStudent: 300000,
        lowBalanceWarnPct: 15,
        allowedModels: ["deepseek-chat", "deepseek-reasoner"],
        expectedHeadcount: 6,
        createdAt: "2026-03-02",
        archivedAt: "2026-07-05 18:00",
        originalAllocatedBeforeArchive: 25000000,
        reclaimedOnArchive: 6500000
      }
    ],

    rosterByClass: rosterByClass,

    classDailyTrend14d: {
      cls_se2401: aggregateClassTrend(rosterByClass.cls_se2401, 10200),
      cls_cl2504: aggregateClassTrend(rosterByClass.cls_cl2504, 3800),
      cls_tr2601: aggregateClassTrend(rosterByClass.cls_tr2601, 5100),
      cls_ds26sp: aggregateClassTrend(rosterByClass.cls_ds26sp, 5000)
    },

    quotaApplications: [
      {
        id: "APP-20260301-01",
        teacherId: "t_zhou",
        requestedTokens: 5000000,
        reason: "新教师注册自动获赠 500 万 Token 默认试用算力额度",
        status: "approved",
        createdAt: "2026-03-01 09:00",
        approvedAt: "2026-03-01 09:00"
      },
      {
        id: "APP-20260302-02",
        teacherId: "t_zhou",
        requestedTokens: 25000000,
        reason: "2026 春季学期算法与数据结构实验课程算力总池扩容",
        status: "approved",
        createdAt: "2026-03-02 10:10",
        approvedAt: "2026-03-02 11:30"
      },
      {
        id: "APP-20260908-03",
        teacherId: "t_zhou",
        requestedTokens: 336500000,
        reason: "2026 秋季学期多门课程实验教学与课程问答算力总池扩容",
        status: "approved",
        createdAt: "2026-09-08 14:00",
        approvedAt: "2026-09-08 16:20"
      },
      {
        id: "APP-20261217-04",
        teacherId: "t_zhou",
        requestedTokens: 300000000,
        reason: "2027 春季学期软件工程课设与程序设计基础实验课程算力总池提前扩容储备",
        status: "pending",
        createdAt: "2026-12-17 10:15",
        approvedAt: null
      },
      {
        id: "APP-20261217-05",
        teacherId: "t_new",
        requestedTokens: 5000000,
        reason: "新教师注册免审批自动获赠 500 万 Token 默认试用算力额度",
        status: "approved",
        createdAt: "2026-12-17 09:30",
        approvedAt: "2026-12-17 09:30"
      }
    ],

    ledgerLogs: [
      {
        id: "led_00a",
        time: "2026-03-01 09:00",
        teacherId: "t_zhou",
        type: "trial_grant",
        classId: null,
        className: "算力总池",
        targetSummary: "新教师默认试用额度入账",
        deltaTokens: 5000000,
        operator: "系统自动",
        note: "教师注册成功自动入账 5,000,000 Token 默认试用额度"
      },
      {
        id: "led_00b",
        time: "2026-03-02 11:30",
        teacherId: "t_zhou",
        type: "wallet_approved",
        classId: null,
        className: "算力总池",
        targetSummary: "春季算力总池扩容审批入账",
        deltaTokens: 25000000,
        operator: "平台审核",
        note: "APP-20260302-02 审批通过，总池入账 +25,000,000 Token"
      },
      {
        id: "led_00c",
        time: "2026-03-02 14:20",
        teacherId: "t_zhou",
        type: "batch_alloc",
        classId: "cls_ds26sp",
        className: "计科 2402 班",
        targetSummary: "导入并拨付 6 名学生基础额度",
        deltaTokens: -24000000,
        operator: "周明哲",
        note: "数据结构课程设计按 4,000,000/人从总池实发划拨"
      },
      {
        id: "led_00d",
        time: "2026-06-20 19:30",
        teacherId: "t_zhou",
        type: "lab_reward",
        classId: "cls_ds26sp",
        className: "计科 2402 班",
        targetSummary: "周子昂、陈致远（2 人）",
        deltaTokens: -600000,
        operator: "周明哲",
        note: "红黑树与 B+ 树索引课设答辩优秀奖励，每人 +300,000"
      },
      {
        id: "led_00e",
        time: "2026-06-28 17:15",
        teacherId: "t_zhou",
        type: "lab_reward",
        classId: "cls_ds26sp",
        className: "计科 2402 班",
        targetSummary: "顾明轩（202402001）",
        deltaTokens: -200000,
        operator: "周明哲",
        note: "图算法最短路径性能调优满分奖励 +200,000"
      },
      {
        id: "led_00f",
        time: "2026-07-02 16:00",
        teacherId: "t_zhou",
        type: "lab_reward",
        classId: "cls_ds26sp",
        className: "计科 2402 班",
        targetSummary: "陈致远（202402003）",
        deltaTokens: -200000,
        operator: "周明哲",
        note: "开源存储引擎源码剖析加分奖励 +200,000"
      },
      {
        id: "led_00g",
        time: "2026-07-05 18:00",
        teacherId: "t_zhou",
        type: "class_settle_reclaim",
        classId: "cls_ds26sp",
        className: "计科 2402 班",
        targetSummary: "结课归档余量回收（6 人 · 停用 Key）",
        deltaTokens: 6500000,
        operator: "周明哲",
        note: "数据结构课程设计结课：原拨 25,000,000，实际消耗 18,500,000，未消耗余量 6,500,000 全额回收到总池"
      },
      {
        id: "led_02",
        time: "2026-09-02 10:30",
        teacherId: "t_zhou",
        type: "batch_alloc",
        classId: "cls_tr2601",
        className: "算法创新试点小组",
        targetSummary: "划拨 7 名试点学生基础额度",
        deltaTokens: -3500000,
        operator: "周明哲",
        note: "从算力总池按人均 500,000 实发划拨基础配额，班级认领码 TR2601"
      },
      {
        id: "led_03",
        time: "2026-09-08 16:20",
        teacherId: "t_zhou",
        type: "wallet_approved",
        classId: null,
        className: "算力总池",
        targetSummary: "秋季算力总池扩容审批入账",
        deltaTokens: 336500000,
        operator: "平台审核",
        note: "APP-20260908-03 审批通过，总池入账 +336,500,000 Token"
      },
      {
        id: "led_04",
        time: "2026-09-10 15:20",
        teacherId: "t_zhou",
        type: "batch_alloc",
        classId: "cls_se2401",
        className: "软工 2401 班",
        targetSummary: "导入并划拨 15 名学生基础额度",
        deltaTokens: -157500000,
        operator: "周明哲",
        note: "从算力总池按 10,500,000/人实发划拨基础额度，班级认领码 SE2401"
      },
      {
        id: "led_06",
        time: "2026-09-12 17:15",
        teacherId: "t_zhou",
        type: "batch_alloc",
        classId: "cls_cl2504",
        className: "电类 2504 班",
        targetSummary: "导入并划拨 10 名学生基础额度",
        deltaTokens: -7000000,
        operator: "周明哲",
        note: "从算力总池按 700,000/人实发划拨基础额度，班级认领码 CL2504"
      },
      {
        id: "led_06a",
        time: "2026-09-14 10:15",
        teacherId: "t_zhou",
        type: "quota_refund",
        classId: "cls_se2401",
        className: "软工 2401 班",
        targetSummary: "沈轩（202401099 · 退选撤回）",
        deltaTokens: 10500000,
        operator: "周明哲",
        note: "学生退选课程且处于待认领状态，撤回配额并全额退回算力总池"
      },
      {
        id: "led_06b",
        time: "2026-10-18 14:10",
        teacherId: "t_zhou",
        type: "single_adjust",
        classId: "cls_se2401",
        className: "软工 2401 班",
        targetSummary: "杨景天（202401014）",
        deltaTokens: -500000,
        operator: "周明哲",
        note: "承担课程项目公共脚手架联调，从算力总池增拨基础配额 +500,000"
      },
      {
        id: "led_07",
        time: "2026-11-19 21:00",
        teacherId: "t_zhou",
        type: "lab_reward",
        classId: "cls_tr2601",
        className: "算法创新试点小组",
        targetSummary: "周子昂、沈知行（2 人）",
        deltaTokens: -250000,
        operator: "周明哲",
        note: "动态规划竞赛与启发式搜索实验优秀奖励（+15 万 / +10 万）"
      },
      {
        id: "led_08",
        time: "2026-11-28 18:10",
        teacherId: "t_zhou",
        type: "lab_reward",
        classId: "cls_se2401",
        className: "软工 2401 班",
        targetSummary: "周子昂、林若溪、吴梦琪（3 人）",
        deltaTokens: -900000,
        operator: "周明哲",
        note: "实验 2：需求建模与接口契约按时完成奖励，每人 +300,000"
      },
      {
        id: "led_09",
        time: "2026-12-08 19:20",
        teacherId: "t_zhou",
        type: "lab_reward",
        classId: "cls_cl2504",
        className: "电类 2504 班",
        targetSummary: "马文博、胡明远（2 人）",
        deltaTokens: -200000,
        operator: "周明哲",
        note: "指针与链表综合实验满分激励，每人 +100,000"
      },
      {
        id: "led_10",
        time: "2026-12-11 17:45",
        teacherId: "t_zhou",
        type: "lab_reward",
        classId: "cls_cl2504",
        className: "电类 2504 班",
        targetSummary: "冯浩然（202504009）",
        deltaTokens: -50000,
        operator: "周明哲",
        note: "文件读写综合测试提前提交奖励 +50,000"
      },
      {
        id: "led_11",
        time: "2026-12-12 20:05",
        teacherId: "t_zhou",
        type: "lab_reward",
        classId: "cls_se2401",
        className: "软工 2401 班",
        targetSummary: "周子昂、许思源、刘奕辰（3 人）",
        deltaTokens: -600000,
        operator: "周明哲",
        note: "实验 3：微服务幂等测试覆盖率达标奖励，每人 +200,000"
      },
      {
        id: "led_12",
        time: "2026-12-15 21:31",
        teacherId: "t_zhou",
        type: "guardrail_pause",
        classId: "cls_cl2504",
        className: "电类 2504 班",
        targetSummary: "韩子轩（202504008）",
        deltaTokens: 0,
        operator: "防刷护栏",
        note: "单日调用触发 100,000 上限并出现连续异常重试，已自动暂停本课 Key"
      },
      {
        id: "led_13",
        time: "2026-12-16 22:15",
        teacherId: "t_zhou",
        type: "guardrail_pause",
        classId: "cls_se2401",
        className: "软工 2401 班",
        targetSummary: "赵一鸣（202401011）",
        deltaTokens: 0,
        operator: "防刷护栏",
        note: "脚本死循环单日触发 500,000 上限，已暂停本课 Key 待教师核实恢复"
      },
      {
        id: "led_14",
        time: "2026-12-17 09:30",
        teacherId: "t_new",
        type: "trial_grant",
        classId: null,
        className: "算力总池",
        targetSummary: "林凯文默认试用额度入账",
        deltaTokens: 5000000,
        operator: "系统自动",
        note: "新教师注册免审批自动入账 5,000,000 Token 默认试用额度"
      }
    ]
  };

  if (typeof window !== "undefined") {
    window.TEACHER_TOKEN_PLATFORM_DATA = TEACHER_TOKEN_PLATFORM_DATA;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = TEACHER_TOKEN_PLATFORM_DATA;
  }
})();
