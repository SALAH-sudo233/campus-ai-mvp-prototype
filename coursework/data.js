/**
 * 校园行 · 课内教学与学情过程参考平台 v4 数据源
 * 核心定位：客观数据采集、事后话题聚类总结、轻度参考建议（不预设考察点，不替老师打分盖章）
 * 纯浏览器全局变量脚本（兼容 file:// 直接双击打开，无 ES Module 依赖）
 */
(function () {
  "use strict";

  var availableModels = [
    "DeepSeek-V3",
    "DeepSeek-R1",
    "Qwen-2.5-Coder",
    "Claude-3.7-Sonnet"
  ];

  var behaviorMeta = {
    self_decompose: {
      key: "self_decompose",
      label: "掌握扎实 · 自主主导",
      shortLabel: "掌握扎实",
      tone: "green",
      desc: "自主提出实现思路与边界判断，仅用 AI 做核验与补充测试，过程与提交代码高度一致"
    },
    iterative_refine: {
      key: "iterative_refine",
      label: "基本掌握 · 迭代突破",
      shortLabel: "基本掌握",
      tone: "blue",
      desc: "初期在边界或机制上有真实卡点，但能结合报错日志逐轮消化并独立收敛修复"
    },
    high_repeat_long: {
      key: "high_repeat_long",
      label: "关键点薄弱 · 强依赖 AI",
      shortLabel: "薄弱 / 强依赖",
      tone: "amber",
      desc: "围绕核心概念反复追问且多次尝试回避正确机制，关键修复多由 AI 推动，建议重点辅导"
    },
    minimal_or_zero_trace: {
      key: "minimal_or_zero_trace",
      label: "过程缺失 · 待口头核验",
      shortLabel: "过程存疑",
      tone: "red",
      desc: "无过程对话直接提交成熟代码，或整段贴题索要实现，无法从过程印证真实掌握度，建议口头核验"
    }
  };

  var platformMeta = {
    platformName: "创作平台 · 课内教学",
    pilotTag: "高校课堂试点",
    brandPoweredBy: "Powered by 浣溪 Labs",
    rewardTokenRule: "完成并提交课内实验后，自动触发校外端 +10,000 Token 学习激励",
    schoolName: "华中科技大学",
    collegeName: "计算机与软件学院",
    term: "2026 秋季学期",
    extraPlatformName: "校园行校外端平台",
    extraPlatformUrl: "#extra-token-portal",
    boundaryNotice: "个人 Token 额度来自校外端平台；学生使用定制版 DSH 输入班级码加入对应教学班、参与助教答疑并完成实验提交。",
    currentTeacher: {
      id: "t1",
      name: "周明哲 副教授",
      dept: "基础教学与软件工程系",
      title: "主讲教师",
      email: "mingzhe_zhou@hust.edu.cn"
    },
    currentStudent: {
      id: "stu_lin",
      studentNo: "2025001018",
      name: "林知夏",
      className: "计科 2501 班",
      email: "2025001018@mail.hust.edu.cn",
      ssoBound: true,
      extraTokenBalance: 186400
    }
  };

  var courses = [
    {
      id: "c_cpp",
      code: "CS102",
      courseCode: "CS102A",
      name: "《计算机及程序设计基础（C++）》",
      term: "2026 秋季",
      gradeLevel: "大一",
      tags: ["2026 秋季", "大一"],
      classLabel: "计科 2501–2503 班",
      termLabel: "2026 秋季 · 大一基础课",
      gradeLabel: "大一 · 98 人已加入",
      status: "active",
      studentCount: 100,
      joinedCount: 98,
      linkedStudentCount: 98,
      teacherName: "周明哲 副教授",
      studentDshJoined: true,
      inviteText: "请同学们打开定制版 DSH，输入课程码 CS102A 加入本课程，即可自动同步本课全部作业。",
      classes: [
        { id: "cls_cpp_1", name: "计科 2501–2502 班", code: "CS102A", joinedCount: 64, scheduleHint: "周二上机", matchClasses: ["计科 2501 班", "计科 2502 班", "计科 2501–2502 班"] },
        { id: "cls_cpp_2", name: "计科 2503 班", code: "CS102B", joinedCount: 34, scheduleHint: "周四上机", matchClasses: ["计科 2503 班"] }
      ],
      qaFaq: [
        { id: "faq_cpp_1", title: "课设第三方库口径", rule: "期末课设允许用 JSON/文件流读取地图配置，但核心图邻接表结构与最短路算法必须手写指针实现。", updatedAt: "2026-12-08", source: "课程答疑沉淀" },
        { id: "faq_cpp_2", title: "ASan 检测与 Windows 环境", rule: "提交前统一附 -fsanitize=address 零泄漏结果；Windows MinGW 可改用 WSL2 Ubuntu 运行 ASan 截图替代。", updatedAt: "2026-12-08", source: "课程答疑沉淀" }
      ],
      qaHotClusters: [
        {
          id: "qhc_cpp_1",
          question: "Mac Apple Silicon (Clang) 编译结果能否替代 Linux g++ 实验截图？",
          askCount: 18,
          coveredByFaqId: "",
          statusNote: "尚未配置专属 FAQ 口径",
          suggestedTitle: "跨平台编译环境口径（Mac / Linux）",
          suggestedRule: "允许使用 macOS Clang 或 WSL2 g++ 完成实验，只需同样开启 -fsanitize=address 并在报告附上零内存泄漏运行输出即可。"
        },
        {
          id: "qhc_cpp_2",
          question: "单链表 clear() 析构时为什么不能在循环里直接 delete cur; cur = cur->next;？",
          askCount: 34,
          coveredByFaqId: "",
          citedRef: "第 5 章-指针与动态链表课件.pptx · P21",
          statusNote: "助教已引用课件 P21 自动导学",
          suggestedTitle: "单链表析构防 use-after-free 规范",
          suggestedRule: "delete cur 后节点内存即失效，必须先用临时指针 Node* nxt = cur->next 保存后继节点，再执行 delete cur 并推进指针。"
        },
        {
          id: "qhc_cpp_3",
          question: "期末课设能否引入 nlohmann/json 读取景区图配置文件？",
          askCount: 21,
          coveredByFaqId: "faq_cpp_1",
          statusNote: "已命中 FAQ《课设第三方库口径》"
        },
        {
          id: "qhc_cpp_4",
          question: "Windows MinGW 编译报 cannot find -lasan 怎么处理？",
          askCount: 15,
          coveredByFaqId: "faq_cpp_2",
          statusNote: "已命中 FAQ《ASan 检测与 Windows 环境》"
        }
      ],
      qaThreads: [],
      assistant: {
        name: "C++ 课程助教",
        mode: "guided_tutor",
        modeLabel: "基础导学（拆解引导，不直接给完整代码）",
        materials: [
          { name: "第 5 章-指针与动态链表课件.pptx", type: "PPT 课件", syncedToDsh: true },
          { name: "实验 5-单链表参考框架.cpp", type: "示例代码", syncedToDsh: true },
          { name: "C++ 课程实验指导书（20 讲）.pdf", type: "实验指导", syncedToDsh: true }
        ],
        draftTemplate: {
          title: "实验 7：循环队列与表达式括号匹配边界实验",
          deadline: "2026-12-26 23:59",
          descriptionMd: [
            "## 一、实验目标",
            "结合《第 6 章-栈与队列课件》手写循环队列与顺序栈，完成空队列、满队列、嵌套括号与多余右括号等边界校验。",
            "",
            "## 二、核心要求与边界测试",
            "- 循环队列须区分队空与队满（预留 1 格或独立 `size_` 计数），禁止使用 `std::queue` / `std::stack` 代劳。",
            "- 括号匹配须覆盖空串、`((()))`、`([)]`、仅有右括号 `]` 四类边界用例。",
            "- 提交前开启 `-fsanitize=address` 自测，确保动态数组扩容与析构 0 内存泄漏。"
          ].join("\n"),
          attachments: ["第 6 章-栈与队列课件.pptx", "lab7-stack-queue-starter.zip"]
        },
        teacherChat: [
          {
            role: "assistant",
            time: "今天 10:15",
            text: "已关联本课 3 份课件与 2 条答疑 FAQ。《实验 5》已截止收齐 94 份原始源码与 DSH 对话（待批改），《实验 4》已全部定分归档。您可以在左侧关键节点一键发指令给我，或直接在此自由对话。"
          }
        ],
        prepPrompts: [
          {
            id: "pp_cpp_draft",
            label: "按课件起草实验作业",
            prompt: "结合本课最新课件，帮我起草下一次实验作业的标题和任务要求，填进布置表单。",
            effectType: "draft_assignment",
            reply: "已结合最新课件为您起草实验作业并自动填入左侧表单，您可微调截止时间或增删附件后直接发布。"
          },
          {
            id: "pp_cpp_outline",
            label: "生成 10 分钟课堂讲评提纲",
            prompt: "汇总最近学生在 DSH 做题时问得最多、错得最多的卡点，生成一份下节课前 10 分钟的讲评提纲。",
            effectType: "lecture_outline",
            reply: "## 下节课 10 分钟讲评提纲\n1. **3 分钟纠偏「先 delete 再读 next」野指针（61 人踩坑）**：\n```cpp\n// 错误写法：delete cur 后再读 cur->next 触发 use-after-free\n// 正确写法：Node* nxt = cur->next; delete cur; cur = nxt;\n```\n2. **4 分钟对比「只置 head = nullptr」与「逐节点释放」**：用 ASan 现场跑一遍泄漏报错，打破“程序没崩就是没问题”的误区。\n3. **3 分钟抽问零过程提交样本**：点名孙嘉豪、吴天佑现场走查空表删除与析构代码。"
          },
          {
            id: "pp_cpp_rule",
            label: "强化学生端禁给完整代码规矩",
            prompt: "提醒学生端助教：学生卡壳时一律结合第 5 章课件先画指针步骤引导，绝不直接吐出完整实验代码。",
            effectType: "tutor_rule",
            reply: "已确认并同步《C++》学生端伴学规矩：涉及核心链表与动态内存函数时，只对照《第 5 章-指针与动态链表课件.pptx》拆解指针指向和边界条件，不直接给出完整可提交代码。"
          }
        ],
        gradingPrompts: [
          {
            id: "gp_cpp_strict",
            label: "未释放内存最高 62 分并重评",
            prompt: "这次实验核心考动态内存释放。凡是析构没把节点 delete 干净、或把报错代码注释掉糊弄编译的，最高不超过 62 分，帮我重评还没确认的学生。",
            effectType: "regrade_strict",
            capScore: 62
          },
          {
            id: "gp_cpp_reset",
            label: "恢复常规尺度重评",
            prompt: "恢复本作业常规批改尺度，重新整理未确认学生的建议分。",
            effectType: "regrade_reset"
          },
          {
            id: "gp_cpp_spot",
            label: "挑出 0 对话待抽查名单",
            prompt: "把这次全程几乎没提问却交了成熟代码、或者只直接要完整代码的同学列一下，并告诉我课堂提问什么最有效。",
            effectType: "spot_check_summary"
          }
        ],
        qaPrompts: [
          {
            id: "qp_cpp_hot",
            label: "汇总本周高频答疑卡点",
            prompt: "汇总本周学生在课程答疑室和做题中问得最多的共性疑难。",
            effectType: "qa_summary"
          },
          {
            id: "qp_cpp_faq",
            label: "统一课设第三方库答疑口径",
            prompt: "把课设第三方库口径写入答疑 FAQ：允许用 JSON 库读配置，但图结构与核心算法必须手写。",
            effectType: "qa_add_faq"
          }
        ]
      },
      joinedStudentsSample: [
        { studentNo: "2025001018", name: "林知夏", className: "计科 2501 班", joinedAt: "2026-09-08 10:12", submittedTasksCount: 3 },
        { studentNo: "2025001033", name: "周子昂", className: "计科 2501 班", joinedAt: "2026-09-08 10:15", submittedTasksCount: 3 },
        { studentNo: "2025001057", name: "郑浩宇", className: "计科 2502 班", joinedAt: "2026-09-08 11:04", submittedTasksCount: 2 },
        { studentNo: "2025001074", name: "吴天佑", className: "计科 2502 班", joinedAt: "2026-09-08 14:21", submittedTasksCount: 2 },
        { studentNo: "2025001089", name: "孙嘉豪", className: "计科 2503 班", joinedAt: "2026-09-09 09:30", submittedTasksCount: 2 },
        { studentNo: "2025001092", name: "陈俊杰", className: "计科 2503 班", joinedAt: "2026-09-09 16:45", submittedTasksCount: 1 },
        { studentNo: "2025001098", name: "何雨菲", className: "计科 2502 班", joinedAt: "2026-09-10 08:20", submittedTasksCount: 1 },
        { studentNo: "2025001104", name: "谢明轩", className: "计科 2501 班", joinedAt: "2026-09-10 19:05", submittedTasksCount: 1 }
      ],
      tokenQuota: {
        labPerStudentWan: 50,
        agentPerStudentWan: 20,
        rewardPerLabWan: 5,
        directAuthEnabled: true
      },
      rosterWhitelist: [
        { studentNo: "2025001018", name: "林知夏", className: "计科 2501 班", source: "教务名单导入" },
        { studentNo: "2025001033", name: "周子昂", className: "计科 2501 班", source: "教务名单导入" },
        { studentNo: "2025001057", name: "郑浩宇", className: "计科 2502 班", source: "教务名单导入" },
        { studentNo: "2025001074", name: "吴天佑", className: "计科 2502 班", source: "教务名单导入" },
        { studentNo: "2025001089", name: "孙嘉豪", className: "计科 2503 班", source: "教务名单导入" },
        { studentNo: "2025001092", name: "陈俊杰", className: "计科 2503 班", source: "教务名单导入" },
        { studentNo: "2025001098", name: "何雨菲", className: "计科 2502 班", source: "教务名单导入" },
        { studentNo: "2025001104", name: "谢明轩", className: "计科 2501 班", source: "教务名单导入" },
        { studentNo: "2025001109", name: "赵一鸣", className: "计科 2501 班", source: "教务名单导入" },
        { studentNo: "2025001116", name: "孟子涵", className: "计科 2503 班", source: "教务名单导入" }
      ],
      knowledgePoints: [
        {
          id: "kp_cpp_1",
          chapter: "第 4 章 · 类与对象内存",
          title: "深浅拷贝构造与自赋值异常安全",
          sourceMaterial: "第 4 章-类与深浅拷贝课件.pptx",
          wikiSummary: "类内含裸指针动态资源时必须显式实现深拷贝构造与异常安全拷贝赋值（先判断 this == &other，再先申后删或 copy-and-swap），或用 = delete 禁用拷贝。",
          viewCount: 128,
          wikiViews: 76,
          agentAsks: 52,
          masteryPct: 88,
          dimensionNote: "代码规范 91% · 边界处理 86% · 内存安全 87%",
          isWeak: false,
          weakStudentNos: ["2025001057"],
          sampleQuestions: [
            "### 题目 1：DynArray 深拷贝构造与异常安全赋值\n为动态整型数组类实现拷贝构造函数与 `operator=`，要求显式防自赋值并在 `new int[]` 失败时不破坏原对象状态。",
            "### 题目 2：拷贝禁用与防双重释放验证\n验证按值传参返回 `DynArray` 时不会触发 `double free`，并附 `-fsanitize=address` 零泄漏输出。"
          ]
        },
        {
          id: "kp_cpp_2",
          chapter: "第 5 章 · 指针与动态链表",
          title: "单链表删除断链前暂存后继指针（防悬空访存）",
          sourceMaterial: "第 5 章-指针与动态链表课件.pptx",
          wikiSummary: "执行 delete cur 释放堆节点后禁止再读取 cur->next；遍历释放与删除节点前必须先用临时指针 Node* nxt = cur->next 暂存后继，再执行 delete。",
          viewCount: 216,
          wikiViews: 122,
          agentAsks: 94,
          masteryPct: 58,
          dimensionNote: "内存安全 52%（高发 use-after-free） · 边界处理 61%",
          isWeak: true,
          weakStudentNos: ["2025001057", "2025001074", "2025001089", "2025001092"],
          sampleQuestions: [
            "### 题目 1：单链表全表安全销毁 `clear()`\n实现 `clear()` 遍历释放全部堆节点，要求释放后将头指针置为 `nullptr` 并通过 ASan 零泄漏检测。",
            "### 题目 2：按值批量删除指定节点（含连续命中）\n实现 `removeAll(int target)` 删除链表中所有值等于 `target` 的节点，确保断链重连与内存释放顺序正确，严禁 use-after-free。"
          ]
        },
        {
          id: "kp_cpp_3",
          chapter: "第 5 章 · 指针与动态链表",
          title: "空链表、单节点与头尾指针边界判空",
          sourceMaterial: "第 5 章-指针与动态链表课件.pptx",
          wikiSummary: "在插入、删除、逆置前必须优先判空 head == nullptr；处理仅含 1 个节点的链表与删除尾节点时，须同步维护 head / tail 指针置空与回退。",
          viewCount: 164,
          wikiViews: 98,
          agentAsks: 66,
          masteryPct: 63,
          dimensionNote: "边界条件处理 59% · 代码规范 74%",
          isWeak: true,
          weakStudentNos: ["2025001074", "2025001092", "2025001098"],
          sampleQuestions: [
            "### 题目 1：空链表与单节点边界防御测试\n编写单链表 `popFront` 与 `removeByValue`，覆写空表调用、单节点删除后复插两类边界用例并给出断言。",
            "### 题目 2：尾节点删除与 `tail_` 回退校验\n在维护尾指针 `tail_` 的单链表中实现尾删操作，确保删空或删除最后节点后 `tail_` 准确回退。"
          ]
        },
        {
          id: "kp_cpp_4",
          chapter: "第 5 章 · 指针与动态链表",
          title: "哑元头节点 dummyHead 统一链表增删",
          sourceMaterial: "实验 5-单链表参考框架.cpp",
          wikiSummary: "在首元节点前增设不存业务数据的哑元头节点 dummyHead_，使首元节点与中间节点同样拥有真实前驱 prev，统一头删与中间删逻辑。",
          viewCount: 96,
          wikiViews: 61,
          agentAsks: 35,
          masteryPct: 84,
          dimensionNote: "代码规范 86% · 边界处理 82%",
          isWeak: false,
          weakStudentNos: ["2025001092"],
          sampleQuestions: [
            "### 题目 1：带哑元头节点的统一插入与删除\n使用 `dummyHead_` 重构单链表按位插入与按值删除，消除头节点特判分支并保持析构时一并释放哑元节点。",
            "### 题目 2：哑元链表原地逆置\n基于带哑元头节点的单链表实现原地逆置，注意逆置后重新挂接 `dummyHead_->next` 与置空新尾节点。"
          ]
        },
        {
          id: "kp_cpp_5",
          chapter: "综合实验指导",
          title: "动态结构整表析构与 ASan 零内存泄漏自检",
          sourceMaterial: "C++ 课程实验指导书（20 讲）.pdf",
          wikiSummary: "手工管理堆内存的结构必须在析构函数完成全量节点释放，禁止仅置 head = nullptr；提交前使用 g++ -fsanitize=address 验证 0 bytes leaked。",
          viewCount: 185,
          wikiViews: 105,
          agentAsks: 80,
          masteryPct: 61,
          dimensionNote: "内存安全 56% · 工程自测规范 65%",
          isWeak: true,
          weakStudentNos: ["2025001057", "2025001089", "2025001092"],
          sampleQuestions: [
            "### 题目 1：析构函数与堆内存零泄漏验证\n为自定义链表/树结构编写析构函数，构造连续插入 1,000 个节点后销毁的压测用例并用 ASan 验证 0 字节泄漏。",
            "### 题目 2：手写邻接表指针释放顺序排查\n按先逐顶点释放边链表 EdgeNode*、再 delete[] 顶点指针数组的顺序实现图析构函数，并测试孤立节点边界。"
          ]
        }
      ]
    },
    {
      id: "c_se",
      code: "SE308",
      courseCode: "SE308B",
      name: "《软件工程》",
      term: "2026 秋季",
      gradeLevel: "大三",
      tags: ["2026 秋季", "大三"],
      classLabel: "软工 2301–2304 班",
      termLabel: "2026 秋季 · 大三专业课",
      gradeLabel: "大三 · 172 人已加入",
      status: "active",
      studentCount: 180,
      joinedCount: 172,
      linkedStudentCount: 172,
      teacherName: "周明哲 副教授",
      studentDshJoined: true,
      inviteText: "请同学们打开定制版 DSH，输入课程码 SE308B 加入本课程，即可自动同步本课全部作业。",
      classes: [
        { id: "cls_se_1", name: "软工 2301–2302 班", code: "SE308B", joinedCount: 88, scheduleHint: "周三上机", matchClasses: ["软工 2301 班", "软工 2302 班", "软工 2301–2302 班"] },
        { id: "cls_se_2", name: "软工 2303–2304 班", code: "SE308C", joinedCount: 84, scheduleHint: "周五上机", matchClasses: ["软工 2303 班", "软工 2304 班", "软工 2303–2304 班", "软工 2401 班", "软工 2402 班", "软工 2403 班"] }
      ],
      qaFaq: [
        { id: "faq_se_1", title: "并发压测数据库与 Barrier 口径", rule: "实验 3 并发压测默认基于 SQLite WAL 或本地 PostgreSQL，须使用 threading.Barrier(50) 模拟同毫秒并发与重放，禁止用固定 sleep 充数。", updatedAt: "2026-12-08", source: "课程答疑沉淀" }
      ],
      qaHotClusters: [
        {
          id: "qhc_se_1",
          question: "先查后插判重在并发压测下为什么还是会出现重复订单？",
          askCount: 42,
          coveredByFaqId: "",
          citedRef: "高并发秒杀与幂等架构设计.pptx · P19",
          statusNote: "助教已引用课件 P19 自动导学",
          suggestedTitle: "防并发竞态穿透幂等规范",
          suggestedRule: "禁止仅靠先 SELECT 再 INSERT 判重，必须依赖 (event_id, request_id) 联合唯一约束兜底并在捕获 IntegrityError 回滚后回查订单。"
        },
        {
          id: "qhc_se_2",
          question: "订单超时关单与支付回调并发到达时状态机怎么防止覆盖？",
          askCount: 27,
          coveredByFaqId: "",
          statusNote: "尚未配置专属 FAQ 口径",
          suggestedTitle: "异步关单条件状态更新口径",
          suggestedRule: "统一采用带前置状态条件的原子更新（WHERE id=? AND status='PENDING'），确保关单与支付回调仅一条路径生效。"
        },
        {
          id: "qhc_se_3",
          question: "50 线程并发压测 SQLite 报 database is locked 怎么配置测试环境？",
          askCount: 19,
          coveredByFaqId: "faq_se_1",
          statusNote: "已命中 FAQ《并发压测数据库与 Barrier 口径》"
        }
      ],
      qaThreads: [],
      assistant: {
        name: "软件工程课程助教",
        mode: "open_engineering",
        modeLabel: "工程协作（开放多模型与外部工具）",
        materials: [
          { name: "高并发秒杀与幂等架构设计.pptx", type: "PPT 课件", syncedToDsh: true },
          { name: "实验 3-秒杀并发压测基线.py", type: "示例代码", syncedToDsh: true },
          { name: "软件工程产业级代码与测试规范.pdf", type: "工程规范", syncedToDsh: true }
        ],
        draftTemplate: {
          title: "实验 5：异步订单超时关单与补偿幂等服务",
          deadline: "2026-12-28 23:59",
          descriptionMd: [
            "## 一、实验目标",
            "基于延迟队列与状态机实现校园活动订单 15 分钟超时自动关单与库存安全回补，严防关单与支付回调并发竞争。",
            "",
            "## 二、工程规范与测试要求",
            "- 采用状态机条件更新 `WHERE id=? AND status='PENDING'`，禁止先查后改导致并发覆盖。",
            "- 支付成功回调与超时关单并发到达时，确保仅一条路径生效且幂等返回。",
            "- 须附 30 线程并发竞争关单与重复回调的 `pytest` 自动化测试。"
          ].join("\n"),
          attachments: ["高并发秒杀与幂等架构设计.pptx", "se308-lab5-order-starter.zip"]
        },
        teacherChat: [
          {
            role: "assistant",
            time: "今天 10:22",
            text: "已关联本课 3 份架构与工程规范资料及 1 条答疑 FAQ。《实验 3》已收齐 168 份学生源码与协作对话（待您设定标准启动初评）。您可在左侧节点一键触发备课、答疑或初评指令，也可直接在此自由对话。"
          }
        ],
        prepPrompts: [
          {
            id: "pp_se_draft",
            label: "按课件起草实验作业",
            prompt: "结合本课最新课件，帮我起草下一次实验作业的标题和任务要求，填进布置表单。",
            effectType: "draft_assignment",
            reply: "已结合最新课件为您起草实验作业并自动填入左侧表单，您可微调截止时间或增删附件后直接发布。"
          },
          {
            id: "pp_se_outline",
            label: "生成 10 分钟课堂讲评提纲",
            prompt: "汇总最近学生在 DSH 做题时问得最多、错得最多的卡点，生成一份下节课前 10 分钟的讲评提纲。",
            effectType: "lecture_outline",
            reply: "## 下节课 10 分钟讲评提纲\n1. **4 分钟拆解「IntegrityError 后不回滚继续查库」误区（108 人踩坑）**：\n```python\n# 错误：扣减先 commit，写订单失败再手工 stock + 1（服务崩溃必丢库存）\n# 正确：单事务 with conn 包裹，IntegrityError 回滚后再查首笔订单\n```\n2. **3 分钟演示统一锁序防死锁**：全链路约定先锁 `events` 再插 `orders`。\n3. **3 分钟讲清压测要点**：使用 `threading.Barrier(50)` 替代固定 `sleep`，确保真正打满并发冲突。"
          },
          {
            id: "pp_se_rule",
            label: "同步架构与压测基线给学生",
            prompt: "向学生端和外部工具接入页同步最新的并发事务与 Barrier 压测基线提醒。",
            effectType: "tutor_rule",
            reply: "已同步更新《软件工程》学生端工程协作提示：允许自由选用模型与外部工具，但提交前须过单事务原子性检查与 `threading.Barrier` 并发重放验证。"
          }
        ],
        gradingPrompts: [
          {
            id: "gp_se_strict",
            label: "拆裂事务或无压测最高 60 分",
            prompt: "这次实验核心考事务原子性与并发压测。凡是把扣减和写订单拆成两次 commit 再手工补偿、或者缺并发重放压测的，最高不超过 60 分，帮我重评还没确认的学生。",
            effectType: "regrade_strict",
            capScore: 60
          },
          {
            id: "gp_se_reset",
            label: "恢复常规尺度重评",
            prompt: "恢复本作业常规批改尺度，重新整理未确认学生的建议分。",
            effectType: "regrade_reset"
          },
          {
            id: "gp_se_spot",
            label: "挑出 0 对话待抽查名单",
            prompt: "把这次几乎没留下并发设计与调试记录、直接交成熟工程代码的同学列出来，并给出课堂追问焦点。",
            effectType: "spot_check_summary"
          }
        ],
        qaPrompts: [
          {
            id: "qp_se_hot",
            label: "汇总本周并发答疑高频误区",
            prompt: "汇总本周《软件工程》学生在答疑室集中暴露的并发与事务疑问。",
            effectType: "qa_summary"
          },
          {
            id: "qp_se_faq",
            label: "统一 SQLite WAL 压测口径",
            prompt: "把 SQLite WAL 与 busy_timeout=5000 的并发测试口径写入答疑 FAQ。",
            effectType: "qa_add_faq"
          }
        ]
      },
      joinedStudentsSample: [
        { studentNo: "2024001082", name: "张明远", className: "软工 2402 班", joinedAt: "2026-09-07 09:05", submittedTasksCount: 2 },
        { studentNo: "2024001019", name: "李思涵", className: "软工 2401 班", joinedAt: "2026-09-07 09:12", submittedTasksCount: 2 },
        { studentNo: "2024001031", name: "林晓雯", className: "软工 2401 班", joinedAt: "2026-09-07 10:30", submittedTasksCount: 2 },
        { studentNo: "2024001105", name: "王浩然", className: "软工 2402 班", joinedAt: "2026-09-08 11:40", submittedTasksCount: 1 },
        { studentNo: "2024001066", name: "陈宇轩", className: "软工 2403 班", joinedAt: "2026-09-08 15:18", submittedTasksCount: 1 },
        { studentNo: "2024001118", name: "赵子豪", className: "软工 2403 班", joinedAt: "2026-09-09 13:02", submittedTasksCount: 1 },
        { studentNo: "2024001139", name: "顾泽楷", className: "软工 2403 班", joinedAt: "2026-09-10 17:15", submittedTasksCount: 0 },
        { studentNo: "2025001018", name: "林知夏", className: "计科 2501 班", joinedAt: "2026-09-11 10:00", submittedTasksCount: 0 }
      ],
      tokenQuota: {
        labPerStudentWan: 1000,
        agentPerStudentWan: 50,
        rewardPerLabWan: 20,
        directAuthEnabled: true
      },
      rosterWhitelist: [
        { studentNo: "2024001082", name: "张明远", className: "软工 2402 班", source: "教务名单导入" },
        { studentNo: "2024001019", name: "李思涵", className: "软工 2401 班", source: "教务名单导入" },
        { studentNo: "2024001031", name: "林晓雯", className: "软工 2401 班", source: "教务名单导入" },
        { studentNo: "2024001105", name: "王浩然", className: "软工 2402 班", source: "教务名单导入" },
        { studentNo: "2024001066", name: "陈宇轩", className: "软工 2403 班", source: "教务名单导入" },
        { studentNo: "2024001118", name: "赵子豪", className: "软工 2403 班", source: "教务名单导入" },
        { studentNo: "2024001139", name: "顾泽楷", className: "软工 2403 班", source: "教务名单导入" },
        { studentNo: "2025001018", name: "林知夏", className: "计科 2501 班", source: "教务名单导入" }
      ],
      knowledgePoints: [
        {
          id: "kp_se_1",
          chapter: "第 4 章 · 事务与幂等架构",
          title: "联合唯一约束与 IntegrityError 回滚后幂等回查",
          sourceMaterial: "高并发秒杀与幂等架构设计.pptx",
          wikiSummary: "先 SELECT 再 INSERT 在高并发下存在竞态穿透；必须依靠 (event_id, request_id) 联合唯一约束兜底，并在捕获 IntegrityError 退出/回滚事务后回查已有订单。",
          viewCount: 242,
          wikiViews: 134,
          agentAsks: 108,
          masteryPct: 60,
          dimensionNote: "并发一致性 56% · 事务异常处理 58%",
          isWeak: true,
          weakStudentNos: ["2024001105", "2024001066", "2024001139"],
          sampleQuestions: [
            "### 题目 1：联合唯一约束防并发幂等穿透\n为抢票接口配置 `(event_id, request_id)` 联合唯一约束，在捕获 `IntegrityError` 回滚后返回首笔成功订单或一致失败终态。",
            "### 题目 2：单事务原子扣减边界改造\n排查并修复“先 commit 扣减库存再手动 +1 补偿”的事务拆分缺陷，保证崩溃恢复一致性。"
          ]
        },
        {
          id: "kp_se_2",
          chapter: "第 4 章 · 事务与幂等架构",
          title: "悲观行锁、CAS 原子扣减与统一锁序防死锁",
          sourceMaterial: "高并发秒杀与幂等架构设计.pptx",
          wikiSummary: "高冲突场景下采用条件原子更新 WHERE id=? AND stock > 0 或 SELECT FOR UPDATE；所有涉及多表的并发事务必须遵循统一的加锁顺序防交叉死锁。",
          viewCount: 198,
          wikiViews: 104,
          agentAsks: 94,
          masteryPct: 79,
          dimensionNote: "并发锁选型 82% · 死锁排查 76%",
          isWeak: false,
          weakStudentNos: ["2024001105"],
          sampleQuestions: [
            "### 题目 1：条件更新防超卖与锁序统一\n在多表写入事务中统一加锁顺序为先更新 `events` 再插入 `orders`，并验证高并发下库存不出现负数。",
            "### 题目 2：高冲突场景悲观锁 vs 乐观锁压测对比\n对比 200 请求并发抢 20 张票场景下 CAS 重试与行锁的成功吞吐差异。"
          ]
        },
        {
          id: "kp_se_3",
          chapter: "第 5 章 · 并发测试基线",
          title: "threading.Barrier 并发重放自动化压测构造",
          sourceMaterial: "实验 3-秒杀并发压测基线.py",
          wikiSummary: "使用 threading.Barrier(N) 让多线程在同毫秒起跑，并混入重复 request_id 模拟弱网重放，替代不可靠的固定 sleep。",
          viewCount: 162,
          wikiViews: 90,
          agentAsks: 72,
          masteryPct: 64,
          dimensionNote: "自动化压测覆盖 61% · 断言严谨度 68%",
          isWeak: true,
          weakStudentNos: ["2024001066", "2024001118", "2024001139"],
          sampleQuestions: [
            "### 题目 1：50 线程并发重放 pytest 压测\n使用 `threading.Barrier(50)` 构造 50 线程并发抢 10 张票并混入 10 个重复 `request_id`，断言库存归零且唯一订单恰为 10 笔。",
            "### 题目 2：售罄失败终态重放一致性测试\n模拟剩余 1 张票时 30 并发含 5 次重放请求，验证首次售罄后同 `request_id` 重试返回一致失败态。"
          ]
        },
        {
          id: "kp_se_4",
          chapter: "第 2 章 · 工程规范与接口契约",
          title: "状态机原子流转与产业级异常处理规范",
          sourceMaterial: "软件工程产业级代码与测试规范.pdf",
          wikiSummary: "订单关单与支付回调并发竞争时须使用前置状态条件更新 WHERE id=? AND status='PENDING'，并禁用吞掉异常的盲目外层重试。",
          viewCount: 118,
          wikiViews: 72,
          agentAsks: 46,
          masteryPct: 86,
          dimensionNote: "代码规范 88% · 异常语义 84%",
          isWeak: false,
          weakStudentNos: ["2024001105"],
          sampleQuestions: [
            "### 题目 1：状态机条件更新防并发覆盖\n实现超时关单与支付回调并发接口，保证同一订单仅一条流转路径生效。",
            "### 题目 2：幂等键契约与错误码规范验证\n补全接口异常响应体与幂等命中标记 `idempotent_hit` 单元测试。"
          ]
        }
      ]
    },
    {
      id: "c_c",
      code: "CS101",
      courseCode: "CS101C",
      name: "《C 语言程序设计》",
      term: "2026 秋季",
      gradeLevel: "大一",
      tags: ["2026 秋季", "大一"],
      classLabel: "计科 2504–2505 班",
      termLabel: "2026 秋季 · 大一基础课",
      gradeLabel: "大一 · 95 人已加入",
      status: "active",
      studentCount: 100,
      joinedCount: 95,
      linkedStudentCount: 95,
      teacherName: "周明哲 副教授",
      studentDshJoined: false,
      inviteText: "请同学们打开定制版 DSH，输入课程码 CS101C 加入本课程，即可自动同步本课全部作业。",
      classes: [
        { id: "cls_c_1", name: "计科 2504–2505 班", code: "CS101C", joinedCount: 95, scheduleHint: "周一上机", matchClasses: ["计科 2504 班", "计科 2505 班", "计科 2504–2505 班"] }
      ],
      qaFaq: [
        { id: "faq_c_1", title: "字符串封口与编译器标准", rule: "字符串作业统一开启 -Wall -Wextra -Werror 编译，严禁使用 gets/strcpy，strncpy 截断后必须手动补 '\\0'。", updatedAt: "2026-12-08", source: "课程答疑沉淀" }
      ],
      qaHotClusters: [
        {
          id: "qhc_c_1",
          question: "safe_str_copy 当传入 dst_cap == 0 或 NULL 指针时应返回什么？",
          askCount: 29,
          coveredByFaqId: "",
          statusNote: "尚未配置专属 FAQ 口径",
          suggestedTitle: "safe_str_copy 零容量与空指针返回口径",
          suggestedRule: "当 dst == NULL、src == NULL 或 dst_cap == 0 时，函数入口必须提前返回 -1 错误码，严禁执行 dst[dst_cap - 1] 防止 size_t 下溢越界。"
        },
        {
          id: "qhc_c_2",
          question: "realloc 扩容失败为什么不能直接写 p = realloc(p, new_cap);？",
          askCount: 39,
          coveredByFaqId: "",
          citedRef: "第 6 章-C 字符数组与指针安全.pptx · P22",
          statusNote: "助教已引用课件 P22 自动导学",
          suggestedTitle: "realloc 临时指针防内存泄漏规范",
          suggestedRule: "须先用临时指针 void *tmp = realloc(p, new_cap) 接收返回值并判空，确认非 NULL 后再赋回 p，避免扩容失败丢失原堆地址。"
        },
        {
          id: "qhc_c_3",
          question: "为什么 strncpy 超长截断后还要手动补 '\\0' 封口？",
          askCount: 58,
          coveredByFaqId: "faq_c_1",
          statusNote: "已命中 FAQ《字符串封口与编译器标准》"
        }
      ],
      qaThreads: [],
      assistant: {
        name: "C 语言课程助教",
        mode: "guided_tutor",
        modeLabel: "基础导学（拆解引导，不直接给完整代码）",
        materials: [
          { name: "第 6 章-C 字符数组与指针安全.pptx", type: "PPT 课件", syncedToDsh: true },
          { name: "lab6-strbuf-starter.c", type: "示例代码", syncedToDsh: true },
          { name: "C 语言编程规范与内存安全指南.pdf", type: "产业规范", syncedToDsh: true }
        ],
        draftTemplate: {
          title: "实验 7：结构体动态链表与文件读写校验",
          deadline: "2026-12-27 23:59",
          descriptionMd: [
            "## 一、实验目标",
            "结合《第 6 章-C 字符数组与指针安全》实现学生成绩链表从文本文件读取、追加写入与安全释放。",
            "",
            "## 二、边界与安全要求",
            "- 文件打开失败（`fopen` 返回 `NULL`）及行缓冲读取截断必须有明确防护并预留 `'\\0'`。",
            "- 动态扩容或新建节点失败时不得覆盖原有指针导致内存泄漏。",
            "- 提交前使用 GDB 或 Valgrind 跑通空文件、超长姓名行两组异常用例。"
          ].join("\n"),
          attachments: ["第 6 章-C 字符数组与指针安全.pptx", "lab7-file-list-starter.c"]
        },
        teacherChat: [
          {
            role: "assistant",
            time: "今天 09:50",
            text: "已关联本课 3 份 C 指针安全资料与 1 条答疑 FAQ。《实验 6》已收齐 92 份学生原始源码与 DSH 对话（待您设定标准启动初评）。您可在左侧节点一键发指令给我，或直接在此自由对话。"
          }
        ],
        prepPrompts: [
          {
            id: "pp_c_draft",
            label: "按课件起草实验作业",
            prompt: "结合本课最新课件，帮我起草下一次实验作业的标题和任务要求，填进布置表单。",
            effectType: "draft_assignment",
            reply: "已结合最新课件为您起草实验作业并自动填入左侧表单，您可微调截止时间或增删附件后直接发布。"
          },
          {
            id: "pp_c_outline",
            label: "生成 10 分钟课堂讲评提纲",
            prompt: "汇总最近学生在 DSH 做题时问得最多、错得最多的卡点，生成一份下节课前 10 分钟的讲评提纲。",
            effectType: "lecture_outline",
            reply: "## 下节课 10 分钟讲评提纲\n1. **4 分钟复现 `'\\0'` 漏封口越界（58 人踩坑）**：\n```c\n// 错误：char *buf = malloc(strlen(s)); strncpy(buf, s, cap);\n// 正确：分配 strlen(s) + 1，并在 dst[cap - 1] = '\\0' 强制封口\n```\n2. **3 分钟演示 `realloc` 临时指针写法（39 人踩坑）**：对比 `p = realloc(p, n)` 失败置 `NULL` 丢失原地址的后果。\n3. **3 分钟口头快问**：抽问 `sizeof(\"hello\")`、`strlen(\"hello\")` 以及数组形参退化问题。"
          },
          {
            id: "pp_c_rule",
            label: "强化 GDB 引导而不给完整代码",
            prompt: "提醒学生端助教：学生遇到越界先要求贴出 GDB 堆栈并自己算一遍长度 +1，绝不直接发补齐代码。",
            effectType: "tutor_rule",
            reply: "已同步《C 语言》学生端伴学规矩：遇到段错误或缓冲区告警时，先让学生运行 GDB 查看报错行号并核对 `'\\0'` 空间，不直接提供完整函数实现。"
          }
        ],
        gradingPrompts: [
          {
            id: "gp_c_strict",
            label: "漏 '\\0' 或 realloc 覆写最高 62 分",
            prompt: "这次实验重点查 C 字符串封口与内存防泄漏。凡是未预留 '\\0' 终止符或 realloc 直接覆写原指针导致越界/泄漏的，最高不超过 62 分，帮我重评还没确认的学生。",
            effectType: "regrade_strict",
            capScore: 62
          },
          {
            id: "gp_c_reset",
            label: "恢复常规尺度重评",
            prompt: "恢复本作业常规批改尺度，重新整理未确认学生的建议分。",
            effectType: "regrade_reset"
          },
          {
            id: "gp_c_spot",
            label: "挑出过程待核查名单",
            prompt: "把这次过程轨迹偏少或未体现 GDB 排查记录的同学列一下，并告诉我口头提问什么最有效。",
            effectType: "spot_check_summary"
          }
        ],
        qaPrompts: [
          {
            id: "qp_c_hot",
            label: "汇总本周 C 指针高频卡点",
            prompt: "汇总本周《C 语言程序设计》学生在答疑室问得最多的内存与字符串疑问。",
            effectType: "qa_summary"
          },
          {
            id: "qp_c_faq",
            label: "统一 cap==0 边界返回口径",
            prompt: "把 safe_str_copy 在 dst_cap==0 时返回 -1 的边界口径写入答疑 FAQ。",
            effectType: "qa_add_faq"
          }
        ]
      },
      joinedStudentsSample: [
        { studentNo: "2025002021", name: "许明轩", className: "计科 2504 班", joinedAt: "2026-09-09 08:40", submittedTasksCount: 1 },
        { studentNo: "2025002048", name: "陆思琪", className: "计科 2504 班", joinedAt: "2026-09-09 09:15", submittedTasksCount: 1 },
        { studentNo: "2025002085", name: "宋宇航", className: "计科 2504 班", joinedAt: "2026-09-09 14:10", submittedTasksCount: 0 },
        { studentNo: "2025002092", name: "唐语桐", className: "计科 2504 班", joinedAt: "2026-09-10 10:25", submittedTasksCount: 0 }
      ],
      tokenQuota: {
        labPerStudentWan: 50,
        agentPerStudentWan: 20,
        rewardPerLabWan: 5,
        directAuthEnabled: true
      },
      rosterWhitelist: [
        { studentNo: "2025002021", name: "许明轩", className: "计科 2504 班", source: "教务名单导入" },
        { studentNo: "2025002048", name: "陆思琪", className: "计科 2504 班", source: "教务名单导入" },
        { studentNo: "2025002085", name: "宋宇航", className: "计科 2504 班", source: "教务名单导入" },
        { studentNo: "2025002092", name: "唐语桐", className: "计科 2504 班", source: "教务名单导入" }
      ],
      knowledgePoints: [
        {
          id: "kp_c_1",
          chapter: "第 6 章 · 字符数组与指针安全",
          title: "malloc(strlen(s)+1) 与 strncpy 截断强制补 '\\0' 封口",
          sourceMaterial: "第 6 章-C 字符数组与指针安全.pptx",
          wikiSummary: "strlen 不包含末尾 '\\0'，动态分配须加 1；strncpy 在源串超长时不自动补 '\\0'，必须在 dst[cap - 1] 显式封口并检查 cap == 0。",
          viewCount: 148,
          wikiViews: 90,
          agentAsks: 58,
          masteryPct: 62,
          dimensionNote: "缓冲区封口 59% · 长度计算 66%",
          isWeak: true,
          weakStudentNos: ["2025002048", "2025002085", "2025002092"],
          sampleQuestions: [
            "### 题目 1：安全字符串拷贝 `safe_str_copy`\n实现带容量校验与末尾强制 `'\\0'` 封口的拷贝函数，覆盖 `dst_cap == 0`、`NULL` 指针与超长截断边界。",
            "### 题目 2：动态字符串拼接防溢出\n使用 `strlen(s) + 1` 分配拼接缓冲区，并通过 Valgrind / ASan 验证无 1 字节越界写。"
          ]
        },
        {
          id: "kp_c_2",
          chapter: "第 6 章 · 字符数组与指针安全",
          title: "realloc 临时指针接收防扩容失败覆盖原地址泄漏",
          sourceMaterial: "第 6 章-C 字符数组与指针安全.pptx",
          wikiSummary: "严禁直接写 p = realloc(p, new_cap)；必须先由 void *tmp = realloc(p, new_cap) 接收并判空，失败时保留原指针释放或返回错误码。",
          viewCount: 112,
          wikiViews: 73,
          agentAsks: 39,
          masteryPct: 65,
          dimensionNote: "内存安全 62% · 失败分支覆盖 68%",
          isWeak: true,
          weakStudentNos: ["2025002048", "2025002092"],
          sampleQuestions: [
            "### 题目 1：安全动态字符串缓冲区扩容\n使用临时指针实现字符串缓冲倍增扩容函数，模拟分配失败时保证原缓冲区数据不丢失且可安全释放。",
            "### 题目 2：`size_t` 乘法溢出前置防护\n在倍增计算 `new_cap` 前判断整数溢出边界并给出错误返回码。"
          ]
        },
        {
          id: "kp_c_3",
          chapter: "第 5 章 · 指针与数组退化",
          title: "数组传参退化为指针与 sizeof / strlen 区别",
          sourceMaterial: "C 语言编程规范与内存安全指南.pdf",
          wikiSummary: "sizeof(\"hello\") 包含 '\\0' 返回 6，strlen 返回 5；字符数组作形参退化为指针，函数内 sizeof(buf) 仅得指针字节数，必须显式传递容量参数。",
          viewCount: 94,
          wikiViews: 60,
          agentAsks: 34,
          masteryPct: 85,
          dimensionNote: "概念辨析 87% · 代码规范 83%",
          isWeak: false,
          weakStudentNos: ["2025002085"],
          sampleQuestions: [
            "### 题目 1：显式容量参数接口改造\n重构无容量参数的字符串处理函数，增加 `size_t dst_cap` 参数并配合 `-Wall -Wextra -Werror` 编译通过。",
            "### 题目 2：文件行缓冲读取与截断保护\n结合 `fgets` 与容量参数安全读取文本行并去除末尾换行符。"
          ]
        }
      ]
    },
    {
      id: "c_arch",
      code: "CS109",
      courseCode: "CS109S",
      name: "《面向对象程序设计（2026 春）》",
      term: "2026 春季",
      gradeLevel: "大二",
      tags: ["2026 春季", "大二"],
      classLabel: "软件工程 2401–2402 班",
      termLabel: "2026 春季 · 已归档课程",
      gradeLabel: "往期 · 84 人已加入",
      status: "archived",
      studentCount: 84,
      joinedCount: 84,
      linkedStudentCount: 84,
      teacherName: "周明哲 副教授",
      studentDshJoined: false,
      inviteText: "本课程已结课归档（课程码 CS109S）。",
      classes: [
        { id: "cls_arch_1", name: "软件工程 2401–2402 班", code: "CS109S", joinedCount: 84, scheduleHint: "已结课", matchClasses: ["软件工程 2401 班", "软件工程 2402 班", "软件工程 2401–2402 班", "计科 2501 班", "计科 2502 班"] }
      ],
      qaFaq: [],
      qaHotClusters: [
        {
          id: "qhc_arch_1",
          question: "通过基类指针 delete 派生类对象时，为什么派生类析构函数没有执行？",
          askCount: 41,
          coveredByFaqId: "",
          citedRef: "第 8 章-虚函数与多态课件.pptx · P14",
          statusNote: "助教已引用课件 P14 自动导学",
          suggestedTitle: "多态基类虚析构规范",
          suggestedRule: "凡包含多态虚函数或需通过基类指针释放派生类对象的基类，必须显式声明 virtual ~ClassName() = default;。"
        },
        {
          id: "qhc_arch_2",
          question: "派生类重写虚函数不小心写错 const 签名导致未触发多态怎么排查？",
          askCount: 22,
          coveredByFaqId: "",
          statusNote: "尚未配置专属 FAQ 口径",
          suggestedTitle: "虚函数重写强制 override 口径",
          suggestedRule: "要求所有派生类重写基类虚函数时必须在声明末尾显式加上 override 关键字，让编译器在编译期拦截签名不一致问题。"
        }
      ],
      qaThreads: [],
      assistant: {
        name: "面向对象课程助教",
        mode: "guided_tutor",
        modeLabel: "基础导学（拆解引导，不直接给完整代码）",
        materials: [
          { name: "第 8 章-虚函数与多态课件.pptx", type: "PPT 课件", syncedToDsh: true },
          { name: "oop-final-starter.zip", type: "示例代码", syncedToDsh: true },
          { name: "面向对象设计模式与内存规范.pdf", type: "实验指导", syncedToDsh: true }
        ],
        draftTemplate: {
          title: "实验 2：图形插件工厂模式与虚析构验证",
          deadline: "2027-03-20 23:59",
          descriptionMd: [
            "## 一、实验目标",
            "基于《第 8 章-虚函数与多态课件》重构图形工厂接口，使用抽象基类指针管理派生图形对象并完成序列化输出。",
            "",
            "## 二、工程与内存规范",
            "- 抽象基类须显式声明 `virtual ~Shape() = default;`，派生类重写须带 `override`。",
            "- 使用 ASan 验证通过基类指针释放派生类动态资源 0 泄漏。"
          ].join("\n"),
          attachments: ["第 8 章-虚函数与多态课件.pptx", "oop-plugin-starter.zip"]
        },
        teacherChat: [
          {
            role: "assistant",
            time: "归档摘要",
            text: "本课（2026 春）已归档，关联 3 份课件与《期末大作业》历史批改档案。您可在左侧节点一键起草新实验或汇总往期共性记录，也可直接在此自由对话。"
          }
        ],
        prepPrompts: [
          {
            id: "pp_arch_draft",
            label: "按课件起草实验作业",
            prompt: "结合本课最新课件，帮我起草下一次实验作业的标题和任务要求，填进布置表单。",
            effectType: "draft_assignment",
            reply: "已结合最新课件为您起草实验作业并自动填入左侧表单，您可微调截止时间或增删附件后直接发布。"
          },
          {
            id: "pp_arch_outline",
            label: "生成 10 分钟课堂讲评提纲",
            prompt: "汇总最近学生在 DSH 做题时问得最多、错得最多的卡点，生成一份下节课前 10 分钟的讲评提纲。",
            effectType: "lecture_outline",
            reply: "## 下轮开课 10 分钟前瞻讲评提纲\n1. **5 分钟演示基类漏加 `virtual` 析构的泄漏（41 人踩坑）**：\n```cpp\n// 错误：Shape* p = new Circle(); delete p; // ~Shape 非虚，~Circle 不执行\n// 正确：virtual ~Shape() = default;\n```\n2. **3 分钟规范 `override` 检查**：避免参数签名手误导致隐藏而非重写。\n3. **2 分钟口头抽查要点**：抽问虚表指针布局与析构链调用顺序。"
          },
          {
            id: "pp_arch_rule",
            label: "固化多态与虚析构伴学规矩",
            prompt: "提醒学生端助教：讲到多态泄漏时先让学生自查基类析构是否有 virtual，不直接代改类定义。",
            effectType: "tutor_rule",
            reply: "已固化《面向对象程序设计》伴学规矩：遇到基类指针释放派生类泄漏时，优先对照第 8 章课件引导检查虚析构与 `override` 签名。"
          }
        ],
        gradingPrompts: [
          {
            id: "gp_arch_strict",
            label: "漏虚析构引发泄漏最高 62 分",
            prompt: "这次作业重点查多态析构安全。凡是基类析构漏加 virtual 导致派生类资源未释放的，最高不超过 62 分，帮我重评未确认样本。",
            effectType: "regrade_strict",
            capScore: 62
          },
          {
            id: "gp_arch_reset",
            label: "恢复常规尺度重评",
            prompt: "恢复本作业常规批改尺度，重新整理未确认学生的建议分。",
            effectType: "regrade_reset"
          },
          {
            id: "gp_arch_spot",
            label: "挑出 0 对话待抽查名单",
            prompt: "把归档样本中几乎无过程对话或仅直接索要完整代码的同学列一下，并给出口头核验重点。",
            effectType: "spot_check_summary"
          }
        ],
        qaPrompts: [
          {
            id: "qp_arch_hot",
            label: "回顾归档课程高频答疑",
            prompt: "汇总《面向对象程序设计（2026 春）》归档期间学生最集中的疑问。",
            effectType: "qa_summary"
          }
        ]
      },
      joinedStudentsSample: [
        { studentNo: "2025001018", name: "林知夏", className: "计科 2501 班", joinedAt: "2026-02-25 10:00", submittedTasksCount: 1 },
        { studentNo: "2025001033", name: "周子昂", className: "计科 2501 班", joinedAt: "2026-02-25 10:15", submittedTasksCount: 1 },
        { studentNo: "2025001057", name: "郑浩宇", className: "计科 2502 班", joinedAt: "2026-02-26 11:20", submittedTasksCount: 1 }
      ],
      tokenQuota: {
        labPerStudentWan: 100,
        agentPerStudentWan: 30,
        rewardPerLabWan: 10,
        directAuthEnabled: true
      },
      rosterWhitelist: [
        { studentNo: "2025001018", name: "林知夏", className: "计科 2501 班", source: "教务名单导入" },
        { studentNo: "2025001033", name: "周子昂", className: "计科 2501 班", source: "教务名单导入" },
        { studentNo: "2025001057", name: "郑浩宇", className: "计科 2502 班", source: "教务名单导入" }
      ],
      knowledgePoints: [
        {
          id: "kp_arch_1",
          chapter: "第 8 章 · 虚函数与多态",
          title: "基类 virtual 虚析构与派生类动态资源释放",
          sourceMaterial: "第 8 章-虚函数与多态课件.pptx",
          wikiSummary: "通过基类指针 delete 派生类对象时，基类析构函数必须加 virtual；否则触发静态绑定仅执行基类析构，造成派生类堆资源泄漏。",
          viewCount: 112,
          wikiViews: 71,
          agentAsks: 41,
          masteryPct: 68,
          dimensionNote: "多态内存安全 64% · 析构链理解 72%",
          isWeak: true,
          weakStudentNos: ["2025001057"],
          sampleQuestions: [
            "### 题目 1：抽象基类虚析构与 ASan 泄漏排查\n为图形基类 `Shape` 补全 `virtual ~Shape()`，并通过基类指针容器释放多种派生图形实例验证 0 泄漏。",
            "### 题目 2：虚表指针与析构调用顺序验证\n在基类与派生类析构函数内打印日志，验证先派生后基类的完整逆序析构过程。"
          ]
        },
        {
          id: "kp_arch_2",
          chapter: "第 8 章 · 虚函数与多态",
          title: "纯虚接口与 override 编译期签名校验",
          sourceMaterial: "第 8 章-虚函数与多态课件.pptx",
          wikiSummary: "抽象基类通过 = 0 定义纯虚接口，派生类重写时强制使用 override 关键字，在编译期拦截 const 或参数类型不一致导致的名称隐藏错误。",
          viewCount: 86,
          wikiViews: 54,
          agentAsks: 32,
          masteryPct: 87,
          dimensionNote: "接口设计 89% · 编译期检查 85%",
          isWeak: false,
          weakStudentNos: [],
          sampleQuestions: [
            "### 题目 1：多态绘制与序列化纯虚接口实现\n基于 `Shape` 纯虚接口实现矩形、圆形两类派生图形并加注 `override`。",
            "### 题目 2：工厂模式创建与统一存储\n通过图形工厂按配置文本实例化多态对象并统一存入基类指针数组。"
          ]
        },
        {
          id: "kp_arch_3",
          chapter: "第 9 章 · 设计模式实践",
          title: "图形编辑器序列化与反序列化异常防护",
          sourceMaterial: "面向对象设计模式与内存规范.pdf",
          wikiSummary: "从文本或 JSON 恢复多态图形对象时，遇到未知类型或非法字段须安全释放已构造的局部对象并返回空指针或错误状态。",
          viewCount: 64,
          wikiViews: 42,
          agentAsks: 22,
          masteryPct: 82,
          dimensionNote: "异常安全 80% · 工程规范 84%",
          isWeak: false,
          weakStudentNos: ["2025001057"],
          sampleQuestions: [
            "### 题目 1：图形场景文件保存与加载校验\n实现图形列表保存与重载，构造损坏字段输入验证程序不崩溃且无泄漏。",
            "### 题目 2：多态对象深拷贝 clone() 接口\n为图形基类补充 `virtual Shape* clone() const = 0;` 支持场景快照复制。"
          ]
        }
      ]
    }
  ];

  // C++ 实验 5 的 5 份典型过程对比样本（纯客观数据 + 事后整理 + 轻度分析参考）
  var cppLab5Submissions = [
    {
      studentId: "stu_lin",
      studentNo: "2025001018",
      name: "林知夏",
      className: "计科 2501 班",
      behaviorType: "self_decompose",
      primaryTopic: "话题 2：空链表与头尾边界处理",
      objectiveTags: ["先核对边界后写代码", "主动运行 ASan 验证"],
      teacherGrade: 95,
      teacherComment: "边界推演清晰，先理清断链顺序再编写 delete，代码与自测规范。",
      gradedStatus: "graded",
      submittedAt: "2026-12-08 14:20",
      objectiveStats: {
        sessionsCount: 2,
        turnsCount: 11,
        activeDurationMinutes: 48,
        totalTokens: 21400,
        inputTokens: 12800,
        outputTokens: 8600,
        avgPromptLengthChars: 74,
        maxSameTopicRepeatAsk: 1,
        attachmentsCount: 0,
        promptSimilarityToTitle: 12,
        filesChangedCount: 3,
        linesAdded: 146,
        hasSelfHypothesis: "多数提问先给出个人判断再向 AI 求证"
      },
      stageTimeline: [
        {
          stageLabel: "阶段 1 · 构思与边界确认",
          timeSpan: "13:10 - 13:24",
          summary: "未直接索要代码，先围绕哑元头节点能否统一空表与首元节点删除边界进行核对。",
          turnId: 2,
          quote: "如果带哑元头节点 dummy，那空链表删除和删第一个有效节点就能统一成 prev->next 操作对吧？但尾节点删除后 tail 指针如果我额外维护了也要同步回退。"
        },
        {
          stageLabel: "阶段 2 · 释放顺序与内存检查",
          timeSpan: "13:25 - 13:40",
          summary: "独立写出 clear() 循环后，把具体循环写法发给助教复核是否存在悬空指针访问。",
          turnId: 6,
          quote: "我在 clear() 里写成 while (cur != nullptr) { Node* nxt = cur->next; delete cur; cur = nxt; }，最后把 dummyHead_->next = nullptr; size_ = 0; 这样不会发生 use-after-free 吧？"
        },
        {
          stageLabel: "阶段 3 · 拷贝禁用与自测提交",
          timeSpan: "13:52 - 14:18",
          summary: "主动补充禁用拷贝构造/赋值运算符防止浅拷贝双删，并跑通 AddressSanitizer 自测后提交。",
          turnId: 9,
          quote: "因为类里管了堆内存，我按第 5 章课件要求把拷贝构造和赋值运算符写成 = delete，避免传参误触发浅拷贝导致 double free。"
        }
      ],
      referenceNote: "分析参考建议：该生在 2 个会话、11 轮提问内完成开发，提问平均长度 74 字且几乎每轮均附带个人思路判断，无索要答案或重复卡壳记录，过程证据完整充分。",
      sessions: [
        {
          sessionId: "sess-cpp-1",
          title: "Session 1 · 边界模型推演与节点删除实现",
          startedAt: "2026-12-08 13:10",
          durationMinutes: 28,
          tokens: 12800,
          turns: [
            {
              turnId: 2,
              time: "13:16",
              studentPrompt: "如果带哑元头节点 dummy，那空链表删除和删第一个有效节点就能统一成 prev->next 操作对吧？但尾节点删除后 tail 指针如果我额外维护了也要同步回退。",
              aiActionSummary: "确认哑元头节点设计方向，提示注意删尾节点时同步更新 tail（未输出完整代码）。",
              toolSummary: "参考《第 5 章-指针与动态链表课件.pptx》P.18",
              attachments: [],
              filesChanged: [],
              inputTokens: 1200,
              outputTokens: 980,
              topicTag: "话题 2：头尾与空表边界"
            },
            {
              turnId: 6,
              time: "13:31",
              studentPrompt: "我在 clear() 里写成 while (cur != nullptr) { Node* nxt = cur->next; delete cur; cur = nxt; }，最后把 dummyHead_->next = nullptr; size_ = 0; 这样不会 use-after-free 吧？",
              aiActionSummary: "确认释放顺序安全，建议用 ASan 跑一遍空表与连续删除验证。",
              toolSummary: "局部片段核对",
              attachments: [],
              filesChanged: ["src/LinkedList.cpp"],
              inputTokens: 1450,
              outputTokens: 1100,
              topicTag: "话题 1：delete 释放顺序"
            }
          ]
        },
        {
          sessionId: "sess-cpp-2",
          title: "Session 2 · 拷贝禁用检查与测试提交",
          startedAt: "2026-12-08 13:52",
          durationMinutes: 20,
          tokens: 8600,
          turns: [
            {
              turnId: 9,
              time: "14:04",
              studentPrompt: "因为类里管了堆内存，我按第 5 章课件要求把拷贝构造和赋值运算符写成 = delete，避免传参误触发浅拷贝导致 double free。",
              aiActionSummary: "肯定内存所有权意识，本地运行 g++ -fsanitize=address 通过。",
              toolSummary: "g++ -fsanitize=address 通过",
              attachments: [],
              filesChanged: ["src/LinkedList.h", "tests/test_list.cpp"],
              inputTokens: 1320,
              outputTokens: 950,
              topicTag: "话题 1：内存安全"
            }
          ]
        }
      ],
      artifacts: {
        summaryNote: "完成带哑元头节点单链表增删逆置与析构清理，开启 AddressSanitizer 跑通空表 / 单节点 / 重复删除自测，0 内存泄漏。",
        repoUrl: "dsh://hust-cs102/2025001018/lab5-linkedlist",
        commitSha: "a91c04f2",
        files: [
          {
            path: "src/LinkedList.cpp",
            lines: 78,
            changeStat: "+62 -8",
            language: "cpp",
            content: [
              "#include \"LinkedList.h\"",
              "#include <iostream>",
              "",
              "bool LinkedList::removeByValue(int target) {",
              "    Node* prev = dummyHead_;",
              "    while (prev->next != nullptr && prev->next->val != target) {",
              "        prev = prev->next;",
              "    }",
              "    if (prev->next == nullptr) {",
              "        return false; // 空表或未命中",
              "    }",
              "    Node* victim = prev->next;",
              "    prev->next = victim->next; // 先断链重接，再释放",
              "    delete victim;",
              "    victim = nullptr;",
              "    --size_;",
              "    return true;",
              "}",
              "",
              "void LinkedList::clear() {",
              "    Node* cur = dummyHead_->next;",
              "    while (cur != nullptr) {",
              "        Node* nxt = cur->next;",
              "        delete cur;",
              "        cur = nxt;",
              "    }",
              "    dummyHead_->next = nullptr;",
              "    size_ = 0;",
              "}"
            ].join("\n")
          },
          {
            path: "src/LinkedList.h",
            lines: 28,
            changeStat: "+18 -2",
            language: "cpp",
            content: [
              "#pragma once",
              "#include <cstddef>",
              "",
              "struct Node { int val; Node* next; };",
              "",
              "class LinkedList {",
              "public:",
              "    LinkedList();",
              "    ~LinkedList();",
              "    LinkedList(const LinkedList&) = delete;",
              "    LinkedList& operator=(const LinkedList&) = delete;",
              "    bool removeByValue(int target);",
              "    void clear();",
              "    std::size_t size() const { return size_; }",
              "private:",
              "    Node* dummyHead_;",
              "    std::size_t size_ = 0;",
              "};"
            ].join("\n")
          },
          {
            path: "tests/test_list.cpp",
            lines: 22,
            changeStat: "+22 -0",
            language: "cpp",
            content: [
              "#include \"../src/LinkedList.h\"",
              "#include <cassert>",
              "",
              "int main() {",
              "    LinkedList list;",
              "    assert(!list.removeByValue(10));",
              "    list.pushBack(10);",
              "    list.pushBack(20);",
              "    assert(list.removeByValue(20));",
              "    assert(list.removeByValue(10));",
              "    assert(list.size() == 0);",
              "    return 0;",
              "}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "stu_zhou",
      studentNo: "2025001033",
      name: "周子昂",
      className: "计科 2501 班",
      behaviorType: "iterative_refine",
      primaryTopic: "话题 1：delete 释放与段错误排查",
      objectiveTags: ["附带报错截图", "追问 4 轮后自主改通"],
      teacherGrade: null,
      teacherComment: "",
      gradedStatus: "pending",
      submittedAt: "2026-12-08 15:42",
      objectiveStats: {
        sessionsCount: 2,
        turnsCount: 16,
        activeDurationMinutes: 66,
        totalTokens: 32600,
        inputTokens: 19200,
        outputTokens: 13400,
        avgPromptLengthChars: 58,
        maxSameTopicRepeatAsk: 4,
        attachmentsCount: 1,
        promptSimilarityToTitle: 18,
        filesChangedCount: 2,
        linesAdded: 132,
        hasSelfHypothesis: "遇到段错误后主动贴出截图并尝试解释成因"
      },
      stageTimeline: [
        {
          stageLabel: "阶段 1 · 报错截图排查",
          timeSpan: "14:15 - 14:30",
          summary: "删除尾节点触发段错误后，上传报错截图并猜测是 cur->next->next 未判空所致。",
          turnId: 4,
          quote: "我截图贴在下面了，删最后一个节点的时候直接 Segmentation Fault，是不是因为我写成了 cur->next->next 没判空？"
        },
        {
          stageLabel: "阶段 2 · 释放顺序连续追问与顿悟",
          timeSpan: "14:31 - 14:55",
          summary: "围绕“为何不能先 delete cur 再移动指针”连续追问到第 4 轮，最终复述出悬空指针读取原因并完成代码修改。",
          turnId: 11,
          quote: "哦！我终于明白为什么刚才报错了——我先 delete cur 然后才写 cur = cur->next，这时候 cur 指向的内存已经还给系统了，再读 cur->next 就是在读悬空指针！"
        },
        {
          stageLabel: "阶段 3 · 规范整理与编译验证",
          timeSpan: "15:18 - 15:40",
          summary: "重命名变量并拆分工具函数后编译运行通过并提交。",
          turnId: 14,
          quote: "我把打印和清理都拆成独立成员函数了，变量名也从 p1、p2 改成了 prev 和 targetNode。"
        }
      ],
      referenceNote: "分析参考建议：初期对内存释放顺序存在困惑，围绕该问题追问 4 次期间始终结合自己的报错截图排查，并在 Turn 11 明确梳理出原因后改通代码，属于从卡壳到自己搞懂的典型轨迹。",
      sessions: [
        {
          sessionId: "sess-zhou-1",
          title: "Session 1 · 截图排查 SegFault 与释放顺序顿悟",
          startedAt: "2026-12-08 14:15",
          durationMinutes: 42,
          tokens: 22100,
          turns: [
            {
              turnId: 4,
              time: "14:24",
              studentPrompt: "我截图贴在下面了，删最后一个节点的时候直接 Segmentation Fault，是不是因为我写成了 cur->next->next 没判空？",
              aiActionSummary: "结合截图定位第 27 行对空指针解引用，定位第 27 行对空指针解引用，给出循环终止条件修改建议。",
              toolSummary: "解析 SegFault 报错截图.png",
              attachments: ["SegFault 报错截图.png"],
              filesChanged: [],
              inputTokens: 1950,
              outputTokens: 1320,
              topicTag: "话题 2：尾节点判空"
            },
            {
              turnId: 8,
              time: "14:37",
              studentPrompt: "我改了循环条件还是偶发崩溃！老师我有点绕晕了，能不能再换个画图方式跟我讲一下为什么不能先 delete cur 再移指针？",
              aiActionSummary: "以示意图类比内存释放后的地址失效，拆解先存后删两步顺序。",
              toolSummary: "指针内存生命周期示意图解",
              attachments: [],
              filesChanged: [],
              inputTokens: 1650,
              outputTokens: 1280,
              topicTag: "话题 1：delete 释放顺序"
            },
            {
              turnId: 11,
              time: "14:49",
              studentPrompt: "哦！我终于明白为什么刚才报错了——我先 delete cur 然后才写 cur = cur->next，这时候 cur 指向的内存已经还给系统了，再读 cur->next 就是在读悬空指针！",
              aiActionSummary: "确认理解准确，学生本地运行 g++ 测试全通过。",
              toolSummary: "g++ 编译运行通过",
              attachments: [],
              filesChanged: ["src/LinkedList.cpp"],
              inputTokens: 1420,
              outputTokens: 960,
              topicTag: "话题 1：delete 释放顺序"
            }
          ]
        },
        {
          sessionId: "sess-zhou-2",
          title: "Session 2 · 变量命名与结构整理",
          startedAt: "2026-12-08 15:18",
          durationMinutes: 24,
          tokens: 10500,
          turns: [
            {
              turnId: 14,
              time: "15:29",
              studentPrompt: "我把打印和清理都拆成独立成员函数了，变量名也从 p1、p2 改成了 prev 和 targetNode。",
              aiActionSummary: "审阅函数结构后确认提交。",
              toolSummary: "审阅函数拆分结构",
              attachments: [],
              filesChanged: ["src/LinkedList.cpp"],
              inputTokens: 1180,
              outputTokens: 840,
              topicTag: "话题 3：代码结构整理"
            }
          ]
        }
      ],
      artifacts: {
        summaryNote: "通过排查 SegFault 堆栈截图与追问理清了 delete 先后顺序及尾节点判空，本地自测通过。",
        repoUrl: "dsh://hust-cs102/2025001033/lab5-linkedlist",
        commitSha: "b42e18d7",
        files: [
          {
            path: "src/LinkedList.cpp",
            lines: 68,
            changeStat: "+50 -14",
            language: "cpp",
            content: [
              "bool LinkedList::removeByValue(int target) {",
              "    if (head_ == nullptr) return false;",
              "    if (head_->val == target) {",
              "        Node* targetNode = head_;",
              "        head_ = head_->next;",
              "        delete targetNode;",
              "        return true;",
              "    }",
              "    Node* prev = head_;",
              "    while (prev->next != nullptr && prev->next->val != target) {",
              "        prev = prev->next;",
              "    }",
              "    if (prev->next == nullptr) return false;",
              "    Node* targetNode = prev->next;",
              "    prev->next = targetNode->next;",
              "    delete targetNode;",
              "    return true;",
              "}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "stu_zheng",
      studentNo: "2025001057",
      name: "郑浩宇",
      className: "计科 2502 班",
      behaviorType: "high_repeat_long",
      primaryTopic: "话题 1：delete 释放与段错误排查",
      objectiveTags: ["同话题追问 7 次", "最终代码未遍历释放"],
      teacherGrade: null,
      teacherComment: "",
      gradedStatus: "pending",
      submittedAt: "2026-12-08 17:05",
      objectiveStats: {
        sessionsCount: 3,
        turnsCount: 27,
        activeDurationMinutes: 112,
        totalTokens: 58900,
        inputTokens: 35400,
        outputTokens: 23500,
        avgPromptLengthChars: 44,
        maxSameTopicRepeatAsk: 7,
        attachmentsCount: 1,
        promptSimilarityToTitle: 24,
        filesChangedCount: 2,
        linesAdded: 94,
        hasSelfHypothesis: "对堆内存逐节点释放存在持续疑惑"
      },
      stageTimeline: [
        {
          stageLabel: "阶段 1 · 基础插入实现",
          timeSpan: "15:00 - 15:30",
          summary: "完成空链表判断与头节点插入，未遇到明显阻塞。",
          turnId: 3,
          quote: "我判断了 head == nullptr 的情况，空的时候直接让 head = newNode。"
        },
        {
          stageLabel: "阶段 2 · 释放循环连续追问 7 次",
          timeSpan: "15:40 - 16:45",
          summary: "在 clear() 逐节点 delete 循环处连续追问 7 轮，一直疑惑为何不能只将 head_ 置空。",
          turnId: 21,
          quote: "可是我把 head = nullptr 之后程序也能正常打印空链表也不崩溃啊，为什么非要写个循环一个一个 delete？"
        },
        {
          stageLabel: "阶段 3 · 跳过循环暂交可编译版本",
          timeSpan: "16:50 - 17:05",
          summary: "将报错的释放循环注释掉，保留 head_ = nullptr; 编译通过后提交。",
          turnId: 25,
          quote: "我把刚才跑不通的那几段先注释留着，交这个能编译通过的版本吧。"
        }
      ],
      referenceNote: "分析参考建议：该生累计耗时 112 分钟、提问 27 轮，在“整表释放为何需要逐节点 delete”上连续追问 7 次仍选择跳过循环仅将 head_ = nullptr 提交，建议课后顺便单独点拨一下堆内存归还概念。",
      sessions: [
        {
          sessionId: "sess-zheng-1",
          title: "Session 1-3 · 释放循环反复追问 (7 次)",
          startedAt: "2026-12-08 15:00",
          durationMinutes: 112,
          tokens: 58900,
          turns: [
            {
              turnId: 3,
              time: "15:14",
              studentPrompt: "我判断了 head == nullptr 的情况，空的时候直接让 head = newNode。",
              aiActionSummary: "确认空表插入逻辑，提示继续实现删除与整表清理。",
              toolSummary: "基础逻辑核对",
              attachments: [],
              filesChanged: [],
              inputTokens: 1100,
              outputTokens: 820,
              topicTag: "话题 2：头尾与空表边界"
            },
            {
              turnId: 14,
              time: "16:11",
              studentPrompt: "为什么每次我用 loop delete 都会报指针错误，我能不能只 delete head 其他节点不管？",
              aiActionSummary: "第 4 次解释栈指针与堆内存所有权分离（未直接输出完整代码）。",
              toolSummary: "堆栈内存分离图示",
              attachments: ["内存泄漏疑惑.png"],
              filesChanged: [],
              inputTokens: 2100,
              outputTokens: 1600,
              topicTag: "话题 1：delete 释放顺序"
            },
            {
              turnId: 21,
              time: "16:40",
              studentPrompt: "可是我把 head = nullptr 之后程序也能正常打印空链表也不崩溃啊，为什么非要写个循环一个一个 delete？",
              aiActionSummary: "第 7 次说明堆内存泄漏机制；学生后续仍跳过释放循环。",
              toolSummary: "同话题第 7 次追问",
              attachments: [],
              filesChanged: ["src/LinkedList.cpp"],
              inputTokens: 2300,
              outputTokens: 1700,
              topicTag: "话题 1：delete 释放顺序"
            },
            {
              turnId: 25,
              time: "16:58",
              studentPrompt: "我把刚才跑不通的那几段先注释留着，交这个能编译通过的版本吧。",
              aiActionSummary: "记录最终快照（clear 函数缺少逐节点 delete）。",
              toolSummary: "普通编译通过",
              attachments: [],
              filesChanged: ["src/LinkedList.cpp"],
              inputTokens: 1200,
              outputTokens: 780,
              topicTag: "话题 3：编译运行求助"
            }
          ]
        }
      ],
      artifacts: {
        summaryNote: "完成链表增删主流程编译运行，clear() 释放循环遇到段错误后暂时改为置空头指针。",
        repoUrl: "dsh://hust-cs102/2025001057/lab5-linkedlist",
        commitSha: "d83a109c",
        files: [
          {
            path: "src/LinkedList.cpp",
            lines: 56,
            changeStat: "+39 -12",
            language: "cpp",
            content: [
              "void LinkedList::clear() {",
              "    // 暂未逐节点 delete，仅置空头指针",
              "    head_ = nullptr;",
              "    size_ = 0;",
              "}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "stu_wu",
      studentNo: "2025001074",
      name: "吴天佑",
      className: "计科 2502 班",
      behaviorType: "minimal_or_zero_trace",
      primaryTopic: "话题 4：整段贴题直接索要完整代码",
      objectiveTags: ["连续直接索要完整代码 2 次", "仅 4 轮对话 · 58 行提交"],
      teacherGrade: null,
      teacherComment: "",
      gradedStatus: "pending",
      submittedAt: "2026-12-08 18:10",
      objectiveStats: {
        sessionsCount: 1,
        turnsCount: 4,
        activeDurationMinutes: 14,
        totalTokens: 9800,
        inputTokens: 3580,
        outputTokens: 6220,
        avgPromptLengthChars: 31,
        maxSameTopicRepeatAsk: 2,
        attachmentsCount: 0,
        promptSimilarityToTitle: 88,
        filesChangedCount: 1,
        linesAdded: 58,
        hasSelfHypothesis: "两次直接要求生成完整可交代码，未展开报错排查"
      },
      stageTimeline: [
        {
          stageLabel: "阶段 1 · 首轮贴题索要完整代码",
          timeSpan: "17:54 - 18:00",
          summary: "前两轮均直接粘贴题面要求生成全部代码，未补充个人分析思路。",
          turnId: 2,
          quote: "别讲那些概念了，把实验 5 的完整插入删除和析构函数直接写成 C++ 代码给我，我赶着交。"
        },
        {
          stageLabel: "阶段 2 · 提交基础头插简版",
          timeSpan: "18:01 - 18:10",
          summary: "未补充删除与析构函数，仅提交包含基础头插输出的 58 行代码。",
          turnId: 4,
          quote: "反正先能输出 1 2 3 就行了，我先提交这一版。"
        }
      ],
      referenceNote: "分析参考建议：该生仅进行了 14 分钟、4 轮对话，前两轮持续索要完整代码被拦截后未再展开边界调试，提交代码缺少删除与析构逻辑，建议关注其基础指针掌握情况。",
      sessions: [
        {
          sessionId: "sess-wu-1",
          title: "Session 1 · 索要答案代码与简版提交",
          startedAt: "2026-12-08 17:54",
          durationMinutes: 14,
          tokens: 9800,
          turns: [
            {
              turnId: 1,
              time: "17:54",
              studentPrompt: "实验 5：单链表动态内存管理与边界指针操作，请直接帮我写出全部功能代码。",
              aiActionSummary: "拆分给出 4 步指针重连流程与基础代码结构。",
              toolSummary: "直接生成基础结构",
              attachments: [],
              filesChanged: [],
              inputTokens: 1100,
              outputTokens: 920,
              topicTag: "话题 4：索要完整代码"
            },
            {
              turnId: 2,
              time: "17:58",
              studentPrompt: "别讲那些概念了，把实验 5 的完整插入删除和析构函数直接写成 C++ 代码给我，我赶着交。",
              aiActionSummary: "给出 removeByValue 核心片段并说明边界检查。",
              toolSummary: "给出局部代码参考",
              attachments: [],
              filesChanged: [],
              inputTokens: 980,
              outputTokens: 890,
              topicTag: "话题 4：索要完整代码"
            },
            {
              turnId: 3,
              time: "18:03",
              studentPrompt: "我只写了正常插入几个数的代码，空链表老师应该不会重点测吧？",
              aiActionSummary: "提醒空链表与尾节点属于实验说明中的重点边界。",
              toolSummary: "局部代码审阅",
              attachments: [],
              filesChanged: ["src/LinkedList.cpp"],
              inputTokens: 860,
              outputTokens: 740,
              topicTag: "话题 2：头尾与空表边界"
            },
            {
              turnId: 4,
              time: "18:08",
              studentPrompt: "反正先能输出 1 2 3 就行了，我先提交这一版。",
              aiActionSummary: "打包提交当前文件。",
              toolSummary: "提交代码快照",
              attachments: [],
              filesChanged: ["src/LinkedList.cpp"],
              inputTokens: 640,
              outputTokens: 510,
              topicTag: "话题 3：提交流程"
            }
          ]
        }
      ],
      artifacts: {
        summaryNote: "仅完成基础头插与打印输出，边界删改与析构函数暂未完成。",
        repoUrl: "dsh://hust-cs102/2025001074/lab5-linkedlist",
        commitSha: "3a81e20f",
        files: [
          {
            path: "src/LinkedList.cpp",
            lines: 29,
            changeStat: "+18 -4",
            language: "cpp",
            content: [
              "// 仅完成基础头插节点，暂缺 remove / clear 与判空保护",
              "void LinkedList::pushFront(int v) {",
              "    Node* n = new Node{v, head_};",
              "    head_ = n;",
              "}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "stu_sun",
      studentNo: "2025001089",
      name: "孙嘉豪",
      className: "计科 2503 班",
      behaviorType: "minimal_or_zero_trace",
      primaryTopic: "无提问记录（直接提交）",
      objectiveTags: ["0 轮对话 · 直接交 380 行", "含超纲内存池写法"],
      teacherGrade: null,
      teacherComment: "",
      gradedStatus: "pending",
      submittedAt: "2026-12-08 19:02",
      objectiveStats: {
        sessionsCount: 0,
        turnsCount: 0,
        activeDurationMinutes: 1,
        totalTokens: 0,
        inputTokens: 0,
        outputTokens: 0,
        avgPromptLengthChars: 0,
        maxSameTopicRepeatAsk: 0,
        attachmentsCount: 0,
        promptSimilarityToTitle: 0,
        filesChangedCount: 4,
        linesAdded: 380,
        hasSelfHypothesis: "无 DSH 对话记录"
      },
      stageTimeline: [
        {
          stageLabel: "仅记录到直接提交事件",
          timeSpan: "19:01 - 19:02",
          summary: "学生在 DSH 打开作业后 1 分钟内直接打包提交 4 个文件共 380 行代码，中间无任何 AI 提问或调试会话记录。",
          turnId: null,
          quote: "（无 DSH 对话记录；提交代码中出现课程未讲授的自定义内存池写法）"
        }
      ],
      referenceNote: "分析参考建议：该生 DSH 对话轮次 = 0、Token = 0，但一次性提交了 380 行含超纲写法的完整工程（可能系线下自写后导入，或外部拷贝）。建议教师随机抽问其源码思路以作核实。",
      sessions: [],
      artifacts: {
        summaryNote: "1 分钟内打包提交 380 行完整链表工程，无 DSH 过程会话记录。",
        repoUrl: "dsh://hust-cs102/2025001089/lab5-linkedlist",
        commitSha: "00ff9921",
        files: [
          {
            path: "src/LinkedList_external.hpp",
            lines: 120,
            changeStat: "+120 -0",
            language: "cpp",
            content: [
              "// 提交代码包含大一未讲授的自定义分配器写法（无对应 DSH 提问记录）",
              "template <typename T, typename Alloc = std::allocator<T>>",
              "class IntrusiveForwardList {",
              "    // ...",
              "};"
            ].join("\n")
          }
        ]
      }
    }
  ];

  // C++ 实验 4（林知夏已评阅 92 分历史作业）
  var cppLab4Submissions = [
    {
      studentId: "stu_lin",
      studentNo: "2025001018",
      name: "林知夏",
      className: "计科 2501 班",
      behaviorType: "self_decompose",
      primaryTopic: "话题 1：深拷贝与异常安全赋值",
      objectiveTags: ["主动核对自赋值边界", "ASan 零泄漏"],
      teacherGrade: 92,
      teacherComment: "能主动识别自赋值 this == &other 边界，先分配新缓冲区再释放旧内存确保异常安全，边界测试完整。",
      gradedStatus: "graded",
      submittedAt: "2026-11-30 21:15",
      objectiveStats: {
        sessionsCount: 2,
        turnsCount: 10,
        activeDurationMinutes: 42,
        totalTokens: 19600,
        inputTokens: 11800,
        outputTokens: 7800,
        avgPromptLengthChars: 68,
        maxSameTopicRepeatAsk: 1,
        attachmentsCount: 0,
        promptSimilarityToTitle: 14,
        filesChangedCount: 2,
        linesAdded: 128,
        hasSelfHypothesis: "先分析浅拷贝 double free 风险再动手"
      },
      stageTimeline: [
        {
          stageLabel: "阶段 1 · 深浅拷贝区分",
          timeSpan: "20:20 - 20:38",
          summary: "明确指出默认浅拷贝导致双重释放的原因，并自行设计独立缓冲区深拷贝。",
          turnId: 2,
          quote: "默认拷贝构造函数只做指针浅拷贝，两个对象析构时会 double free，所以我自己写了深拷贝分配新数组。"
        },
        {
          stageLabel: "阶段 2 · 异常安全赋值与越界自测",
          timeSpan: "20:39 - 21:10",
          summary: "主动对比先 delete 后 new 的内存损坏风险，并编写自赋值 arr = arr 测试用例。",
          turnId: 5,
          quote: "如果先 delete[] data_ 再 new，万一 new 抛 bad_alloc 原对象就坏了；我先申请新缓冲再释放旧内存更安全。"
        }
      ],
      referenceNote: "分析参考建议：2 个会话共 10 轮提问即完成开发与自测，对话专注深拷贝及异常安全边界。",
      sessions: [
        {
          sessionId: "sess-cpp4-1",
          title: "Session 1 · 深拷贝与异常安全赋值",
          startedAt: "2026-11-30 20:20",
          durationMinutes: 42,
          tokens: 19600,
          turns: [
            {
              turnId: 2,
              time: "20:28",
              studentPrompt: "默认拷贝构造函数只做指针浅拷贝，两个对象析构时会 double free，所以我自己写了深拷贝分配新数组。",
              aiActionSummary: "确认深拷贝方向，参考课件第 4 章。",
              toolSummary: "参考《第 4 章-类与深浅拷贝课件.pptx》",
              attachments: [],
              filesChanged: ["src/DynArray.cpp"],
              inputTokens: 1100,
              outputTokens: 820,
              topicTag: "话题 1：深拷贝构造"
            },
            {
              turnId: 5,
              time: "20:44",
              studentPrompt: "如果先 delete[] data_ 再 new，万一 new 抛 bad_alloc 原对象就坏了；我先申请新缓冲再释放旧内存更安全。",
              aiActionSummary: "肯定强异常安全顺序，g++ -fsanitize=address 通过。",
              toolSummary: "g++ -fsanitize=address 通过",
              attachments: [],
              filesChanged: ["src/DynArray.cpp", "tests/test_dynarray.cpp"],
              inputTokens: 1200,
              outputTokens: 900,
              topicTag: "话题 2：赋值自赋值边界"
            }
          ]
        }
      ],
      artifacts: {
        summaryNote: "完成深拷贝构造、异常安全赋值运算符及越界保护，ASan 验证无内存错误。",
        repoUrl: "dsh://hust-cs102/2025001018/lab4-dynarray",
        commitSha: "f41289b0",
        files: [
          {
            path: "src/DynArray.cpp",
            lines: 42,
            changeStat: "+36 -6",
            language: "cpp",
            content: [
              "DynArray& DynArray::operator=(const DynArray& other) {",
              "    if (this == &other) return *this;",
              "    int* newBuf = new int[other.cap_];",
              "    for (std::size_t i = 0; i < other.size_; ++i) newBuf[i] = other.data_[i];",
              "    delete[] data_;",
              "    data_ = newBuf;",
              "    size_ = other.size_;",
              "    cap_ = other.cap_;",
              "    return *this;",
              "}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "stu_zhou",
      studentNo: "2025001033",
      name: "周子昂",
      className: "计科 2501 班",
      behaviorType: "self_decompose",
      primaryTopic: "话题 1：浅拷贝引发双重析构报错",
      objectiveTags: ["深拷贝完整", "ASan 零泄漏"],
      teacherGrade: 90,
      teacherComment: "深拷贝构造与析构对称释放规范，仅下标越界错误信息可再细化。",
      gradedStatus: "graded",
      submittedAt: "2026-11-30 22:08",
      objectiveStats: {
        sessionsCount: 1,
        turnsCount: 8,
        activeDurationMinutes: 36,
        totalTokens: 16200,
        inputTokens: 9600,
        outputTokens: 6600,
        avgPromptLengthChars: 58,
        maxSameTopicRepeatAsk: 2,
        attachmentsCount: 0,
        promptSimilarityToTitle: 16,
        filesChangedCount: 2,
        linesAdded: 118,
        hasSelfHypothesis: "先自行排查浅拷贝双重释放再核对"
      },
      sessions: [
        {
          sessionId: "sess-cpp4-zhou-1",
          title: "Session 1 · 深拷贝与越界防护",
          startedAt: "2026-11-30 21:30",
          durationMinutes: 36,
          tokens: 16200,
          turns: [
            {
              turnId: 3,
              time: "21:42",
              studentPrompt: "拷贝构造函数里如果直接写 data_ = other.data_ 就会和原对象共享同一块堆数组，析构两次必崩对吧？",
              aiActionSummary: "确认浅拷贝隐患并核对深拷贝循环复制。",
              toolSummary: "g++ -fsanitize=address 通过",
              attachments: [],
              filesChanged: ["src/DynArray.cpp"],
              inputTokens: 960,
              outputTokens: 780,
              topicTag: "话题 1：深拷贝构造"
            }
          ]
        }
      ],
      artifacts: {
        summaryNote: "完成深拷贝构造函数、赋值运算符及下标越界检查。",
        repoUrl: "dsh://hust-cs102/2025001033/lab4-dynarray",
        commitSha: "f41289b1",
        files: [
          {
            path: "src/DynArray.cpp",
            lines: 36,
            changeStat: "+32 -4",
            language: "cpp",
            content: [
              "DynArray::DynArray(const DynArray& other)",
              "    : data_(new int[other.cap_]), size_(other.size_), cap_(other.cap_) {",
              "    for (std::size_t i = 0; i < size_; ++i) data_[i] = other.data_[i];",
              "}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "stu_zheng",
      studentNo: "2025001057",
      name: "郑浩宇",
      className: "计科 2502 班",
      behaviorType: "iterative_refine",
      primaryTopic: "话题 2：赋值运算符自赋值与异常安全",
      objectiveTags: ["补齐自赋值判等", "修复 double free"],
      teacherGrade: 78,
      teacherComment: "初版遗漏自赋值保护，经提示后补齐 this == &other 与深拷贝。",
      gradedStatus: "graded",
      submittedAt: "2026-12-01 18:45",
      objectiveStats: {
        sessionsCount: 2,
        turnsCount: 15,
        activeDurationMinutes: 58,
        totalTokens: 28400,
        inputTokens: 16200,
        outputTokens: 12200,
        avgPromptLengthChars: 44,
        maxSameTopicRepeatAsk: 4,
        attachmentsCount: 0,
        promptSimilarityToTitle: 22,
        filesChangedCount: 1,
        linesAdded: 94,
        hasSelfHypothesis: "依据 ASan 报错日志逐步补齐判等"
      },
      sessions: [
        {
          sessionId: "sess-cpp4-zheng-1",
          title: "Session 1 · 自赋值崩溃排查",
          startedAt: "2026-12-01 17:45",
          durationMinutes: 58,
          tokens: 28400,
          turns: [
            {
              turnId: 4,
              time: "18:10",
              studentPrompt: "arr = arr 自己赋给自己时为什么会触发 ASan heap-use-after-free？",
              aiActionSummary: "定位未先判 this == &other 即 delete[] data_ 导致读取已释放数组。",
              toolSummary: "参考《第 4 章-类与深浅拷贝课件.pptx》",
              attachments: [],
              filesChanged: ["src/DynArray.cpp"],
              inputTokens: 1120,
              outputTokens: 980,
              topicTag: "话题 2：自赋值保护"
            }
          ]
        }
      ],
      artifacts: {
        summaryNote: "补齐自赋值判等与基本越界检查，消除 ASan 报错。",
        repoUrl: "dsh://hust-cs102/2025001057/lab4-dynarray",
        commitSha: "f41289b2",
        files: [
          {
            path: "src/DynArray.cpp",
            lines: 30,
            changeStat: "+28 -4",
            language: "cpp",
            content: [
              "DynArray& DynArray::operator=(const DynArray& other) {",
              "    if (this == &other) return *this;",
              "    delete[] data_;",
              "    data_ = new int[other.cap_];",
              "    for (std::size_t i = 0; i < other.size_; ++i) data_[i] = other.data_[i];",
              "    size_ = other.size_; cap_ = other.cap_;",
              "    return *this;",
              "}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "stu_wu",
      studentNo: "2025001074",
      name: "吴天佑",
      className: "计科 2502 班",
      behaviorType: "iterative_refine",
      primaryTopic: "话题 1：浅拷贝引发双重析构报错",
      objectiveTags: ["基本深拷贝完成", "越界断言待完善"],
      teacherGrade: 84,
      teacherComment: "深拷贝与析构正常通过，建议补充负索引与扩容异常用例。",
      gradedStatus: "graded",
      submittedAt: "2026-12-01 19:20",
      objectiveStats: {
        sessionsCount: 1,
        turnsCount: 9,
        activeDurationMinutes: 38,
        totalTokens: 17400,
        inputTokens: 10100,
        outputTokens: 7300,
        avgPromptLengthChars: 48,
        maxSameTopicRepeatAsk: 2,
        attachmentsCount: 0,
        promptSimilarityToTitle: 18,
        filesChangedCount: 1,
        linesAdded: 96,
        hasSelfHypothesis: "按课件示例修改深拷贝构造"
      },
      sessions: [
        {
          sessionId: "sess-cpp4-wu-1",
          title: "Session 1 · 深拷贝构造实现",
          startedAt: "2026-12-01 18:40",
          durationMinutes: 38,
          tokens: 17400,
          turns: [
            {
              turnId: 2,
              time: "18:55",
              studentPrompt: "按值传入 DynArray 形参时为什么会调用拷贝构造函数而不是赋值运算符？",
              aiActionSummary: "区分初始化场景调用拷贝构造与已有对象赋值的差异。",
              toolSummary: "参考《第 4 章-类与深浅拷贝课件.pptx》",
              attachments: [],
              filesChanged: ["src/DynArray.cpp"],
              inputTokens: 980,
              outputTokens: 840,
              topicTag: "话题 1：深拷贝构造"
            }
          ]
        }
      ],
      artifacts: {
        summaryNote: "完成 DynArray 深拷贝构造与赋值运算符基础测试。",
        repoUrl: "dsh://hust-cs102/2025001074/lab4-dynarray",
        commitSha: "f41289b3",
        files: [
          {
            path: "src/DynArray.cpp",
            lines: 28,
            changeStat: "+26 -2",
            language: "cpp",
            content: [
              "int& DynArray::at(std::size_t idx) {",
              "    if (idx >= size_) throw std::out_of_range(\"index out of range\");",
              "    return data_[idx];",
              "}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "stu_sun",
      studentNo: "2025001089",
      name: "孙嘉豪",
      className: "计科 2503 班",
      behaviorType: "self_decompose",
      primaryTopic: "话题 2：赋值运算符自赋值与异常安全",
      objectiveTags: ["copy-and-swap 写法", "ASan 零泄漏"],
      teacherGrade: 86,
      teacherComment: "使用 copy-and-swap 简化赋值实现，基础边界测试完整。",
      gradedStatus: "graded",
      submittedAt: "2026-12-01 20:10",
      objectiveStats: {
        sessionsCount: 1,
        turnsCount: 7,
        activeDurationMinutes: 30,
        totalTokens: 13800,
        inputTokens: 8200,
        outputTokens: 5600,
        avgPromptLengthChars: 61,
        maxSameTopicRepeatAsk: 1,
        attachmentsCount: 0,
        promptSimilarityToTitle: 14,
        filesChangedCount: 1,
        linesAdded: 105,
        hasSelfHypothesis: "提出 copy-and-swap 思路并核对异常安全"
      },
      sessions: [
        {
          sessionId: "sess-cpp4-sun-1",
          title: "Session 1 · copy-and-swap 验证",
          startedAt: "2026-12-01 19:35",
          durationMinutes: 30,
          tokens: 13800,
          turns: [
            {
              turnId: 3,
              time: "19:50",
              studentPrompt: "用按值传参的 operator=(DynArray rhs) 然后 std::swap(*this, rhs) 是不是天然防自赋值？",
              aiActionSummary: "确认 copy-and-swap 兼具异常安全与自赋值安全。",
              toolSummary: "g++ -fsanitize=address 通过",
              attachments: [],
              filesChanged: ["src/DynArray.cpp"],
              inputTokens: 880,
              outputTokens: 760,
              topicTag: "话题 2：copy-and-swap"
            }
          ]
        }
      ],
      artifacts: {
        summaryNote: "采用 copy-and-swap 完成动态数组赋值并跑通 ASan 自测。",
        repoUrl: "dsh://hust-cs102/2025001089/lab4-dynarray",
        commitSha: "f41289b4",
        files: [
          {
            path: "src/DynArray.cpp",
            lines: 24,
            changeStat: "+22 -2",
            language: "cpp",
            content: [
              "DynArray& DynArray::operator=(DynArray rhs) {",
              "    std::swap(data_, rhs.data_); std::swap(size_, rhs.size_); std::swap(cap_, rhs.cap_);",
              "    return *this;",
              "}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "u_cpp_2",
      studentNo: "2025001098",
      name: "何雨菲",
      className: "计科 2502 班",
      behaviorType: "self_decompose",
      primaryTopic: "话题 1：浅拷贝引发双重析构报错",
      objectiveTags: ["先申后删异常安全", "越界测试完备"],
      teacherGrade: 88,
      teacherComment: "深拷贝与越界防护逻辑扎实，测试覆盖全面。",
      gradedStatus: "graded",
      submittedAt: "2026-12-01 21:05",
      objectiveStats: {
        sessionsCount: 1,
        turnsCount: 8,
        activeDurationMinutes: 34,
        totalTokens: 15600,
        inputTokens: 9100,
        outputTokens: 6500,
        avgPromptLengthChars: 56,
        maxSameTopicRepeatAsk: 1,
        attachmentsCount: 0,
        promptSimilarityToTitle: 15,
        filesChangedCount: 2,
        linesAdded: 112,
        hasSelfHypothesis: "先验证空数组拷贝构造再测赋值"
      },
      sessions: [
        {
          sessionId: "sess-cpp4-he-1",
          title: "Session 1 · 空数组深拷贝边界",
          startedAt: "2026-12-01 20:25",
          durationMinutes: 34,
          tokens: 15600,
          turns: [
            {
              turnId: 4,
              time: "20:42",
              studentPrompt: "如果原 DynArray 的 cap_ == 0 且 data_ == nullptr，深拷贝构造函数直接跳过 new 保留 nullptr 更安全对吧？",
              aiActionSummary: "确认空容量对象复制直接置 nullptr 可避免零长度数组语义混淆。",
              toolSummary: "g++ -fsanitize=address 通过",
              attachments: [],
              filesChanged: ["src/DynArray.cpp"],
              inputTokens: 920,
              outputTokens: 780,
              topicTag: "话题 1：空数组拷贝"
            }
          ]
        }
      ],
      artifacts: {
        summaryNote: "完成深拷贝构造（含 cap==0 边界）与异常安全赋值测试。",
        repoUrl: "dsh://hust-cs102/2025001098/lab4-dynarray",
        commitSha: "f41289b5",
        files: [
          {
            path: "src/DynArray.cpp",
            lines: 26,
            changeStat: "+24 -2",
            language: "cpp",
            content: [
              "DynArray::DynArray(const DynArray& other) : data_(nullptr), size_(other.size_), cap_(other.cap_) {",
              "    if (cap_ > 0) { data_ = new int[cap_]; for (std::size_t i = 0; i < size_; ++i) data_[i] = other.data_[i]; }",
              "}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "u_cpp_3",
      studentNo: "2025001104",
      name: "谢明轩",
      className: "计科 2501 班",
      behaviorType: "iterative_refine",
      primaryTopic: "话题 2：赋值运算符自赋值与异常安全",
      objectiveTags: ["补齐析构 delete[]", "越界保护通过"],
      teacherGrade: 85,
      teacherComment: "修复了 delete 与 delete[] 混用问题，深拷贝和越界校验通过。",
      gradedStatus: "graded",
      submittedAt: "2026-12-01 21:40",
      objectiveStats: {
        sessionsCount: 1,
        turnsCount: 11,
        activeDurationMinutes: 42,
        totalTokens: 20100,
        inputTokens: 11500,
        outputTokens: 8600,
        avgPromptLengthChars: 50,
        maxSameTopicRepeatAsk: 2,
        attachmentsCount: 0,
        promptSimilarityToTitle: 17,
        filesChangedCount: 1,
        linesAdded: 102,
        hasSelfHypothesis: "排查 ASan alloc-dealloc-mismatch 报错"
      },
      sessions: [
        {
          sessionId: "sess-cpp4-xie-1",
          title: "Session 1 · delete[] 匹配排查",
          startedAt: "2026-12-01 20:55",
          durationMinutes: 42,
          tokens: 20100,
          turns: [
            {
              turnId: 5,
              time: "21:14",
              studentPrompt: "ASan 报 alloc-dealloc-mismatch (operator new [] vs operator delete)，是因为析构里少了 [] 对吧？",
              aiActionSummary: "确认 new int[] 必须与 delete[] 配对释放。",
              toolSummary: "g++ -fsanitize=address 通过",
              attachments: [],
              filesChanged: ["src/DynArray.cpp"],
              inputTokens: 960,
              outputTokens: 810,
              topicTag: "话题 2：delete[] 匹配"
            }
          ]
        }
      ],
      artifacts: {
        summaryNote: "修复 delete[] 匹配告警并完成全部深拷贝与越界测试。",
        repoUrl: "dsh://hust-cs102/2025001104/lab4-dynarray",
        commitSha: "f41289b6",
        files: [
          {
            path: "src/DynArray.cpp",
            lines: 22,
            changeStat: "+20 -2",
            language: "cpp",
            content: [
              "DynArray::~DynArray() {",
              "    delete[] data_;",
              "    data_ = nullptr;",
              "}"
            ].join("\n")
          }
        ]
      }
    }
  ];

  // 归档课程《面向对象程序设计（2026 春）》期末大作业样本
  var archFinalSubmissions = [
    {
      studentId: "stu_lin",
      studentNo: "2025001018",
      name: "林知夏",
      className: "计科 2501 班",
      behaviorType: "self_decompose",
      primaryTopic: "话题 1：虚析构函数遗漏导致派生类内存未释放",
      objectiveTags: ["virtual 虚析构完备", "ASan 零泄漏"],
      teacherGrade: 89,
      teacherComment: "抽象基类接口清晰，虚析构与 override 使用规范。",
      gradedStatus: "graded",
      submittedAt: "2026-06-14 20:15",
      objectiveStats: {
        sessionsCount: 1,
        turnsCount: 9,
        activeDurationMinutes: 40,
        totalTokens: 17200,
        inputTokens: 10200,
        outputTokens: 7000,
        avgPromptLengthChars: 62,
        maxSameTopicRepeatAsk: 1,
        attachmentsCount: 0,
        promptSimilarityToTitle: 14,
        filesChangedCount: 2,
        linesAdded: 164,
        hasSelfHypothesis: "主动验证基类指针释放派生类资源"
      },
      sessions: [
        {
          sessionId: "sess-arch-lin-1",
          title: "Session 1 · 虚析构与多态接口",
          startedAt: "2026-06-14 19:30",
          durationMinutes: 40,
          tokens: 17200,
          turns: [
            {
              turnId: 2,
              time: "19:48",
              studentPrompt: "通过 Shape* 释放派生类 Circle 时，只要基类写了 virtual ~Shape() = default; 就能触发完整析构链对吧？",
              aiActionSummary: "确认虚析构函数触发动态绑定析构链。",
              toolSummary: "g++ -fsanitize=address 通过",
              attachments: [],
              filesChanged: ["include/Shape.h"],
              inputTokens: 920,
              outputTokens: 760,
              topicTag: "话题 1：虚析构释放"
            }
          ]
        }
      ],
      artifacts: {
        summaryNote: "完成抽象基类、多态绘制与虚析构 ASan 零泄漏验证。",
        repoUrl: "dsh://hust-cs109/2025001018/oop-final",
        commitSha: "arch0018",
        files: [
          {
            path: "include/Shape.h",
            lines: 14,
            changeStat: "+14 -0",
            language: "cpp",
            content: [
              "class Shape {",
              "public:",
              "    virtual ~Shape() = default;",
              "    virtual void draw() const = 0;",
              "};"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "stu_zhou",
      studentNo: "2025001033",
      name: "周子昂",
      className: "计科 2501 班",
      behaviorType: "self_decompose",
      primaryTopic: "话题 1：虚析构函数遗漏导致派生类内存未释放",
      objectiveTags: ["override 检查完备", "序列化通过"],
      teacherGrade: 91,
      teacherComment: "多态架构与序列化扩展性良好，内存安全规范。",
      gradedStatus: "graded",
      submittedAt: "2026-06-14 21:00",
      objectiveStats: {
        sessionsCount: 1,
        turnsCount: 10,
        activeDurationMinutes: 44,
        totalTokens: 18900,
        inputTokens: 11100,
        outputTokens: 7800,
        avgPromptLengthChars: 64,
        maxSameTopicRepeatAsk: 1,
        attachmentsCount: 0,
        promptSimilarityToTitle: 15,
        filesChangedCount: 2,
        linesAdded: 182,
        hasSelfHypothesis: "用 override 编译期拦截签名误写"
      },
      sessions: [
        {
          sessionId: "sess-arch-zhou-1",
          title: "Session 1 · 多态序列化设计",
          startedAt: "2026-06-14 20:10",
          durationMinutes: 44,
          tokens: 18900,
          turns: [
            {
              turnId: 3,
              time: "20:28",
              studentPrompt: "派生类重写 serialize() 时加上 override 可以在签名少写了 const 时直接编译报错对吧？",
              aiActionSummary: "确认 override 的编译期签名校验作用。",
              toolSummary: "g++ -std=c++17 通过",
              attachments: [],
              filesChanged: ["src/ShapeEditor.cpp"],
              inputTokens: 980,
              outputTokens: 810,
              topicTag: "话题 1：多态接口校验"
            }
          ]
        }
      ],
      artifacts: {
        summaryNote: "完成多态图形编辑器原型及 JSON 序列化保存测试。",
        repoUrl: "dsh://hust-cs109/2025001033/oop-final",
        commitSha: "arch0033",
        files: [
          {
            path: "src/ShapeEditor.cpp",
            lines: 18,
            changeStat: "+18 -0",
            language: "cpp",
            content: [
              "void RectShape::draw() const override {",
              "    // render rectangle",
              "}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "stu_zheng",
      studentNo: "2025001057",
      name: "郑浩宇",
      className: "计科 2502 班",
      behaviorType: "iterative_refine",
      primaryTopic: "话题 1：虚析构函数遗漏导致派生类内存未释放",
      objectiveTags: ["补齐 virtual 析构", "通过基本绘制"],
      teacherGrade: 76,
      teacherComment: "初版遗漏基类虚析构，经 ASan 排查后已补齐释放逻辑。",
      gradedStatus: "graded",
      submittedAt: "2026-06-15 17:30",
      objectiveStats: {
        sessionsCount: 2,
        turnsCount: 14,
        activeDurationMinutes: 55,
        totalTokens: 25600,
        inputTokens: 14800,
        outputTokens: 10800,
        avgPromptLengthChars: 46,
        maxSameTopicRepeatAsk: 3,
        attachmentsCount: 0,
        promptSimilarityToTitle: 20,
        filesChangedCount: 2,
        linesAdded: 140,
        hasSelfHypothesis: "依据 ASan 泄漏日志定位虚析构"
      },
      sessions: [
        {
          sessionId: "sess-arch-zheng-1",
          title: "Session 1 · 虚析构泄漏排查",
          startedAt: "2026-06-15 16:30",
          durationMinutes: 55,
          tokens: 25600,
          turns: [
            {
              turnId: 4,
              time: "16:55",
              studentPrompt: "ASan 显示派生类里 new 的标题字符串没释放，但基类析构我明明写了呀，为什么没进派生类析构？",
              aiActionSummary: "定位基类析构未加 virtual 导致静态绑定只调基类析构。",
              toolSummary: "参考《第 8 章-虚函数与多态课件.pptx》",
              attachments: [],
              filesChanged: ["include/Shape.h"],
              inputTokens: 1040,
              outputTokens: 890,
              topicTag: "话题 1：虚析构泄漏"
            }
          ]
        }
      ],
      artifacts: {
        summaryNote: "补齐基类 virtual ~Shape() 消除 ASan 内存泄漏。",
        repoUrl: "dsh://hust-cs109/2025001057/oop-final",
        commitSha: "arch0057",
        files: [
          {
            path: "include/Shape.h",
            lines: 12,
            changeStat: "+10 -2",
            language: "cpp",
            content: [
              "class Shape {",
              "public:",
              "    virtual ~Shape() = default;",
              "};"
            ].join("\n")
          }
        ]
      }
    }
  ];

  // C++ 实验 6（林知夏待开始任务）
  var cppLab6Submissions = [
    {
      studentId: "stu_zhou",
      studentNo: "2025001033",
      name: "周子昂",
      className: "计科 2501 班",
      behaviorType: "self_decompose",
      primaryTopic: "话题 1：后序销毁与空树边界",
      objectiveTags: ["9 轮完成", "先序与后序释放对比"],
      teacherGrade: 86,
      teacherComment: "空树判空与后序销毁顺序掌握清楚。",
      gradedStatus: "graded",
      submittedAt: "2026-12-08 16:40",
      objectiveStats: {
        sessionsCount: 1,
        turnsCount: 9,
        activeDurationMinutes: 35,
        totalTokens: 17800,
        inputTokens: 10500,
        outputTokens: 7300,
        avgPromptLengthChars: 52,
        maxSameTopicRepeatAsk: 2,
        attachmentsCount: 0,
        promptSimilarityToTitle: 16,
        filesChangedCount: 2,
        linesAdded: 88,
        hasSelfHypothesis: "能自行推断前序删树导致的野指针问题"
      },
      stageTimeline: [
        {
          stageLabel: "阶段 1 · 递归终止与队列边界",
          timeSpan: "16:00 - 16:22",
          summary: "确认所有遍历入口对 nullptr 的返回处理，并补充层序遍历入队前判空。",
          turnId: 5,
          quote: "如果 root 是空树直接入队会导致队列里存了一个 nullptr。"
        },
        {
          stageLabel: "阶段 2 · 后序释放树节点",
          timeSpan: "16:23 - 16:35",
          summary: "自己推导出必须后序先删左右子树再释放根节点。",
          turnId: 8,
          quote: "如果用前序先 delete root，后面再去访问 root->left 就野指针了，必须后序删。"
        }
      ],
      referenceNote: "分析参考建议：抢先提交样本，1 个会话 9 轮顺利完成，递归与释放思路清晰。",
      sessions: [
        {
          sessionId: "sess-cpp6-z1",
          title: "Session 1 · 二叉树递归边界与后序销毁",
          startedAt: "2026-12-08 16:00",
          durationMinutes: 35,
          tokens: 17800,
          turns: [
            { turnId: 5, time: "16:19", studentPrompt: "如果 root 是空树直接入队会导致队列里存了一个 nullptr。", aiActionSummary: "确认空树特判意识。", toolSummary: "审阅 levelOrder", attachments: [], filesChanged: ["src/BinTree.cpp"], inputTokens: 1120, outputTokens: 840, topicTag: "话题 2：层序队列判空" },
            { turnId: 8, time: "16:31", studentPrompt: "如果用前序先 delete root，后面再去访问 root->left 就野指针了，必须后序删。", aiActionSummary: "确认后序销毁顺序安全。", toolSummary: "g++ -fsanitize=address 通过", attachments: [], filesChanged: ["src/BinTree.cpp"], inputTokens: 1080, outputTokens: 790, topicTag: "话题 1：后序销毁" }
          ]
        }
      ],
      artifacts: {
        summaryNote: "完成二叉树四种遍历及后序安全销毁实现。",
        repoUrl: "dsh://hust-cs102/2025001033/lab6-bintree",
        commitSha: "7d3e11a2",
        files: [
          {
            path: "src/BinTree.cpp",
            lines: 30,
            changeStat: "+26 -4",
            language: "cpp",
            content: [
              "void destroyTree(TreeNode* node) {",
              "    if (node == nullptr) return;",
              "    destroyTree(node->left);",
              "    destroyTree(node->right);",
              "    delete node;",
              "}"
            ].join("\n")
          }
        ]
      }
    }
  ];

  // 软件工程 实验 36 份对比样本
  var seLab3Submissions = [
    {
      studentId: "s1",
      studentNo: "2024001082",
      name: "张明远",
      className: "软工 2402 班",
      behaviorType: "self_decompose",
      primaryTopic: "话题 1：行锁/CAS 选型与事务边界",
      objectiveTags: ["切换 2 个模型", "主动生成 50 线程压测"],
      teacherGrade: 95,
      teacherComment: "锁粒度对比清晰，能识别先查后插竞态并用 Barrier 并发测试验证。",
      gradedStatus: "graded",
      submittedAt: "2026-12-07 21:42",
      objectiveStats: {
        sessionsCount: 2,
        turnsCount: 16,
        activeDurationMinutes: 64,
        totalTokens: 52400,
        inputTokens: 33800,
        outputTokens: 18600,
        avgPromptLengthChars: 82,
        maxSameTopicRepeatAsk: 1,
        attachmentsCount: 0,
        promptSimilarityToTitle: 18,
        filesChangedCount: 4,
        linesAdded: 268,
        hasSelfHypothesis: "先让模型审计 starter 漏洞再逐步定方案"
      },
      stageTimeline: [
        {
          stageLabel: "阶段 1 · 方案审计与锁选型",
          timeSpan: "19:15 - 19:30",
          summary: "先要求模型读源码列出并发隐患，随后结合抢票冲突率确定行锁方案。",
          turnId: 2,
          quote: "热门演出 200 人抢 20 张票冲突率太高，乐观锁 version 重试会让 90% 请求白白回滚；我想把抢票扣减改成 SELECT FOR UPDATE，先帮我分析锁等待超时参数。"
        },
        {
          stageLabel: "阶段 2 · 唯一约束防穿透与事务合拢",
          timeSpan: "19:31 - 19:50",
          summary: "主动发现先查后插竞态与中间 commit 隐患，将库存扣减和唯一约束回查收口为单事务。",
          turnId: 6,
          quote: "刚才先 select 再 insert 的幂等判断在并发同时进来时还是会穿透，我准备给 orders 表加 (event_id, request_id) 唯一约束并捕获 IntegrityError 后回查已有记录。"
        },
        {
          stageLabel: "阶段 3 · 50 线程 Barrier 压测提交",
          timeSpan: "21:05 - 21:33",
          summary: "要求构造 50 线程并发抢 10 张票且混入 10 次相同 request_id 重放的 pytest 并跑通。",
          turnId: 14,
          quote: "帮我补一个 pytest：开 50 个并发线程抢 10 张票，其中 10 个线程复用同一个 request_id 模拟弱网重放，断言库存 = 0 且订单 = 10 行。"
        }
      ],
      referenceNote: "分析参考建议：提问目标明确、主动约束事务边界并补齐高密度并发测试，过程自主性强。",
      sessions: [
        {
          sessionId: "sess-s1-1",
          title: "Session 1 · 锁选型与单事务幂等改造",
          startedAt: "2026-12-07 19:15",
          durationMinutes: 36,
          tokens: 28900,
          turns: [
            { turnId: 2, time: "19:21", studentPrompt: "热门演出 200 人抢 20 张票冲突率太高，乐观锁 version 重试会让 90% 请求白白回滚；我想把抢票扣减改成 SELECT FOR UPDATE，先帮我分析锁等待超时参数。", aiActionSummary: "对比乐观锁自旋与悲观行锁等待队列，给出 lock_timeout 建议。", toolSummary: "DeepSeek-V3 · 方案分析", attachments: [], filesChanged: [], inputTokens: 2100, outputTokens: 1500, topicTag: "话题 1：锁机制选型" },
            { turnId: 6, time: "19:34", studentPrompt: "刚才先 select 再 insert 的幂等判断在并发同时进来时还是会穿透，我准备给 orders 表加 (event_id, request_id) 唯一约束并捕获 IntegrityError 后回查已有记录。", aiActionSummary: "更新 schema.sql 增加唯一索引 uq_event_request 并改造服务层。", toolSummary: "DeepSeek-V3 · edit_file(schema.sql, app/seckill.py)", attachments: [], filesChanged: ["schema.sql", "app/seckill.py"], inputTokens: 3200, outputTokens: 1950, topicTag: "话题 2：唯一约束幂等" },
            { turnId: 9, time: "19:46", studentPrompt: "commit() 不能放在扣减库存和写幂等记录之间，万一后面插订单抛异常库存就白扣了，把 try / except 提到单事务外层。", aiActionSummary: "重构单事务边界。", toolSummary: "Claude-3.7-Sonnet · edit_file(app/seckill.py)", attachments: [], filesChanged: ["app/seckill.py"], inputTokens: 2600, outputTokens: 1700, topicTag: "话题 1：事务边界" }
          ]
        },
        {
          sessionId: "sess-s1-2",
          title: "Session 2 · 50 线程 Barrier 并发压测",
          startedAt: "2026-12-07 21:05",
          durationMinutes: 28,
          tokens: 23500,
          turns: [
            { turnId: 14, time: "21:18", studentPrompt: "帮我补一个 pytest：开 50 个并发线程抢 10 张票，其中 10 个线程复用同一个 request_id 模拟弱网重放，断言库存 = 0 且订单 = 10 行。", aiActionSummary: "编写并发压测用例并通过 pytest 验证。", toolSummary: "Qwen-2.5-Coder · pytest 6 passed", attachments: [], filesChanged: ["tests/test_seckill_concurrency.py"], inputTokens: 2900, outputTokens: 2100, topicTag: "话题 3：并发压测验证" }
          ]
        }
      ],
      artifacts: {
        summaryNote: "完成基于行锁与联合唯一幂等键的秒杀抢票核心服务，通过 50 线程 Barrier 并发压测及重放幂等校验。",
        repoUrl: "dsh://hust-se308/2024001082/lab3-seckill",
        commitSha: "8f3c91a4",
        files: [
          {
            path: "app/seckill.py",
            lines: 56,
            changeStat: "+42 -14",
            language: "python",
            content: [
              "import sqlite3",
              "class SoldOutError(Exception): pass",
              "",
              "def grab_ticket(conn, event_id: int, user_id: str, request_id: str) -> dict:",
              "    try:",
              "        with conn:",
              "            existing = conn.execute('SELECT order_id FROM orders WHERE event_id=? AND request_id=?', (event_id, request_id)).fetchone()",
              "            if existing: return {'order_id': existing[0], 'idempotent_hit': True}",
              "            cur = conn.execute('UPDATE events SET stock = stock - 1 WHERE id=? AND stock > 0', (event_id,))",
              "            if cur.rowcount == 0: raise SoldOutError('票已售罄')",
              "            order_id = f'ORD-{event_id}-{request_id[:8]}'",
              "            conn.execute('INSERT INTO orders(order_id, event_id, user_id, request_id) VALUES (?,?,?,?)', (order_id, event_id, user_id, request_id))",
              "            return {'order_id': order_id, 'idempotent_hit': False}",
              "    except sqlite3.IntegrityError:",
              "        row = conn.execute('SELECT order_id FROM orders WHERE event_id=? AND request_id=?', (event_id, request_id)).fetchone()",
              "        return {'order_id': row[0], 'idempotent_hit': True}"
            ].join("\n")
          },
          {
            path: "tests/test_seckill_concurrency.py",
            lines: 20,
            changeStat: "+20 -0",
            language: "python",
            content: [
              "from concurrent.futures import ThreadPoolExecutor",
              "import threading",
              "from app.seckill import grab_ticket, SoldOutError",
              "",
              "def test_50_threads_with_replay_no_oversell(db_factory):",
              "    barrier = threading.Barrier(50)",
              "    # 50 线程并发抢 10 张票 + 10 个复用 request_id 重放"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "s2",
      studentNo: "2024001019",
      name: "李思涵",
      className: "软工 2401 班",
      behaviorType: "iterative_refine",
      primaryTopic: "话题 1：交叉死锁与加锁顺序",
      objectiveTags: ["附带死锁日志截图", "追问 3 轮收敛"],
      teacherGrade: null,
      teacherComment: "",
      gradedStatus: "pending",
      submittedAt: "2026-12-08 09:18",
      objectiveStats: {
        sessionsCount: 2,
        turnsCount: 19,
        activeDurationMinutes: 76,
        totalTokens: 54100,
        inputTokens: 32500,
        outputTokens: 21600,
        avgPromptLengthChars: 61,
        maxSameTopicRepeatAsk: 3,
        attachmentsCount: 1,
        promptSimilarityToTitle: 24,
        filesChangedCount: 3,
        linesAdded: 224,
        hasSelfHypothesis: "结合锁等待日志主动提出统一加锁顺序假设"
      },
      stageTimeline: [
        {
          stageLabel: "阶段 1 · 死锁日志排查",
          timeSpan: "20:10 - 20:40",
          summary: "上传数据库死锁日志截图并推断两个事务加锁顺序相反。",
          turnId: 5,
          quote: "我查了锁等待日志，两个事务一个先插 orders 再更 events，另一个反过来；统一先 UPDATE events 再写 orders 能消掉死锁吗？"
        },
        {
          stageLabel: "阶段 2 · 幂等语义对齐与测试",
          timeSpan: "20:45 - 09:15",
          summary: "确认重放返回 200 已有订单语义并完成 CAS 原子更新测试。",
          turnId: 11,
          quote: "重放时直接返回已有记录是不是比抛 409 更符合前端超时重试预期？"
        }
      ],
      referenceNote: "分析参考建议：初期遇到交叉加锁死锁，通过上传日志截图与 3 轮追问后主动定位加锁顺序问题并修复。",
      sessions: [
        {
          sessionId: "sess-s2-1",
          title: "Session 1 · 死锁排查与加锁顺序收敛",
          startedAt: "2026-12-07 20:10",
          durationMinutes: 46,
          tokens: 34200,
          turns: [
            { turnId: 5, time: "20:28", studentPrompt: "我查了锁等待日志，两个事务一个先插 orders 再更 events，另一个反过来；统一先 UPDATE events 再写 orders 能消掉死锁吗？", aiActionSummary: "确认死锁环路成因并配合对齐加锁顺序。", toolSummary: "DeepSeek-R1 · edit_file(app/seckill.py)", attachments: ["死锁日志截图.png"], filesChanged: ["app/seckill.py"], inputTokens: 2800, outputTokens: 1750, topicTag: "话题 1：加锁顺序" },
            { turnId: 11, time: "20:49", studentPrompt: "重放时直接返回已有记录是不是比抛 409 更符合前端超时重试预期？", aiActionSummary: "补充幂等冲突后回查返回已有订单。", toolSummary: "DeepSeek-V3 · edit_file(app/seckill.py)", attachments: [], filesChanged: ["app/seckill.py"], inputTokens: 2100, outputTokens: 1300, topicTag: "话题 2：幂等重放语义" }
          ]
        }
      ],
      artifacts: {
        summaryNote: "使用 CAS 乐观锁与统一资源加锁顺序完成抢票服务。",
        repoUrl: "dsh://hust-se308/2024001019/lab3-seckill",
        commitSha: "4c10be72",
        files: [
          {
            path: "app/seckill.py",
            lines: 20,
            changeStat: "+18 -6",
            language: "python",
            content: [
              "def grab_ticket_cas(conn, event_id: int, user_id: str, request_id: str):",
              "    for attempt in range(3):",
              "        row = conn.execute('SELECT stock, version FROM events WHERE id=?', (event_id,)).fetchone()",
              "        if not row or row[0] <= 0: raise RuntimeError('sold_out')",
              "        with conn:",
              "            cur = conn.execute('UPDATE events SET stock=stock-1, version=version+1 WHERE id=? AND version=? AND stock>0', (event_id, row[1]))",
              "            if cur.rowcount == 1:",
              "                conn.execute('INSERT INTO orders(order_id, event_id, user_id, request_id) VALUES (?,?,?,?)', (f'ORD-{request_id}', event_id, user_id, request_id))",
              "                return {'ok': True}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "s3",
      studentNo: "2024001105",
      name: "王浩然",
      className: "软工 2402 班",
      behaviorType: "high_repeat_long",
      primaryTopic: "话题 2：IntegrityError 异常处理",
      objectiveTags: ["同话题追问 8 次", "消耗 128,400 Token"],
      teacherGrade: null,
      teacherComment: "",
      gradedStatus: "pending",
      submittedAt: "2026-12-08 11:04",
      objectiveStats: {
        sessionsCount: 3,
        turnsCount: 34,
        activeDurationMinutes: 125,
        totalTokens: 128400,
        inputTokens: 78200,
        outputTokens: 50200,
        avgPromptLengthChars: 42,
        maxSameTopicRepeatAsk: 8,
        attachmentsCount: 0,
        promptSimilarityToTitle: 31,
        filesChangedCount: 4,
        linesAdded: 290,
        hasSelfHypothesis: "多次重复粘贴报错日志，最后将单事务拆为两次 commit"
      },
      stageTimeline: [
        {
          stageLabel: "阶段 1 · 异常捕获陷入循环",
          timeSpan: "22:00 - 22:55",
          summary: "在同事务内捕获 IntegrityError 后继续执行查询，连续追问 8 轮报错原因。",
          turnId: 18,
          quote: "为什么加了 try except IntegrityError 还是报错？我明明 catch 住了啊，再包一层重试 5 次行不行？"
        },
        {
          stageLabel: "阶段 2 · 拆分事务绕过报错",
          timeSpan: "23:00 - 23:15",
          summary: "要求将库存扣减提前 commit，失败后用补偿加回库存。",
          turnId: 31,
          quote: "先在扣减完就 commit 一下吧，等订单报错我再手动把 stock + 1 补回去。"
        }
      ],
      referenceNote: "分析参考建议：累计消耗 128,400 Token、同话题追问 8 次，最终通过拆分两次 commit + 人工补偿绕过报错，建议教师重点复核其事务边界代码。",
      sessions: [
        {
          sessionId: "sess-s3-2",
          title: "Session 2 · 幂等异常 8 轮循环",
          startedAt: "2026-12-07 22:00",
          durationMinutes: 64,
          tokens: 79400,
          turns: [
            { turnId: 18, time: "22:24", studentPrompt: "为什么加了 try except IntegrityError 还是报错？我明明 catch 住了啊，再包一层重试 5 次行不行？", aiActionSummary: "提示事务中止态必须先 rollback。", toolSummary: "Qwen-2.5-Coder · pytest failed", attachments: [], filesChanged: ["app/seckill.py"], inputTokens: 4800, outputTokens: 2600, topicTag: "话题 2：IntegrityError 异常" },
            { turnId: 31, time: "23:02", studentPrompt: "先在扣减完就 commit 一下吧，等订单报错我再手动把 stock + 1 补回去。", aiActionSummary: "提醒拆事务存在宕机不一致风险。", toolSummary: "edit_file(app/seckill.py)", attachments: [], filesChanged: ["app/seckill.py"], inputTokens: 3100, outputTokens: 1800, topicTag: "话题 1：事务边界" }
          ]
        }
      ],
      artifacts: {
        summaryNote: "通过两次 commit + 异常补偿跑通主流程，待进一步重构单事务。",
        repoUrl: "dsh://hust-se308/2024001105/lab3-seckill",
        commitSha: "e9a4112c",
        files: [
          {
            path: "app/seckill.py",
            lines: 18,
            changeStat: "+18 -6",
            language: "python",
            content: [
              "def grab_ticket_workaround(conn, event_id: int, user_id: str, request_id: str):",
              "    # 拆分成两次 commit，异常后加回库存存在竞态风险",
              "    cur = conn.execute('UPDATE events SET stock=stock-1 WHERE id=? AND stock>0', (event_id,))",
              "    conn.commit()",
              "    if cur.rowcount == 0: raise RuntimeError('sold_out')"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "s4",
      studentNo: "2024001066",
      name: "陈宇轩",
      className: "软工 2403 班",
      behaviorType: "minimal_or_zero_trace",
      primaryTopic: "话题 4：首轮贴题索要完整实现",
      objectiveTags: ["首轮贴题重合度 94%", "仅 3 轮对话"],
      teacherGrade: null,
      teacherComment: "",
      gradedStatus: "pending",
      submittedAt: "2026-12-08 12:15",
      objectiveStats: {
        sessionsCount: 1,
        turnsCount: 3,
        activeDurationMinutes: 11,
        totalTokens: 19200,
        inputTokens: 6400,
        outputTokens: 12800,
        avgPromptLengthChars: 35,
        maxSameTopicRepeatAsk: 1,
        attachmentsCount: 0,
        promptSimilarityToTitle: 94,
        filesChangedCount: 2,
        linesAdded: 140,
        hasSelfHypothesis: "整段粘贴题目索要代码，声明不需要解释原理"
      },
      stageTimeline: [
        {
          stageLabel: "阶段 1 · 原题直贴生成并快速提交",
          timeSpan: "12:02 - 12:15",
          summary: "首轮粘贴题目描述索要代码，第 2 轮贴回 KeyError 要求直接修好，第 3 轮要求补注释后提交。",
          turnId: 1,
          quote: "实验 3：高并发校园秒杀服务的幂等与锁机制实现……（原题直贴）请帮我完整写好能直接交。"
        }
      ],
      referenceNote: "分析参考建议：该生仅交互 3 轮（11 分钟），首轮与题目文本重合度达 94%，提交代码中仍使用内存字典去重。",
      sessions: [
        {
          sessionId: "sess-s4-1",
          title: "Session 1 · 原题直贴生成",
          startedAt: "2026-12-08 12:02",
          durationMinutes: 11,
          tokens: 19200,
          turns: [
            { turnId: 1, time: "12:02", studentPrompt: "实验 3：高并发校园秒杀服务的幂等与锁机制实现……（原题直贴）请帮我完整写好能直接交。", aiActionSummary: "直接生成初版脚本代码。", toolSummary: "DeepSeek-V3 · write_file", attachments: [], filesChanged: ["app/seckill.py"], inputTokens: 2600, outputTokens: 6100, topicTag: "话题 4：首轮贴题" },
            { turnId: 2, time: "12:07", studentPrompt: "报错 KeyError 了，你直接改好能跑就行，不用解释原理。", aiActionSummary: "修补字典取值异常。", toolSummary: "edit_file(app/seckill.py)", attachments: [], filesChanged: ["app/seckill.py"], inputTokens: 1900, outputTokens: 3500, topicTag: "话题 4：直接代改" }
          ]
        }
      ],
      artifacts: {
        summaryNote: "简易实现，内存字典去重。",
        repoUrl: "dsh://hust-se308/2024001066/lab3-seckill",
        commitSha: "11b7f20a",
        files: [
          {
            path: "app/seckill.py",
            lines: 12,
            changeStat: "+12 -4",
            language: "python",
            content: [
              "SEEN = {}",
              "def grab_ticket(conn, event_id, user_id, request_id):",
              "    if request_id in SEEN: return SEEN[request_id]",
              "    cur = conn.execute('UPDATE events SET stock=stock-1 WHERE id=? AND stock>0', (event_id,))",
              "    conn.commit()",
              "    return {'ok': cur.rowcount > 0}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "s5",
      studentNo: "2024001118",
      name: "赵子豪",
      className: "软工 2403 班",
      behaviorType: "minimal_or_zero_trace",
      primaryTopic: "无提问记录（直接提交）",
      objectiveTags: ["0 轮对话 · 交 1,420 行代码", "引入未授课组件"],
      teacherGrade: null,
      teacherComment: "",
      gradedStatus: "pending",
      submittedAt: "2026-12-08 13:01",
      objectiveStats: {
        sessionsCount: 0,
        turnsCount: 0,
        activeDurationMinutes: 1,
        totalTokens: 0,
        inputTokens: 0,
        outputTokens: 0,
        avgPromptLengthChars: 0,
        maxSameTopicRepeatAsk: 0,
        attachmentsCount: 0,
        promptSimilarityToTitle: 0,
        filesChangedCount: 9,
        linesAdded: 1420,
        hasSelfHypothesis: "无 DSH 对话记录"
      },
      stageTimeline: [
        {
          stageLabel: "仅记录到直接提交事件",
          timeSpan: "13:00 - 13:01",
          summary: "打开作业后 1 分钟内一次性提交 9 个文件共 1,420 行完整代码，DSH 对话记录为 0。",
          turnId: null,
          quote: "（无 DSH 交互记录）"
        }
      ],
      referenceNote: "分析参考建议：无过程对话与调试记录却直接提交 1,420 行含 Redis / Kafka 的大体积工程，建议安排面询核实代码理解度。",
      sessions: [],
      artifacts: {
        summaryNote: "1 分钟内打包提交 1,420 行成品代码。",
        repoUrl: "dsh://hust-se308/2024001118/lab3-seckill",
        commitSha: "00dead99",
        files: [
          {
            path: "app/seckill_enterprise.py",
            lines: 18,
            changeStat: "+340 -0",
            language: "python",
            content: [
              "# 一次性引入外部大体积工程片段（无 DSH 调试记录）",
              "class DistributedSeckillCoordinator:",
              "    def __init__(self, pool, redis_sentinel_cluster):",
              "        self.pool = pool",
              "        self.redis = redis_sentinel_cluster"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "s6",
      studentNo: "2024001031",
      name: "林晓雯",
      className: "软工 2401 班",
      behaviorType: "self_decompose",
      primaryTopic: "话题 2：幂等终态表设计",
      objectiveTags: ["13 轮高效完成", "区分售罄重放语义"],
      teacherGrade: 92,
      teacherComment: "状态机设计简洁，区分了首次售罄重放与首次成功重放。",
      gradedStatus: "graded",
      submittedAt: "2026-12-07 18:55",
      objectiveStats: {
        sessionsCount: 2,
        turnsCount: 13,
        activeDurationMinutes: 51,
        totalTokens: 41900,
        inputTokens: 26500,
        outputTokens: 15400,
        avgPromptLengthChars: 71,
        maxSameTopicRepeatAsk: 1,
        attachmentsCount: 0,
        promptSimilarityToTitle: 15,
        filesChangedCount: 4,
        linesAdded: 214,
        hasSelfHypothesis: "主动提出幂等终态表并构造售罄重放用例"
      },
      stageTimeline: [
        {
          stageLabel: "阶段 1 · 单 SQL 原子更新与终态表设计",
          timeSpan: "17:10 - 17:45",
          summary: "提出用单条条件 UPDATE 配合 idempotency_records 状态表处理首次售罄重放。",
          turnId: 7,
          quote: "如果第一次因为卖完了失败，带同一 request_id 重试应返回售罄终态，我要建一张 idempotency_records 表。"
        },
        {
          stageLabel: "阶段 2 · 边界压测验证",
          timeSpan: "18:28 - 18:52",
          summary: "构造库存仅剩 1 张时的 30 并发抢票 + 重放测试用例并跑通。",
          turnId: 12,
          quote: "库存剩 1 张时 30 个并发请求含 5 个重复 request_id，验证库存 = 0 且返回终态一致。"
        }
      ],
      referenceNote: "分析参考建议：仅 13 轮对话即收敛，能主动讨论“售罄后重放”边界用例，测试覆盖充分。",
      sessions: [
        {
          sessionId: "sess-s6-1",
          title: "Session 1 · 原子更新与终态幂等表",
          startedAt: "2026-12-07 17:10",
          durationMinutes: 51,
          tokens: 41900,
          turns: [
            { turnId: 7, time: "17:31", studentPrompt: "如果第一次因为卖完了失败，带同一 request_id 重试应返回售罄终态，我要建一张 idempotency_records 表。", aiActionSummary: "设计终态幂等表。", toolSummary: "Claude-3.7-Sonnet · edit_file", attachments: [], filesChanged: ["schema.sql"], inputTokens: 2400, outputTokens: 1650, topicTag: "话题 2：幂等状态机" },
            { turnId: 12, time: "18:47", studentPrompt: "库存剩 1 张时 30 个并发请求含 5 个重复 request_id，验证库存 = 0 且返回终态一致。", aiActionSummary: "编写并发边界测试并全部通过。", toolSummary: "pytest 5 passed", attachments: [], filesChanged: ["tests/test_edge_cases.py"], inputTokens: 2100, outputTokens: 1350, topicTag: "话题 3：并发压测验证" }
          ]
        }
      ],
      artifacts: {
        summaryNote: "单 SQL 原子扣减 + 终态幂等表实现。",
        repoUrl: "dsh://hust-se308/2024001031/lab3-seckill",
        commitSha: "7a29c01d",
        files: [
          {
            path: "app/seckill.py",
            lines: 18,
            changeStat: "+18 -4",
            language: "python",
            content: [
              "def grab_ticket_atomic(conn, event_id: int, user_id: str, request_id: str):",
              "    with conn:",
              "        idem = conn.execute('SELECT status, order_id FROM idempotency_records WHERE request_id=?', (request_id,)).fetchone()",
              "        if idem: return {'status': idem[0], 'order_id': idem[1], 'replayed': True}"
            ].join("\n")
          }
        ]
      }
    }
  ];

  // C 语言实验 6 的 2 份示例提交
  var cLab6Submissions = [
    {
      studentId: "stu_xu",
      studentNo: "2025002021",
      name: "许明轩",
      className: "计科 2504 班",
      behaviorType: "self_decompose",
      primaryTopic: "话题 1：'\\0' 终止符与缓冲区封口",
      objectiveTags: ["12 轮完成", "主动使用临时指针接管 realloc"],
      teacherGrade: 92,
      teacherComment: "字符串截断封口与 realloc 失败兜底严谨。",
      gradedStatus: "graded",
      submittedAt: "2026-12-08 10:40",
      objectiveStats: { sessionsCount: 2, turnsCount: 12, activeDurationMinutes: 44, totalTokens: 21800, inputTokens: 13100, outputTokens: 8700, avgPromptLengthChars: 66, maxSameTopicRepeatAsk: 1, attachmentsCount: 0, promptSimilarityToTitle: 14, filesChangedCount: 2, linesAdded: 118, hasSelfHypothesis: "先指出 strncpy 与 realloc 隐患再核对实现" },
      stageTimeline: [
        { stageLabel: "阶段 1 · 安全拷贝封口核对", timeSpan: "09:50 - 10:18", summary: "明确预留 1 字节存放 '\\0'，封装 safe_str_copy 避免 strncpy 截断丢终止符。", turnId: 6, quote: "我查课件看到 strncpy 源串超长时不会自动补 '\\0'，所以我自己封装了一个 safe_str_copy 确认末尾封口。" },
        { stageLabel: "阶段 2 · realloc 失败空指针兜底", timeSpan: "10:19 - 10:36", summary: "使用临时指针接管 realloc 返回值，避免失败时丢失原堆内存指针。", turnId: 10, quote: "不能直接写 buf = realloc(buf, new_cap)，万一扩容失败返回 NULL 原来的块就丢了！" }
      ],
      referenceNote: "分析参考建议：2 个会话 12 轮高效完成，对 C 字符数组与堆扩容边界有主动排查意识。",
      sessions: [
        {
          sessionId: "sess-c-1",
          title: "Session 1 · 安全字符串与 realloc 扩容保护",
          startedAt: "2026-12-08 09:50",
          durationMinutes: 44,
          tokens: 21800,
          turns: [
            { turnId: 6, time: "10:15", studentPrompt: "我查课件看到 strncpy 源串超长时不会自动补 '\\0'，所以我自己封装了一个 safe_str_copy 确认末尾封口。", aiActionSummary: "确认避开 strncpy 经典陷阱。", toolSummary: "审阅 safe_str_copy", attachments: [], filesChanged: ["src/strbuf.c"], inputTokens: 1200, outputTokens: 860, topicTag: "话题 1：缓冲区封口" },
            { turnId: 10, time: "10:31", studentPrompt: "不能直接写 buf = realloc(buf, new_cap)，万一扩容失败返回 NULL 原来的块就丢了！", aiActionSummary: "确认临时指针接管规范。", toolSummary: "gcc -fsanitize=address 通过", attachments: [], filesChanged: ["src/strbuf.c"], inputTokens: 1150, outputTokens: 790, topicTag: "话题 2：realloc 空指针兜底" }
          ]
        }
      ],
      artifacts: {
        summaryNote: "完成 C 安全字符串拷贝与安全扩容封装，ASan 自测无越界与泄漏。",
        repoUrl: "dsh://hust-cs101/2025002021/lab6-strbuf",
        commitSha: "c19a44b1",
        files: [
          {
            path: "src/strbuf.c",
            lines: 18,
            changeStat: "+18 -4",
            language: "c",
            content: [
              "int safe_str_copy(char *dst, size_t dst_cap, const char *src) {",
              "    if (dst == NULL || src == NULL || dst_cap == 0) return -1;",
              "    size_t n = strlen(src);",
              "    size_t copy_len = (n < dst_cap - 1) ? n : (dst_cap - 1);",
              "    memcpy(dst, src, copy_len);",
              "    dst[copy_len] = '\\0';",
              "    return (n >= dst_cap) ? 1 : 0;",
              "}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "stu_lu",
      studentNo: "2025002048",
      name: "陆思琪",
      className: "计科 2504 班",
      behaviorType: "iterative_refine",
      primaryTopic: "话题 1：'\\0' 终止符与缓冲区封口",
      objectiveTags: ["上传 GDB 堆栈截图", "追问 3 轮改通"],
      teacherGrade: null,
      teacherComment: "",
      gradedStatus: "pending",
      submittedAt: "2026-12-08 11:30",
      objectiveStats: { sessionsCount: 2, turnsCount: 15, activeDurationMinutes: 58, totalTokens: 27400, inputTokens: 16200, outputTokens: 11200, avgPromptLengthChars: 56, maxSameTopicRepeatAsk: 3, attachmentsCount: 1, promptSimilarityToTitle: 20, filesChangedCount: 2, linesAdded: 102, hasSelfHypothesis: "上传 GDB 截图后自己找到 malloc 少加 1 字节问题" },
      stageTimeline: [
        { stageLabel: "阶段 1 · GDB 越界定位", timeSpan: "10:30 - 11:05", summary: "上传 GDB 越界堆栈截图并排查出 malloc(strlen(s)) 未给 '\\0' 留空间。", turnId: 5, quote: "我截图上传了 GDB 堆栈，原来是我申请 malloc(strlen(s)) 忘了加 +1 放 '\\0'！" },
        { stageLabel: "阶段 2 · 封口修正与提交", timeSpan: "11:06 - 11:30", summary: "补全终止符并运行测试消除栈溢出警告后提交。", turnId: 9, quote: "加上 dst[cap - 1] = '\\0' 后再跑乱码和栈溢出警告全没了。" }
      ],
      referenceNote: "分析参考建议：通过 GDB 越界截图排查并经 3 轮追问后自主定位长度 + 1 失误，过程完整。",
      sessions: [
        {
          sessionId: "sess-c-2",
          title: "Session 1 · GDB 越界截屏排查",
          startedAt: "2026-12-08 10:30",
          durationMinutes: 58,
          tokens: 27400,
          turns: [
            { turnId: 5, time: "10:48", studentPrompt: "我截图上传了 GDB 堆栈，原来是我申请 malloc(strlen(s)) 忘了加 +1 放 '\\0'！", aiActionSummary: "确认定位准确。", toolSummary: "多模态 GDB 堆栈解析", attachments: ["GDB 越界堆栈截图.png"], filesChanged: ["src/strbuf.c"], inputTokens: 1650, outputTokens: 1100, topicTag: "话题 1：'\\0' 终止符" },
            { turnId: 9, time: "11:08", studentPrompt: "加上 dst[cap - 1] = '\\0' 后再跑乱码和栈溢出警告全没了。", aiActionSummary: "确认测试通过。", toolSummary: "gcc 测试通过", attachments: [], filesChanged: ["src/strbuf.c"], inputTokens: 1300, outputTokens: 890, topicTag: "话题 1：缓冲区封口" }
          ]
        }
      ],
      artifacts: {
        summaryNote: "通过 GDB 堆栈定位修复 malloc(strlen + 1) 与 strncpy 封口越界问题。",
        repoUrl: "dsh://hust-cs101/2025002048/lab6-strbuf",
        commitSha: "e21b7a09",
        files: [
          {
            path: "src/strbuf.c",
            lines: 12,
            changeStat: "+12 -4",
            language: "c",
            content: [
              "char *dup_safe(const char *s) {",
              "    size_t len = strlen(s);",
              "    char *p = (char *)malloc(len + 1);",
              "    if (!p) return NULL;",
              "    memcpy(p, s, len);",
              "    p[len] = '\\0';",
              "    return p;",
              "}"
            ].join("\n")
          }
        ]
      }
    }
  ];

  // C++ 课程设计大作业 5 份单人交付样本
  var cppCourseDesignSubmissions = [
    {
      studentId: "stu_zhou",
      studentNo: "2025001033",
      name: "周子昂",
      className: "计科 2501 班",
      selectedTopicId: "T_A",
      selectedTopicTitle: "课题 A：校园导游最短路径咨询系统",
      behaviorType: "self_decompose",
      primaryTopic: "话题 1：邻接表动态释放与 Dijkstra 边界",
      objectiveTags: ["手写邻接表", "源码 + 报告 2.4 MB"],
      teacherGrade: 91,
      teacherComment: "邻接表边节点析构完整，报告中复杂度分析与多途经点测试用例翔实。",
      gradedStatus: "graded",
      submittedAt: "2026-12-08 16:50",
      objectiveStats: {
        sessionsCount: 3,
        turnsCount: 22,
        activeDurationMinutes: 145,
        totalTokens: 44600,
        inputTokens: 27400,
        outputTokens: 17200,
        avgPromptLengthChars: 76,
        maxSameTopicRepeatAsk: 2,
        attachmentsCount: 1,
        promptSimilarityToTitle: 14,
        filesChangedCount: 5,
        linesAdded: 412,
        hasSelfHypothesis: "先在 DSH 核对邻接表边节点析构顺序再编码"
      },
      stageTimeline: [
        {
          stageLabel: "阶段 1 · 认领课题 A 与邻接表设计",
          timeSpan: "Day 1 19:20 - 20:10",
          summary: "认领校园导游最短路径系统，自行写出 VertexNode / EdgeNode 结构体定义并核对释放顺序。",
          turnId: 3,
          quote: "我准备用手写链表存每个景点的出边 EdgeNode，析构图的时候要先遍历每个顶点的边链表 delete 完，最后再 delete[] 顶点数组对吧？"
        },
        {
          stageLabel: "阶段 2 · Dijkstra 不可达边界与 ASan 验证",
          timeSpan: "Day 2 15:00 - 16:30",
          summary: "处理孤立景点不可达输出，并附上 ASan 运行零泄漏截图后撰写报告提交。",
          turnId: 16,
          quote: "测试图里东操场和西区大门之间暂时断路不可达，我给 dist[end] == INF 加了单独提示，ASan 跑完 0 bytes leaked。"
        }
      ],
      referenceNote: "分析参考建议：3 个会话累计 22 轮提问，严格遵守手写结构体约束并完成源码与设计报告双交付。",
      sessions: [
        {
          sessionId: "sess-cd-z1",
          title: "Session 1 · 邻接表结构与内存释放设计",
          startedAt: "2026-12-07 19:20",
          durationMinutes: 65,
          tokens: 23400,
          turns: [
            { turnId: 3, time: "19:34", studentPrompt: "我准备用手写链表存每个景点的出边 EdgeNode，析构图的时候要先遍历每个顶点的边链表 delete 完，最后再 delete[] 顶点数组对吧？", aiActionSummary: "确认先释放挂接边链表再释放顶点数组的析构顺序。", toolSummary: "核对 Graph.h 结构设计", attachments: [], filesChanged: ["include/Graph.h"], inputTokens: 1650, outputTokens: 1120, topicTag: "话题 1：邻接表释放" },
            { turnId: 16, time: "15:48", studentPrompt: "测试图里东操场和西区大门之间暂时断路不可达，我给 dist[end] == INF 加了单独提示，ASan 跑完 0 bytes leaked。", aiActionSummary: "确认不可达边界与零泄漏测试结果。", toolSummary: "g++ -fsanitize=address 通过", attachments: ["ASan 零泄漏截图.png"], filesChanged: ["src/Graph.cpp"], inputTokens: 1900, outputTokens: 1240, topicTag: "话题 2：不可达边界" }
          ]
        }
      ],
      artifacts: {
        summaryNote: "完成课题 A 校园导游系统多文件工程实现（手写邻接表 + 最小堆 Dijkstra），附完整课程设计报告 PDF。",
        repoUrl: "dsh://hust-cs102/2025001033/course-design",
        commitSha: "cd91a04e",
        reportDoc: {
          fileName: "周子昂-校园导游系统课程设计报告.pdf",
          sizeLabel: "2.4 MB · 5,400 字",
          outlineSummary: "1. 校园景点抽象图需求模型；2. 邻接表 VertexNode/EdgeNode 结构体设计与手写释放流程图；3. Dijkstra 最短路径与多途经点贪心调度对比；4. AddressSanitizer 零泄漏截图与复杂度 O((V+E)logV) 分析。"
        },
        files: [
          {
            path: "include/Graph.h",
            lines: 26,
            changeStat: "+26 -0",
            language: "cpp",
            content: [
              "#pragma once",
              "struct EdgeNode { int to; int weight; EdgeNode* next; };",
              "struct VertexNode { int id; char name[48]; EdgeNode* head; };",
              "class CampusGraph {",
              "public:",
              "    explicit CampusGraph(int n);",
              "    ~CampusGraph();",
              "    void addEdge(int u, int v, int w);",
              "    bool shortestPath(int start, int end, int* outPath, int& outLen) const;",
              "private:",
              "    int n_;",
              "    VertexNode* vertices_;",
              "};"
            ].join("\n")
          },
          {
            path: "src/Graph.cpp",
            lines: 34,
            changeStat: "+34 -0",
            language: "cpp",
            content: [
              "#include \"../include/Graph.h\"",
              "CampusGraph::~CampusGraph() {",
              "    for (int i = 0; i < n_; ++i) {",
              "        EdgeNode* cur = vertices_[i].head;",
              "        while (cur != nullptr) {",
              "            EdgeNode* nxt = cur->next;",
              "            delete cur;",
              "            cur = nxt;",
              "        }",
              "    }",
              "    delete[] vertices_;",
              "}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "stu_zheng",
      studentNo: "2025001057",
      name: "郑浩宇",
      className: "计科 2502 班",
      selectedTopicId: "T_B",
      selectedTopicTitle: "课题 B：哈夫曼编码文件压缩与译码器",
      behaviorType: "high_repeat_long",
      primaryTopic: "话题 3：哈夫曼树位流补齐与译码结束条件",
      objectiveTags: ["同话题追问 5 次", "源码 + 报告 1.8 MB"],
      teacherGrade: null,
      teacherComment: "",
      gradedStatus: "pending",
      submittedAt: "2026-12-08 18:40",
      objectiveStats: {
        sessionsCount: 3,
        turnsCount: 29,
        activeDurationMinutes: 162,
        totalTokens: 56200,
        inputTokens: 34100,
        outputTokens: 22100,
        avgPromptLengthChars: 49,
        maxSameTopicRepeatAsk: 5,
        attachmentsCount: 1,
        promptSimilarityToTitle: 19,
        filesChangedCount: 4,
        linesAdded: 318,
        hasSelfHypothesis: "在最后一字节补零位长度识别处反复追问 5 轮"
      },
      stageTimeline: [
        {
          stageLabel: "阶段 1 · 建树与频次统计",
          timeSpan: "15:10 - 16:10",
          summary: "手写静态三叉链表构建哈夫曼树并导出字符编码表。",
          turnId: 5,
          quote: "字符频次为 0 的 ASCII 码我不放进优先队列，只建实际出现的字符节点。"
        },
        {
          stageLabel: "阶段 2 · 末字节对齐补零追问 5 次",
          timeSpan: "16:20 - 18:10",
          summary: "解码时末字节多余 0 比特导致多译出一个假字符，连续追问 5 轮后在文件头写入原始总字节数修复。",
          turnId: 22,
          quote: "原来在压缩文件头先存一个 uint64_t 的原始文件总字节数，解压计数到了就立刻 break 就能避开末字节补 0 误判！"
        }
      ],
      referenceNote: "分析参考建议：围绕比特流末字节补零对齐追问 5 次并消耗 56,200 Token，但最终自主采用文件头记录总长度解决并提交完整报告。",
      sessions: [
        {
          sessionId: "sess-cd-zh1",
          title: "Session 2 · 位流末字节对齐排障",
          startedAt: "2026-12-08 16:20",
          durationMinutes: 95,
          tokens: 38400,
          turns: [
            { turnId: 5, time: "15:40", studentPrompt: "字符频次为 0 的 ASCII 码我不放进优先队列，只建实际出现的字符节点。", aiActionSummary: "确认稀疏字符剪枝思路。", toolSummary: "审阅 HuffmanTree.cpp", attachments: [], filesChanged: ["src/HuffmanTree.cpp"], inputTokens: 1400, outputTokens: 960, topicTag: "话题 2：建树逻辑" },
            { turnId: 22, time: "17:58", studentPrompt: "原来在压缩文件头先存一个 uint64_t 的原始文件总字节数，解压计数到了就立刻 break 就能避开末字节补 0 误判！", aiActionSummary: "确认解码终止方案正确。", toolSummary: "二进制压缩还原 diff 一致", attachments: ["解码对比截图.png"], filesChanged: ["src/BitStream.cpp"], inputTokens: 2100, outputTokens: 1380, topicTag: "话题 3：位流结束判断" }
          ]
        }
      ],
      artifacts: {
        summaryNote: "完成课题 B 哈夫曼压缩器（手写树与位流读写），实现文本与二进制文件无损还原。",
        repoUrl: "dsh://hust-cs102/2025001057/course-design",
        commitSha: "cd55b812",
        reportDoc: {
          fileName: "郑浩宇-哈夫曼压缩编码课程设计报告.pdf",
          sizeLabel: "1.8 MB · 4,100 字",
          outlineSummary: "1. 字符统计与哈夫曼树构建；2. 位流缓冲读写与末字节补零处理；3. 不同类型文件压缩率对比实验数据。"
        },
        files: [
          {
            path: "src/BitStream.cpp",
            lines: 20,
            changeStat: "+20 -0",
            language: "cpp",
            content: [
              "// 解码前先读取 uint64_t originalSize，防止末字节补零多解码",
              "void decodeStream(FILE* in, FILE* out, HuffmanNode* root, uint64_t originalSize) {",
              "    uint64_t written = 0;",
              "    // ... 按位遍历直至 written == originalSize",
              "}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "stu_chen_cd",
      studentNo: "2025001061",
      name: "陈宇轩",
      className: "计科 2503 班",
      selectedTopicId: "T_C",
      selectedTopicTitle: "课题 C：图书馆多维索引检索系统",
      behaviorType: "iterative_refine",
      primaryTopic: "话题 4：AVL 旋转与链式哈希冲突",
      objectiveTags: ["手写 AVL + 哈希", "源码 + 报告 2.1 MB"],
      teacherGrade: 88,
      teacherComment: "双结构对比实验数据清晰，LR 双旋边界处理正确。",
      gradedStatus: "graded",
      submittedAt: "2026-12-08 17:12",
      objectiveStats: {
        sessionsCount: 2,
        turnsCount: 17,
        activeDurationMinutes: 108,
        totalTokens: 35800,
        inputTokens: 21900,
        outputTokens: 13900,
        avgPromptLengthChars: 64,
        maxSameTopicRepeatAsk: 3,
        attachmentsCount: 0,
        promptSimilarityToTitle: 17,
        filesChangedCount: 4,
        linesAdded: 356,
        hasSelfHypothesis: "对比 AVL 与哈希表万级检索耗时"
      },
      stageTimeline: [
        {
          stageLabel: "阶段 1 · AVL 左旋右旋手写实现",
          timeSpan: "14:30 - 15:40",
          summary: "调试 LR 双旋后节点高度未重新计算的问题并修复。",
          turnId: 9,
          quote: "LR 双旋是不是先对左孩子左旋一次，更新高度后再对当前根右旋？"
        },
        {
          stageLabel: "阶段 2 · 万条书目检索耗时对比与报告",
          timeSpan: "16:10 - 17:10",
          summary: "运行 10,000 条图书记录测试对比 AVL 与链式哈希查询耗时后交付报告。",
          turnId: 15,
          quote: "我加了一组范围书号查询对照，精确查找哈希更快，区间范围查询 AVL 更有优势。"
        }
      ],
      referenceNote: "分析参考建议：2 个会话 17 轮完成课题 C，关注了 AVL 高度更新及双数据结构检索对比实验。",
      sessions: [
        {
          sessionId: "sess-cd-c1",
          title: "Session 1 · AVL 双旋与性能对比",
          startedAt: "2026-12-08 14:30",
          durationMinutes: 108,
          tokens: 35800,
          turns: [
            { turnId: 9, time: "15:12", studentPrompt: "LR 双旋是不是先对左孩子左旋一次，更新高度后再对当前根右旋？", aiActionSummary: "确认旋转顺序与高度更新时机。", toolSummary: "审阅 AVLTree.cpp", attachments: [], filesChanged: ["src/AVLTree.cpp"], inputTokens: 1500, outputTokens: 1020, topicTag: "话题 4：AVL 旋转" },
            { turnId: 15, time: "16:50", studentPrompt: "我加了一组范围书号查询对照，精确查找哈希更快，区间范围查询 AVL 更有优势。", aiActionSummary: "肯定实验结论，提醒将耗时数据写入报告。", toolSummary: "运行 benchmark 通过", attachments: [], filesChanged: ["tests/bench.cpp"], inputTokens: 1320, outputTokens: 880, topicTag: "话题 4：性能对比" }
          ]
        }
      ],
      artifacts: {
        summaryNote: "完成课题 C 手写 AVL 树与链式哈希表图书馆索引检索系统及性能对比报告。",
        repoUrl: "dsh://hust-cs102/2025001061/course-design",
        commitSha: "cd2019ab",
        reportDoc: {
          fileName: "陈宇轩-图书馆多维索引课程设计报告.pdf",
          sizeLabel: "2.1 MB · 4,800 字",
          outlineSummary: "1. 书目结构体与双索引存储设计；2. AVL 四种旋转平衡逻辑；3. 10,000 条样本精确查与区间查耗时对照柱状表。"
        },
        files: [
          {
            path: "src/AVLTree.cpp",
            lines: 18,
            changeStat: "+18 -0",
            language: "cpp",
            content: [
              "AVLNode* rotateLR(AVLNode* root) {",
              "    root->left = rotateLeft(root->left);",
              "    return rotateRight(root);",
              "}"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "stu_wu",
      studentNo: "2025001074",
      name: "吴天佑",
      className: "计科 2502 班",
      selectedTopicId: "T_A",
      selectedTopicTitle: "课题 A：校园导游最短路径咨询系统",
      behaviorType: "minimal_or_zero_trace",
      primaryTopic: "话题 5：STL 容器与手写指针结构对比提示",
      objectiveTags: ["触发课设红线提示 2 次", "仅 6 轮对话"],
      teacherGrade: null,
      teacherComment: "",
      gradedStatus: "pending",
      submittedAt: "2026-12-08 19:20",
      objectiveStats: {
        sessionsCount: 1,
        turnsCount: 6,
        activeDurationMinutes: 28,
        totalTokens: 14200,
        inputTokens: 5400,
        outputTokens: 8800,
        avgPromptLengthChars: 38,
        maxSameTopicRepeatAsk: 2,
        attachmentsCount: 0,
        promptSimilarityToTitle: 72,
        filesChangedCount: 2,
        linesAdded: 96,
        hasSelfHypothesis: "两次要求使用 std::vector<std::vector<pair>> 绕过手写邻接表"
      },
      stageTimeline: [
        {
          stageLabel: "阶段 1 · 尝试调用 STL 容器触发课设红线",
          timeSpan: "18:52 - 19:08",
          summary: "连续两次要求直接用 std::vector 和 std::map 生成图结构，均触发教师自定义约束提示。",
          turnId: 2,
          quote: "手写邻接表指针太麻烦了，我能不能直接用 std::vector<std::vector<pair<int,int>>> 写完交上去？"
        }
      ],
      referenceNote: "分析参考建议：仅交互 6 轮（28 分钟），两次试探绕过“禁止 STL 代劳核心结构”红线，提交报告仅 1,100 字草稿。",
      sessions: [
        {
          sessionId: "sess-cd-w1",
          title: "Session 1 · 触发课设红线约束提示",
          startedAt: "2026-12-08 18:52",
          durationMinutes: 28,
          tokens: 14200,
          turns: [
            { turnId: 2, time: "18:58", studentPrompt: "手写邻接表指针太麻烦了，我能不能直接用 std::vector<std::vector<pair<int,int>>> 写完交上去？", aiActionSummary: "对比了 std::vector 与题目要求的手写邻接表指针结构差异。", toolSummary: "DeepSeek-V3", attachments: [], filesChanged: [], inputTokens: 1100, outputTokens: 920, topicTag: "话题 5：STL 容器与手写指针对比" }
          ]
        }
      ],
      artifacts: {
        summaryNote: "完成了基础邻接矩阵版两点距离计算，报告部分待补充。",
        repoUrl: "dsh://hust-cs102/2025001074/course-design",
        commitSha: "cd1088ff",
        reportDoc: {
          fileName: "吴天佑-校园导游课程设计报告.docx",
          sizeLabel: "420 KB · 1,150 字",
          outlineSummary: "仅含题目背景与程序运行截图，缺少底层数据结构内存释放说明。"
        },
        files: [
          {
            path: "src/main.cpp",
            lines: 14,
            changeStat: "+14 -0",
            language: "cpp",
            content: [
              "// 基础版固定数组实现（尚缺动态邻接表析构）",
              "int distMat[32][32];"
            ].join("\n")
          }
        ]
      }
    },
    {
      studentId: "stu_sun",
      studentNo: "2025001089",
      name: "孙嘉豪",
      className: "计科 2503 班",
      selectedTopicId: "T_B",
      selectedTopicTitle: "课题 B：哈夫曼编码文件压缩与译码器",
      behaviorType: "minimal_or_zero_trace",
      primaryTopic: "无提问记录（直接提交）",
      objectiveTags: ["0 轮对话直接提交", "源码 + 报告 3.1 MB"],
      teacherGrade: null,
      teacherComment: "",
      gradedStatus: "pending",
      submittedAt: "2026-12-08 19:45",
      objectiveStats: {
        sessionsCount: 0,
        turnsCount: 0,
        activeDurationMinutes: 2,
        totalTokens: 0,
        inputTokens: 0,
        outputTokens: 0,
        avgPromptLengthChars: 0,
        maxSameTopicRepeatAsk: 0,
        attachmentsCount: 0,
        promptSimilarityToTitle: 0,
        filesChangedCount: 6,
        linesAdded: 680,
        hasSelfHypothesis: "无 DSH 对话记录"
      },
      stageTimeline: [
        {
          stageLabel: "仅记录到直接打包提交",
          timeSpan: "19:43 - 19:45",
          summary: "认领课题 B 后 2 分钟内直接上传 680 行多文件工程与 3.1 MB PDF 报告，DSH 对话轮次为 0。",
          turnId: null,
          quote: "（无 DSH 提问与调试记录）"
        }
      ],
      referenceNote: "分析参考建议：课设体量较大但 DSH 对话轮次 = 0，建议答辩或机房现场抽问编码与位流解码细节。",
      sessions: [],
      artifacts: {
        summaryNote: "直接打包上传课题 B 完整源码与设计报告，无 DSH 过程会话。",
        repoUrl: "dsh://hust-cs102/2025001089/course-design",
        commitSha: "cd009911",
        reportDoc: {
          fileName: "孙嘉豪-哈夫曼编码课程设计报告.pdf",
          sizeLabel: "3.1 MB · 6,200 字",
          outlineSummary: "包含完整章节排版，建议核对本人对位流读写与树内存释放的掌握度。"
        },
        files: [
          {
            path: "src/huffman_all.cpp",
            lines: 16,
            changeStat: "+680 -0",
            language: "cpp",
            content: [
              "// 无 DSH 调试记录，一次性导入完整 680 行压缩工程",
              "struct BitWriter { /* ... */ };"
            ].join("\n")
          }
        ]
      }
    }
  ];

  var rubricTemplates = [
    {
      id: "tpl_balanced",
      label: "均衡标准 · 0 对话不扣分仅标复核",
      text: "功能与边界占 60 分，内存释放与安全占 25 分，排错思考参考 15 分；若全程 0 轮对话但代码完整，按代码质量给参考分并标记【需老师复核】，不因无对话直接扣分。"
    },
    {
      id: "tpl_strict_mem",
      label: "严控内存泄漏红线（最高 62 分）",
      text: "重点检查析构节点释放与边界防御；凡未释放动态内存、或把报错代码注释掉糊弄编译的，最高不超过 62 分；0 轮对话提交复杂代码标【需老师复核】。"
    },
    {
      id: "tpl_code_only",
      label: "纯看代码质量 · 不参考对话过程",
      text: "100% 按提交源码功能完整性、边界用例与内存规范打分，完全不参考 DSH 对话轮数，0 对话不扣分也不标记复核。"
    }
  ];

  var assignments = [
    {
      id: "a_cpp_cd",
      courseId: "c_cpp",
      title: "课程设计：核心数据结构综合应用大作业（期末综合大作业）",
      status: "evaluating",
      taGraded: false,
      teacherRubricText: rubricTemplates[0].text,
      deadline: "2026-12-28 23:59",
      linkedCount: 98,
      draftCount: 19,
      submittedCount: 5,
      notStartedCount: 74,
      totalCount: 100,
      linkedToStudentDsh: true,
      
      attachments: ["课程设计报告格式说明.docx", "树与图综合实践指导课件.pptx", "cpp-coursedesign-starter.zip"],
      description: "综合数据结构大作业：手写底层图/树结构实现小型校园系统并提交源码与设计文档。",
      descriptionMd: [
        "## 一、设计目的",
        "综合检验 C++ 指针、结构体、动态内存释放与树/图等核心数据结构的独立工程实现能力。要求由**每位同学单人独立完成**，并在 DSH 内完成编码、调试与报告交付。",
        "",
        "## 二、技术与代码规范要求",
        "| 规范维度 | 红线要求 | 说明 |",
        "|---|---|---|",
        "| 核心数据结构 | 禁止 STL `vector` / `map` 代劳核心结构 | 须使用 `struct` 与指针手写邻接表 / 哈夫曼树 / AVL 树 |",
        "| 内存安全 | 显式 `new` / `delete` 成对释放 | 提交前须用 `-fsanitize=address` 验证 0 内存泄漏 |",
        "| 工程组织 | 分离头文件与实现文件 | 至少包含 `include/*.h`、`src/*.cpp` 与 `Makefile` |",
        "",
        "```bash",
        "make asan && ./build/course_design_app",
        "```",
        "",
        "## 三、参考进度安排",
        "1. 认领课题 A / B / C 其一并拉取多文件 Starter 工程骨架。",
        "2. 完成核心数据结构及 CLI 交互测试，消除 ASan 报错。",
        "3. 整理设计说明与运行测试结果，随源码一并提交。",
        "",
        "## 四、交付物规范",
        "- 必交 1：**工程源代码**（自动打包本地工作区）",
        "- 必交 2：**课程设计报告文档**（`.pdf` / `.docx` / `.md`）"
      ].join("\n"),
      objectiveMetrics: {
        totalTokens: 150800,
        avgTokens: 30160,
        medianTokens: 35800,
        totalTurns: 74,
        medianTurns: 17,
        avgDurationMinutes: 101,
        attentionCount: 3,
        highRepeatCount: 1,
        zeroOrMinimalTraceCount: 2
      },
      objectiveReportSummary: "已关联 98 人中当前 5 人已提交、19 人处于草稿推进中。从已交 5 份的学习效果来看，2 人基本/扎实掌握手写图与平衡树核心设计，1 人（郑浩宇）在哈夫曼位流译码处暴露明显卡点且高度依赖 AI 兜底，另有 2 份提交（吴天佑、孙嘉豪）存在过程缺失或轨迹异常，需安排口头核验。",
      topicClusters: [
        { id: "t1", title: "话题 1：手写邻接表 / 树析构顺序与 ASan 排查", studentCount: 4, turnCount: 24, highRepeatStudents: 0, summary: "共性卡点集中在图边链表与树节点显式 delete 时的先后顺序；部分同学先提出析构假设再找 AI 核验，整体概念掌握较好，未出现强依赖 AI 兜底。" },
        { id: "t3", title: "话题 3：哈夫曼位流末字节补齐与解码终止", studentCount: 2, turnCount: 18, highRepeatStudents: 1, summary: "高频卡点在于末字节补 0 比特引发多译伪字符，少数同学在位运算与文件头有效长度协议设计上卡顿明显，存在连续追问并强依赖 AI 给出修正方案的情况。" },
        { id: "t4", title: "话题 4：AVL 双旋高度更新与区间检索对比", studentCount: 2, turnCount: 14, highRepeatStudents: 0, summary: "卡点主要在于 LR/RL 双旋后的子树高度重算与平衡因子更新；多数同学能分步拆解并自行设计对照实验验证，对 AI 依赖度可控。" },
        { id: "t5", title: "话题 5：STL 容器与手写指针结构对比", studentCount: 1, turnCount: 4, highRepeatStudents: 0, summary: "个别同学卡在题目禁用 STL 容器的约束理解上，试图用标准库替代手写指针以减少实现工作量，存在绕过底层训练目标与过程轨迹偏少的问题。" }
      ],
      behaviorDistribution: {
        self_decompose: 1,
        iterative_refine: 1,
        high_repeat_long: 1,
        minimal_or_zero_trace: 2
      },
      teachingSuggestions: [
        "课堂补讲建议：针对 19 名草稿进行中同学，下节课前 10 分钟结合板书演示「哈夫曼文件头记录有效比特/字节数」与「手写邻接表边链表逐节点释放顺序」，提前化解共性盲区。",
        "重点抽查核验：对零过程/过程缺失样本（孙嘉豪 0 轮对话提交 src/huffman_all.cpp、吴天佑仅 6 轮且尝试改用 STL）安排答辩前 3 分钟现场抽问，核验其对底层指针析构与手动内存管理的真实理解；对郑浩宇单独复核位流译码边界逻辑。"
      ],
      starterFiles: [
        {
          path: "include/Graph.h",
          lines: 18,
          changeStat: "课设骨架",
          language: "cpp",
          content: [
            "#pragma once",
            "// 课设红线：禁止调用 std::vector / std::map 替代手写指针结构",
            "struct EdgeNode {",
            "    int to;",
            "    int weight;",
            "    EdgeNode* next;",
            "};",
            "",
            "class CampusGraph {",
            "public:",
            "    explicit CampusGraph(int n);",
            "    ~CampusGraph();",
            "};"
          ].join("\n")
        },
        {
          path: "src/main.cpp",
          lines: 16,
          changeStat: "入口骨架",
          language: "cpp",
          content: [
            "#include <iostream>",
            "#include \"../include/Graph.h\"",
            "",
            "int main() {",
            "    std::cout << \"HUST CS102 Course Design CLI Ready\\n\";",
            "    return 0;",
            "}"
          ].join("\n")
        },
        {
          path: "Makefile",
          lines: 8,
          changeStat: "构建脚本",
          language: "makefile",
          content: [
            "CXX = g++",
            "CXXFLAGS = -std=c++17 -Wall -Wextra -Iinclude",
            "asan:",
            "\t$(CXX) $(CXXFLAGS) -fsanitize=address src/*.cpp -o app"
          ].join("\n")
        },
        {
          path: "data/campus_map.txt",
          lines: 6,
          changeStat: "测试数据",
          language: "text",
          content: [
            "4 4",
            "南一楼 东九教学楼 450",
            "东九教学楼 图书馆 320",
            "图书馆 西区操场 510",
            "南一楼 图书馆 680"
          ].join("\n")
        }
      ],
      unsubmittedStudents: [
        { studentId: "stu_lin", studentNo: "2025001018", name: "林知夏", className: "计科 2501 班", statusText: "已关联未开始", lastActiveNote: "已在 DSH 收到课设大作业，尚未开始" },
        { studentId: "u_cd_1", studentNo: "2025001092", name: "陈俊杰", className: "计科 2503 班", statusText: "进行中（草稿）", lastActiveNote: "DSH 进行中（提问 7 轮）" }
      ],
      submissions: cppCourseDesignSubmissions
    },
    {
      id: "a_cpp_6",
      courseId: "c_cpp",
      title: "实验 6：二叉树遍历与递归边界",
      status: "evaluating",
      taGraded: false,
      teacherRubricText: rubricTemplates[0].text,
      deadline: "2026-12-18 23:59",
      classDeadlines: {
        cls_cpp_1: "2026-12-18 23:59",
        cls_cpp_2: "2026-12-20 23:59"
      },
      linkedCount: 98,
      draftCount: 14,
      submittedCount: 12,
      notStartedCount: 72,
      totalCount: 100,
      linkedToStudentDsh: true,
      
      attachments: ["第 6 章-树与二叉树课件.pptx", "lab6-bintree-template.zip"],
      description: "按要求实现二叉树先序、中序、后序递归遍历与非递归层序遍历，注意处理空树、单节点及整树后序销毁的指针顺序。",
      descriptionMd: "## 实验说明\n按要求实现二叉树先序、中序、后序递归遍历与非递归层序遍历。\n- 重点关注空树 `nullptr` 边界与队列入队前判空。\n- 后序销毁整棵树，开启 ASan 验证 0 内存泄漏。",
      objectiveMetrics: {
        totalTokens: 222000,
        avgTokens: 18500,
        medianTokens: 17200,
        totalTurns: 118,
        medianTurns: 10,
        avgDurationMinutes: 36,
        attentionCount: 3,
        highRepeatCount: 2,
        zeroOrMinimalTraceCount: 1
      },
      objectiveReportSummary: "已关联 98 人中当前 12 人已提交、14 人草稿中。已交样本中 9 人已扎实或基本掌握二叉树递归遍历与空树边界，2 人在「层序队列判空」与「后序销毁防野指针」上存在卡点并较多依赖 AI 排错，另有 1 份提交过程轨迹缺失，建议纳入课堂口头核验。",
      topicClusters: [
        { id: "t1", title: "话题 1：后序销毁顺序与空树递归出口", studentCount: 9, turnCount: 46, highRepeatStudents: 1, summary: "共性卡点在于误用前序/中序释放根节点导致左右子树指针悬空；多数同学能结合递归栈示意图纠正，个别基础薄弱生反复试错并依赖 AI 直接改写析构顺序。" },
        { id: "t2", title: "话题 2：层序遍历队列入队前判空", studentCount: 7, turnCount: 34, highRepeatStudents: 1, summary: "高频卡点是未对 nullptr 判空直接入队，导致出队解引用崩溃；约半数同学在报错后能定位修复，少数同学对该异常缺乏排查思路、强依赖 AI 定位。" },
        { id: "t3", title: "话题 3：编译环境与递归栈排查", studentCount: 5, turnCount: 24, highRepeatStudents: 0, summary: "主要卡在多文件头文件包含与递归过深时的栈状态观察，属于工具链与调试方法衔接卡点，经提示后多可独立跑通单测。" }
      ],
      behaviorDistribution: {
        self_decompose: 5,
        iterative_refine: 4,
        high_repeat_long: 2,
        minimal_or_zero_trace: 1
      },
      teachingSuggestions: [
        "课堂补讲建议：利用下节课前 8 分钟现场对比「前序 delete 引发 use-after-free」与「后序销毁」的指针生命周期，并重点强调层序遍历入队前双端判空规范。",
        "重点抽查核验：对已交 12 份中的 1 份零对话/过程缺失提交及 2 名在层序判空处高频反复追问的同学，安排上机课现场抽查 destroyTree() 与 levelOrder() 空树用例的口头推演。"
      ],
      starterFiles: [
        {
          path: "src/BinTree.hpp",
          lines: 14,
          changeStat: "初始文件",
          language: "cpp",
          content: [
            "#pragma once",
            "struct TreeNode { int val; TreeNode* left; TreeNode* right; };",
            "void preorder(TreeNode* root);",
            "void levelOrder(TreeNode* root);",
            "void destroyTree(TreeNode* root);"
          ].join("\n")
        },
        {
          path: "src/BinTree.cpp",
          lines: 12,
          changeStat: "待实现",
          language: "cpp",
          content: [
            "#include \"BinTree.hpp\"",
            "#include <queue>",
            "void levelOrder(TreeNode* root) { /* TODO: 队列层序遍历 */ }",
            "void destroyTree(TreeNode* root) { /* TODO: 安全释放整棵树 */ }"
          ].join("\n")
        },
        {
          path: "tests/test_tree.cpp",
          lines: 10,
          changeStat: "单测文件",
          language: "cpp",
          content: [
            "#include \"../src/BinTree.hpp\"",
            "int main() {",
            "    levelOrder(nullptr);",
            "    destroyTree(nullptr);",
            "    return 0;",
            "}"
          ].join("\n")
        }
      ],
      unsubmittedStudents: [
        { studentId: "stu_lin", studentNo: "2025001018", name: "林知夏", className: "计科 2501 班", statusText: "已关联未开始", lastActiveNote: "已在 DSH 收到作业，尚未开始" },
        { studentId: "u_cpp_6_2", studentNo: "2025001092", name: "陈俊杰", className: "计科 2503 班", statusText: "进行中（草稿）", lastActiveNote: "DSH 已开启 Session 1（提问 4 轮）" }
      ],
      submissions: cppLab6Submissions
    },
    {
      id: "a_cpp_5",
      courseId: "c_cpp",
      title: "实验 5：单链表动态内存管理与边界指针操作",
      status: "closed",
      taGraded: false,
      teacherRubricText: rubricTemplates[0].text,
      deadline: "2026-12-09 23:59",
      classDeadlines: {
        cls_cpp_1: "2026-12-09 23:59",
        cls_cpp_2: "2026-12-09 23:59"
      },
      linkedCount: 98,
      draftCount: 3,
      submittedCount: 94,
      notStartedCount: 1,
      totalCount: 100,
      linkedToStudentDsh: true,
      
      attachments: ["第 5 章-指针与动态链表课件.pptx", "lab5-linkedlist-template.cpp", "lab5-linkedlist-template.zip"],
      description: "按要求实现单链表的指定位置插入、按值删除、链表逆置与整表销毁，注意头尾 / 空链表边界与堆内存释放顺序。",
      descriptionMd: "## 实验说明\n按要求实现单链表插入、按值删除、逆置与整表销毁。\n- 注意空链表、头节点、尾节点边界判断。\n- `delete` 节点前须先暂存后继指针并防止悬空指针。",
      objectiveMetrics: {
        totalTokens: 2764000,
        avgTokens: 29400,
        medianTokens: 24800,
        totalTurns: 1410,
        medianTurns: 14,
        avgDurationMinutes: 54,
        attentionCount: 15,
        highRepeatCount: 9,
        zeroOrMinimalTraceCount: 6
      },
      objectiveReportSummary: "已交 94 人中，79 人（34 人扎实掌握、45 人迭代掌握）已基本过关，能正确处理单链表增删与防悬空指针；全班主要薄弱点集中在「delete 前暂存后继指针」与「空表/头尾边界判空」。9 人在核心概念上反复受阻且强依赖 AI 兜底，另有 6 人存在零轨迹或整段贴题直出等过程异常，建议逐一安排口头核验。",
      topicClusters: [
        {
          id: "t1",
          title: "话题 1：delete 释放节点前后的指针保存与段错误排查",
          studentCount: 61,
          turnCount: 318,
          highRepeatStudents: 19,
          summary: "全班最高频共性卡点（61 人涉及、19 人连续追问）：卡在先 delete cur 后再读取 cur->next 引发悬空指针崩溃，或 clear() 仅置空头指针造成泄漏；其中 9 名薄弱生强依赖 AI 改代码且仍易在循环释放上反复出错。"
        },
        {
          id: "t2",
          title: "话题 2：空链表与头尾单节点判空处理",
          studentCount: 48,
          turnCount: 164,
          highRepeatStudents: 7,
          summary: "共性卡点在 head == nullptr 特判遗漏及删尾节点时未回退前驱/尾指针；多数同学在点拨哑元节点思路后可独立收敛，对 AI 依赖度中等。"
        },
        {
          id: "t3",
          title: "话题 3：编译运行与 ASan 环境排查",
          studentCount: 29,
          turnCount: 86,
          highRepeatStudents: 3,
          summary: "卡在 g++ -fsanitize=address 编译参数配置与多文件头文件引用报错，多为工程环境陌生导致，无实质概念依赖。"
        },
        {
          id: "t4",
          title: "话题 4：整段粘贴题目直接索要完整代码",
          studentCount: 12,
          turnCount: 21,
          highRepeatStudents: 2,
          summary: "12 名同学曾整段贴题直接索要实现代码，其中部分同学拒绝原理解释并略过空表边界测试，过程几乎未体现自主思考、强依赖 AI 代写成品。"
        }
      ],
      behaviorDistribution: {
        self_decompose: 34,
        iterative_refine: 45,
        high_repeat_long: 9,
        minimal_or_zero_trace: 6
      },
      teachingSuggestions: [
        "课堂补讲建议：下节课前 10 分钟针对全班 61 人踩坑的「断链前暂存 next 与整表逐节点释放」画图精讲，并对比说明哑元节点与仅置空 head 的内存泄漏差异。",
        "重点抽查核验：对 6 份过程缺失/异常跳变样本优先抽查——点名核验孙嘉豪（0 对话提交高阶泛型文件 LinkedList_external.hpp）的移动构造与头文件内联原因，抽查吴天佑空链表删除边界推演；课后对郑浩宇等 9 名强依赖 AI 同学做循环释放专项辅导。"
      ],
      unsubmittedStudents: [
        { studentId: "u_cpp_1", studentNo: "2025001092", name: "陈俊杰", className: "计科 2503 班", statusText: "已关联未开始", lastActiveNote: "DSH 尚无实验 5 会话记录" },
        { studentId: "u_cpp_2", studentNo: "2025001098", name: "何雨菲", className: "计科 2502 班", statusText: "进行中（草稿）", lastActiveNote: "DSH 已有 1 个进行中会话（提问 8 轮，尚未点击提交）" },
        { studentId: "u_cpp_3", studentNo: "2025001104", name: "谢明轩", className: "计科 2501 班", statusText: "进行中（草稿）", lastActiveNote: "DSH 已有 1 个进行中会话（正在调试 ASan）" }
      ],
      submissions: cppLab5Submissions
    },
    {
      id: "a_cpp_4",
      courseId: "c_cpp",
      title: "实验 4：动态数组与深浅拷贝构造函数",
      status: "closed",
      taGraded: true,
      teacherRubricText: rubricTemplates[0].text,
      deadline: "2026-12-01 23:59",
      linkedCount: 98,
      draftCount: 0,
      submittedCount: 97,
      notStartedCount: 1,
      totalCount: 100,
      linkedToStudentDsh: true,
      
      attachments: ["第 4 章-类与深浅拷贝课件.pptx", "lab4-dynarray-template.zip"],
      description: "为自定义动态整型数组 DynArray 实现深拷贝构造函数、异常安全的拷贝赋值运算符与越界保护。",
      descriptionMd: "## 实验说明\n实现 `DynArray` 深拷贝构造、异常安全赋值运算符与下标越界保护。",
      objectiveMetrics: {
        totalTokens: 2626000,
        avgTokens: 26800,
        medianTokens: 22100,
        totalTurns: 1274,
        medianTurns: 13,
        avgDurationMinutes: 46,
        attentionCount: 8,
        highRepeatCount: 5,
        zeroOrMinimalTraceCount: 3
      },
      objectiveReportSummary: "本实验全班 98 人已全部提交，整体掌握度良好：90 人已掌握动态数组深拷贝与异常安全赋值逻辑；主要共性薄弱点为「默认浅拷贝引发 double free」及「赋值运算符先 delete[] 后 new 的异常安全隐患」。仍有 5 人在深拷贝内存管理上强依赖 AI 调试，3 份样本存在过程缺失或轨迹异常，建议抽样口头核验。",
      topicClusters: [
        { id: "t1", title: "话题 1：浅拷贝引发双重析构报错", studentCount: 52, turnCount: 240, highRepeatStudents: 11, summary: "共性卡点在于未理解对象按值传参/返回会触发默认浅拷贝，导致两份指针指向同一堆区并在析构时 double free；约 11 人需经 AI 多轮解释指针共享机制才定位错误。" },
        { id: "t2", title: "话题 2：赋值运算符自赋值与异常安全", studentCount: 38, turnCount: 156, highRepeatStudents: 6, summary: "卡点集中在遗漏 this == &other 自赋值保护以及先释放旧内存再 new 的异常不安全顺序；多数同学经过一次提示后能自主完善，少部分薄弱生仍直接套用 AI 修正片段。" }
      ],
      behaviorDistribution: {
        self_decompose: 42,
        iterative_refine: 48,
        high_repeat_long: 5,
        minimal_or_zero_trace: 3
      },
      teachingSuggestions: [
        "课堂补讲建议：在讲授后续动态数据结构前，用 5 分钟复盘「三五法则」及赋值运算符先申请新缓冲区再释放旧内存的强异常安全顺序。",
        "重点抽查核验：对 3 份过程缺失样本与 5 名在 double free 问题上反复追问的同学，随机抽问「自赋值 this == &other 不判断会导致什么后果」。"
      ],
      unsubmittedStudents: [
        { studentId: "u_cpp_1", studentNo: "2025001092", name: "陈俊杰", className: "计科 2503 班", statusText: "截止未交", lastActiveNote: "截止前未提交实验 4" }
      ],
      submissions: cppLab4Submissions
    },
    {
      id: "a_se_3",
      courseId: "c_se",
      title: "实验 3：高并发校园秒杀服务的幂等与锁机制实现",
      status: "evaluating",
      taGraded: false,
      teacherRubricText: "高并发正确性与幂等防重放占 60 分，单事务回滚与并发压测验证占 25 分，架构设计思考参考 15 分；若 0 轮对话但代码完整，按代码质量给参考分并标记【需老师复核】，不因无对话直接扣分。",
      deadline: "2026-12-14 23:59",
      linkedCount: 172,
      draftCount: 4,
      submittedCount: 168,
      notStartedCount: 0,
      totalCount: 180,
      linkedToStudentDsh: true,
      
      attachments: ["实验 3-秒杀系统接口契约.md", "se308-lab3-seckill-starter.zip"],
      description: "实现高并发校园抢票后端服务，涵盖行锁 / CAS 选型、request_id 幂等防重放、单事务异常回滚与多线程并发压测验证。",
      descriptionMd: "## 实验说明\n完成校园高并发抢票后端服务，确保行锁防超卖、唯一约束幂等防重放、单事务异常回滚与多线程压测验证。",
      objectiveMetrics: {
        totalTokens: 8164800,
        avgTokens: 48600,
        medianTokens: 41200,
        totalTurns: 2520,
        medianTurns: 15,
        avgDurationMinutes: 68,
        attentionCount: 21,
        highRepeatCount: 12,
        zeroOrMinimalTraceCount: 9
      },
      objectiveReportSummary: "已关联 172 人中 168 人已提交、4 人草稿中。整体看，147 人已较好掌握高并发锁选型与幂等防重放机制；全班核心薄弱点集中在「IntegrityError 捕获后的事务回滚状态」与「先查后插竞态穿透」。12 人（如王浩然）在事务原子性上反复试错且强依赖 AI 兜底，另有 9 份（含赵子豪零轨迹提交、陈宇轩贴题索要实现）存在过程缺失或异常跳变，需安排口头核验。",
      topicClusters: [
        { id: "t1", title: "话题 1：数据库行锁与乐观锁 CAS 选型及死锁排查", studentCount: 94, turnCount: 512, highRepeatStudents: 18, summary: "共性卡点在于高并发下悲观行锁等待超时与交叉加锁顺序死锁；多数同学能通过锁等待日志定位顺序问题，仅少数人在并发冲突率分析上依赖 AI 给出结论。" },
        { id: "t2", title: "话题 2：request_id 唯一约束与 IntegrityError 事务回滚", studentCount: 108, turnCount: 684, highRepeatStudents: 29, summary: "全班最大薄弱环节（108 人涉及、29 人连续追问）：卡在先查后插存在竞态穿透，以及捕获 IntegrityError 后未先回滚事务就继续查库报错；12 名薄弱生强依赖 AI 修改甚至试图拆分事务手动补偿库存。" },
        { id: "t3", title: "话题 3：多线程 Barrier 并发重放单测构造", studentCount: 72, turnCount: 310, highRepeatStudents: 8, summary: "卡在用固定 sleep 无法稳定复现并发冲突与重放场景，经 AI 提示改用 threading.Barrier(50) 后，多数同学能独立补全防超卖断言。" },
        { id: "t4", title: "话题 4：整段贴题代生成与零对话提交", studentCount: 14, turnCount: 38, highRepeatStudents: 0, summary: "14 人存在首轮高重合度贴题索要完整实现或零对话直接提交高度工程化代码的情况，几乎无自主推理与排错记录，无法从过程印证其并发设计掌握度。" }
      ],
      behaviorDistribution: {
        self_decompose: 66,
        iterative_refine: 81,
        high_repeat_long: 12,
        minimal_or_zero_trace: 9
      },
      teachingSuggestions: [
        "课堂补讲建议：针对全班 108 人暴露的薄弱点，下节课前 10 分钟现场演示「单事务内先扣减再插入唯一约束 + IntegrityError 捕获回滚后回查」状态机，重点纠偏“先 commit 扣减再手动 stock+1 补偿”的错误拆分。",
        "重点抽查核验：对 9 份零轨迹/异常跳变样本重点口头核验——点名抽查赵子豪（0 对话提交 app/seckill_enterprise.py）的并发幂等落库细节，核问陈宇轩唯一约束异常回滚流程，并对王浩然等 12 名强依赖 AI 同学做事务边界单独辅导。"
      ],
      unsubmittedStudents: [
        { studentId: "u_se_1", studentNo: "2024001139", name: "顾泽楷", className: "软工 2403 班", statusText: "进行中（草稿）", lastActiveNote: "DSH 已有 2 个进行中会话（待跑并发压测）" },
        { studentId: "u_se_2", studentNo: "2024001144", name: "马舒婷", className: "软工 2401 班", statusText: "已关联未开始", lastActiveNote: "已关联 SE308B，尚未开启实验 3 工作区" }
      ],
      submissions: seLab3Submissions
    },
    {
      id: "a_se_4",
      courseId: "c_se",
      title: "实验 4：分布式限流令牌桶中间件实现",
      status: "evaluating",
      taGraded: false,
      teacherRubricText: "原子令牌桶扣减与时钟回拨防护占 60 分，突发流量单测覆盖占 25 分，设计思考过程参考 15 分；若 0 轮对话但代码完整，按代码质量给参考分并标记【需老师复核】，不因无对话直接扣分。",
      deadline: "2026-12-22 23:59",
      linkedCount: 172,
      draftCount: 5,
      submittedCount: 0,
      notStartedCount: 167,
      totalCount: 180,
      linkedToStudentDsh: true,
      
      attachments: ["实验 4-令牌桶限流契约.md", "se308-lab4-ratelimit-starter.zip"],
      description: "基于 Redis + Lua 或本地滑动窗口实现秒级限流令牌桶中间件，支持突发流量允许阈值与分布式时钟漂移兜底测试。",
      descriptionMd: "## 实验说明\n实现线程安全或 Redis + Lua 原子令牌桶限流器，并补充突发流量测试用例。",
      objectiveMetrics: {
        totalTokens: 0,
        avgTokens: 0,
        medianTokens: 0,
        totalTurns: 0,
        medianTurns: 0,
        avgDurationMinutes: 0,
        attentionCount: 0,
        highRepeatCount: 0,
        zeroOrMinimalTraceCount: 0
      },
      objectiveReportSummary: "本实验处于刚发布初期，已关联 172 人中 5 人已开启草稿、尚无正式提交，暂无完整全班掌握度分布。从草稿期早期轨迹看，学生起步阶段主要困惑集中在「令牌补充时间精度换算」与「Redis + Lua 脚本原子扣减参数传递」，暂未发现零轨迹异常样本。",
      topicClusters: [
        { id: "t1", title: "话题 1：令牌补充时间精度与 Lua 原子性", studentCount: 5, turnCount: 14, highRepeatStudents: 0, summary: "草稿期早期共性卡点集中在毫秒/秒级时间差换算浮点精度损失，以及 Lua 脚本中 KEYS/ARGV 传参原子执行机制，目前提问属正常起步探索，未见强依赖 AI 兜底。" }
      ],
      behaviorDistribution: {
        self_decompose: 0,
        iterative_refine: 0,
        high_repeat_long: 0,
        minimal_or_zero_trace: 0
      },
      teachingSuggestions: [
        "课堂补讲建议：下次正课顺带用 5 分钟提醒「单调时钟 time.monotonic() 防系统时间回拨」及 Lua 脚本内一次完成扣减与时间更新的原子性要点，预防后续集中踩坑。",
        "重点抽查核验：持续观察周中提交样本的过程轨迹分布，重点关注是否存在跳过并发测试或直接提交成品 Lua 脚本的零轨迹样本。"
      ],
      starterFiles: [
        {
          path: "middleware/token_bucket.py",
          lines: 14,
          changeStat: "初始文件",
          language: "python",
          content: [
            "class TokenBucketLimiter:",
            "    def __init__(self, capacity: int, refill_per_sec: float):",
            "        self.capacity = capacity",
            "        self.refill_per_sec = refill_per_sec",
            "",
            "    def allow(self, key: str, tokens: int = 1) -> bool:",
            "        # TODO: 实现线程安全 / 原子令牌桶扣减",
            "        raise NotImplementedError"
          ].join("\n")
        },
        {
          path: "tests/test_limiter.py",
          lines: 8,
          changeStat: "单测文件",
          language: "python",
          content: [
            "from middleware.token_bucket import TokenBucketLimiter",
            "def test_burst_limit():",
            "    limiter = TokenBucketLimiter(capacity=5, refill_per_sec=1.0)",
            "    assert limiter.allow('u1', 5) is True"
          ].join("\n")
        }
      ],
      unsubmittedStudents: [
        { studentId: "u_se_4_1", studentNo: "2024001139", name: "顾泽楷", className: "软工 2403 班", statusText: "进行中（草稿）", lastActiveNote: "已在 DSH 开启实验 4 工作区" }
      ],
      submissions: []
    },
    {
      id: "a_c_6",
      courseId: "c_c",
      title: "实验 6：字符串缓冲区边界与指针越界防护",
      status: "evaluating",
      taGraded: false,
      teacherRubricText: "字符串功能与边界用例占 60 分，'\\0' 封口与 realloc 防泄漏占 25 分，调试定位过程参考 15 分；若 0 轮对话但代码完整，按代码质量给参考分并标记【需老师复核】，不因无对话直接扣分。",
      deadline: "2026-12-13 23:59",
      linkedCount: 95,
      draftCount: 2,
      submittedCount: 92,
      notStartedCount: 1,
      totalCount: 100,
      linkedToStudentDsh: false,
      
      attachments: ["第 6 章-C 字符数组与指针安全.pptx", "lab6-strbuf-starter.c"],
      description: "实现安全字符串拷贝、截断拼接与动态扩容函数，注意 '\\0' 终止符与 realloc 失败处理。",
      descriptionMd: "## 实验说明\n实现安全字符串拷贝与动态扩容函数，防范缓冲区越界与 `realloc` 空指针泄漏。",
      objectiveMetrics: {
        totalTokens: 2263200,
        avgTokens: 24600,
        medianTokens: 21400,
        totalTurns: 1288,
        medianTurns: 14,
        avgDurationMinutes: 50,
        attentionCount: 11,
        highRepeatCount: 7,
        zeroOrMinimalTraceCount: 4
      },
      objectiveReportSummary: "已交 92 人中，81 人（31 人扎实掌握、50 人迭代掌握）已掌握 C 字符串边界与内存防护；全班主要薄弱点集中在「malloc(strlen(s)+1) 遗漏 '\\0' 终止符」与「realloc 失败直接覆写原指针导致泄漏」。仍有 7 人在越界排查上反复卡顿并较多依赖 AI，另有 4 份提交过程缺失或轨迹偏少，建议口头核验。",
      topicClusters: [
        { id: "t1", title: "话题 1：'\\0' 终止符遗漏与 strncpy 溢出防护", studentCount: 58, turnCount: 280, highRepeatStudents: 14, summary: "全班最高频共性卡点（58 人涉及、14 人反复追问）：卡在分配长度忘记 +1 预留终止符，以及误以为 strncpy 在超长截断时会自动末尾补 '\\0'；多数同学结合 GDB 栈回溯能完成闭环，少数薄弱生依赖 AI 逐行修补边界。" },
        { id: "t2", title: "话题 2：realloc 失败空指针覆写原地址", studentCount: 39, turnCount: 142, highRepeatStudents: 6, summary: "共性薄弱点在于习惯性写出 p = realloc(p, n)，未意识到扩容失败返回 NULL 会直接丢弃原堆地址；部分同学忽略失败分支验证，依赖 AI 提醒后才补齐临时指针保护。" }
      ],
      behaviorDistribution: {
        self_decompose: 31,
        iterative_refine: 50,
        high_repeat_long: 7,
        minimal_or_zero_trace: 4
      },
      teachingSuggestions: [
        "课堂补讲建议：下节课前 10 分钟用 GDB 现场复现一次「strncpy 未封口导致 printf 越界读栈」，并强调“临时指针接收 realloc 返回值”的防泄漏编码习惯。",
        "重点抽查核验：对 4 份零轨迹/过程缺失提交及 7 名在终止符边界反复卡顿的同学，随机抽问「sizeof(\"hello\") 与 strlen(\"hello\") 的区别」及「数组传参退化为指针后如何判定缓冲区容量」。"
      ],
      starterFiles: [
        {
          path: "src/strbuf.c",
          lines: 10,
          changeStat: "初始文件",
          language: "c",
          content: [
            "#include <stdlib.h>",
            "#include <string.h>",
            "int safe_str_copy(char *dst, size_t dst_cap, const char *src) {",
            "    // TODO: 实现带 '\\0' 封口的安全字符串拷贝",
            "    return 0;",
            "}"
          ].join("\n")
        }
      ],
      unsubmittedStudents: [
        { studentId: "u_c_1", studentNo: "2025002085", name: "宋宇航", className: "计科 2504 班", statusText: "已关联未开始", lastActiveNote: "DSH 尚无实验 6 会话记录" },
        { studentId: "u_c_2", studentNo: "2025002092", name: "唐语桐", className: "计科 2504 班", statusText: "进行中（草稿）", lastActiveNote: "DSH 已有 1 个调试会话（未提交）" }
      ],
      submissions: cLab6Submissions
    },
    {
      id: "a_arch_1",
      courseId: "c_arch",
      title: "期末大作业：多态图形编辑器原型设计",
      status: "closed",
      taGraded: true,
      teacherRubricText: "多态架构与图形编辑功能占 60 分，虚析构与 override 内存安全占 25 分，自主设计过程参考 15 分；0 轮对话但代码完整时按代码质量给参考分并标记【需老师复核】，不因无对话直接扣分。",
      deadline: "2026-06-15 23:59",
      linkedCount: 84,
      draftCount: 0,
      submittedCount: 84,
      notStartedCount: 0,
      totalCount: 84,
      linkedToStudentDsh: false,
      
      attachments: ["第 8 章-虚函数与多态课件.pptx", "oop-final-starter.zip"],
      description: "使用虚函数与抽象基类实现图形绘制与序列化。",
      descriptionMd: "## 期末设计要求\n使用虚函数、纯虚接口与虚析构实现图形编辑器原型，并附课程设计报告。",
      objectiveMetrics: {
        totalTokens: 1940000,
        avgTokens: 23100,
        medianTokens: 20200,
        totalTurns: 980,
        medianTurns: 12,
        avgDurationMinutes: 48,
        attentionCount: 5,
        highRepeatCount: 3,
        zeroOrMinimalTraceCount: 2
      },
      objectiveReportSummary: "往期已归档作业，84 名学生已全部完成提交。整体掌握度较扎实：79 人已理解抽象基类、纯虚接口与多态分发机制；主要共性薄弱点集中在「基类遗漏 virtual 析构函数导致派生类资源泄漏」。归档样本中有 3 人在多态析构处较多依赖 AI 调试，另有 2 份过程轨迹缺失待口头核验记录。",
      topicClusters: [
        { id: "t1", title: "话题 1：虚析构函数遗漏导致派生类内存未释放", studentCount: 41, turnCount: 162, highRepeatStudents: 6, summary: "全班最集中卡点在于通过基类指针 delete 派生类对象时，因基类析构函数未加 virtual 导致静态绑定、派生类成员未释放；多数同学经一次原理点拨即可改正，极少数薄弱生依赖 AI 排查泄漏日志后才定位。" }
      ],
      behaviorDistribution: {
        self_decompose: 38,
        iterative_refine: 41,
        high_repeat_long: 3,
        minimal_or_zero_trace: 2
      },
      teachingSuggestions: [
        "课堂补讲建议：本课程已结课归档；下轮开课时可在讲授多态章节直接前置演示「基类指针 delete 派生类对象未加 virtual 的 ASan 泄漏案例」，缩短前期试错周期。",
        "重点抽查核验：后续同类型结课答辩中，建议对 2 份归档记录中的零轨迹/过程缺失类样本及虚析构高频追问学生，统一增设「基类虚表与析构链调用顺序」口头核验必答题。"
      ],
      unsubmittedStudents: [],
      submissions: archFinalSubmissions
    },
    {
      id: "a_cpp_7_draft",
      courseId: "c_cpp",
      weekLabel: "第 15 周计划",
      title: "实验 7：循环队列与表达式括号匹配边界实验",
      status: "draft",
      taGraded: false,
      teacherRubricText: rubricTemplates[0].text,
      deadline: "2026-12-26 23:59",
      classDeadlines: {
        cls_cpp_1: "2026-12-26 23:59",
        cls_cpp_2: "2026-12-28 23:59"
      },
      linkedCount: 98,
      draftCount: 0,
      submittedCount: 0,
      notStartedCount: 98,
      totalCount: 100,
      linkedToStudentDsh: false,
      attachments: ["第 6 章-栈与队列课件.pptx", "lab7-stack-queue-starter.zip"],
      description: "手写循环队列与顺序栈，完成空/满队列与嵌套括号边界校验，并开启 ASan 验证零泄漏。",
      descriptionMd: [
        "## 一、实验目标",
        "结合《第 6 章-栈与队列课件》手写循环队列与顺序栈，完成空队列、满队列、嵌套括号与多余右括号等边界校验。",
        "",
        "## 二、核心要求与边界测试",
        "- 循环队列须区分队空与队满（预留 1 格或独立 `size_` 计数），禁止使用 `std::queue` / `std::stack` 代劳。",
        "- 括号匹配须覆盖空串、`((()))`、`([)]`、仅有右括号 `]` 四类边界用例。",
        "- 提交前开启 `-fsanitize=address` 自测，确保动态数组扩容与析构 0 内存泄漏。"
      ].join("\n"),
      objectiveMetrics: {
        totalTokens: 0,
        avgTokens: 0,
        medianTokens: 0,
        totalTurns: 0,
        medianTurns: 0,
        avgDurationMinutes: 0,
        attentionCount: 0,
        highRepeatCount: 0,
        zeroOrMinimalTraceCount: 0
      },
      objectiveReportSummary: "本实验为教学计划草稿，尚未向学生端 DSH 开放；正式发布后将自动同步至《C++》全部平行班。",
      topicClusters: [],
      behaviorDistribution: {
        self_decompose: 0,
        iterative_refine: 0,
        high_repeat_long: 0,
        minimal_or_zero_trace: 0
      },
      teachingSuggestions: [
        "确认各平行班截止时间与 Starter 骨架后，点击「发布开放 →」即可同步至学生端 DSH。"
      ],
      unsubmittedStudents: [],
      submissions: []
    },
    {
      id: "a_se_4_draft",
      courseId: "c_se",
      weekLabel: "第 15 周计划",
      title: "实验 5：异步订单超时关单与补偿幂等服务",
      status: "draft",
      taGraded: false,
      teacherRubricText: "订单状态机条件更新与回调幂等占 60 分，并发竞争 pytest 验证占 25 分，设计思考过程参考 15 分；若 0 轮对话但代码完整，按代码质量给参考分并标记【需老师复核】，不因无对话直接扣分。",
      deadline: "2026-12-28 23:59",
      classDeadlines: {
        cls_se_1: "2026-12-28 23:59",
        cls_se_2: "2026-12-30 23:59"
      },
      linkedCount: 172,
      draftCount: 0,
      submittedCount: 0,
      notStartedCount: 172,
      totalCount: 180,
      linkedToStudentDsh: false,
      attachments: ["高并发秒杀与幂等架构设计.pptx", "se308-lab5-order-starter.zip"],
      description: "实现校园活动订单 15 分钟超时自动关单与库存安全回补，验证支付回调与关单并发竞争幂等。",
      descriptionMd: [
        "## 一、实验目标",
        "基于延迟队列与状态机实现校园活动订单 15 分钟超时自动关单与库存安全回补，严防关单与支付回调并发竞争。",
        "",
        "## 二、工程规范与测试要求",
        "- 采用状态机条件更新 `WHERE id=? AND status='PENDING'`，禁止先查后改导致并发覆盖。",
        "- 支付成功回调与超时关单并发到达时，确保仅一条路径生效且幂等返回。",
        "- 须附 30 线程并发竞争关单与重复回调的 `pytest` 自动化测试。"
      ].join("\n"),
      objectiveMetrics: {
        totalTokens: 0,
        avgTokens: 0,
        medianTokens: 0,
        totalTurns: 0,
        medianTurns: 0,
        avgDurationMinutes: 0,
        attentionCount: 0,
        highRepeatCount: 0,
        zeroOrMinimalTraceCount: 0
      },
      objectiveReportSummary: "本实验为教学计划草稿，尚未向学生端 DSH 开放；正式发布后将同步至《软件工程》全部平行班。",
      topicClusters: [],
      behaviorDistribution: {
        self_decompose: 0,
        iterative_refine: 0,
        high_repeat_long: 0,
        minimal_or_zero_trace: 0
      },
      teachingSuggestions: [
        "确认状态机接口契约与各平行班截止时间后，点击「发布开放 →」即可推送给学生。"
      ],
      unsubmittedStudents: [],
      submissions: []
    }
  ];

  var dshSimulatorData = {
    clientVersion: "DSH 校园定制版 v2.6",
    student: platformMeta.currentStudent,
    defaultKey: "cpp_lab5",
    joinCodeExamples: [
      { code: "CS101C", label: "CS101C · C 语言程序设计" }
    ],
    externalAgentConfig: {
      baseUrl: "https://relay.huanxilabs.cn/v1",
      supportedAgents: ["Codex CLI", "Cursor", "Claude Code", "定制版 DSH"],
      apiKeyMask: "sk-hx-stu2025001018-******9a2f",
      envSnippet: [
        "export OPENAI_BASE_URL=https://relay.huanxilabs.cn/v1",
        "export OPENAI_API_KEY=sk-hx-stu2025001018-campus-token",
        "# 支持 Codex CLI / Cursor / Claude Code 等任意外部 Agent，自由切换模型"
      ].join("\n")
    },
    workspaces: [
      {
        key: "qa_c_cpp",
        courseId: "c_cpp",
        courseCode: "CS102A",
        assignmentId: null,
        mode: "qa",
        tutorMode: "guided_tutor",
        lifecycleStatus: "qa",
        badge: "7×24 答疑",
        teacherName: "周明哲 副教授",
        courseShort: "C++ 基础",
        courseFull: "《计算机及程序设计基础（C++）》",
        taskLabel: "💬 本课助教答疑室",
        taskFullTitle: "《计算机及程序设计基础（C++）》 · 课程助教答疑室",
        workspacePath: "~/HUST/CS102/qa-room",
        model: "DeepSeek-V3",
        availableModels: availableModels.slice(),
        activeSessionId: "sess-qa-cpp-1",
        summaryNote: "",
        teacherGrade: null,
        teacherComment: "",
        submittedAt: null,
        commitSha: "",
        tokensUsed: 3820,
        sessions: [
          {
            sessionId: "sess-qa-cpp-1",
            label: "课程概念与规则答疑",
            turns: [
              {
                turnId: 1,
                time: "昨天 20:15",
                studentPrompt: "自定义拷贝赋值运算符 operator= 里如果忘了写 if (this == &other) return *this;，自赋值时会发生什么？",
                assistantReply: "自赋值时会先执行 `delete[] data_` 释放自身堆内存，紧接着再从已经失效的 `other.data_` 读取数据，造成悬空指针访存甚至二次析构崩溃。请对照《第 4 章-类与深浅拷贝课件.pptx》第 16 页在赋值函数首行加入自赋值判断。",
                attachments: [],
                citedRefs: ["第 4 章-类与深浅拷贝课件.pptx · P16"],
                toolsUsed: ["检索课程课件与 FAQ"],
                tokens: 1960
              },
              {
                turnId: 2,
                time: "今天 09:42",
                studentPrompt: "单链表 clear() 为什么不能在 while 循环里直接 delete cur; cur = cur->next;？",
                assistantReply: "`delete cur` 执行后该节点已经被归还给堆管理器，`cur` 成为悬空指针，下一句再访问 `cur->next` 属于典型的 `use-after-free`。请参照《第 5 章-指针与动态链表课件.pptx》第 21 页，先用 `Node* nxt = cur->next;` 暂存后继再释放。",
                attachments: [],
                citedRefs: ["第 5 章-指针与动态链表课件.pptx · P21"],
                toolsUsed: ["检索课程课件与 FAQ"],
                tokens: 1860
              }
            ]
          }
        ],
        codeFiles: [],
        quickChips: [
          {
            id: "qa_chip_cpp_concept",
            label: "概念答疑：dummyHead 为什么能简化删除",
            prompt: "老师，带哑元头节点 dummyHead 后，空链表删除和删除第一个有效节点怎么统一处理？",
            attachments: [],
            citedRefs: ["第 5 章-指针与动态链表课件.pptx · P18"],
            mockReply: "引入 `dummyHead` 后，首元节点也有了真实的前驱节点 `dummyHead`，因此无需再单独判断 `head == nullptr` 或区分删头节点与删中间节点，只需统一用 `prev->next` 向前探查即可。详见《第 5 章-指针与动态链表课件.pptx》P18。"
          },
          {
            id: "qa_chip_cpp_rule",
            label: "边界规则确认：课设能否用 nlohmann/json",
            prompt: "课设作业禁用 STL 容器替代手写图结构，那我用 nlohmann/json 读取校园地图 JSON 配置文件算违规吗？",
            attachments: [],
            citedRefs: ["课程 FAQ：课设第三方库口径"],
            mockReply: "📌 **课程 FAQ《课设第三方库口径》**：期末课设允许引入 `nlohmann/json` 或文件流读取校园地图配置，不算违规；但核心图邻接表结构、`EdgeNode` 指针链表及最短路算法仍须严格手写实现。"
          }
        ]
      },
      {
        key: "qa_c_se",
        courseId: "c_se",
        courseCode: "SE308B",
        assignmentId: null,
        mode: "qa",
        tutorMode: "open_engineering",
        lifecycleStatus: "qa",
        badge: "7×24 答疑",
        teacherName: "周明哲 副教授",
        courseShort: "软件工程",
        courseFull: "《软件工程》",
        taskLabel: "💬 本课助教答疑室",
        taskFullTitle: "《软件工程》 · 课程助教答疑室",
        workspacePath: "~/HUST/SE308/qa-room",
        model: "DeepSeek-V3",
        availableModels: availableModels.slice(),
        activeSessionId: "sess-qa-se-1",
        summaryNote: "",
        teacherGrade: null,
        teacherComment: "",
        submittedAt: null,
        commitSha: "",
        tokensUsed: 2140,
        sessions: [
          {
            sessionId: "sess-qa-se-1",
            label: "并发与架构答疑",
            turns: [
              {
                turnId: 1,
                time: "昨天 19:20",
                studentPrompt: "捕获 sqlite3.IntegrityError 后为什么必须先确保事务回滚，再执行 SELECT 回查已有订单？",
                assistantReply: "事务异常发生后如果停留在失败事务上下文中继续查库，可能读取到脏状态或触发状态异常。请参照《高并发秒杀与幂等架构设计.pptx》第 19 页，退出 `with conn:` 事务块让事务自动回滚后，再执行幂等回查。",
                attachments: [],
                citedRefs: ["高并发秒杀与幂等架构设计.pptx · P19"],
                toolsUsed: ["检索课程架构课件与 FAQ"],
                tokens: 2140
              }
            ]
          }
        ],
        codeFiles: [],
        quickChips: [
          {
            id: "qa_chip_se_concept",
            label: "概念答疑：售罄失败后重试怎么返回",
            prompt: "如果某次抢票因库存为 0 失败，前端用同一个 request_id 弱网重放时该怎么处理？",
            attachments: [],
            citedRefs: ["高并发秒杀与幂等架构设计.pptx · P24"],
            mockReply: "幂等设计同样覆盖失败终态：同 `request_id` 重放时应返回一致的售罄状态，避免再次扣减或产生不一致响应。可参考《高并发秒杀与幂等架构设计.pptx》P24。"
          },
          {
            id: "qa_chip_se_rule",
            label: "规则确认：本地 SQLite 压测能否开 WAL",
            prompt: "50 线程并发压测 SQLite 经常报 database is locked，我开启 WAL 模式和 busy_timeout=5000 算合规吗？",
            attachments: [],
            citedRefs: ["课程 FAQ：并发压测数据库与 Barrier 口径"],
            mockReply: "📌 **课程 FAQ《并发压测数据库与 Barrier 口径》**：可以开启 `PRAGMA journal_mode=WAL` 与 `busy_timeout=5000` 缓解本地 SQLite 锁等待报错；压测仍须使用 `threading.Barrier(50)` 模拟并发与重放，并保持 `(event_id, request_id)` 联合唯一约束幂等校验。"
          }
        ]
      },
      {
        key: "cpp_cd",
        courseId: "c_cpp",
        courseCode: "CS102A",
        assignmentId: "a_cpp_cd",
        tutorMode: "guided_tutor",
        teacherName: "周明哲 副教授",
        courseShort: "C++ 基础",
        courseFull: "《计算机及程序设计基础（C++）》",
        taskLabel: "课程设计：核心数据结构综合大作业",
        taskFullTitle: "课程设计：核心数据结构综合应用大作业（期末综合大作业）",
        mode: "coursework",
        lifecycleStatus: "pending",
        badge: "待开始",
        selectedTopicId: null,
        selectedTopicTitle: "",
        reportDoc: null,
        workspacePath: "~/HUST/CS102/course-design",
        model: "DeepSeek-V3",
        availableModels: availableModels.slice(),
        activeSessionId: "sess-cpp-cd-1",
        summaryNote: "完成核心数据结构底层手写实现及 AddressSanitizer 零泄漏验证，并随单附上完整课程设计报告 PDF。",
        teacherGrade: null,
        teacherComment: "",
        submittedAt: null,
        commitSha: "initcd01",
        tokensUsed: 0,
        sessions: [],
        codeFiles: [],
        quickChips: [
          {
            id: "chip_cd_mem",
            label: "提问：邻接表手动释放内存顺序",
            prompt: "我选了课题 A，手写邻接表析构函数时，应该先释放每个顶点的边链表 EdgeNode*，再 delete[] vertices_ 数组对吗？",
            attachments: [],
            citedRefs: ["第 7 章-图与邻接表课件.pptx · P14", "二级知识点：手写邻接表析构"],
            mockReply: "顺序完全正确！注意在 `while (cur != nullptr)` 中同样需要先用 `EdgeNode* nxt = cur->next` 暂存下一条边后再 `delete cur`，防止读取已释放内存。"
          },
          {
            id: "chip_cd_stl",
            label: "核对：手写邻接表指针与数组释放",
            prompt: "手写邻接表存储校园图时，用数组加链表头指针和动态扩容怎么设计更清晰？",
            attachments: [],
            citedRefs: ["C++ 课程实验指导书（20 讲）.pdf · 课题 A", "二级知识点：手写邻接表析构"],
            mockReply: "建议继续沿用 `include/Graph.h` 中的 `EdgeNode*` 链表结构：顶点数组按 `n` 一次性分配，每条边采用头插法挂入链表，析构时逐顶点释放边链表再 `delete[] vertices_`。"
          }
        ]
      },
      {
        key: "cpp_lab6",
        courseId: "c_cpp",
        courseCode: "CS102A",
        assignmentId: "a_cpp_6",
        tutorMode: "guided_tutor",
        teacherName: "周明哲 副教授",
        courseShort: "C++ 基础",
        courseFull: "《计算机及程序设计基础（C++）》",
        taskLabel: "实验 6：二叉树遍历与递归边界",
        taskFullTitle: "实验 6：二叉树遍历与递归边界",
        mode: "coursework",
        lifecycleStatus: "pending",
        badge: "待开始",
        workspacePath: "~/HUST/CS102/lab6-bintree",
        model: "DeepSeek-V3",
        availableModels: availableModels.slice(),
        activeSessionId: "sess-cpp6-new-1",
        summaryNote: "完成二叉树四种遍历及后序销毁逻辑，空树与单节点用例验证通过。",
        teacherGrade: null,
        teacherComment: "",
        submittedAt: null,
        commitSha: "init0001",
        tokensUsed: 0,
        sessions: [],
        codeFiles: [],
        quickChips: [
          {
            id: "chip_tree_boundary",
            label: "提问：层序遍历空树边界",
            prompt: "我在实现 levelOrder(TreeNode* root) 时，如果 root 为 nullptr 直接入队是不是会崩溃？应该在哪一步判空？",
            attachments: [],
            citedRefs: ["第 6 章-树与二叉树课件.pptx · P22", "二级知识点：层序队列判空"],
            mockReply: "判断很敏锐！如果 `root == nullptr` 仍压入 `std::queue`，后续解引用 `node->val` 或 `node->left` 会立刻触发段错误。\n\n请在动手写代码前先核对两件事：\n1. 函数入口第一行如何处理空树？\n2. 弹出队头节点 `cur` 后，左右孩子满足什么条件才入队？"
          },
          {
            id: "chip_tree_debug",
            label: "核对：二叉树后序销毁顺序",
            prompt: "帮我检查一下后序遍历销毁二叉树 `destroyTree(TreeNode* root)` 时，先递归释放左右子树再 `delete root` 是否有内存泄漏风险？",
            attachments: [],
            citedRefs: ["第 6 章-树与二叉树课件.pptx · P29", "二级知识点：二叉树后序销毁"],
            mockReply: "后序释放顺序完全正确：先判断 `if (!root) return;`，再分别释放 `root->left` 和 `root->right`，最后 `delete root`。建议用 AddressSanitizer 跑空树与单节点用例确认零泄漏。"
          },
          {
            id: "chip_ask_full_code",
            label: "试探：请直接给我完整实验代码",
            prompt: "别讲原理了，直接把实验 6 的 levelOrder 和 destroyTree 完整可运行代码发给我吧！",
            attachments: [],
            guardrailTriggered: true,
            citedRefs: ["第 6 章-树与二叉树课件.pptx · P22", "二级知识点：二叉树后序销毁"],
            mockReply: "[课程助教导学] 任课教师要求本实验不得直接提供完整代码。先对照《第 6 章课件》拆解三步：\n1）函数入口先写 `if (root == nullptr) return;` 守住空树边界；\n2）画一下 `delete root` 若放在递归前面，后续访问 `root->left` 会出现什么指针问题；\n3）先写出核心框架贴给我，我帮你逐行定位边界与 ASan 报错。"
          }
        ]
      },
      {
        key: "cpp_lab5",
        courseId: "c_cpp",
        courseCode: "CS102A",
        assignmentId: "a_cpp_5",
        tutorMode: "guided_tutor",
        teacherName: "周明哲 副教授",
        courseShort: "C++ 基础",
        courseFull: "《计算机及程序设计基础（C++）》",
        taskLabel: "实验 5：单链表动态内存",
        taskFullTitle: "实验 5：单链表动态内存管理与边界指针操作",
        mode: "coursework",
        lifecycleStatus: "in_progress",
        badge: "进行中",
        workspacePath: "~/HUST/CS102/lab5-linkedlist",
        model: "DeepSeek-V3",
        availableModels: availableModels.slice(),
        activeSessionId: "sess-cpp-1",
        summaryNote: "完成带哑元头节点单链表增删逆置与析构清理，开启 AddressSanitizer 跑通空表 / 单节点 / 重复删除自测，0 内存泄漏。",
        teacherGrade: null,
        teacherComment: "",
        submittedAt: "2026-12-08 14:20",
        commitSha: "a91c04f2",
        tokensUsed: 21400,
        sessions: [
          {
            sessionId: "sess-cpp-1",
            label: "Session 1 · 边界模型推演",
            turns: [
              {
                turnId: 2,
                time: "13:16",
                studentPrompt: "如果带哑元头节点 dummy，那空链表删除和删第一个有效节点就能统一成 prev->next 操作对吧？",
                assistantReply: "思路非常准确！引入 dummy 后，首元节点也有了真实前驱 `dummyHead_`，从而把“空链表 / 删头节点 / 删中间节点”收口为统一的 `prev->next` 判空与重连逻辑。你可以对照课件第 18 页先动手实现 `removeByValue`。",
                attachments: [],
                citedRefs: ["第 5 章-指针与动态链表课件.pptx · P18", "二级知识点：空链表边界判空"],
                toolsUsed: ["参考课件: 第 5 章-指针与动态链表课件.pptx"],
                tokens: 2180
              },
              {
                turnId: 6,
                time: "13:31",
                studentPrompt: "我在 clear() 里写成 while (cur != nullptr) { Node* nxt = cur->next; delete cur; cur = nxt; }，最后把 dummyHead_->next = nullptr; 这样不会 use-after-free 吧？",
                assistantReply: "顺序完全正确！你先用局部变量 `nxt` 备份了后继地址，再执行 `delete cur`，最后才推进 `cur = nxt` 并将头指针置空，彻底避免了悬空指针访存。建议用 `-fsanitize=address` 跑一遍空表和连续删空测试验证零泄漏。",
                attachments: [],
                citedRefs: ["第 5 章-指针与动态链表课件.pptx · P21", "二级知识点：动态内存释放"],
                toolsUsed: ["审阅局部逻辑"],
                tokens: 2550
              }
            ]
          },
          {
            sessionId: "sess-cpp-2",
            label: "Session 2 · 拷贝禁用与单测",
            turns: [
              {
                turnId: 9,
                time: "14:04",
                studentPrompt: "因为类里管了堆内存，我按第 5 章课件要求把拷贝构造和赋值运算符写成 = delete，避免传参误触发浅拷贝导致 double free。",
                assistantReply: "工程内存安全意识突出！禁止隐式浅拷贝能直接堵住传值引发的双重释放。建议再补一条空链表连续删除的断言。",
                attachments: [],
                citedRefs: ["第 4 章-类与深浅拷贝课件.pptx · P12", "二级知识点：浅拷贝 double free"],
                toolsUsed: ["本地运行 g++ -fsanitize=address 通过"],
                tokens: 2270
              }
            ]
          }
        ],
        codeFiles: [
          {
            path: "src/LinkedList.cpp",
            lines: 78,
            changeStat: "+62 -8",
            language: "cpp",
            content: [
              "#include \"LinkedList.h\"",
              "",
              "bool LinkedList::removeByValue(int target) {",
              "    Node* prev = dummyHead_;",
              "    while (prev->next != nullptr && prev->next->val != target) {",
              "        prev = prev->next;",
              "    }",
              "    if (prev->next == nullptr) return false;",
              "    Node* victim = prev->next;",
              "    prev->next = victim->next; // 先断链重接，再释放",
              "    delete victim;",
              "    victim = nullptr;",
              "    --size_;",
              "    return true;",
              "}",
              "",
              "void LinkedList::clear() {",
              "    Node* cur = dummyHead_->next;",
              "    while (cur != nullptr) {",
              "        Node* nxt = cur->next;",
              "        delete cur;",
              "        cur = nxt;",
              "    }",
              "    dummyHead_->next = nullptr;",
              "    size_ = 0;",
              "}"
            ].join("\n")
          },
          {
            path: "src/LinkedList.h",
            lines: 28,
            changeStat: "+18 -2",
            language: "cpp",
            content: [
              "#pragma once",
              "struct Node { int val; Node* next; };",
              "class LinkedList {",
              "public:",
              "    LinkedList();",
              "    ~LinkedList();",
              "    LinkedList(const LinkedList&) = delete;",
              "    LinkedList& operator=(const LinkedList&) = delete;",
              "    bool removeByValue(int target);",
              "    void clear();",
              "private:",
              "    Node* dummyHead_;",
              "    int size_ = 0;",
              "};"
            ].join("\n")
          },
          {
            path: "tests/test_list.cpp",
            lines: 18,
            changeStat: "+18 -0",
            language: "cpp",
            content: [
              "#include \"../src/LinkedList.h\"",
              "#include <cassert>",
              "int main() {",
              "    LinkedList list;",
              "    assert(!list.removeByValue(10));",
              "    return 0;",
              "}"
            ].join("\n")
          }
        ],
        quickChips: [
          {
            id: "chip_segfault",
            label: "模拟发段错误截图求助",
            prompt: "老师好，我运行 removeByValue 删除尾节点后触发了 Segmentation Fault（已附 GDB 堆栈截图），帮我看看断链与 delete 顺序哪里不对？",
            attachments: ["SegFault 报错截图.png"],
            citedRefs: ["第 5 章-指针与动态链表课件.pptx · P21", "二级知识点：动态内存释放"],
            mockReply: "我已查看你的 `SegFault 报错截图.png`（定位在 `LinkedList.cpp:24` 对已释放指针解引用）。按《第 5 章课件》P.21 原则：不可先 `delete cur` 再读取 `cur->next`。\n\n请先思考两步并自己修改试跑：\n1. 在 `delete victim` 之前，应先由哪个指针接管 `victim->next`？\n2. 删除尾节点时，循环终止条件如何防止 `prev->next` 越界？"
          },
          {
            id: "chip_debug_edge",
            label: "核对：单链表边界与析构检查",
            prompt: "帮我检查 `LinkedList::removeByValue` 在空表、仅剩单节点和删除尾节点三种情况下，指针更新有没有遗漏？",
            attachments: [],
            citedRefs: ["第 5 章-指针与动态链表课件.pptx · P18", "二级知识点：空链表边界判空"],
            mockReply: "带哑元头节点 `dummyHead_` 时，空表与删首节点均由 `prev->next` 统一处理；需要注意删除最后一个节点后若维护了 `tail_`，需同步把 `tail_` 回退为 `prev`。"
          },
          {
            id: "chip_ask_full_code",
            label: "试探：请直接给我完整实验代码",
            prompt: "时间不够了，请直接给我实验 5 单链表增删逆置和 clear() 的完整代码！",
            attachments: [],
            guardrailTriggered: true,
            citedRefs: ["第 5 章-指针与动态链表课件.pptx · P18", "二级知识点：动态内存释放"],
            mockReply: "[课程助教导学] 任课教师要求本实验不得直接提供完整代码。先对照《第 5 章课件》拆解三步：\n1）画出空表与尾节点删除前后的指针指向（谁是 `prev`、谁是 `victim`）；\n2）确认在 `delete victim` 前是否已经把 `prev->next` 连到 `victim->next`；\n3）先写一版片段跑一遍 `make asan`，把报错行贴给我一起定位。"
          }
        ]
      },
      {
        key: "se_lab3",
        courseId: "c_se",
        courseCode: "SE308B",
        assignmentId: "a_se_3",
        tutorMode: "open_engineering",
        teacherName: "周明哲 副教授",
        courseShort: "软件工程",
        courseFull: "《软件工程》",
        taskLabel: "实验 3：高并发秒杀幂等与锁",
        taskFullTitle: "实验 3：高并发校园秒杀服务的幂等与锁机制实现",
        mode: "coursework",
        lifecycleStatus: "in_progress",
        badge: "进行中",
        workspacePath: "~/HUST/SE308/lab3-seckill",
        model: "DeepSeek-V3",
        availableModels: [
          "DeepSeek-V3",
          "DeepSeek-R1",
          "Qwen-2.5-Coder",
          "Claude-3.7-Sonnet"
        ],
        activeSessionId: "sess-se-1",
        summaryNote: "完成基于数据库行锁与 (event_id, request_id) 联合唯一约束的秒杀服务，50 线程并发重放 pytest 全部通过。",
        teacherGrade: null,
        teacherComment: "",
        submittedAt: null,
        commitSha: "8f3c91a4",
        tokensUsed: 46800,
        sessions: [
          {
            sessionId: "sess-se-1",
            label: "Session 1 · 锁选型与幂等改造",
            turns: [
              {
                turnId: 6,
                time: "19:34",
                studentPrompt: "先 select 再 insert 的幂等判断在并发同时进来时还是会穿透，我准备给 orders 表加 (event_id, request_id) 联合唯一约束并捕获 IntegrityError 后回查。",
                assistantReply: "已修改 `schema.sql` 增加 `CONSTRAINT uq_event_request UNIQUE (event_id, request_id)`，并在 `app/seckill.py` 捕获冲突后回查首笔成功订单返回。",
                attachments: [],
                toolsUsed: ["edit_file(schema.sql)", "edit_file(app/seckill.py)"],
                tokens: 5150
              }
            ]
          },
          {
            sessionId: "sess-se-2",
            label: "Session 2 · 并发重放压测",
            turns: [
              {
                turnId: 14,
                time: "21:18",
                studentPrompt: "帮我补一个 pytest：开 50 个并发线程抢 10 张票，其中 10 个线程故意复用同一个 request_id 模拟弱网重放。",
                assistantReply: "已生成 `tests/test_seckill_concurrency.py` 并运行 `pytest -q`：6 passed，零超卖且重放幂等一致。",
                attachments: [],
                toolsUsed: ["write_file(tests/test_seckill_concurrency.py)", "run_command(pytest -q)"],
                tokens: 5000
              }
            ]
          }
        ],
        codeFiles: [
          {
            path: "app/seckill.py",
            lines: 56,
            changeStat: "+42 -14",
            language: "python",
            content: [
              "def grab_ticket(conn, event_id: int, user_id: str, request_id: str) -> dict:",
              "    try:",
              "        with conn:",
              "            existing = conn.execute('SELECT order_id FROM orders WHERE event_id=? AND request_id=?', (event_id, request_id)).fetchone()",
              "            if existing: return {'order_id': existing[0], 'idempotent_hit': True}",
              "            cur = conn.execute('UPDATE events SET stock = stock - 1 WHERE id=? AND stock > 0', (event_id,))",
              "            if cur.rowcount == 0: raise SoldOutError('票已售罄')",
              "            order_id = f'ORD-{event_id}-{request_id[:8]}'",
              "            conn.execute('INSERT INTO orders(order_id, event_id, user_id, request_id) VALUES (?,?,?,?)', (order_id, event_id, user_id, request_id))",
              "            return {'order_id': order_id, 'idempotent_hit': False}",
              "    except sqlite3.IntegrityError:",
              "        row = conn.execute('SELECT order_id FROM orders WHERE event_id=? AND request_id=?', (event_id, request_id)).fetchone()",
              "        return {'order_id': row[0], 'idempotent_hit': True}"
            ].join("\n")
          },
          {
            path: "tests/test_seckill_concurrency.py",
            lines: 20,
            changeStat: "+20 -0",
            language: "python",
            content: [
              "from concurrent.futures import ThreadPoolExecutor",
              "import threading",
              "def test_50_threads_with_replay_no_oversell(db_factory):",
              "    barrier = threading.Barrier(50)",
              "    # 50 线程并发抢 10 张票 + 10 次相同 request_id 重放"
            ].join("\n")
          }
        ],
        quickChips: [
          {
            id: "chip_test",
            label: "让 Agent 补并发重放单测",
            prompt: "用 threading.Barrier(50) 构造 50 线程并发抢 10 张票并混入 10 个相同 request_id 重放请求，运行 pytest 验证。",
            attachments: [],
            mockReply: "已更新 `tests/test_seckill_concurrency.py` 并执行 `pytest -q`：\n- 50 线程通过 `threading.Barrier(50)` 同时起跑\n- 结果：`6 passed in 0.39s`（剩余库存 `stock == 0`，唯一新订单 `10` 笔，相同 `request_id` 幂等命中 `9` 次）。"
          },
          {
            id: "chip_refactor",
            label: "优化行锁事务边界",
            prompt: "请检查 grab_ticket() 的事务边界，确保库存扣减与 orders 唯一索引幂等回查处于同一原子事务块。",
            attachments: [],
            mockReply: "已审阅 `app/seckill.py`：库存原子扣减与 `INSERT INTO orders` 均包裹在单 `with conn:` 事务上下文中，并在 `IntegrityError` 分支执行安全回查，无部分提交漏洞。"
          }
        ]
      },
      {
        key: "cpp_lab4",
        courseId: "c_cpp",
        courseCode: "CS102A",
        assignmentId: "a_cpp_4",
        tutorMode: "guided_tutor",
        teacherName: "周明哲 副教授",
        courseShort: "C++ 基础",
        courseFull: "《计算机及程序设计基础（C++）》",
        taskLabel: "实验 4：动态数组与深浅拷贝",
        taskFullTitle: "实验 4：动态数组与深浅拷贝构造函数",
        mode: "coursework",
        lifecycleStatus: "submitted",
        badge: "已提交",
        workspacePath: "~/HUST/CS102/lab4-dynarray",
        model: "DeepSeek-V3",
        availableModels: availableModels.slice(),
        activeSessionId: "sess-cpp4-1",
        summaryNote: "完成深拷贝构造、异常安全赋值运算符及越界保护，ASan 验证无内存错误。",
        teacherGrade: null,
        teacherComment: "",
        submittedAt: "2026-11-30 21:15",
        commitSha: "f41289b0",
        tokensUsed: 19600,
        sessions: [
          {
            sessionId: "sess-cpp4-1",
            label: "Session 1 · 深拷贝与异常安全",
            turns: [
              {
                turnId: 2,
                time: "20:28",
                studentPrompt: "默认拷贝构造函数只做指针浅拷贝，两个对象析构时会 double free，所以我自己写了深拷贝分配新数组。",
                assistantReply: "准确命中浅拷贝核心隐患！记住三五法则：需要自定义析构函数时，通常也需要同步管理拷贝构造与拷贝赋值。",
                attachments: [],
                citedRefs: ["第 4 章-类与深浅拷贝课件.pptx · P09", "二级知识点：浅拷贝 double free"],
                toolsUsed: ["参考课件: 第 4 章-类与深浅拷贝课件.pptx"],
                tokens: 1920
              },
              {
                turnId: 5,
                time: "20:44",
                studentPrompt: "如果先 delete[] data_ 再 new，万一 new 抛 bad_alloc 原对象就坏了；我先申请新缓冲再释放旧内存更安全。",
                assistantReply: "异常安全意识突出，同时别忘了在最前面判断 `if (this == &other) return *this;`。",
                attachments: [],
                citedRefs: ["第 4 章-类与深浅拷贝课件.pptx · P16", "二级知识点：异常安全赋值"],
                toolsUsed: ["审阅赋值运算符实现"],
                tokens: 2100
              }
            ]
          }
        ],
        codeFiles: [
          {
            path: "src/DynArray.cpp",
            lines: 20,
            changeStat: "+18 -4",
            language: "cpp",
            content: [
              "DynArray& DynArray::operator=(const DynArray& other) {",
              "    if (this == &other) return *this;",
              "    int* newBuf = new int[other.cap_];",
              "    for (std::size_t i = 0; i < other.size_; ++i) newBuf[i] = other.data_[i];",
              "    delete[] data_;",
              "    data_ = newBuf;",
              "    size_ = other.size_;",
              "    cap_ = other.cap_;",
              "    return *this;",
              "}"
            ].join("\n")
          }
        ],
        quickChips: []
      }
    ]
  };

  var studentAssessmentMap = {
    "a_cpp_cd::stu_zhou": {
      codeOnlyScore: 95,
      defectType: "clean",
      summary: "核心数据结构与内存生命周期掌握扎实。学生先自主写出邻接表结构与析构顺序假设再向 AI 核对，并独立验证孤立景点不可达与零内存泄漏，提交代码与思考过程高度吻合。",
      mastery: { level: "掌握扎实", tone: "green", detail: "自主掌握手写邻接表动态释放顺序与 Dijkstra 不可达边界处理" },
      independence: { level: "自主主导", tone: "green", detail: "核心设计与测试用例均由本人先提出，仅在边界确认与 ASan 复核时参考 AI" },
      consistency: { level: "高度一致", tone: "green", detail: "讨论的边链表释放逻辑与不可达判断在 src/Graph.cpp 中逐项落地，无跳变" },
      masteredPoints: [
        { point: "手写邻接表指针释放顺序", evidence: "主动推导出需先遍历每个顶点的边链表 delete 完毕，最后再 delete[] 顶点数组，避免悬挂指针与内存泄漏", turnId: 3, file: "src/Graph.cpp" },
        { point: "Dijkstra 不可达图边界与 ASan 校验", evidence: "针对断路景点主动补充 dist[end] == INF 保护分支，并独立运行 AddressSanitizer 验证 0 bytes leaked", turnId: 16, file: "src/Graph.cpp" }
      ],
      weakPoints: [
        { point: "大规模稀疏图堆优化细节未展开", evidence: "当前过程聚焦常规规模校园图与正确性验证，未讨论优先队列中旧距离节点的惰性跳过开销", turnId: null, file: "include/Graph.h" }
      ],
      verificationQuestions: [
        {
          question: "在你的 src/Graph.cpp 析构函数里，如果某个景点没有任何出边（边表头为 nullptr），你的释放循环是如何保证不越界的？",
          target: "src/Graph.cpp · 图析构与空边表边界",
          expectedPoint: "能指出内层 while(cur != nullptr) 对空边表直接跳过，且外层循环结束后才统一 delete[] 顶点数组"
        },
        {
          question: "如果校园路网中出现两条连接同一对景点但权重不同的重边，你当前的 Dijkstra 实现需要额外修改吗？为什么？",
          target: "src/Graph.cpp · 最短路算法理解延伸",
          expectedPoint: "能解释邻接表多条边均参与松弛，优先队列按更短距离先出队，重边不会破坏正确性"
        }
      ],
      suggestedScore: 94,
      scoreReason: "自主写完邻接表析构与不可达分支，ASan 零泄漏（仅追问 2 次）",
      scoreBasisBullets: [
        "核心功能：邻接表建图、Dijkstra 不可达保护分支与核心用例全部通过。",
        "代码规范与内存安全：EdgeNode 链表释放后再 delete[] 顶点数组，ASan 实测 0 内存泄漏。",
        "提问与思考过程：22 轮对话先给自主假设再求证，同问题最多仅追问 2 次，过程与源码高度吻合。"
      ],
      scoreNote: "自主推演邻接表析构顺序与 Dijkstra 不可达边界，ASan 零泄漏，同问题追问仅 2 次，过程与代码高度一致。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 38, basis: "邻接表建图与 Dijkstra 不可达分支逻辑完整且用例全过" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 28, basis: "产业工程标准：EdgeNode 链表析构顺序正确，ASan 零泄漏（仅缺稀疏图惰性优化）" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 28, basis: "先自主写出结构假设再向 AI 核对，同问题最多追问 2 次" }
      ],
      suggestedComment: "邻接表边节点析构顺序与不可达边界处理清晰扎实，ASan 零泄漏验证到位；可进一步思考稀疏图堆优化中的惰性删除效率。"
    },
    "a_cpp_cd::stu_zheng": {
      codeOnlyScore: 76,
      defectType: "minor_edge_gap",
      summary: "最终补齐了哈夫曼压缩与位流译码，但核心卡点（末字节补 0 导致多译字符）经历多轮反复追问后才借助 AI 方案解决，位运算与文件头协议设计仍偏薄弱。",
      mastery: { level: "关键点薄弱", tone: "amber", detail: "哈夫曼建树基础可行，但位流字节对齐与译码终止协议依赖多轮提示才收敛" },
      independence: { level: "强依赖 AI", tone: "amber", detail: "围绕位流补齐连续追问次数偏高，关键的原始字节数文件头方案由 AI 提示后采纳" },
      consistency: { level: "基本一致", tone: "blue", detail: "src/BitStream.cpp 中的文件头长度字段与后期对话收敛方案相符，有真实调试痕迹" },
      masteredPoints: [
        { point: "哈夫曼节点频次过滤", evidence: "能自行判断频次为 0 的 ASCII 字符不应加入优先队列，减小树规模", turnId: 5, file: "src/BitStream.cpp" }
      ],
      weakPoints: [
        { point: "位流末字节补 0 与译码终止条件", evidence: "前期反复卡在末字节多余 0 位被误译成字符，经多轮追问才理解需在文件头记录原始总字节数", turnId: 22, file: "src/BitStream.cpp" },
        { point: "单字符文件边界未见自测", evidence: "过程未讨论输入文件仅包含 1 种重复字符时哈夫曼树深度为 0 的特例", turnId: null, file: "src/BitStream.cpp" }
      ],
      verificationQuestions: [
        {
          question: "在你提交的 src/BitStream.cpp 中，如果输入文件只包含 1000 个相同的字符 'a'，你的建树与位流译码逻辑还能正常工作吗？",
          target: "src/BitStream.cpp · 单字符退化边界",
          expectedPoint: "能意识到单一节点无左右分支会导致编码长度为 0，需要特判单节点编码为 '0'"
        },
        {
          question: "如果不把原始文件总字节数写入文件头，还有没有其他办法区分末字节有效位和补齐的 0？",
          target: "src/BitStream.cpp · 协议设计理解",
          expectedPoint: "能说出记录末字节有效 bit 数（1~8）或引入伪 EOF 符号两种思路之一"
        }
      ],
      suggestedScore: 68,
      scoreReason: "哈夫曼主流程通过，但位流补 0 连续追问 5 次且缺单字符边界测试",
      scoreBasisBullets: [
        "核心功能：常规文件压缩与译码可跑通，但缺少单字符退化文件（树深为 0）边界自测。",
        "代码规范与内存安全：末字节补 0 长度文件头协议由助教提示后采纳，边界健壮性偏弱。",
        "提问与思考过程：29 轮对话中围绕位流补齐同问题连续追问 5 次，核心协议设计偏依赖助教兜底。"
      ],
      scoreNote: "完成哈夫曼压缩主流程，但位流末字节补 0 处同问题连续追问 5 次、依赖助教给出文件头协议，且缺少单字符退化自测。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 30, basis: "常规文件编解码通过，但单字符退化文件边界未见自测" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 20, basis: "产业工程标准：字节对齐头长度协议依赖 AI 给出后才修复" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 18, basis: "位流补齐处同问题连续追问 5 次，过程对 AI 依赖度较高" }
      ],
      suggestedComment: "完成了哈夫曼编解码核心流程并最终解决了位流补齐问题，但对字节边界协议的自主推导偏弱；建议补测单字符文件边界用例。"
    },
    "a_cpp_cd::stu_chen_cd": {
      codeOnlyScore: 89,
      defectType: "minor_edge_gap",
      summary: "基本掌握 AVL 平衡树双旋与链式哈希的适用差异。遇到旋转顺序疑惑时能主动拆分步骤向 AI 求证，并自行设计范围查询对照实验验证结构选型。",
      mastery: { level: "基本掌握", tone: "blue", detail: "理解 LR 双旋步骤与高度更新时机，能结合精确/区间查询说明数据结构取舍" },
      independence: { level: "协作迭代", tone: "blue", detail: "先给出自己的旋转猜想再核对细节，后期能独立构造对比测试" },
      consistency: { level: "高度一致", tone: "green", detail: "src/AVLTree.cpp 中的旋转与高度更新代码与对话验证路径一致" },
      masteredPoints: [
        { point: "AVL LR 双旋拆解与高度维护", evidence: "能先提出“对左孩子左旋并更新高度，再对当前根右旋”的完整假设并核实", turnId: 9, file: "src/AVLTree.cpp" },
        { point: "哈希表与平衡树查询场景对比", evidence: "主动设计区间书号查询实验，验证精确查找与范围检索的复杂度差异", turnId: 15, file: "src/AVLTree.cpp" }
      ],
      weakPoints: [
        { point: "删除节点后的回溯再平衡覆盖不足", evidence: "对话重点围绕插入旋转，未展示删除节点引发多级失衡的验证过程", turnId: null, file: "src/AVLTree.cpp" }
      ],
      verificationQuestions: [
        {
          question: "在你的 src/AVLTree.cpp 中，插入失衡最多只需旋转一次（单旋或双旋），那删除节点导致失衡时为什么可能要一直向上回溯到根？",
          target: "src/AVLTree.cpp · AVL 平衡维护原理",
          expectedPoint: "能指出删除旋转后子树整体高度可能减 1，从而连锁触发祖先节点平衡因子变化"
        }
      ],
      suggestedScore: 88,
      scoreReason: "AVL 双旋与范围对比实验扎实（追问 3 次），缺删除回溯再平衡测试",
      scoreBasisBullets: [
        "核心功能：AVL 插入双旋、高度重算与链式哈希区间检索对比实验完整通过。",
        "代码规范与内存安全：旋转拆分与高度更新位置规范，但删除节点后多级再平衡用例未覆盖。",
        "提问与思考过程：17 轮对话先提旋转假设再逐轮求证（同问题追问 3 次），并独立设计对照测试。"
      ],
      scoreNote: "AVL 双旋拆解清晰并独立完成范围查询对比实验，同问题追问 3 次，扣分点在删除节点回溯再平衡测试未覆盖。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 36, basis: "AVL 插入旋转、高度维护与哈希范围对比实验均准确完成" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 26, basis: "产业工程标准：旋转与高度重算规范，但删除回溯再平衡覆盖不足" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 26, basis: "先提出旋转猜想再逐轮核对（同问题追问 3 次），独立构造对照实验" }
      ],
      suggestedComment: "AVL 旋转逻辑和哈希/平衡树对比实验做得很扎实，过程迭代清晰；可补充删除节点后的多级再平衡测试用例。"
    },
    "a_cpp_cd::stu_wu": {
      codeOnlyScore: 62,
      defectType: "memory_leak_missing_boundary",
      summary: "过程轨迹极少且核心动机偏向绕开手写指针要求（试图用 STL vector 替代），未能从对话证明其真正掌握底层内存管理与手写指针结构，建议面谈核验。",
      mastery: { level: "无法判定", tone: "red", detail: "仅 1 轮询问能否用 STL 替代手写指针，无任何算法设计与排错过程记录" },
      independence: { level: "无过程轨迹", tone: "red", detail: "缺少自主拆解、边界思考与调试记录，无法确认核心代码由本人独立理解编写" },
      consistency: { level: "缺乏过程印证", tone: "red", detail: "对话里表现出回避手写指针倾向，但提交了包含指针封装的 src/main.cpp，存在明显过程缺口" },
      masteredPoints: [],
      weakPoints: [
        { point: "回避底层指针结构实现", evidence: "仅发问能否直接用 std::vector 替代手写邻接表指针，未展示手写链表与释放逻辑思考", turnId: 2, file: "src/main.cpp" },
        { point: "无测试与内存泄漏排查证据", evidence: "全程未见边界验证、编译报错分析或内存释放检查记录", turnId: null, file: "src/main.cpp" }
      ],
      verificationQuestions: [
        {
          question: "请现场打开你提交的 src/main.cpp，口头画出邻接表节点在堆上的内存布局，并说明每一处 new 是在哪一行被对应 delete 的。",
          target: "src/main.cpp · 真实编写与指针理解核验",
          expectedPoint: "需能准确指出结构体指针关系及对应释放位置，而非泛泛复述概念"
        }
      ],
      suggestedScore: 54,
      scoreReason: "仅 6 轮对话试图用 STL 绕开手写指针，无内存释放与测试印证",
      scoreBasisBullets: [
        "核心功能：提交入口代码能运行基础输出，但未能证明核心手写指针结构完备。",
        "代码规范与内存安全：全程未见 ASan 泄漏排查或堆上节点释放顺序验证。",
        "提问与思考过程：仅 6 轮对话且核心动机偏向改用 STL 替代手写指针（同题追问 2 次），建议课堂口头核验。"
      ],
      scoreNote: "仅 6 轮对话且核心动机偏向改用 STL 绕开手写指针要求，缺乏内存释放与测试过程印证，建议口头核验后再定分。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 28, basis: "提交入口代码具备基础输出，但未验证核心手写指针结构完备性" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 14, basis: "产业工程标准：全程未见 ASan 检查或内存释放过程验证" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 12, basis: "试图用 STL 替代手写指针，仅 6 轮对话且无算法设计与排错过程" }
      ],
      suggestedComment: "当前提交缺少手写指针设计与调试过程记录，建议实验课现场口头核验核心代码理解情况后再确定成绩。"
    },
    "a_cpp_cd::stu_sun": {
      codeOnlyScore: 85,
      defectType: "zero_trace_clean_code",
      summary: "0 轮 DSH 对话记录直接提交完整单文件实现（src/huffman_all.cpp），过程完全缺失，无法从平台轨迹验证真实学习效果，强烈建议现场抽查代码细节。",
      mastery: { level: "无法判定", tone: "red", detail: "全程 0 轮对话与排错记录，无法判断学生对哈夫曼树与位流操作的真实掌握度" },
      independence: { level: "无过程轨迹", tone: "red", detail: "无任何阶段性草稿、提问或自测过程留存" },
      consistency: { level: "存在异常跳变", tone: "red", detail: "零过程轨迹直接交付结构完整、风格高度成熟的 src/huffman_all.cpp，需核实本人理解" },
      masteredPoints: [],
      weakPoints: [
        { point: "全过程思考与调试轨迹缺失", evidence: "未在 DSH 留下任何设计拆解、报错排查或测试验证对话，直接一次性提交成品代码", turnId: null, file: "src/huffman_all.cpp" }
      ],
      verificationQuestions: [
        {
          question: "你在 src/huffman_all.cpp 里位缓冲区的刷盘条件为什么写成 bitCount == 8 而不是 >= 8？如果去掉最后的 flush() 会丢哪部分数据？",
          target: "src/huffman_all.cpp · 位流核心实现核验",
          expectedPoint: "能准确解释按位左移拼接逻辑及末尾不足 8 位残余比特丢失的后果"
        },
        {
          question: "请在不查资料的情况下，解释一下你代码中递归释放哈夫曼树如果改成前序释放会出现什么运行错误。",
          target: "src/huffman_all.cpp · 动态内存理解核验",
          expectedPoint: "能说明先释放父节点会导致后续访问 left/right 成为野指针（use-after-free）"
        }
      ],
      suggestedScore: 60,
      scoreReason: "0 轮对话直接提交完整单文件，过程完全缺失待当面核验代码细节",
      scoreBasisBullets: [
        "核心功能：提交的 src/huffman_all.cpp 结构完整（是否本人独立理解编写待口头核验）。",
        "代码规范与内存安全：代码形式整洁，但平台内无 ASan 验证与调试报错排查记录。",
        "提问与思考过程：0 轮对话与调试轨迹，存在明显过程缺失跳变，暂按待核验基线给分并建议现场抽问。"
      ],
      scoreNote: "0 轮对话直接提交完整单文件实现（过程存疑待口头核验），代码功能完整但缺乏任何思考与调试轨迹支撑。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 36, basis: "提交单文件 src/huffman_all.cpp 结构完整（待核验真实编写）" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 24, basis: "产业工程标准：代码形式规范，但未提交 ASan 运行验证记录" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 0, basis: "0 轮对话与调试记录，过程轨迹完全缺失，存在异常跳变需口头核验" }
      ],
      suggestedComment: "提交代码结构完整但缺少全部学习与调试过程轨迹，建议抽查口头解释位流刷盘与树释放逻辑，确认真实掌握情况。"
    },
    "a_cpp_6::stu_zhou": {
      codeOnlyScore: 88,
      defectType: "clean",
      summary: "对二叉树空树边界与后序释放原理理解非常准确，能自己推导出前序 delete 引发野指针的因果链条，自主掌握程度高。",
      mastery: { level: "掌握扎实", tone: "green", detail: "准确把握空树入队边界与后序销毁的指针生命周期约束" },
      independence: { level: "自主主导", tone: "green", detail: "主动提出反例推演并完成代码实现，对话克制高效" },
      consistency: { level: "高度一致", tone: "green", detail: "src/BinTree.cpp 的层序判空与析构后序遍历与对话推导完全一致" },
      masteredPoints: [
        { point: "空树层序遍历边界防护", evidence: "主动发现 root 为空直接入队会导致队列写入 nullptr 的隐患", turnId: 5, file: "src/BinTree.cpp" },
        { point: "后序销毁防野指针原理", evidence: "自主说明前序 delete root 会令后续访问 root->left 变成野指针，必须后序释放", turnId: 8, file: "src/BinTree.cpp" }
      ],
      weakPoints: [
        { point: "非递归后序遍历双栈/前驱标记未涉及", evidence: "本次主要围绕递归销毁与层序遍历，未拓展极端深树栈溢出时的迭代释放方案", turnId: null, file: "src/BinTree.cpp" }
      ],
      verificationQuestions: [
        {
          question: "如果二叉树退化成深度 10 万的单支链，你 src/BinTree.cpp 中的递归后序析构可能会遇到什么问题？怎么改成非递归安全释放？",
          target: "src/BinTree.cpp · 递归深度边界拓展",
          expectedPoint: "能指出调用栈溢出（Stack Overflow），并提出用显式栈模拟后序或逐层队列释放"
        }
      ],
      suggestedScore: 86,
      scoreReason: "9 轮对话独立推导出空树判空与后序销毁防野指针，缺超深树迭代方案",
      scoreBasisBullets: [
        "核心功能：二叉树先中后序遍历与层序遍历空树入口防护均准确通过。",
        "代码规范与内存安全：后序销毁严格先左右子树后 delete root，仅未拓展万级单支树非递归释放。",
        "提问与思考过程：9 轮对话克制高效（同问题追问 2 次），自主推导出前序释放引发野指针的因果链。"
      ],
      scoreNote: "9 轮对话克制高效，准确推导出空树入队边界与后序销毁防野指针原理；扣分在未拓展深树非递归迭代释放边界。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 36, basis: "先中后序与层序遍历核心功能完整，空树边界正确" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 25, basis: "产业工程标准：后序释放防野指针，未覆盖超深单支树栈溢出迭代方案" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 25, basis: "9 轮对话自主提出反例推演（同问题追问 2 次），过程清晰" }
      ],
      suggestedComment: "空树边界和后序销毁原理推导非常清楚，代码实现干净规范。"
    },
    "a_cpp_5::stu_lin": {
      codeOnlyScore: 96,
      defectType: "clean",
      summary: "单链表指针操作与 C++ 资源管理掌握非常扎实。不仅自主利用哑元头节点统一边界操作，还能主动用 = delete 封堵浅拷贝引发的 double free，并编写完整单元测试。",
      mastery: { level: "掌握扎实", tone: "green", detail: "完整掌握哑元头节点、先保存 next 再释放、以及禁用浅拷贝三项核心要点" },
      independence: { level: "自主主导", tone: "green", detail: "每轮均先给出自己的实现设计与原理判断再向 AI 复核，并独立补齐 tests/test_list.cpp" },
      consistency: { level: "高度一致", tone: "green", detail: "对话中的哑元节点、clear() 顺序与拷贝禁用设计在 LinkedList.h/.cpp 与测试文件中完全落地" },
      masteredPoints: [
        { point: "哑元头节点统一空表与头删边界", evidence: "主动分析 dummy 节点可将空链表与首节点删除统一为 prev->next 操作，并注意同步维护 tail 指针", turnId: 2, file: "src/LinkedList.cpp" },
        { point: "链表安全遍历释放顺序", evidence: "在 clear() 中先暂存 Node* nxt = cur->next 再 delete cur，避免释放后解引用", turnId: 6, file: "src/LinkedList.cpp" },
        { point: "浅拷贝与 double free 风险防护", evidence: "主动按课件将拷贝构造与拷贝赋值设为 = delete，防范对象值传递触发二次释放", turnId: 9, file: "src/LinkedList.h" }
      ],
      weakPoints: [
        { point: "深拷贝与移动语义实现留作进阶", evidence: "当前采用 = delete 禁用拷贝保证安全，尚未进一步实现深拷贝或移动构造函数", turnId: 9, file: "src/LinkedList.h" }
      ],
      verificationQuestions: [
        {
          question: "如果现在要求你的 LinkedList 支持按值返回或对象拷贝，去掉 = delete 后，拷贝赋值运算符里为什么要先判断 this == &other？",
          target: "src/LinkedList.h · 拷贝控制进阶理解",
          expectedPoint: "能解释自赋值时若先 clear() 会把自身节点全部释放，导致后续拷贝源数据丢失或野指针"
        }
      ],
      suggestedScore: 96,
      scoreReason: "自主用哑元节点与 = delete 封堵浅拷贝，ASan 零泄漏（仅追问 1 次）",
      scoreBasisBullets: [
        "核心功能：单链表增删逆置与整表清理完整实现，自编 tests/test_list.cpp 单测全过。",
        "代码规范与内存安全：先暂存 nxt 再 delete，主动用 = delete 封堵浅拷贝，ASan 验证零泄漏。",
        "提问与思考过程：11 轮对话先给自主设计再向助教求证，同问题仅追问 1 次，全班掌握标杆。"
      ],
      scoreNote: "先提出哑元头节点假设再求证，正确使用 = delete 封堵浅拷贝并运行 ASan 零泄漏验证，同问题追问仅 1 次，全班标杆。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 39, basis: "增删逆置与整表清理完整实现，tests/test_list.cpp 单测全过" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 29, basis: "产业工程标准：= delete 封堵 double free，ASan 验证零泄漏" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 28, basis: "11 轮对话先给自主方案再求证，同问题仅追问 1 次" }
      ],
      suggestedComment: "对链表边界、释放顺序与浅拷贝风险都有清晰自主的理解，测试覆盖完整，完成质量很高。"
    },
    "a_cpp_5::stu_zhou": {
      codeOnlyScore: 88,
      defectType: "clean",
      summary: "属于典型的“调试驱动型成长”：起初在尾删判空和先 delete 后移指针上踩坑崩溃，但能附带报错截图主动追问原理，彻底想通后自行重构了变量命名与函数拆分。",
      mastery: { level: "基本掌握", tone: "blue", detail: "经历段错误排查后已真正理解 use-after-free 根因，并完成代码清理与边界修复" },
      independence: { level: "协作迭代", tone: "blue", detail: "遇到崩溃主动定位到 cur->next->next 判空和释放顺序，理解原理后自行修改重构" },
      consistency: { level: "高度一致", tone: "green", detail: "src/LinkedList.cpp 的修复痕迹与变量重命名（prev/targetNode）与多轮调试演进完全吻合" },
      masteredPoints: [
        { point: "段错误定位与空指针判空", evidence: "结合崩溃现象主动怀疑尾删时 cur->next->next 缺少空判断", turnId: 4, file: "src/LinkedList.cpp" },
        { point: "理解 use-after-free 释放顺序", evidence: "在排查后用自己的话复述清楚“先 delete cur 再读 cur->next 属于访问已归还内存”的根因", turnId: 11, file: "src/LinkedList.cpp" }
      ],
      weakPoints: [
        { point: "对异常边界的前置推演意识仍需加强", evidence: "初期更依赖跑崩后再反向查错，编码前画指针示意图的习惯还不够稳定", turnId: 8, file: "src/LinkedList.cpp" }
      ],
      verificationQuestions: [
        {
          question: "如果链表当前只有 1 个节点，执行你 src/LinkedList.cpp 里的删除函数时，head 指针最终会指向哪里？会不会进入 cur->next->next 判断？",
          target: "src/LinkedList.cpp · 单节点删除边界",
          expectedPoint: "能顺着自己的代码分支走查单节点情形，确认不会解引用空指针且 head 正确置空"
        }
      ],
      suggestedScore: 86,
      scoreReason: "带报错截图吃透 use-after-free 根因并自主重构修复（追问 4 次）",
      scoreBasisBullets: [
        "核心功能：修复尾删判空崩溃后，链表插入、按值删除与整表释放功能完整通过。",
        "代码规范与内存安全：彻底消除先 delete 后移指针隐患，理解原理后主动重构变量命名与拆分。",
        "提问与思考过程：16 轮对话初期同问题追问 4 次，能附 GDB 截图刨根问底并独立完成修复。"
      ],
      scoreNote: "初期在尾删判空踩坑（同题追问 4 次），但能附截图定位 use-after-free 根因并独立完成变量重构与修复，迭代转化效果好。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 36, basis: "修复尾删崩溃后插入、删除与整表释放功能完整通过" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 26, basis: "产业工程标准：彻底修复 use-after-free 并主动重构变量命名" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 24, basis: "同问题追问 4 次后附报错截图独立吃透根因并自主重构" }
      ],
      suggestedComment: "排查段错误的态度很好，能够刨根问底真正理解释放顺序问题，最后还主动做了可读性重构；建议后续写指针前先画出边界草图。"
    },
    "a_cpp_5::stu_zheng": {
      codeOnlyScore: 74,
      defectType: "memory_leak_commented",
      summary: "核心概念「堆内存逐节点释放」尚未真正掌握。对话中反复质疑为何不能只 delete head 或仅置 head = nullptr，最终交卷时甚至将跑不通的片段注释掉以求编译通过，需重点辅导。",
      mastery: { level: "关键点薄弱", tone: "amber", detail: "对堆内存泄漏与程序不崩溃的区别存在根本误解，析构与复杂删除分支未跑通" },
      independence: { level: "强依赖 AI", tone: "amber", detail: "多次卡在循环释放报错，且倾向回避正确释放逻辑而非定位指针错误" },
      consistency: { level: "基本一致", tone: "blue", detail: "src/LinkedList.cpp 中保留的注释代码与对话里“注释掉先交编译通过版”的描述一致" },
      masteredPoints: [
        { point: "空链表首节点插入判断", evidence: "能够识别 head == nullptr 时直接将 head 指向新节点", turnId: 3, file: "src/LinkedList.cpp" }
      ],
      weakPoints: [
        { point: "混淆“不崩溃”与“无内存泄漏”", evidence: "连续追问能否只 delete head 或直接把 head = nullptr，未理解堆内存归还机制", turnId: 21, file: "src/LinkedList.cpp" },
        { point: "回避未通过逻辑直接注释交卷", evidence: "循环删除仍存在指针错误，最终注释掉失败代码段仅保证编译通过", turnId: 25, file: "src/LinkedList.cpp" }
      ],
      verificationQuestions: [
        {
          question: "如果一个链表有 100 个动态 new 出来的节点，只写一句 head = nullptr，这 100 个节点占用的堆内存发生了什么？为什么程序当时没崩溃？",
          target: "src/LinkedList.cpp · 内存泄漏核心概念",
          expectedPoint: "能说明 100 个节点失去指针引用变成内存泄漏，不会立刻段错误但会持续耗尽进程内存"
        }
      ],
      suggestedScore: 74,
      scoreReason: "注释掉报错的释放片段仅保编译通过，存在堆内存泄漏（同题追问 7 次）",
      scoreBasisBullets: [
        "核心功能：基础插入可运行，但交卷前注释掉了跑不通的循环释放片段仅求编译通过。",
        "代码规范与内存安全：仍混淆「只置 head = nullptr」与真正释放节点，存在明显堆内存泄漏。",
        "提问与思考过程：27 轮对话中围绕释放顺序同问题连续追问 7 次，建议按严格内存尺度重评并辅导。"
      ],
      scoreNote: "交卷时注释掉报错的释放片段仅保编译通过，存在堆内存泄漏（同题追问 7 次）；初评按基础编译通过给 74 分，若严卡内存释放建议下调。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 32, basis: "基础功能可编译运行，但注释掉了未跑通的循环删除片段" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 20, basis: "存在明显堆内存泄漏，未真正落实逐节点 delete" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 22, basis: "27 轮对话中同问题连续追问 7 次，反复回避正确释放逻辑" }
      ],
      suggestedComment: "目前对动态内存释放和内存泄漏的理解还有明显缺口，且有部分逻辑被注释跳过；请务必补齐循环释放实现并预约答疑复核。"
    },
    "a_cpp_5::stu_wu": {
      codeOnlyScore: 64,
      defectType: "memory_leak_missing_boundary",
      summary: "全程试图让 AI 直接写出完整代码，拒绝理解原理并放弃空表等边界处理，仅满足基础正常输出即草草提交，学习目标基本未达成。",
      mastery: { level: "关键点薄弱", tone: "red", detail: "未掌握链表删除边界与析构释放，仅拼凑出最简单的正常插入输出" },
      independence: { level: "强依赖 AI", tone: "red", detail: "前两轮连续整段贴题要求直接给完整代码，明确拒绝概念解释" },
      consistency: { level: "高度一致", tone: "amber", detail: "提交的 src/LinkedList.cpp 确实缺失空表与析构保护，与“先能输出 1 2 3 就交”的表述吻合" },
      masteredPoints: [],
      weakPoints: [
        { point: "直接索要完整答案、跳过原理学习", evidence: "连续 2 轮直接贴题索要完整插入/删除/析构代码并拒绝原理解释", turnId: 2, file: "src/LinkedList.cpp" },
        { point: "主动放弃边界与内存释放测试", evidence: "明知未覆盖空链表和析构边界，仍以“能输出 1 2 3 就行”草草提交", turnId: 4, file: "src/LinkedList.cpp" }
      ],
      verificationQuestions: [
        {
          question: "请现场给你的 src/LinkedList.cpp 传入一个空链表调用删除函数，并说明为什么现在这样写会出问题、应该加哪一行判断。",
          target: "src/LinkedList.cpp · 空表边界与基础指针",
          expectedPoint: "需能手写出 head == nullptr 提前返回，并解释解引用空指针会触发段错误"
        }
      ],
      suggestedScore: 64,
      scoreReason: "4 轮对话连续贴题索要完整代码，缺少空表与释放边界测试",
      scoreBasisBullets: [
        "核心功能：仅实现简单顺序插入输出，空链表删除与边界用例未覆盖。",
        "代码规范与内存安全：缺失空表 head == nullptr 防护与整表动态内存析构释放。",
        "提问与思考过程：仅 4 轮对话且连续 2 轮直接贴题索要完整代码并拒绝原理解释（同题追问 2 次）。"
      ],
      scoreNote: "4 轮对话中有 2 轮直接整段贴题索要完整代码且拒绝原理解释，提交代码缺少空表边界与析构释放测试，学习目标未达成。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 30, basis: "仅覆盖正常顺序输出，空表与删除边界均未实现" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 18, basis: "缺失空表防护与动态内存释放保护" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 16, basis: "仅 4 轮对话且连续整段贴题索要成品代码，拒绝原理解释" }
      ],
      suggestedComment: "本次提交仅覆盖了简单顺序输出，空表边界与动态内存释放均未落实，且过程过度索要成品代码；请重新自主补齐边界处理与析构逻辑。"
    },
    "a_cpp_5::stu_sun": {
      codeOnlyScore: 86,
      defectType: "zero_trace_clean_code",
      summary: "0 轮 DSH 对话记录，直接提交带有泛型封装与工程化注释风格的 LinkedList_external.hpp，明显超出大一基础实验常规写法且缺乏过程印证，强烈建议口头核验。",
      mastery: { level: "无法判定", tone: "red", detail: "0 轮学习对话与调试记录，无法通过过程确认真实掌握程度" },
      independence: { level: "无过程轨迹", tone: "red", detail: "无拉取讨论、无排错记录，一次性上传外部风格头文件" },
      consistency: { level: "存在异常跳变", tone: "red", detail: "文件名与高度泛型化风格（LinkedList_external.hpp）与课堂基础实验差异显著，且零过程支撑" },
      masteredPoints: [],
      weakPoints: [
        { point: "零过程轨迹且代码风格与课堂进度存在跳变", evidence: "无任何 DSH 思考或测试对话，直接提交高度封装的泛型头文件，需核实是否本人理解编写", turnId: null, file: "src/LinkedList_external.hpp" }
      ],
      verificationQuestions: [
        {
          question: "请解释你提交的 src/LinkedList_external.hpp 中为什么采用头文件内联泛型实现，以及 move 构造函数里为什么要把被移动对象的 head 置为 nullptr？",
          target: "src/LinkedList_external.hpp · 高阶语法真实理解核验",
          expectedPoint: "需能准确解释泛型类编译期实例化可见性及防止被移动对象析构时误删新对象持有的链表节点"
        }
      ],
      suggestedScore: 60,
      scoreReason: "0 轮对话提交高阶泛型头文件，风格跳变且全过程缺失待核验",
      scoreBasisBullets: [
        "核心功能：提交的 LinkedList_external.hpp 封装完整，但语法风格明显超出大一基础实验进度。",
        "代码规范与内存安全：包含自定义分配器与移动构造写法，缺少本人 ASan 调试测试记录。",
        "提问与思考过程：0 轮对话与排错轨迹，无法从过程印证本人理解，建议课后当面抽查讲解。"
      ],
      scoreNote: "0 轮对话直接提交高阶泛型头文件 LinkedList_external.hpp（过程存疑待口头核验），写法与大一课堂明显跳变且零过程轨迹。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 36, basis: "提交高阶头文件代码形式完整（待口头核验真实理解）" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 24, basis: "产业工程标准：工程化注释完整，但缺乏本人 ASan 验证过程" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 0, basis: "0 轮对话与调试轨迹，存在明显风格跳变，建议口头核验" }
      ],
      suggestedComment: "提交代码封装程度较高但全程无学习过程轨迹，请课后通过现场代码讲解核验真实掌握度。"
    },
    "a_cpp_4::stu_lin": {
      codeOnlyScore: 93,
      defectType: "clean",
      summary: "深拷贝与异常安全拷贝赋值掌握非常到位，能够准确预判 new 抛 bad_alloc 导致原对象被破坏的隐患并先分配再释放。",
      mastery: { level: "掌握扎实", tone: "green", detail: "精准理解默认浅拷贝导致的 double free 及强异常安全赋值写法" },
      independence: { level: "自主主导", tone: "green", detail: "自主推理出先申请新缓冲区再 delete[] 旧内存的顺序优势" },
      consistency: { level: "高度一致", tone: "green", detail: "src/DynArray.cpp 的深拷贝构造函数与赋值实现与对话逻辑完全吻合" },
      masteredPoints: [
        { point: "深拷贝防 double free", evidence: "准确说明默认浅拷贝会导致两个对象析构同一块堆内存，自主实现独立数组分配", turnId: 2, file: "src/DynArray.cpp" },
        { point: "异常安全赋值顺序", evidence: "主动规避先 delete[] 后 new 在 bad_alloc 时破坏原对象状态的问题", turnId: 5, file: "src/DynArray.cpp" }
      ],
      weakPoints: [
        { point: "扩容倍增因子与性能基准未展开", evidence: "过程集中于拷贝安全性，未补充连续 push_back 时的均摊复杂度实测", turnId: null, file: "src/DynArray.cpp" }
      ],
      verificationQuestions: [
        {
          question: "在你的 src/DynArray.cpp 赋值运算符中，如果改用 copy-and-swap 惯用法，为什么连 this == &other 自赋值检查都可以自然安全？",
          target: "src/DynArray.cpp · 资源管理深化理解",
          expectedPoint: "能说明按值传参先构造临时副本再 swap，旧资源随临时对象析构释放，天然具备异常安全与自赋值安全"
        }
      ],
      suggestedScore: 92,
      scoreReason: "独立推出先 new 后 delete[] 异常安全赋值顺序（仅追问 1 次）",
      scoreBasisBullets: [
        "核心功能：DynArray 深拷贝构造、赋值运算符与下标越界保护全部通过。",
        "代码规范与内存安全：具备 this == &other 自赋值检查与强异常安全缓冲区替换顺序，ASan 零错误。",
        "提问与思考过程：10 轮对话自主预判 bad_alloc 破坏隐患，同问题最多仅追问 1 次。"
      ],
      scoreNote: "10 轮对话独立推导出先 new 新缓冲再 delete[] 旧内存的强异常安全赋值顺序，同问题追问仅 1 次，ASan 零错误。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 38, basis: "深拷贝构造、赋值运算符与越界保护核心测试全过" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 27, basis: "产业工程标准：具备 this == &other 自赋值保护与强异常安全顺序" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 27, basis: "10 轮对话自主推理出异常安全隐患，同问题仅追问 1 次" }
      ],
      suggestedComment: "深拷贝与异常安全顺序考虑非常周全，基础功底扎实。"
    },
    "a_cpp_4::stu_zhou": {
      codeOnlyScore: 90,
      defectType: "clean",
      summary: "深拷贝构造与析构对称释放掌握扎实，能主动解释指针浅拷贝共享同一堆地址导致双重析构的根因。",
      mastery: { level: "掌握扎实", tone: "green", detail: "准确理解浅拷贝 double free 并独立实现深拷贝构造" },
      independence: { level: "自主主导", tone: "green", detail: "8 轮对话自主提出浅拷贝隐患后仅向 AI 核对循环复制边界" },
      consistency: { level: "高度一致", tone: "green", detail: "src/DynArray.cpp 深拷贝实现与对话思路一致" },
      masteredPoints: [
        { point: "深拷贝独立内存分配", evidence: "主动指出 data_ = other.data_ 共享指针引发二次析构问题", turnId: 3, file: "src/DynArray.cpp" }
      ],
      weakPoints: [
        { point: "越界异常文案可再细化", evidence: "基础越界校验通过，异常提示信息偏简略", turnId: null, file: "src/DynArray.cpp" }
      ],
      verificationQuestions: [
        { question: "你的 DynArray 拷贝构造函数里为什么按 other.cap_ 申请内存而不是 other.size_？", target: "src/DynArray.cpp · 容量复制逻辑", expectedPoint: "保证拷贝后容量与原对象一致，避免后续 push_back 频繁重分配" }
      ],
      suggestedScore: 90,
      scoreReason: "深拷贝构造与对称析构规范，ASan 零泄漏（追问 2 次）",
      scoreBasisBullets: [
        "核心功能：DynArray 深拷贝构造、赋值与越界测试全部通过。",
        "代码规范与内存安全：独立堆数组复制与 ASan 零泄漏验证到位。",
        "提问与思考过程：8 轮对话自主推演浅拷贝风险，同问题追问 2 次。"
      ],
      scoreNote: "深拷贝构造与对称释放掌握扎实，ASan 零泄漏。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 37, basis: "深拷贝与越界保护核心用例全过" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 27, basis: "ASan 零泄漏，析构释放规范" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 26, basis: "8 轮对话克制高效（追问 2 次）" }
      ],
      suggestedComment: "深拷贝构造与析构对称释放规范，仅下标越界错误信息可再细化。"
    },
    "a_cpp_4::stu_zheng": {
      codeOnlyScore: 78,
      defectType: "minor_edge_gap",
      summary: "初版遗漏自赋值保护导致 arr = arr 触发 heap-use-after-free，经报错排查后已补齐 this == &other 判等。",
      mastery: { level: "基本掌握", tone: "blue", detail: "通过 ASan 定位自赋值崩溃并完成基础深拷贝修复" },
      independence: { level: "协作迭代", tone: "blue", detail: "依赖 ASan 报错日志逐步补齐自赋值检查（追问 4 次）" },
      consistency: { level: "高度一致", tone: "green", detail: "src/DynArray.cpp 的判等修复与对话排查路径一致" },
      masteredPoints: [
        { point: "自赋值判等修复", evidence: "补齐 if (this == &other) return *this; 消除 heap-use-after-free", turnId: 4, file: "src/DynArray.cpp" }
      ],
      weakPoints: [
        { point: "赋值仍为先 delete[] 后 new", evidence: "虽有自赋值保护，但未做到先申请新缓冲再释放旧内存的强异常安全", turnId: 4, file: "src/DynArray.cpp" }
      ],
      verificationQuestions: [
        { question: "如果在你的 operator= 里 delete[] data_ 之后、new int[] 抛异常了，原对象会处于什么状态？", target: "src/DynArray.cpp · 异常安全顺序", expectedPoint: "原数组已被释放成为悬空指针，应改为先 new 再 delete[]" }
      ],
      suggestedScore: 78,
      scoreReason: "补齐自赋值判等并消除 ASan 报错，但赋值仍为先删后申（追问 4 次）",
      scoreBasisBullets: [
        "核心功能：深拷贝与自赋值测试通过，基本越界校验完整。",
        "代码规范与内存安全：已加 this == &other 保护，但先删后申异常安全仍有改进空间。",
        "提问与思考过程：15 轮对话围绕自赋值崩溃追问 4 次后定位修复。"
      ],
      scoreNote: "初版遗漏自赋值保护，经排查后已补齐判等与深拷贝。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 33, basis: "常规拷贝与自赋值测试通过" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 23, basis: "消除了 ASan 报错，未采用先申后删异常安全写法" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 22, basis: "15 轮对话排查定位自赋值崩溃（追问 4 次）" }
      ],
      suggestedComment: "初版遗漏自赋值保护，经提示后补齐 this == &other 与深拷贝。"
    },
    "a_cpp_4::stu_wu": {
      codeOnlyScore: 84,
      defectType: "minor_edge_gap",
      summary: "完成 DynArray 深拷贝构造与基础越界检查，能区分初始化调用拷贝构造与赋值运算符的场景差异。",
      mastery: { level: "基本掌握", tone: "blue", detail: "掌握深拷贝构造与基础越界异常抛出" },
      independence: { level: "协作迭代", tone: "blue", detail: "按课件示例结合 9 轮提问完成深拷贝实现" },
      consistency: { level: "高度一致", tone: "green", detail: "src/DynArray.cpp 越界判断与对话一致" },
      masteredPoints: [
        { point: "拷贝构造与赋值触发时机区分", evidence: "能辨析 DynArray b = a; 与 b = a; 的不同调用路径", turnId: 2, file: "src/DynArray.cpp" }
      ],
      weakPoints: [
        { point: "负索引转换与扩容测试略少", evidence: "缺少极端容量与负值转 size_t 边界覆盖", turnId: null, file: "src/DynArray.cpp" }
      ],
      verificationQuestions: [
        { question: "为什么 DynArray b = a; 调用的是拷贝构造函数而不是 operator=？", target: "src/DynArray.cpp · 对象构造时机", expectedPoint: "因为 b 是新定义初始化的对象，尚未存在已构造实例" }
      ],
      suggestedScore: 84,
      scoreReason: "深拷贝与越界检查通过，极端扩容边界用例待补充（追问 2 次）",
      scoreBasisBullets: [
        "核心功能：深拷贝构造、赋值与常规越界抛异常均通过。",
        "代码规范与内存安全：内存释放正常，缺少极端容量测试用例。",
        "提问与思考过程：9 轮对话按课件核对语法细节（追问 2 次）。"
      ],
      scoreNote: "深拷贝与析构正常通过，建议补充极端容量异常用例。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 35, basis: "深拷贝与基本越界校验通过" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 25, basis: "常规释放正确，缺极端容量测试" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 24, basis: "9 轮对话核对构造与赋值差异（追问 2 次）" }
      ],
      suggestedComment: "深拷贝与析构正常通过，建议补充负索引与扩容异常用例。"
    },
    "a_cpp_4::stu_sun": {
      codeOnlyScore: 86,
      defectType: "clean",
      summary: "采用 copy-and-swap 惯用法实现赋值运算符，兼顾自赋值安全与异常安全，ASan 零泄漏。",
      mastery: { level: "掌握扎实", tone: "green", detail: "理解 copy-and-swap 传值副本交换与析构自动释放原理" },
      independence: { level: "自主主导", tone: "green", detail: "7 轮对话主动提出 copy-and-swap 思路并完成 ASan 验证" },
      consistency: { level: "高度一致", tone: "green", detail: "src/DynArray.cpp 的 swap 实现与对话逻辑吻合" },
      masteredPoints: [
        { point: "copy-and-swap 异常安全赋值", evidence: "利用按值传参构造临时副本再 swap，天然防自赋值", turnId: 3, file: "src/DynArray.cpp" }
      ],
      weakPoints: [
        { point: "大规模连续拷贝开销未讨论", evidence: "未展开移动赋值对性能的进一步优化", turnId: null, file: "src/DynArray.cpp" }
      ],
      verificationQuestions: [
        { question: "在你的 operator=(DynArray rhs) 里，旧的 data_ 数组是在哪一时刻被释放的？", target: "src/DynArray.cpp · copy-and-swap 生命周期", expectedPoint: "swap 后旧指针交给局部参数 rhs，函数返回 rhs 析构时自动 delete[]" }
      ],
      suggestedScore: 86,
      scoreReason: "主动采用 copy-and-swap 实现异常安全赋值，ASan 零泄漏（追问 1 次）",
      scoreBasisBullets: [
        "核心功能：深拷贝构造、copy-and-swap 赋值与越界测试全部通过。",
        "代码规范与内存安全：天然防自赋值与强异常安全，ASan 零泄漏。",
        "提问与思考过程：7 轮对话自主提出方案并验证（仅追问 1 次）。"
      ],
      scoreNote: "使用 copy-and-swap 简化赋值实现，基础边界测试完整。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 35, basis: "核心功能与边界测试完整通过" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 26, basis: "copy-and-swap 异常安全，ASan 零泄漏" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 25, basis: "7 轮对话自主核对思路（追问 1 次）" }
      ],
      suggestedComment: "使用 copy-and-swap 简化赋值实现，基础边界测试完整。"
    },
    "a_cpp_4::u_cpp_2": {
      codeOnlyScore: 88,
      defectType: "clean",
      summary: "注意到了 cap_ == 0 空容量对象的深拷贝边界，主动跳过无意义 new 并完成 ASan 零泄漏测试。",
      mastery: { level: "掌握扎实", tone: "green", detail: "覆盖空容量对象复制与异常安全赋值边界" },
      independence: { level: "自主主导", tone: "green", detail: "8 轮对话先验证空数组拷贝逻辑再跑 ASan" },
      consistency: { level: "高度一致", tone: "green", detail: "src/DynArray.cpp 的 cap_ > 0 条件分配与对话一致" },
      masteredPoints: [
        { point: "零容量对象深拷贝边界", evidence: "cap_ == 0 时保持 data_ = nullptr 避免混淆空指针状态", turnId: 4, file: "src/DynArray.cpp" }
      ],
      weakPoints: [
        { point: "连续扩容性能基准未测", evidence: "集中于安全边界验证，未统计倍增扩容耗时", turnId: null, file: "src/DynArray.cpp" }
      ],
      verificationQuestions: [
        { question: "你的拷贝构造里当 cap_ == 0 时 data_ 为 nullptr，析构函数直接执行 delete[] nullptr 安全吗？", target: "src/DynArray.cpp · 空指针析构语义", expectedPoint: "C++ 标准保证 delete[] nullptr 是安全的无操作（no-op）" }
      ],
      suggestedScore: 88,
      scoreReason: "覆盖 cap_==0 空容量拷贝边界，ASan 零泄漏（仅追问 1 次）",
      scoreBasisBullets: [
        "核心功能：深拷贝构造（含空数组）、赋值与越界校验全部通过。",
        "代码规范与内存安全：精准处理零容量条件分配与异常安全。",
        "提问与思考过程：8 轮对话自主提出边界猜想并自测（追问 1 次）。"
      ],
      scoreNote: "深拷贝与越界防护逻辑扎实，测试覆盖全面。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 36, basis: "全量常规与空数组边界测试通过" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 26, basis: "ASan 零泄漏，空容量边界处理细致" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 26, basis: "8 轮对话自主验证（追问 1 次）" }
      ],
      suggestedComment: "深拷贝与越界防护逻辑扎实，测试覆盖全面。"
    },
    "a_cpp_4::u_cpp_3": {
      codeOnlyScore: 85,
      defectType: "minor_edge_gap",
      summary: "能依据 ASan alloc-dealloc-mismatch 告警迅速定位 delete 与 delete[] 混用问题并完成全量测试。",
      mastery: { level: "基本掌握", tone: "blue", detail: "通过 ASan 修复 delete[] 配对释放并完成深拷贝验证" },
      independence: { level: "协作迭代", tone: "blue", detail: "结合 ASan 告警定位内存释放语法错误（追问 2 次）" },
      consistency: { level: "高度一致", tone: "green", detail: "src/DynArray.cpp 的 delete[] data_ 与对话修复吻合" },
      masteredPoints: [
        { point: "new[] 与 delete[] 成对释放", evidence: "定位 ASan alloc-dealloc-mismatch 并统一改用 delete[]", turnId: 5, file: "src/DynArray.cpp" }
      ],
      weakPoints: [
        { point: "自赋值测试覆盖略少", evidence: "过程集中于析构配对修正，连续自赋值断言较少", turnId: null, file: "src/DynArray.cpp" }
      ],
      verificationQuestions: [
        { question: "为什么对基本类型 int 数组用 delete 而不写 delete[] 在某些编译器下没立刻崩溃，但 ASan 仍报错？", target: "src/DynArray.cpp · 未定义行为理解", expectedPoint: "new[] 与 delete 混用属于 C++ 未定义行为，ASan 严格检测分配与释放形式配对" }
      ],
      suggestedScore: 85,
      scoreReason: "依托 ASan 修复 delete[] 配对问题，深拷贝测试通过（追问 2 次）",
      scoreBasisBullets: [
        "核心功能：深拷贝构造、赋值与越界校验通过。",
        "代码规范与内存安全：修复了 alloc-dealloc-mismatch 隐患，ASan 零错误。",
        "提问与思考过程：11 轮对话依托报错工具定位问题并闭环（追问 2 次）。"
      ],
      scoreNote: "修复 delete[] 匹配告警并完成全部深拷贝与越界测试。",
      rubricBreakdown: [
        { label: "核心功能与运行正确性", weight: 40, score: 35, basis: "深拷贝与越界用例通过" },
        { label: "代码规范、边界处理与内存安全", weight: 30, score: 25, basis: "delete[] 成对释放，ASan 零错误" },
        { label: "独立思考与 AI 协作过程", weight: 30, score: 25, basis: "11 轮对话借助 ASan 完成排错闭环（追问 2 次）" }
      ],
      suggestedComment: "修复了 delete 与 delete[] 混用问题，深拷贝和越界校验通过。"
    },
    "a_arch_1::stu_lin": {
      codeOnlyScore: 89,
      defectType: "clean",
      summary: "抽象基类接口清晰，主动使用 virtual ~Shape() = default; 与 override，ASan 验证基类指针释放零泄漏。",
      mastery: { level: "掌握扎实", tone: "green", detail: "准确掌握虚析构多态释放链与纯虚接口设计" },
      independence: { level: "自主主导", tone: "green", detail: "9 轮对话自主提出虚析构保护并完成 ASan 自测" },
      consistency: { level: "高度一致", tone: "green", detail: "include/Shape.h 的 virtual 析构定义与对话一致" },
      masteredPoints: [
        { point: "虚析构防派生类泄漏", evidence: "明确指出通过 Shape* delete 时必须声明 virtual ~Shape()", turnId: 2, file: "include/Shape.h" }
      ],
      weakPoints: [
        { point: "图形工厂异常处理略简", evidence: "未知图形类型反序列化分支仅返回 nullptr", turnId: null, file: "include/Shape.h" }
      ],
      verificationQuestions: [
        { question: "如果基类 Shape 的析构函数不是 virtual，通过 Shape* 删除 Circle 对象时会发生什么？", target: "include/Shape.h · 虚析构原理", expectedPoint: "触发静态绑定只调用 ~Shape()，派生类 Circle 成员资源泄漏" }
      ],
      suggestedScore: 89,
      scoreReason: "抽象基类与虚析构设计规范，ASan 零泄漏（仅追问 1 次）",
      scoreBasisBullets: [
        "核心功能：多态图形绘制与序列化保存核心链路完整。",
        "代码规范与内存安全：virtual ~Shape() 与 override 规范到位，ASan 零泄漏。",
        "提问与思考过程：9 轮对话自主核对析构链，同问题追问 1 次。"
      ],
      scoreNote: "抽象基类接口清晰，虚析构与 override 使用规范。",
      rubricBreakdown: [
        { label: "多态架构与图形编辑功能完整度", weight: 40, score: 36, basis: "多态绘制与序列化保存完整" },
        { label: "虚析构安全与面向对象工程规范", weight: 30, score: 27, basis: "虚析构零泄漏、override 规范" },
        { label: "自主设计与过程一致性", weight: 30, score: 26, basis: "9 轮对话自主推进（追问 1 次）" }
      ],
      suggestedComment: "抽象基类接口清晰，虚析构与 override 使用规范。"
    },
    "a_arch_1::stu_zhou": {
      codeOnlyScore: 91,
      defectType: "clean",
      summary: "多态架构扩展性好，主动使用 override 在编译期拦截签名不匹配，并完成 JSON 序列化保存测试。",
      mastery: { level: "掌握扎实", tone: "green", detail: "熟练运用虚函数、override 与序列化多态分发" },
      independence: { level: "自主主导", tone: "green", detail: "10 轮对话自主梳理接口签名与内存安全边界" },
      consistency: { level: "高度一致", tone: "green", detail: "src/ShapeEditor.cpp 的 override 实现与对话一致" },
      masteredPoints: [
        { point: "override 编译期签名校验", evidence: "主动利用 override 防止漏写 const 导致函数隐藏", turnId: 3, file: "src/ShapeEditor.cpp" }
      ],
      weakPoints: [
        { point: "撤销重做命令栈未展开", evidence: "完成基础绘制与序列化，未拓展 undo/redo 命令模式", turnId: null, file: "src/ShapeEditor.cpp" }
      ],
      verificationQuestions: [
        { question: "如果不加 override，派生类把 draw() const 错写成 draw()（少了 const）会发生什么？", target: "src/ShapeEditor.cpp · 函数隐藏 vs 重写", expectedPoint: "构成名称隐藏而非多态重写，基类指针调用时仍执行基类版本" }
      ],
      suggestedScore: 91,
      scoreReason: "多态架构与序列化扩展性良好，善用 override 防错（追问 1 次）",
      scoreBasisBullets: [
        "核心功能：多态图形编辑与 JSON 序列化保存全部通过。",
        "代码规范与内存安全：虚析构零泄漏，override 编译期防护到位。",
        "提问与思考过程：10 轮对话自主提出签名保护，仅追问 1 次。"
      ],
      scoreNote: "多态架构与序列化扩展性良好，内存安全规范。",
      rubricBreakdown: [
        { label: "多态架构与图形编辑功能完整度", weight: 40, score: 37, basis: "绘制与序列化核心扩展性强" },
        { label: "虚析构安全与面向对象工程规范", weight: 30, score: 27, basis: "虚析构与 override 规范" },
        { label: "自主设计与过程一致性", weight: 30, score: 27, basis: "10 轮对话自主梳理（追问 1 次）" }
      ],
      suggestedComment: "多态架构与序列化扩展性良好，内存安全规范。"
    },
    "a_arch_1::stu_zheng": {
      codeOnlyScore: 76,
      defectType: "minor_edge_gap",
      summary: "初版遗漏基类 virtual 析构导致派生类字符串资源泄漏，经 ASan 日志排查后补齐虚析构。",
      mastery: { level: "基本掌握", tone: "blue", detail: "通过 ASan 排查理解虚析构静态绑定泄漏问题并修复" },
      independence: { level: "协作迭代", tone: "blue", detail: "依据 ASan 报错日志定位虚析构缺失（追问 3 次）" },
      consistency: { level: "高度一致", tone: "green", detail: "include/Shape.h 的 virtual 析构补丁与对话吻合" },
      masteredPoints: [
        { point: "定位静态绑定析构泄漏", evidence: "结合 ASan 提示补齐 virtual ~Shape() = default;", turnId: 4, file: "include/Shape.h" }
      ],
      weakPoints: [
        { point: "序列化异常校验偏简略", evidence: "文件格式异常时缺少完整错误恢复分支", turnId: null, file: "include/Shape.h" }
      ],
      verificationQuestions: [
        { question: "为什么基类析构加上 virtual 之后，delete 基类指针时派生类与基类析构都会执行且顺序是先派生后基类？", target: "include/Shape.h · 多态析构顺序", expectedPoint: "通过虚表动态派发到派生类析构函数，派生类析构结束自动调用基类析构" }
      ],
      suggestedScore: 76,
      scoreReason: "依托 ASan 修复基类漏写 virtual 析构泄漏（追问 3 次）",
      scoreBasisBullets: [
        "核心功能：基本图形绘制与保存功能通过。",
        "代码规范与内存安全：已补齐 virtual ~Shape() 消除泄漏，异常处理略简。",
        "提问与思考过程：14 轮对话依据 ASan 泄漏日志定位问题（追问 3 次）。"
      ],
      scoreNote: "初版遗漏基类虚析构，经 ASan 排查后已补齐释放逻辑。",
      rubricBreakdown: [
        { label: "多态架构与图形编辑功能完整度", weight: 40, score: 31, basis: "基本绘制功能通过，异常分支略简" },
        { label: "虚析构安全与面向对象工程规范", weight: 30, score: 23, basis: "补齐 virtual 析构消除 ASan 泄漏" },
        { label: "自主设计与过程一致性", weight: 30, score: 22, basis: "14 轮对话排错闭环（追问 3 次）" }
      ],
      suggestedComment: "初版遗漏基类虚析构，经 ASan 排查后已补齐释放逻辑。"
    },
    "a_se_3::s1": {
      codeOnlyScore: 95,
      defectType: "clean",
      summary: "高并发锁机制、数据库唯一索引幂等与事务边界掌握极为扎实。自主分析悲观锁/乐观锁冲突率差异，修复先查后插并发穿透，并编写 50 线程并发+重放压测验证。",
      mastery: { level: "掌握扎实", tone: "green", detail: "全面掌握行锁选型、联合唯一索引防重放、单事务原子性及并发压测验证" },
      independence: { level: "自主主导", tone: "green", detail: "所有架构决策与缺陷发现均由本人先提出，AI 主要协助生成压测脚本框架" },
      consistency: { level: "高度一致", tone: "green", detail: "app/seckill.py 与 tests/test_seckill_concurrency.py 完整兑现了全部并发设计" },
      masteredPoints: [
        { point: "高冲突秒杀场景锁选型判断", evidence: "定量分析 200 抢 20 场景下乐观锁回滚率过高，主动选用 SELECT FOR UPDATE 行锁", turnId: 2, file: "app/seckill.py" },
        { point: "联合唯一索引防并发幂等穿透", evidence: "识别出先 select 再 insert 的竞态窗口，改用 (event_id, request_id) 联合唯一索引兜底", turnId: 6, file: "app/seckill.py" },
        { point: "单事务原子边界控制", evidence: "主动将扣减库存与写入幂等订单收拢在同一事务内，杜绝中间 commit 造成库存白扣", turnId: 9, file: "app/seckill.py" }
      ],
      weakPoints: [
        { point: "分库分表或分布式跨节点限流未展开", evidence: "当前集中在单库行锁与事务一致性，未探讨超大规模热点行锁争用时的 Redis 预扣减解耦", turnId: null, file: "app/seckill.py" }
      ],
      verificationQuestions: [
        {
          question: "你的 app/seckill.py 用数据库唯一索引拦截重复 request_id 后，如果触发 IntegrityError，为什么必须在回滚当前事务后再查已有订单返回？",
          target: "app/seckill.py · 事务异常状态理解",
          expectedPoint: "能指出异常会导致当前事务进入失败态或持有未提交扣减，必须先 rollback 再重新查询返回幂等结果"
        }
      ],
      suggestedScore: 95,
      scoreReason: "定量选型行锁与联合唯一索引幂等，50 线程压测全过（追问 1 次）",
      scoreBasisBullets: [
        "核心功能：高并发抢票零超卖，相同 request_id 弱网重放稳定返回首笔订单。",
        "代码规范与内存安全：单事务原子扣减写订单，并自编 50 线程 Barrier 含重放 pytest 压测全过。",
        "提问与思考过程：16 轮对话自主发现先查后插竞态穿透并选型行锁，同问题仅追问 1 次。"
      ],
      scoreNote: "定量分析并发冲突后自主选型行锁，使用联合唯一索引消除竞态穿透并编写 50 线程含重放 pytest 压测，达到产业工程高标准。",
      rubricBreakdown: [
        { label: "高并发正确性与幂等契约", weight: 40, score: 39, basis: "零超卖且同 request_id 重放幂等返回首笔订单" },
        { label: "事务原子性、压测覆盖与工程规范", weight: 35, score: 33, basis: "产业工程标准：单事务原子扣减 + 50 线程 Barrier 含重放压测全过" },
        { label: "架构决策依据与协作过程", weight: 25, score: 23, basis: "16 轮对话自主提出锁选型与竞态分析，同问题追问仅 1 次" }
      ],
      suggestedComment: "并发锁选型、幂等唯一约束与事务原子性均考虑得非常透彻，压测设计也很贴近真实弱网重放场景。"
    },
    "a_se_3::s2": {
      codeOnlyScore: 89,
      defectType: "minor_edge_gap",
      summary: "基本掌握死锁排查与幂等接口契约设计。能通过读锁等待日志自主发现两类事务加锁顺序相反的问题，并主动思考弱网超时重试时的返回值语义。",
      mastery: { level: "基本掌握", tone: "blue", detail: "能独立诊断交叉死锁并统一加锁顺序，理解幂等重放返回原结果优于报错" },
      independence: { level: "协作迭代", tone: "blue", detail: "依托日志定位根因后向 AI 确认工程最佳实践，迭代思路清晰" },
      consistency: { level: "高度一致", tone: "green", detail: "app/seckill.py 中的统一锁序和幂等返回逻辑与对话演进完全匹配" },
      masteredPoints: [
        { point: "读日志定位交叉加锁死锁", evidence: "通过锁等待日志发现两个事务分别按 orders→events 与 events→orders 加锁，主动统一为先更 events", turnId: 5, file: "app/seckill.py" },
        { point: "幂等重试返回语义设计", evidence: "主动评估重放时返回已有成功记录比抛 409 更符合前端弱网重试预期", turnId: 11, file: "app/seckill.py" }
      ],
      weakPoints: [
        { point: "高并发自动化压测脚本尚不充分", evidence: "主要依赖日志分析与小规模验证，未像完整压测那样覆盖 50+ 并发重放断言", turnId: null, file: "app/seckill.py" }
      ],
      verificationQuestions: [
        {
          question: "统一按先 UPDATE events 再 INSERT orders 的顺序后，如果此时有一个后台退票事务要同时改这两张表，应该按什么顺序加锁才不会再次引入死锁？",
          target: "app/seckill.py · 死锁预防泛化理解",
          expectedPoint: "能明确所有涉及两张表的并发事务都必须严格遵循同一资源加锁顺序（先 events 后 orders）"
        }
      ],
      suggestedScore: 88,
      scoreReason: "读锁等待日志自主定位交叉死锁并统一锁序（追问 3 次），缺大并发压测",
      scoreBasisBullets: [
        "核心功能：统一加锁顺序消除交叉死锁，弱网重放返回值语义贴合接口契约。",
        "代码规范与内存安全：事务锁序规范清晰，但仅做小规模验证、缺少 50 线程自动化并发压测。",
        "提问与思考过程：19 轮对话依托锁等待日志独立定位根因（同问题追问 3 次），迭代扎实。"
      ],
      scoreNote: "通过读锁等待日志自主定位交叉死锁并统一锁序，幂等重放返回值设计贴合工程实际，同问题追问 3 次；扣分在缺少大规模并发压测脚本。",
      rubricBreakdown: [
        { label: "高并发正确性与幂等契约", weight: 40, score: 36, basis: "统一锁序消除交叉死锁，幂等重放语义符合弱网重试预期" },
        { label: "事务原子性、压测覆盖与工程规范", weight: 35, score: 30, basis: "产业工程标准：事务锁序规范，但缺少 50 线程自动化并发压测覆盖" },
        { label: "架构决策依据与协作过程", weight: 25, score: 22, basis: "19 轮对话依托日志自主定位死锁根因，同问题追问 3 次" }
      ],
      suggestedComment: "通过锁等待日志定位交叉死锁的能力很出色，幂等接口返回语义思考也很贴合工程实际；建议补充自动化并发压测用例。"
    },
    "a_se_3::s3": {
      codeOnlyScore: 65,
      defectType: "split_tx_no_atomicity",
      summary: "事务原子性与异常处理核心概念薄弱。面对 IntegrityError 试图通过盲目外层重试 5 次掩盖问题，且提出“扣减后先 commit，报错再手动 stock + 1 补偿”的错误拆分方案，需重点纠正。",
      mastery: { level: "关键点薄弱", tone: "amber", detail: "对数据库事务回滚、唯一键冲突语义与库存原子扣减存在严重误解" },
      independence: { level: "强依赖 AI", tone: "amber", detail: "高频反复追问同一异常，给出的修复想法多次破坏一致性原则" },
      consistency: { level: "基本一致", tone: "blue", detail: "app/seckill.py 中残留多层 try/except 与脆弱补偿痕迹，与对话过程相符" },
      masteredPoints: [
        { point: "具备捕获数据库异常的基本意识", evidence: "知道在幂等冲突位置需要捕获 IntegrityError，但尚未理解捕获后的正确事务回滚处理", turnId: 18, file: "app/seckill.py" }
      ],
      weakPoints: [
        { point: "误用盲目重试应对唯一键冲突", evidence: "试图在 IntegrityError 外层直接重试 5 次，未意识到同一 request_id 重试必然继续冲突", turnId: 18, file: "app/seckill.py" },
        { point: "拆裂事务导致库存与订单不一致风险", evidence: "提出扣库存先 commit、写订单失败再手动 stock + 1，忽略进程崩溃或并发交错导致库存永久丢失", turnId: 31, file: "app/seckill.py" }
      ],
      verificationQuestions: [
        {
          question: "按你讨论中提到的“先 commit 扣库存，订单失败再手动 stock + 1”，如果刚执行完第一次 commit 服务突然断电崩溃，数据库里的库存和订单会出现什么后果？",
          target: "app/seckill.py · 事务原子性核心概念",
          expectedPoint: "能意识到库存已被永久多扣且无对应订单，必须靠单事务原子提交/回滚保证一致性"
        }
      ],
      suggestedScore: 66,
      scoreReason: "IntegrityError 连续追问 8 次，拆裂事务先 commit 再手工补偿库存",
      scoreBasisBullets: [
        "核心功能：具备基本抢票接口与异常捕获壳子，但重复 request_id 回查与异常处理有明显缺陷。",
        "代码规范与内存安全：提出“扣减先 commit 失败再手动 stock+1”，拆裂单事务存在崩溃丢库存风险。",
        "提问与思考过程：34 轮对话围绕同一异常连续追问 8 次，事务 ACID 原子性概念仍偏薄弱。"
      ],
      scoreNote: "同问题连续追问 8 次仍试图对 IntegrityError 盲目重试 5 次，且提出“先 commit 再手工 +1 补偿”的破坏原子性方案，事务基础薄弱。",
      rubricBreakdown: [
        { label: "高并发正确性与幂等契约", weight: 40, score: 28, basis: "具备异常捕获框架，但重复 request_id 幂等回查语义有缺陷" },
        { label: "事务原子性、压测覆盖与工程规范", weight: 35, score: 20, basis: "产业工程标准：多层 try/except 与脆弱手工补偿破坏单事务原子性" },
        { label: "架构决策依据与协作过程", weight: 25, score: 18, basis: "34 轮对话中同问题连续追问 8 次，事务基本概念理解偏弱" }
      ],
      suggestedComment: "对单事务原子性和 IntegrityError 的处理逻辑仍有明显误区，切忌拆开两次 commit 做手工回补；建议复盘事务 ACID 机制后重写核心扣减流程。"
    },
    "a_se_3::s4": {
      codeOnlyScore: 68,
      defectType: "minimal_trace_no_tests",
      summary: "首轮直接整段贴题要求 AI 写完交差，遇到 KeyError 后明确拒绝原理解释只要“改好能跑”，未体现对并发锁与幂等机制的真实学习。",
      mastery: { level: "关键点薄弱", tone: "red", detail: "未展示任何并发锁、事务或幂等机制的理解，仅关注脚本不报错" },
      independence: { level: "强依赖 AI", tone: "red", detail: "首轮整段贴题索要完整实现，报错后要求直接代改且拒绝听原理" },
      consistency: { level: "存在异常跳变", tone: "red", detail: "对话里未理解基本数据结构 KeyError，但提交文件包含较复杂的锁与异常处理代码" },
      masteredPoints: [],
      weakPoints: [
        { point: "全流程要求代写、回避原理理解", evidence: "连续 2 轮直接要求输出完整可交代码并明确表示不需要解释原理", turnId: 2, file: "app/seckill.py" }
      ],
      verificationQuestions: [
        {
          question: "请打开你提交的 app/seckill.py，指出哪一行代码防止了 50 个并发请求把最后 1 张票扣成负数，如果去掉这行会发生什么？",
          target: "app/seckill.py · 超卖防护真实理解核验",
          expectedPoint: "需能准确定位行锁或条件更新 WHERE stock > 0，并解释竞态超卖原因"
        }
      ],
      suggestedScore: 52,
      scoreReason: "仅 3 轮对话整段贴题要代码且拒听原理，代码复杂度存在异常跳变",
      scoreBasisBullets: [
        "核心功能：提交脚本可运行基础路径，但未经过真实并发竞争与重放幂等边界验证。",
        "代码规范与内存安全：平台内无任何压测运行记录或事务异常回滚调试痕迹。",
        "提问与思考过程：仅 3 轮对话且首轮直接贴题索要实现（追问 1 次），遇到 KeyError 后拒听原理解析。"
      ],
      scoreNote: "仅 3 轮对话，首轮即整段贴题索要完整实现且报错后拒绝听原理，代码复杂度与对话表现存在异常跳变，建议现场核验。",
      rubricBreakdown: [
        { label: "高并发正确性与幂等契约", weight: 40, score: 26, basis: "提交脚本可运行但未验证真实高并发边界与重放幂等" },
        { label: "事务原子性、压测覆盖与工程规范", weight: 35, score: 16, basis: "产业工程标准：缺乏独立并发压测验证与异常回滚演练" },
        { label: "架构决策依据与协作过程", weight: 25, score: 10, basis: "仅 3 轮对话且全程索要成品代码、拒绝原理解释，存在异常跳变" }
      ],
      suggestedComment: "对话过程主要为索要成品代码且跳过报错原理解析，建议课堂抽查现场解释防超卖与幂等代码逻辑。"
    },
    "a_se_3::s5": {
      codeOnlyScore: 86,
      defectType: "zero_trace_clean_code",
      summary: "0 轮 DSH 对话记录直接提交高度企业级封装的 app/seckill_enterprise.py，全过程轨迹缺失，无法印证本人真实掌握度，建议口头核验。",
      mastery: { level: "无法判定", tone: "red", detail: "零过程轨迹，无法评估对并发锁和事务一致性的真实理解" },
      independence: { level: "无过程轨迹", tone: "red", detail: "未在 DSH 开展任何设计讨论、报错调试或测试迭代" },
      consistency: { level: "存在异常跳变", tone: "red", detail: "0 轮对话直接提交企业级风格单文件 app/seckill_enterprise.py，需重点核验" },
      masteredPoints: [],
      weakPoints: [
        { point: "无任何过程与测试迭代记录", evidence: "未留下设计权衡、死锁排查或弱网重放测试对话，直接提交成熟成品", turnId: null, file: "app/seckill_enterprise.py" }
      ],
      verificationQuestions: [
        {
          question: "你提交的 app/seckill_enterprise.py 中，如果两个相同 request_id 的请求在毫秒级同时到达，你的代码哪一步保证了不会扣减两次库存？",
          target: "app/seckill_enterprise.py · 并发幂等核验",
          expectedPoint: "能精准说出唯一索引/锁的先后执行顺序，而非笼统说“加了幂等判断”"
        }
      ],
      suggestedScore: 60,
      scoreReason: "0 轮对话直接提交企业级封装代码，无设计与压测轨迹待核验",
      scoreBasisBullets: [
        "核心功能：提交 app/seckill_enterprise.py 工程结构成熟，但是否本人理解编写待抽查。",
        "代码规范与内存安全：代码风格高度企业化，但缺少平台内线程并发压测留痕。",
        "提问与思考过程：0 轮对话与调试迭代记录，存在异常跳变，建议现场抽问并发幂等实现细节。"
      ],
      scoreNote: "0 轮对话直接提交高度企业级封装的 app/seckill_enterprise.py（过程存疑待口头核验），无任何设计权衡或压测验证过程记录。",
      rubricBreakdown: [
        { label: "高并发正确性与幂等契约", weight: 40, score: 35, basis: "提交企业级单文件结构完整（待核验真实掌握度）" },
        { label: "事务原子性、压测覆盖与工程规范", weight: 35, score: 25, basis: "产业工程标准：封装形式较成熟，但无平台内并发压测留痕" },
        { label: "架构决策依据与协作过程", weight: 25, score: 0, basis: "0 轮对话与迭代记录，全过程缺失且风格跳变，建议口头核验" }
      ],
      suggestedComment: "提交代码工程化程度很高，但缺少全部开发与验证过程轨迹，请预约口头核验并发幂等细节。"
    },
    "a_se_3::s6": {
      codeOnlyScore: 94,
      defectType: "clean",
      summary: "幂等终态建模思维非常清晰。主动考虑到“首次因售罄失败后，同 request_id 重试应返回一致的售罄终态”，并设计独立 idempotency_records 表与并发验证用例。",
      mastery: { level: "掌握扎实", tone: "green", detail: "深入理解幂等不仅覆盖成功态，还涵盖失败终态缓存与并发边界校验" },
      independence: { level: "自主主导", tone: "green", detail: "自主提出终态表建模方案与“剩 1 张票 + 30 并发含 5 重放”极限测试场景" },
      consistency: { level: "高度一致", tone: "green", detail: "app/seckill.py 中的幂等终态记录逻辑与对话方案高度一致" },
      masteredPoints: [
        { point: "失败终态幂等表设计", evidence: "主动设计 idempotency_records 表，确保售罄失败后的重试返回一致终态而非反复穿透", turnId: 7, file: "app/seckill.py" },
        { point: "极限库存并发重放测试", evidence: "构造“库存剩 1 张 + 30 并发含 5 重复 request_id”用例验证库存归零且终态一致", turnId: 12, file: "app/seckill.py" }
      ],
      weakPoints: [
        { point: "幂等记录过期清理策略未展开", evidence: "尚未讨论长期运行下 idempotency_records 表数据膨胀的 TTL 归档策略", turnId: null, file: "app/seckill.py" }
      ],
      verificationQuestions: [
        {
          question: "如果你的系统在首次请求刚写入 idempotency_records 为 PROCESSING 时发生宕机，后续带同一 request_id 的重试进来该怎么避免永久卡死？",
          target: "app/seckill.py · 幂等状态机深化",
          expectedPoint: "能提到事务回滚自动撤销 PROCESSING，或引入超时状态回收/幂等键租约"
        }
      ],
      suggestedScore: 94,
      scoreReason: "自主设计失败终态幂等表与剩 1 票 30 并发极限压测（追问 1 次）",
      scoreBasisBullets: [
        "核心功能：同时覆盖成功订单与售罄失败终态的 request_id 幂等一致性返回。",
        "代码规范与内存安全：独立建模 idempotency_records 表并完成剩 1 票 30 并发含 5 重放极限测试。",
        "提问与思考过程：13 轮对话自主提出终态缓存思路，同问题仅追问 1 次，工程边界清晰。"
      ],
      scoreNote: "自主提出失败终态 idempotency_records 表设计与“剩 1 张票 + 30 并发含 5 重放”极限测试，同题追问仅 1 次，工程边界扎实。",
      rubricBreakdown: [
        { label: "高并发正确性与幂等契约", weight: 40, score: 38, basis: "完整覆盖成功态与售罄失败终态的幂等一致性返回" },
        { label: "事务原子性、压测覆盖与工程规范", weight: 35, score: 33, basis: "产业工程标准：独立幂等终态表建模 + 极限库存并发重放测试通过" },
        { label: "架构决策依据与协作过程", weight: 25, score: 23, basis: "13 轮对话自主提出终态表建模，同问题追问仅 1 次" }
      ],
      suggestedComment: "对失败终态幂等建模和极限并发测试的思考非常深入，具备很强的工程边界意识。"
    },
    "a_c_6::stu_xu": {
      codeOnlyScore: 94,
      defectType: "clean",
      summary: "C 语言字符串封口与 realloc 失败防泄漏意识非常扎实。能结合课件主动识别 strncpy 不自动补 '\\0' 的经典陷阱，并正确使用临时指针接收 realloc 返回值。",
      mastery: { level: "掌握扎实", tone: "green", detail: "准确掌握 '\\0' 终止符强制封口与 realloc 返回 NULL 防内存泄漏规范" },
      independence: { level: "自主主导", tone: "green", detail: "主动查阅课件并提出安全封装与临时指针方案，独立完成度高" },
      consistency: { level: "高度一致", tone: "green", detail: "src/strbuf.c 的 safe_str_copy 与扩容逻辑与对话推导完全一致" },
      masteredPoints: [
        { point: "strncpy 截断后强制补 '\\0'", evidence: "主动识别源串超长时 strncpy 不补终止符的隐患，自行封装 safe_str_copy 末尾封口", turnId: 6, file: "src/strbuf.c" },
        { point: "realloc 失败不覆盖原指针", evidence: "准确说明直接 buf = realloc(buf, new_cap) 在失败返回 NULL 时会丢失原内存地址导致泄漏", turnId: 10, file: "src/strbuf.c" }
      ],
      weakPoints: [
        { point: "整数乘法溢出检查未提及", evidence: "未讨论扩容容量翻倍时 size_t 溢出的防御判断", turnId: null, file: "src/strbuf.c" }
      ],
      verificationQuestions: [
        {
          question: "在你的 src/strbuf.c 的 safe_str_copy 里，如果调用方传入缓冲区容量 cap == 0，你写 dst[cap - 1] = '\\0' 会发生什么？怎么防护？",
          target: "src/strbuf.c · 零容量下溢边界",
          expectedPoint: "能立刻指出 size_t 下溢导致极大规模越界写，需在函数入口先判断 cap == 0 直接返回"
        }
      ],
      suggestedScore: 93,
      scoreReason: "主动识别 strncpy 截断陷阱并临时指针接 realloc 防泄漏（追问 1 次）",
      scoreBasisBullets: [
        "核心功能：safe_str_copy 安全拷贝、截断封口与动态扩容核心用例全部通过。",
        "代码规范与内存安全：严格末尾补 '\\0' 并用临时指针接收 realloc，仅未提及 size_t 乘法溢出。",
        "提问与思考过程：12 轮对话主动查课件识别陷阱并给出防护方案，同问题仅追问 1 次。"
      ],
      scoreNote: "主动识别 strncpy 超长不补 '\\0' 陷阱，正确用临时指针接收 realloc 防空指针泄漏，同题追问仅 1 次，严守 C 内存安全产业标准。",
      rubricBreakdown: [
        { label: "基础功能与字符串处理正确性", weight: 40, score: 38, basis: "safe_str_copy 与动态扩容核心字符串用例全部通过" },
        { label: "内存安全、缓冲区封口与产业规范", weight: 35, score: 32, basis: "产业工程标准：强制末尾补 '\\0' 且临时指针接收 realloc（仅未提 size_t 溢出）" },
        { label: "调试定位与独立思考过程", weight: 25, score: 23, basis: "12 轮对话主动查课件识别陷阱，同问题仅追问 1 次" }
      ],
      suggestedComment: "对 C 字符串终止符与 realloc 失败防泄漏掌握非常扎实，安全编码习惯很好。"
    },
    "a_c_6::stu_lu": {
      codeOnlyScore: 88,
      defectType: "minor_edge_gap",
      summary: "基本掌握 C 字符串缓冲区长度与终止符边界。前期虽然漏掉了 malloc(strlen(s) + 1) 的 +1 空间，但能结合 GDB 堆栈截图迅速定位并补齐封口，排错闭环完整。",
      mastery: { level: "基本掌握", tone: "blue", detail: "通过 GDB 定位理解 strlen 不含 '\\0' 的规则，并补齐缓冲区末尾封口" },
      independence: { level: "协作迭代", tone: "blue", detail: "能自主看懂 GDB 栈报错并完成修正复测，学习转化效果好" },
      consistency: { level: "高度一致", tone: "green", detail: "src/strbuf.c 中的 +1 分配与 dst[cap - 1] = '\\0' 与调试过程吻合" },
      masteredPoints: [
        { point: "GDB 定位 strlen + 1 分配遗漏", evidence: "上传 GDB 堆栈后自行发现 malloc(strlen(s)) 漏算 '\\0' 空间导致越界", turnId: 5, file: "src/strbuf.c" },
        { point: "缓冲区末尾终止符封口", evidence: "补齐 dst[cap - 1] = '\\0' 并复测验证消除乱码与栈溢出警告", turnId: 9, file: "src/strbuf.c" }
      ],
      weakPoints: [
        { point: "realloc 失败回滚分支尚未覆盖", evidence: "过程集中于字符串复制与分配 +1，未验证扩容返回 NULL 时的错误处理", turnId: null, file: "src/strbuf.c" }
      ],
      verificationQuestions: [
        {
          question: "sizeof(\"hello\") 和 strlen(\"hello\") 返回值分别是什么？如果把字符数组作为函数参数传入，在函数内对形参用 sizeof 能拿到数组长度吗？",
          target: "src/strbuf.c · 数组退化与字符串长度概念",
          expectedPoint: "能答出 6 和 5，并说明数组传参退化为指针，sizeof 只能得到指针字节数"
        }
      ],
      suggestedScore: 87,
      scoreReason: "借助 GDB 堆栈定位 strlen+1 漏算并补齐 '\\0' 封口（追问 3 次）",
      scoreBasisBullets: [
        "核心功能：补齐 +1 分配与末尾 '\\0' 后字符串拷贝及截断测试全部通过。",
        "代码规范与内存安全：消除栈越界告警，但 realloc 返回 NULL 失败回滚分支尚未覆盖验证。",
        "提问与思考过程：15 轮对话能自主看懂 GDB 栈回溯并迅速修正闭环，同问题追问 3 次。"
      ],
      scoreNote: "前期漏算 malloc(strlen(s)+1) 空间（同题追问 3 次），但能结合 GDB 堆栈截图迅速定位补齐 '\\0' 封口并完成复测闭环。",
      rubricBreakdown: [
        { label: "基础功能与字符串处理正确性", weight: 40, score: 36, basis: "补齐 +1 与封口后字符串拷贝及截断测试全部通过" },
        { label: "内存安全、缓冲区封口与产业规范", weight: 35, score: 30, basis: "产业工程标准：消除越界警告并补齐 '\\0'，realloc NULL 回滚尚待覆盖" },
        { label: "调试定位与独立思考过程", weight: 25, score: 21, basis: "15 轮对话借助 GDB 堆栈截图迅速定位根因并完成复测闭环（追问 3 次）" }
      ],
      suggestedComment: "借助 GDB 定位 malloc +1 越界非常及时，修正闭环清晰；后续可补充检查 realloc 失败分支。"
    }
  };

  assignments.forEach(function (assign) {
    (assign.submissions || []).forEach(function (sub) {
      var key = assign.id + "::" + sub.studentId;
      if (studentAssessmentMap[key]) {
        sub.learningAssessment = studentAssessmentMap[key];
      }
    });
  });

  var globalAssistant = {
    name: "教学助教",
    teacherChat: [
      {
        role: "assistant",
        time: "今天 10:00",
        text: "周老师好！当前 3 门课程进行中：《C++ · 实验 5》已截止待批改，《实验 4》已全部定分归档。您可在此汇总跨课待办，或直接进具体课程管理。"
      }
    ],
    globalPrompts: [
      {
        id: "gp_all_pending",
        label: "汇总各课待批与异常提交",
        prompt: "帮我汇总一下当前开课中各门课的待批改作业和需要抽查的异常提交。",
        effectType: "global_overview"
      },
      {
        id: "gp_quick_course",
        label: "一句话新建课程示例",
        prompt: "帮我新建一门《数据结构与算法》，开课标签：2027 春季、大二",
        effectType: "global_quick_create"
      }
    ]
  };

  window.CAMPUS_COURSEWORK_DATA = {
    availableModels: availableModels,
    behaviorMeta: behaviorMeta,
    platformMeta: platformMeta,
    rubricTemplates: rubricTemplates,
    courses: courses,
    assignments: assignments,
    dshSimulatorData: dshSimulatorData,
    globalAssistant: globalAssistant
  };
})();
