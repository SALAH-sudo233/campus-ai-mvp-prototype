/**
 * 创作平台 · 课内教学管理与定制版 DSH 客户端 v7
 * 教师端：走法 B 三级钻取（课程管理 → 单门课程空间 → 单次作业详情），纯课程码关联
 * 学生端：宽屏三栏定制版 DSH，通过 6 位课程码加入课程并同步全部作业
 * 零外部依赖，兼容 file:// 与 http://localhost 直接打开
 */
(function () {
  "use strict";

  var DATA = window.CAMPUS_COURSEWORK_DATA;
  if (!DATA) {
    document.getElementById("app").innerHTML =
      '<div class="content"><div class="panel">未能加载 data.js 数据源，请检查同级目录下的 data.js。</div></div>';
    return;
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatNumber(n) {
    return (Number(n) || 0).toLocaleString("zh-CN");
  }

  function formatTokensShort(n) {
    var num = Number(n) || 0;
    if (num >= 1000) {
      return (num / 1000).toFixed(1).replace(/\.0$/, "") + "k";
    }
    return String(num);
  }

  function renderInlineMd(text) {
    var html = escapeHtml(text || "");
    html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
    html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    return html;
  }

  function renderRichMarkdown(mdText) {
    var lines = String(mdText || "").replace(/\r\n/g, "\n").split("\n");
    var out = [];
    var i = 0;
    while (i < lines.length) {
      var line = lines[i];
      var trimmed = line.trim();
      if (!trimmed) {
        i += 1;
        continue;
      }
      if (trimmed.indexOf("```") === 0) {
        var codeLines = [];
        i += 1;
        while (i < lines.length && lines[i].trim().indexOf("```") !== 0) {
          codeLines.push(lines[i]);
          i += 1;
        }
        i += 1;
        out.push('<pre class="prompt-pre"><code>' + escapeHtml(codeLines.join("\n")) + "</code></pre>");
        continue;
      }
      if (trimmed.indexOf("|") === 0 && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) {
        var headers = trimmed
          .split("|")
          .slice(1, -1)
          .map(function (c) {
            return c.trim();
          });
        i += 2;
        var bodyRows = [];
        while (i < lines.length && lines[i].trim().indexOf("|") === 0) {
          var cols = lines[i]
            .trim()
            .split("|")
            .slice(1, -1)
            .map(function (c) {
              return c.trim();
            });
          bodyRows.push(cols);
          i += 1;
        }
        var thHtml = headers
          .map(function (h) {
            return "<th>" + renderInlineMd(h) + "</th>";
          })
          .join("");
        var tbHtml = bodyRows
          .map(function (r) {
            return (
              "<tr>" +
              r
                .map(function (c) {
                  return "<td>" + renderInlineMd(c) + "</td>";
                })
                .join("") +
              "</tr>"
            );
          })
          .join("");
        out.push(
          '<div class="table-scroll"><table class="data-table compact-table"><thead><tr>' +
            thHtml +
            "</tr></thead><tbody>" +
            tbHtml +
            "</tbody></table></div>"
        );
        continue;
      }
      if (trimmed === "---" || /^-{3,}$/.test(trimmed)) {
        out.push("<hr>");
        i += 1;
        continue;
      }
      if (trimmed.indexOf(">") === 0) {
        var bqLines = [];
        while (i < lines.length && lines[i].trim().indexOf(">") === 0) {
          bqLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i += 1;
        }
        out.push("<blockquote>" + renderInlineMd(bqLines.join("<br>")) + "</blockquote>");
        continue;
      }
      if (trimmed.indexOf("#### ") === 0) {
        out.push("<h4>" + renderInlineMd(trimmed.slice(5)) + "</h4>");
        i += 1;
        continue;
      }
      if (trimmed.indexOf("### ") === 0) {
        out.push("<h3>" + renderInlineMd(trimmed.slice(4)) + "</h3>");
        i += 1;
        continue;
      }
      if (trimmed.indexOf("## ") === 0) {
        out.push("<h2>" + renderInlineMd(trimmed.slice(3)) + "</h2>");
        i += 1;
        continue;
      }
      if (trimmed.indexOf("- ") === 0 || trimmed.indexOf("* ") === 0) {
        var ulItems = [];
        while (i < lines.length && (lines[i].trim().indexOf("- ") === 0 || lines[i].trim().indexOf("* ") === 0)) {
          ulItems.push("<li>" + renderInlineMd(lines[i].trim().slice(2)) + "</li>");
          i += 1;
        }
        out.push("<ul>" + ulItems.join("") + "</ul>");
        continue;
      }
      if (/^\d+\.\s+/.test(trimmed)) {
        var olItems = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          olItems.push("<li>" + renderInlineMd(lines[i].trim().replace(/^\d+\.\s+/, "")) + "</li>");
          i += 1;
        }
        out.push("<ol>" + olItems.join("") + "</ol>");
        continue;
      }
      var paraLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        lines[i].trim().indexOf("##") !== 0 &&
        lines[i].trim().indexOf("```") !== 0 &&
        lines[i].trim().indexOf("- ") !== 0 &&
        lines[i].trim().indexOf("* ") !== 0 &&
        lines[i].trim().indexOf(">") !== 0 &&
        !/^-{3,}$/.test(lines[i].trim()) &&
        lines[i].trim().indexOf("|") !== 0 &&
        !/^\d+\.\s+/.test(lines[i].trim())
      ) {
        paraLines.push(lines[i].trim());
        i += 1;
      }
      out.push("<p>" + renderInlineMd(paraLines.join(" ")) + "</p>");
    }
    return '<div class="md-preview">' + out.join("") + "</div>";
  }

  function makeInitialPublishDraft(course) {
    var isSe = course && course.id === "c_se";
    var baseDeadline = "2026-12-26 23:59";
    var classDeadlines = {};
    getCourseClasses(course).forEach(function (cls) {
      classDeadlines[cls.id] = baseDeadline;
    });
    return {
      title: isSe
        ? "实验 5：校园消息队列削峰与死信重试服务"
        : "实验 7：循环队列与广度优先搜索边界实验",
      deadline: baseDeadline,
      classDeadlines: classDeadlines,
      descriptionMd: isSe
        ? "## 任务要求\n实现校园通知消息队列的削峰缓冲与失败死信重试机制。\n\n## 验证说明\n- 支持批量入队与幂等消费\n- 提供单元测试与并发压测记录"
        : "## 任务要求\n实现固定容量循环队列，并基于循环队列完成无权图广度优先搜索（BFS）最短路径遍历。\n\n## 提交说明\n- 请处理队空、队满边界条件并补充自测用例\n- 在 DSH 中完成编写与本地测试后提交",
      mdPreviewMode: false,
      targetScope: "all",
      targetStudents: [],
      knowledgePointIds: [],
      attachments: isSe
        ? ["实验 5-异步削峰契约.md", "lab5-mq-starter.zip"]
        : ["第 7 章-队列与 BFS 课件.pptx", "lab7-bfs-starter.zip"]
    };
  }

  function syncBuilderDraftFromDom() {
    var d = state.publishDraft;
    if (!d) return;
    var tEl = document.getElementById("pub-title");
    var dlEl = document.getElementById("pub-deadline");
    var descEl = document.getElementById("pub-desc");
    if (tEl) d.title = tEl.value;
    if (dlEl) d.deadline = dlEl.value;
    if (descEl) d.descriptionMd = descEl.value;
    var clsInputs = document.querySelectorAll(".class-deadline-input");
    if (clsInputs && clsInputs.length > 0) {
      if (!d.classDeadlines) d.classDeadlines = {};
      clsInputs.forEach(function (inp) {
        var cid = inp.getAttribute("data-class-id");
        if (cid) d.classDeadlines[cid] = inp.value;
      });
      if (clsInputs[0] && clsInputs[0].value.trim()) {
        d.deadline = clsInputs[0].value.trim();
      }
    }
  }

  var initialCourses = deepClone(DATA.courses);
  var initialCourse = initialCourses[0];

  var state = {
    role: "teacher", // "teacher" | "dsh"
    teacherLoggedOut: false,
    authMode: "login", // "login" | "register"
    registerRole: "teacher", // "teacher" | "student"
    // Level 1..3 Teacher View
    teacherView: "courses", // "courses" (Level 1) | "course" (Level 2) | "publish" (Create Assignment Form) | "assignment" (Level 3)
    selectedCourseId: initialCourse.id,
    selectedAssignmentId: "a_cpp_5",
    // Level 1: Courses List
    courseStatusFilter: "all", // "all" | "active" | "archived"
    courseTagFilter: "all", // "all" | dynamic tag from getCourseTags(c)
    courseSearchQuery: "",
    lastCreatedCourse: null,
    // Level 2 & 3 Contextual TA Skill Panel State (Plan B)
    activeTaSkill: "prep", // "prep" | "qa" | "grading"
    taDraftFinetuneInput: "",
    taGradeFinetuneInput: "",
    taQuickFaqInput: "",
    qaOutlineExpanded: false,
    lastDraftedByAssistant: false,
    courseSubTab: "assignments", // "assignments" | "analytics" | "gradebook" | "knowledge"
    courseClassFilter: "all",
    joinedRosterFilter: "all", // "all" | "joined" | "pending"
    showRosterImportBox: false,
    rosterImportText: "",
    analyticsSubMode: "overall", // "overall" | "individual"
    analyticsSearch: "",
    publishComposeMode: "manual_kp", // "manual_kp" | "weak_kp" | "manual_input"
    selectedComposeKpIds: [],
    composeQuestionCount: 2,
    courseQaFilter: "all",
    courseQaSearch: "",
    showNewFaqForm: false,
    editingFaqId: null,
    pendingSuggestedFaqs: {},
    gradebookRiskFilter: "all",
    gradebookSearch: "",
    editingAssignmentId: null,
    returnToViewAfterEdit: "course",
    activeInlineQaId: null,
    draftMaterialName: "",
    draftFocusNote: "",
    publishStatusFilter: "all", // "all" | "draft" | "collecting" | "grading" | "completed"
    publishSearchQuery: "",
    publishDraft: makeInitialPublishDraft(initialCourse),
    // Level 3: Assignment Detail & Rubric-Driven Grading State
    assignmentDetailTab: "grading", // "grading" | "report"
    reportCollapsed: false,
    rubricEditorOpen: false,
    evalBucket: "all", // "all" | "normal_pending" | "needs_review" | "locked" | "unsubmitted"
    modalRawTab: "code", // "code" | "turns"
    detailQuickFilter: "all", // "all" | "submitted" | "draft" | "not_started" | "self_decompose" | "iterative_refine" | "high_repeat_long" | "minimal_or_zero_trace"
    topicFilter: "all",
    detailSearchQuery: "",
    regradedAssignmentId: null,
    regradedStudentIds: [],
    gradingRuleNote: "",
    // Modals in Teacher Web
    modal: null,
    // modal types:
    //   "courseModal": { mode: "create"|"edit", courseId }
    //   "addClassModal": { courseId }
    //   "joinedStudentsModal": { courseId }
    //   "detailModal": { studentId, tab: "summary"|"turns"|"code", sessionFilter, fileIdx }
    //   "extraPortal"
    //   "extAgentModal"
    // Prototype Controls
    immersivePreview: false,
    // Student DSH state
    dshWorkspaceKey: DATA.dshSimulatorData.defaultKey || "cpp_lab5",
    dshShowLogin: false,
    dshInspectorTab: "brief", // "brief" | "code" | "submit"
    dshCodeFileIdx: 0,
    dshDraftAttach: false,
    dshDraftInput: "",
    dshJoinInput: "",
    // Mutable data
    platformMeta: deepClone(DATA.platformMeta),
    courses: initialCourses,
    assignments: deepClone(DATA.assignments),
    dshData: deepClone(DATA.dshSimulatorData)
  };

  var toastTimer = null;
  function showToast(msg) {
    var el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove("show");
    }, 2400);
  }

  /* ==================== Selectors ==================== */
  function getCourse(courseId) {
    return (
      state.courses.find(function (c) {
        return c.id === courseId;
      }) || state.courses[0]
    );
  }

  function getCourseAssignments(courseId) {
    return state.assignments.filter(function (a) {
      return a.courseId === courseId;
    });
  }

  function getSelectedAssignment() {
    var list = getCourseAssignments(state.selectedCourseId);
    var found = list.find(function (a) {
      return a.id === state.selectedAssignmentId;
    });
    if (!found && list.length > 0) {
      found = list[0];
      state.selectedAssignmentId = found.id;
    }
    return found || null;
  }

  function getActiveDshWorkspace() {
    var wss = state.dshData.workspaces || [];
    return (
      wss.find(function (w) {
        return w.key === state.dshWorkspaceKey && w.mode !== "free";
      }) ||
      wss.find(function (w) {
        return w.mode !== "free";
      }) ||
      wss[0]
    );
  }

  function findAssignmentById(assignId) {
    return state.assignments.find(function (a) {
      return a.id === assignId;
    });
  }

  function getCourseClasses(c) {
    if (!c) return [];
    if (Array.isArray(c.classes) && c.classes.length > 0) return c.classes;
    var fallbackName = c.classLabel || c.termLabel || "默认教学班";
    return [
      {
        id: "cls_" + c.id + "_1",
        name: fallbackName,
        code: c.courseCode,
        joinedCount: c.joinedCount || 0,
        scheduleHint: c.status === "archived" ? "已结课" : "常规班",
        matchClasses: [fallbackName]
      }
    ];
  }

  function studentMatchesClass(studentClassName, course, classId) {
    if (!classId || classId === "all" || !course) return true;
    var classes = getCourseClasses(course);
    var cls = classes.find(function (item) {
      return item.id === classId;
    });
    if (!cls) return true;
    var stuCls = String(studentClassName || "").trim();
    if (!stuCls) return false;
    var candidates = [cls.name].concat(cls.matchClasses || []);
    return candidates.some(function (cand) {
      var cStr = String(cand || "").trim();
      if (!cStr) return false;
      return stuCls === cStr || stuCls.indexOf(cStr) !== -1 || cStr.indexOf(stuCls) !== -1;
    });
  }

  function findCourseAndClassByCode(rawCode) {
    var code = String(rawCode || "").trim().toUpperCase();
    if (!code) return null;
    for (var i = 0; i < state.courses.length; i += 1) {
      var c = state.courses[i];
      var classes = getCourseClasses(c);
      for (var j = 0; j < classes.length; j += 1) {
        if (String(classes[j].code || "").toUpperCase() === code) {
          return { course: c, matchedClass: classes[j] };
        }
      }
      if (String(c.courseCode || "").toUpperCase() === code) {
        return { course: c, matchedClass: classes[0] || null };
      }
    }
    return null;
  }

  function getAssignmentDeadlineForClass(assign, classId) {
    if (!assign) return "未设";
    if (classId && classId !== "all" && assign.classDeadlines && assign.classDeadlines[classId]) {
      return assign.classDeadlines[classId];
    }
    return assign.deadline || "未设";
  }

  function buildClassInviteText(course, cls) {
    var cName = course ? cleanCourseTitle(course.name) : "";
    var clsCode = cls ? cls.code : course ? course.courseCode : "";
    var clsName = cls ? cls.name : "默认教学班";
    return (
      "请同学们打开定制版 DSH，输入班级码 " +
      clsCode +
      " 加入《" +
      cName +
      "》（" +
      clsName +
      "），即可自动同步本课全部作业与助教答疑。"
    );
  }

  function getAssignmentLifecycleInfo(assign) {
    if (!assign) {
      return {
        stage: "draft",
        label: "待发布",
        badgeCls: "skipped",
        subNote: "学生端不可见",
        lockedCnt: 0,
        subsTotal: 0,
        avgLockedScore: null
      };
    }
    var subs = assign.submissions || [];
    var subsTotal = subs.length;
    var lockedSubs = subs.filter(function (s) {
      return s.gradedStatus === "graded";
    });
    var lockedCnt = lockedSubs.length;
    var avgLockedScore =
      lockedCnt > 0
        ? Math.round(
            lockedSubs.reduce(function (acc, s) {
              return acc + (Number(s.teacherGrade) || 0);
            }, 0) / lockedCnt
          )
        : null;

    if (assign.status === "draft") {
      return {
        stage: "draft",
        label: "待发布",
        badgeCls: "skipped",
        subNote: "学生端不可见",
        lockedCnt: lockedCnt,
        subsTotal: subsTotal,
        avgLockedScore: avgLockedScore
      };
    }
    if (assign.status !== "closed") {
      return {
        stage: "collecting",
        label: "收集中",
        badgeCls: "info",
        subNote: "开放提交中",
        lockedCnt: lockedCnt,
        subsTotal: subsTotal,
        avgLockedScore: avgLockedScore
      };
    }
    if (assign.taGraded && subsTotal > 0 && lockedCnt >= subsTotal) {
      return {
        stage: "completed",
        label: "✓ 已批完",
        badgeCls: "active",
        subNote: (avgLockedScore !== null ? "均分 " + avgLockedScore + " · " : "") + "已全部定分",
        lockedCnt: lockedCnt,
        subsTotal: subsTotal,
        avgLockedScore: avgLockedScore
      };
    }
    return {
      stage: "grading",
      label: "待批改",
      badgeCls: "warning",
      subNote: !assign.taGraded ? "待定标准跑初评" : "已定分 " + lockedCnt + " / " + subsTotal,
      lockedCnt: lockedCnt,
      subsTotal: subsTotal,
      avgLockedScore: avgLockedScore
    };
  }

  function ensureCourseQaWorkspace(course) {
    if (!course) return null;
    var wss = state.dshData.workspaces || (state.dshData.workspaces = []);
    var existing = wss.find(function (w) {
      return w.mode === "qa" && w.courseId === course.id;
    });
    if (existing) return existing;
    var ast = getCourseAssistant(course);
    var cleanName = cleanCourseTitle(course.name);
    var matNames = (ast.materials || []).slice(0, 2).map(function (m) {
      return m.name;
    });
    var qaWs = {
      key: "qa_" + course.id,
      courseId: course.id,
      courseCode: course.courseCode,
      assignmentId: null,
      teacherName: course.teacherName || "周明哲 副教授",
      courseShort: cleanName.replace(/程序设计.*/, ""),
      courseFull: course.name,
      taskLabel: "💬 本课助教答疑室",
      taskFullTitle: cleanName + " · 本课助教答疑室",
      mode: "qa",
      lifecycleStatus: "qa",
      badge: "7×24 答疑",
      tutorMode: ast.mode || "guided_tutor",
      workspacePath: "~/HUST/" + (course.code || "COURSE") + "/qa",
      model: (DATA.availableModels && DATA.availableModels[0]) || "DeepSeek-V3",
      availableModels: (DATA.availableModels && DATA.availableModels.slice()) || ["DeepSeek-V3", "DeepSeek-R1"],
      activeSessionId: "sess-qa-" + course.id,
      tokensUsed: 0,
      codeFiles: [],
      sessions: [
        {
          sessionId: "sess-qa-" + course.id,
          label: "课程答疑主通道",
          turns: [
            {
              turnId: 1,
              time: "刚刚",
              studentPrompt: "老师好，想提前了解本课平时实验与提交要求有哪些注意事项？",
              assistantReply:
                "你好！我是《" +
                cleanName +
                "》的 7×24 课程答疑助教。你可以直接问我课程概念、实验报错或规则口径；涉及实验环境、第三方库等课程口径我将直接依据本课置顶 FAQ 为你解答。",
              attachments: [],
              toolsUsed: ["课程知识库"],
              citedRefs: matNames,
              guardrailTriggered: false,
              topicTag: "课程答疑",
              tokens: 680
            }
          ]
        }
      ],
      quickChips: [
        {
          id: "qa_chip_concept_" + course.id,
          label: "梳理本周核心概念与边界",
          prompt: "结合本课课件，能梳理一下本周核心概念最容易踩坑的边界条件吗？",
          attachments: [],
          mockReply:
            "结合课程资料建议重点关注：1）空输入与初始状态校验；2）异常分支资源释放顺序；3）极端数据规模下的时间与内存复杂度。"
        },
        {
          id: "qa_chip_rule_" + course.id,
          label: "查询实验环境与第三方库口径",
          prompt: "请问本次实验提交是否允许附带第三方解析库或跨平台测试截图？",
          attachments: [],
          mockReply:
            "已为您检索本课置顶 FAQ 与课程规范：核心数据结构与算法须严格手写实现；测试环境与数据读取要求可参考右侧置顶 FAQ 口径。"
        }
      ]
    };
    wss.unshift(qaWs);
    return qaWs;
  }

  function countWorkspaceTurns(ws) {
    return (ws.sessions || []).reduce(function (acc, s) {
      return acc + (s.turns ? s.turns.length : 0);
    }, 0);
  }

  function behaviorBadgeCls(tone) {
    if (tone === "green") return "active";
    if (tone === "blue") return "info";
    if (tone === "amber") return "skipped";
    return "none";
  }

  function getAssignmentBehaviorCounts(assignment) {
    var bd = (assignment && assignment.behaviorDistribution) || {};
    var subs = (assignment && assignment.submissions) || [];
    var sumBd =
      (bd.self_decompose || 0) +
      (bd.iterative_refine || 0) +
      (bd.high_repeat_long || 0) +
      (bd.minimal_or_zero_trace || 0);
    if (sumBd > 0) {
      return {
        self_decompose: bd.self_decompose || 0,
        iterative_refine: bd.iterative_refine || 0,
        high_repeat_long: bd.high_repeat_long || 0,
        minimal_or_zero_trace: bd.minimal_or_zero_trace || 0
      };
    }
    var counts = {
      self_decompose: 0,
      iterative_refine: 0,
      high_repeat_long: 0,
      minimal_or_zero_trace: 0
    };
    subs.forEach(function (s) {
      if (counts[s.behaviorType] !== undefined) {
        counts[s.behaviorType] += 1;
      }
    });
    return counts;
  }

  function createDefaultAssistant(courseName, modeKey, opts) {
    var cleanName = String(courseName || "本课程").replace(/[《》]/g, "");
    var isOpen = modeKey === "open_engineering";
    var isEmpty = !!(opts && opts.emptyMaterials);
    return {
      name: cleanName + " · 本课助教",
      mode: isOpen ? "open_engineering" : "guided_tutor",
      modeLabel: isOpen ? "开放多模型协作" : "基础课引导（禁直接给代码）",
      materials: isEmpty
        ? []
        : [
            { name: cleanName + "-核心讲义课件.pptx", type: "PPT 课件", syncedToDsh: true },
            { name: cleanName + "-实验参考框架.zip", type: "示例代码", syncedToDsh: true }
          ],
      draftTemplate: {
        title: "实验 1：" + cleanName + " 核心边界与测试实验",
        deadline: "2026-12-26 23:59",
        descriptionMd:
          "## 实验目标\n结合课堂讲义完成核心功能实现，并补充空输入、越界及资源清理边界用例。\n\n## 提交要求\n- 在 DSH 完成实现与本地测试后打包提交\n- 简要说明关键边界的防护思路",
        attachments: isEmpty ? [] : [cleanName + "-核心讲义课件.pptx", cleanName + "-实验参考框架.zip"]
      },
      prepPrompts: [
        {
          id: "pp_draft",
          label: "按课件起草实验作业",
          prompt: "结合本课最新课件，帮我起草下一次实验作业的标题和任务要求，填进布置表单。",
          effectType: "draft_assignment",
          reply: "已结合最新课件为您起草实验作业并自动填入左侧表单，您可微调截止时间或增删附件后直接发布。"
        },
        {
          id: "pp_outline",
          label: "生成 10 分钟课堂讲评提纲",
          prompt: "汇总最近学生在 DSH 做题时问得最多、错得最多的卡点，生成一份下节课前 10 分钟的讲评提纲。",
          effectType: "lecture_outline",
          reply: "## 下节课 10 分钟讲评提纲\n1. **3 分钟梳理高频卡点**：拆解边界条件与异常分支常见误区。\n2. **4 分钟现场演示排错**：示范如何用单元测试和报错信息定位问题。\n3. **3 分钟随机抽查**：请同学口头讲解核心函数执行路径。"
        },
        {
          id: "pp_rule",
          label: "强化不直接给代码引导规矩",
          prompt: "确认学生端伴学规矩：卡壳时先结合课件画图拆解，不直接吐出完整实验代码。",
          effectType: "tutor_rule",
          reply: "已同步本课学生端伴学策略：遇到核心功能提问时，优先结合课程 PPT 分步引导思路，不直接输出完整实验代码。"
        }
      ],
      gradingPrompts: [
        {
          id: "gp_strict",
          label: "核心边界缺失最高 62 分并重评",
          prompt: "这次实验核心考边界处理与资源安全。凡是关键边界漏判、或把报错代码注释掉糊弄编译的，最高不超过 62 分，帮我重评还没确认的学生。",
          effectType: "regrade_strict",
          capScore: 62
        },
        {
          id: "gp_reset",
          label: "恢复常规尺度重评",
          prompt: "恢复本作业常规批改尺度，重新整理未确认学生的建议分。",
          effectType: "regrade_reset"
        },
        {
          id: "gp_spot",
          label: "挑出 0 对话待抽查名单",
          prompt: "把这次全程几乎没提问却交了成熟代码、或者只直接要完整代码的同学列一下，并告诉我课堂提问什么最有效。",
          effectType: "spot_check_summary"
        }
      ],
      qaPrompts: [
        {
          id: "qp_hot",
          label: "汇总本周高频答疑卡点",
          prompt: "汇总本周学生在课程答疑室和做题中问得最多的共性疑难。",
          effectType: "qa_summary"
        },
        {
          id: "qp_faq",
          label: "沉淀一条答疑 FAQ 口径",
          prompt: "把统一答疑口径写入课程 FAQ：允许使用标准库文件流读配置，但核心数据结构与算法必须手写。",
          effectType: "qa_add_faq"
        }
      ],
      teacherChat: [
        {
          role: "assistant",
          time: "刚刚",
          text: isEmpty
            ? "老师好！《" +
              cleanName +
              "》已开课。您可以先在左侧上传《教学大纲 / 实验指导书》自动拆出整学期实验草稿计划，或直接手动布置第一次作业。"
            : "老师好！我是《" +
              cleanName +
              "》的本课助教。您可以直接让我读新课件、按课件起草实验作业，或者在批改时告诉我松紧尺度帮您重评。"
        }
      ]
    };
  }

  function getCourseAssistant(course) {
    if (!course) return createDefaultAssistant("默认课程", "guided_tutor");
    if (!course.assistant) {
      course.assistant = createDefaultAssistant(course.name, course.id === "c_se" ? "open_engineering" : "guided_tutor");
    }
    if (!course.assistant.qaPrompts) {
      course.assistant.qaPrompts = createDefaultAssistant(course.name, course.assistant.mode).qaPrompts;
    }
    if (!Array.isArray(course.qaFaq)) course.qaFaq = [];
    if (!Array.isArray(course.qaThreads)) course.qaThreads = [];
    return course.assistant;
  }

  function buildSubmittedAssessment(studentName, mappedSessions, totalTurns, firstTurn, firstFilePath) {
    var targetFile = firstFilePath || "src/main.cpp";
    if (!totalTurns || totalTurns <= 0) {
      return {
        suggestedScore: 60,
        baseSuggestedScore: 60,
        scoreReason: "0 轮对话直交完整代码（" + targetFile + "），过程缺失待口头核验",
        baseScoreReason: "0 轮对话直交完整代码（" + targetFile + "），过程缺失待口头核验",
        scoreBasisBullets: [
          "提交文件 " + targetFile + " 结构完整，具备基础可运行框架",
          "边界处理与内存安全逻辑未见调试轨迹，需结合现场走查核实",
          "全程 0 轮 DSH 提问或调试记录，建议先抽查确认本人理解后再最终定分"
        ],
        summary:
          studentName +
          " 本次以 0 轮 DSH 对话记录直接提交代码产物，缺少过程思考拆解与排错收敛轨迹，建议结合源码进行现场口头核验。",
        mastery: {
          level: "无法判定",
          tone: "red",
          detail: "全程 0 轮对话与调试记录，无法从过程印证真实掌握程度"
        },
        independence: {
          level: "无过程轨迹",
          tone: "red",
          detail: "缺少自主拆解、边界思考与调试收敛的过程留存"
        },
        consistency: {
          level: "存在异常跳变",
          tone: "red",
          detail: "零过程轨迹直接交付完整实现（" + targetFile + "），需核实本人理解"
        },
        masteredPoints: [],
        weakPoints: [
          {
            point: "全过程思考与调试轨迹缺失",
            evidence: "未在 DSH 留下任何设计拆解、报错排查或测试验证对话，直接提交代码",
            turnId: null,
            file: targetFile
          }
        ],
        verificationQuestions: [
          {
            question:
              "请现场打开你提交的 " +
              targetFile +
              "，逐行说明核心函数的设计思路、边界输入处理与资源释放位置。",
            target: targetFile + " · 真实编写与核心理解核验",
            expectedPoint: "需能结合自身代码准确指出关键逻辑与边界保护分支，而非泛泛复述概念"
          }
        ],
        suggestedComment:
          "已收到提交代码，但缺少全部学习与调试过程轨迹；请课后抽查口头解释核心实现与边界保护逻辑，确认真实掌握情况。"
      };
    }

    var promptSnippet =
      firstTurn && firstTurn.studentPrompt
        ? firstTurn.studentPrompt.slice(0, 48) + (firstTurn.studentPrompt.length > 48 ? "..." : "")
        : "核心实现思路拆解";
    var topicName = (firstTurn && firstTurn.topicTag) || "核心逻辑拆解";
    var suggestedScore = totalTurns >= 3 ? 88 : 84;
    var reasonStr =
      "围绕核心逻辑完成 " +
      mappedSessions.length +
      " 个会话共 " +
      totalTurns +
      " 轮推进，过程与提交代码一致";
    return {
      suggestedScore: suggestedScore,
      baseSuggestedScore: suggestedScore,
      scoreReason: reasonStr,
      baseScoreReason: reasonStr,
      scoreBasisBullets: [
        "已完成核心功能编码，并随实验小结提交代码文件 " + targetFile,
        "具备基本的边界判断与防护逻辑，建议抽查确认极限输入表现",
        "累计 " + mappedSessions.length + " 个会话共 " + totalTurns + " 轮自主推进，思考过程与提交代码吻合"
      ],
      summary:
        studentName +
        " 通过 DSH 完成 " +
        mappedSessions.length +
        " 个会话共 " +
        totalTurns +
        " 轮推进并提交代码，围绕核心思路与边界验证有清晰交互轨迹，过程与代码产出高度吻合。",
      mastery: {
        level: "基本掌握",
        tone: "blue",
        detail: "围绕核心功能完成分步推导与自测验证，基本掌握本次实验关键要求"
      },
      independence: {
        level: "自主主导",
        tone: "green",
        detail: "能够带着自身实现思路分步推进，并在提交前独立梳理实验小结"
      },
      consistency: {
        level: "高度一致",
        tone: "green",
        detail: "DSH 对话验证路径与提交文件 " + targetFile + " 的实现逻辑高度一致"
      },
      masteredPoints: [
        {
          point: topicName + " 思路拆解",
          evidence: "主动发起提问“" + promptSnippet + "”并完成代码落地与验证",
          turnId: firstTurn ? firstTurn.turnId : null,
          file: targetFile
        }
      ],
      weakPoints: [
        {
          point: "极端边界用例覆盖建议复核",
          evidence: "建议结合提交代码再次确认空输入、异常分支或极限规模下的表现",
          turnId: null,
          file: targetFile
        }
      ],
      verificationQuestions: [
        {
          question:
            "在你提交的 " +
            targetFile +
            " 中，如果遇到空输入或异常边界条件，哪一段代码负责兜底保护？去掉后会发生什么？",
          target: targetFile + " · 边界防护理解核验",
          expectedPoint: "能准确定位代码中的判空或异常保护分支，并解释不防护时的具体出错后果"
        }
      ],
      suggestedComment:
        "过程推进清晰完整，能够围绕核心问题分步思考并完成提交；可进一步补充极端边界用例自测。"
    };
  }

  function getOrDeriveAssessment(sub, assignment, course) {
    if (!sub) return null;
    if (sub.learningAssessment) {
      var la = sub.learningAssessment;
      if (la.suggestedScore === undefined || la.suggestedScore === null) {
        la.suggestedScore =
          sub.behaviorType === "self_decompose"
            ? 92
            : sub.behaviorType === "iterative_refine"
            ? 85
            : sub.behaviorType === "high_repeat_long"
            ? 66
            : 60;
      }
      if (la.baseSuggestedScore === undefined || la.baseSuggestedScore === null) {
        la.baseSuggestedScore = la.suggestedScore;
      }
      if (!la.scoreReason) {
        la.scoreReason = la.scoreNote || la.summary || "按常规批改标准形成初评建议";
      }
      if (!la.baseScoreReason) {
        la.baseScoreReason = la.scoreReason;
      }
      if (!la.scoreBasisBullets || !la.scoreBasisBullets.length) {
        la.scoreBasisBullets = [
          (la.mastery && la.mastery.detail) || "核心功能完成度与主要实现逻辑已核对",
          (la.consistency && la.consistency.detail) || "提交代码与过程演进路径已对照核验",
          (la.independence && la.independence.detail) || "综合过程对话轮次与自主思考程度给出建议"
        ];
      }
      return la;
    }

    var st = sub.objectiveStats || {};
    var sessions = sub.sessions || [];
    var firstTurn = sessions[0] && sessions[0].turns && sessions[0].turns[0] ? sessions[0].turns[0] : null;
    var firstFile =
      (sub.artifacts && sub.artifacts.files && sub.artifacts.files[0] && sub.artifacts.files[0].path) ||
      "src/main.cpp";
    var bType = sub.behaviorType || "iterative_refine";

    if (bType === "minimal_or_zero_trace" || (st.turnsCount || 0) === 0) {
      return buildSubmittedAssessment(sub.name || "该生", sessions, 0, null, firstFile);
    }
    if (bType === "high_repeat_long") {
      var highRepReason =
        "同题连续追问 " +
        (st.maxSameTopicRepeatAsk || 0) +
        " 次且关键机制偏薄弱，建议复核源码";
      return {
        suggestedScore: 66,
        baseSuggestedScore: 66,
        scoreReason: highRepReason,
        baseScoreReason: highRepReason,
        scoreBasisBullets: [
          "核心任务基本跑通但边界覆盖不全",
          "存在局部防呆缺失或未完整闭环排查的情况",
          "同问题连续追问 " + (st.maxSameTopicRepeatAsk || 0) + " 次，核心修复高度依赖 AI 提示"
        ],
        summary:
          (sub.name || "该生") +
          " 围绕 " +
          (sub.primaryTopic || "核心实现") +
          " 存在多轮连续卡壳与反复追问（最高同话题追问 " +
          (st.maxSameTopicRepeatAsk || 0) +
          " 次），关键机制掌握偏薄弱，建议课后重点辅导。",
        mastery: { level: "关键点薄弱", tone: "amber", detail: "核心概念反复卡壳，对关键机制的自主推导不足" },
        independence: { level: "强依赖 AI", tone: "amber", detail: "同话题连续追问次数偏高，关键修正多依赖 AI 给出方案" },
        consistency: { level: "基本一致", tone: "blue", detail: "提交文件 " + firstFile + " 与后期收敛方案大致相符" },
        masteredPoints: [],
        weakPoints: [
          {
            point: (sub.primaryTopic || "核心概念") + " 反复卡壳",
            evidence: "围绕同一核心难点连续追问 " + (st.maxSameTopicRepeatAsk || 0) + " 次，建议复核原理理解",
            turnId: firstTurn ? firstTurn.turnId : null,
            file: firstFile
          }
        ],
        verificationQuestions: [
          {
            question: "请结合你提交的 " + firstFile + "，脱离 AI 解释核心修复逻辑为什么能解决之前的报错？",
            target: firstFile + " · 核心难点理解复核",
            expectedPoint: "能用自己的话讲清报错根因及当前修复分支的作用"
          }
        ],
        suggestedComment: "已完成基本交付，但核心机制仍存在连续卡壳与强依赖迹象；建议结合源码复盘底层原理。"
      };
    }
    if (bType === "self_decompose") {
      var solidReason = "自主思路清晰且边界处理到位，过程与提交代码高度一致";
      return {
        suggestedScore: 93,
        baseSuggestedScore: 93,
        scoreReason: solidReason,
        baseScoreReason: solidReason,
        scoreBasisBullets: [
          "核心功能完整且测试用例验证充分",
          "边界条件处理与资源安全清理到位",
          "自主提出设计思路，无高频重复卡壳"
        ],
        summary:
          (sub.name || "该生") +
          " 自主规划思路清晰，仅用 DSH 做关键核验与测试补充，提交代码与思考过程高度一致。",
        mastery: { level: "掌握扎实", tone: "green", detail: "核心实现与边界判断到位，能够主动预判潜在隐患" },
        independence: { level: "自主主导", tone: "green", detail: "核心方案与验证逻辑均由本人先提出再与 AI 核对" },
        consistency: { level: "高度一致", tone: "green", detail: "对话思路在 " + firstFile + " 中完整落地，无过程跳变" },
        masteredPoints: [
          {
            point: sub.primaryTopic || "核心实现与边界处理",
            evidence: st.hasSelfHypothesis || "先给出自身实现思路再做核验",
            turnId: firstTurn ? firstTurn.turnId : null,
            file: firstFile
          }
        ],
        weakPoints: [
          {
            point: "高阶拓展场景可进一步探讨",
            evidence: "当前已满足基础与常规边界要求，可延伸思考大规模性能表现",
            turnId: null,
            file: firstFile
          }
        ],
        verificationQuestions: [
          {
            question: "如果把输入规模放大 100 倍，你当前的 " + firstFile + " 实现会先在哪个环节遇到瓶颈？",
            target: firstFile + " · 复杂度与拓展理解",
            expectedPoint: "能准确定位关键循环或数据结构操作的复杂度瓶颈并给出改进思路"
          }
        ],
        suggestedComment: "思路清晰扎实，过程与代码高度一致，完成质量较高。"
      };
    }
    return buildSubmittedAssessment(sub.name || "该生", sessions, st.turnsCount || 1, firstTurn, firstFile);
  }

  function evaluateSubmissionByTeacherRubric(sub, rubricText, assignment, course) {
    var base = getOrDeriveAssessment(sub, assignment, course) || {};
    var text = String(rubricText || "").trim();
    var isCodeOnly = /不参考.*对话|纯看代码|100%.*代码|不考虑过程|仅看代码/i.test(text);
    var strictMem = /严控.*内存|内存泄漏|不释放.*最高|注释.*糊弄|最高不超过\s*\d+/i.test(text);
    var strictZero = /0\s*轮.*扣|零对话.*扣|无过程.*扣分/i.test(text) && !/0\s*对话不扣|不因无对话/.test(text);
    var noReviewForZero = isCodeOnly || /不标记复核|无需复核/.test(text);
    var capMatch = text.match(/(?:最高|不超过|封顶|压到|压至|上限)[^\d]{0,8}(\d{2})/);
    var strictCap = capMatch ? Math.max(40, Math.min(95, Number(capMatch[1]))) : 62;

    var codeOnlyScore =
      base.codeOnlyScore !== undefined && base.codeOnlyScore !== null
        ? Number(base.codeOnlyScore)
        : base.baseSuggestedScore !== undefined && base.baseSuggestedScore !== null
        ? Number(base.baseSuggestedScore)
        : Number(base.suggestedScore) || 80;
    var defectType = base.defectType || "";
    var st = sub.objectiveStats || {};
    var turnsCnt = st.turnsCount || 0;
    var isZeroTrace =
      turnsCnt === 0 || sub.behaviorType === "minimal_or_zero_trace" || defectType === "zero_trace_clean_code";
    var hasMemoryLeakOrCommented =
      defectType === "memory_leak_commented" ||
      defectType === "memory_leak_missing_boundary" ||
      /泄漏|注释|释放|边界缺失|越界/.test((base.scoreReason || "") + " " + (base.summary || ""));

    var score = codeOnlyScore;
    var needsTeacherReview = false;
    var reviewReason = "";
    var scoreReason = "";
    var rubricMatchedNote = "";

    if (isZeroTrace && turnsCnt === 0) {
      if (isCodeOnly) {
        score = codeOnlyScore;
        needsTeacherReview = false;
        reviewReason = "";
        scoreReason = "纯看代码质量给 " + score + " 分（按标准不参考 DSH 对话）";
        rubricMatchedNote = "已匹配「纯看代码质量」标准：0 对话不扣分且不标记复核。";
      } else if (strictZero) {
        score = Math.min(codeOnlyScore, 60);
        needsTeacherReview = true;
        reviewReason = "0 轮对话提交代码，按严控过程规则降档并需复核";
        scoreReason = "0 轮对话直交按规则压至 " + score + " 分，需老师口头复核";
        rubricMatchedNote = "已匹配「严控无过程」规则：0 对话触发降分与复核标记。";
      } else {
        score = codeOnlyScore;
        needsTeacherReview = !noReviewForZero;
        reviewReason = needsTeacherReview ? "0 轮对话提交高阶代码，建议口头核验真实掌握度" : "";
        scoreReason =
          "按代码质量给参考 " +
          score +
          " 分" +
          (needsTeacherReview ? "；0 轮对话不直接扣分，标【需老师复核】" : "");
        rubricMatchedNote = needsTeacherReview
          ? "已匹配「0 对话不扣分仅标复核」标准：保留代码分 " + score + "，自动进入【需老师复核】。"
          : "已保留代码参考分 " + score + "。";
      }
    } else if (strictMem && (hasMemoryLeakOrCommented || sub.behaviorType === "high_repeat_long")) {
      score = Math.min(codeOnlyScore, strictCap);
      needsTeacherReview = true;
      reviewReason = "触发「严控内存泄漏」红线（封顶 " + strictCap + " 分），建议老师复核";
      scoreReason =
        "触发内存泄漏/注释糊弄红线：按标准最高不超过 " +
        strictCap +
        " 分（现评 " +
        score +
        " 分）";
      rubricMatchedNote =
        "已匹配「严控内存泄漏红线」：未释放动态内存/注释绕过片段直接封顶至 " + strictCap + " 分。";
    } else {
      score = codeOnlyScore;
      if (isCodeOnly) {
        needsTeacherReview = false;
        scoreReason = "按纯代码功能与边界规范评 " + score + " 分";
        rubricMatchedNote = "已匹配「纯看代码质量」标准：仅依据提交源码与边界规范给分。";
      } else if (sub.behaviorType === "minimal_or_zero_trace") {
        needsTeacherReview = true;
        reviewReason = "仅 " + turnsCnt + " 轮对话且强索要完整代码，缺失边界测试";
        scoreReason = base.baseScoreReason || base.scoreReason || "过程存疑且边界缺失，建议老师复核";
        rubricMatchedNote = "过程仅 " + turnsCnt + " 轮且缺失空表/释放边界，标【需老师复核】。";
      } else {
        needsTeacherReview = false;
        scoreReason = base.baseScoreReason || base.scoreReason || "功能、内存与思考过程综合评估";
        rubricMatchedNote = "常规提交样本，已对照老师标准完成初评，可一键确认。";
      }
    }

    return Object.assign({}, base, {
      codeOnlyScore: codeOnlyScore,
      defectType: defectType,
      suggestedScore: score,
      needsTeacherReview: needsTeacherReview,
      reviewReason: reviewReason,
      scoreReason: scoreReason,
      rubricMatchedNote: rubricMatchedNote,
      gradingRuleApplied: text
    });
  }

  function runTaInitialGradingForAssignment(assignment, course, rubricText) {
    if (!assignment) return { totalEvaluated: 0, normalCount: 0, reviewCount: 0, changedCount: 0, lockedSkipped: 0 };
    var cleanRubric = String(rubricText || "").trim() || (assignment.teacherRubricText || "");
    var isRerun = !!assignment.taGraded;
    assignment.teacherRubricText = cleanRubric;
    assignment.taGraded = true;

    var normalCount = 0;
    var reviewCount = 0;
    var changedCount = 0;
    var lockedSkipped = 0;
    var changedIds = [];

    (assignment.submissions || []).forEach(function (sub) {
      if (sub.gradedStatus === "graded") {
        lockedSkipped += 1;
        return;
      }
      var prevScore =
        isRerun && sub.learningAssessment && sub.learningAssessment.suggestedScore !== undefined
          ? Number(sub.learningAssessment.suggestedScore)
          : null;
      var nextAssess = evaluateSubmissionByTeacherRubric(sub, cleanRubric, assignment, course);
      if (isRerun && prevScore !== null && prevScore !== nextAssess.suggestedScore) {
        nextAssess.prevSuggestedScore = prevScore;
        changedCount += 1;
        changedIds.push(sub.studentId);
      } else {
        delete nextAssess.prevSuggestedScore;
      }
      sub.learningAssessment = nextAssess;
      if (nextAssess.needsTeacherReview) reviewCount += 1;
      else normalCount += 1;
    });

    if (isRerun) {
      state.regradedAssignmentId = assignment.id;
      state.regradedStudentIds = changedIds;
      state.gradingRuleNote = cleanRubric;
    } else {
      state.regradedAssignmentId = null;
      state.regradedStudentIds = [];
      state.gradingRuleNote = "";
    }
    state.rubricEditorOpen = false;
    return {
      totalEvaluated: normalCount + reviewCount,
      normalCount: normalCount,
      reviewCount: reviewCount,
      changedCount: changedCount,
      lockedSkipped: lockedSkipped
    };
  }

  function applyAssistantRegrade(assignment, course, capScore, ruleText) {
    if (!assignment) return { adjusted: [], lockedSkipped: 0 };
    var cap = Math.max(40, Math.min(95, Number(capScore) || 62));
    var adjusted = [];
    var lockedSkipped = 0;
    var adjustedIds = [];

    (assignment.submissions || []).forEach(function (sub) {
      if (sub.gradedStatus === "graded") {
        lockedSkipped += 1;
        return;
      }
      var assess = getOrDeriveAssessment(sub, assignment, course);
      sub.learningAssessment = assess;
      var curScore = Number(assess.suggestedScore) || 0;
      var st = sub.objectiveStats || {};
      var turnsCnt = st.turnsCount || 0;
      var isPureZeroTrace = sub.behaviorType === "minimal_or_zero_trace" && turnsCnt === 0;
      var hasLeakOrBypass = /泄漏|释放|注释|绕过|越界|覆盖|事务|并发|索要完整|放弃边界/.test(
        (assess.scoreReason || "") + " " + (assess.summary || "")
      );

      var targetScore = curScore;
      if (sub.behaviorType === "high_repeat_long") {
        targetScore = Math.min(curScore, cap);
      } else if (!isPureZeroTrace && sub.behaviorType === "minimal_or_zero_trace") {
        targetScore = Math.min(curScore, Math.max(50, cap - 4));
      } else if (!isPureZeroTrace && hasLeakOrBypass && curScore > cap) {
        targetScore = cap;
      }

      if (targetScore < curScore) {
        assess.prevSuggestedScore = curScore;
        assess.suggestedScore = targetScore;
        assess.scoreReason = "【已按新标准重评】" + (assess.baseScoreReason || assess.scoreReason);
        assess.gradingRuleApplied = ruleText;
        adjustedIds.push(sub.studentId);
        adjusted.push(sub.name + " " + curScore + " → " + targetScore + " 分");
      }
    });

    state.regradedAssignmentId = assignment.id;
    state.regradedStudentIds = adjustedIds;
    state.gradingRuleNote = ruleText;
    return { adjusted: adjusted, lockedSkipped: lockedSkipped };
  }

  function resetAssistantRegrade(assignment, course) {
    if (!assignment) return 0;
    var restoredCnt = 0;
    (assignment.submissions || []).forEach(function (sub) {
      if (sub.gradedStatus === "graded") return;
      var assess = getOrDeriveAssessment(sub, assignment, course);
      if (assess.baseSuggestedScore !== undefined && assess.baseSuggestedScore !== null) {
        if (assess.suggestedScore !== assess.baseSuggestedScore || assess.prevSuggestedScore !== undefined) {
          restoredCnt += 1;
        }
        assess.suggestedScore = assess.baseSuggestedScore;
      }
      if (assess.baseScoreReason) {
        assess.scoreReason = assess.baseScoreReason;
      }
      delete assess.prevSuggestedScore;
      delete assess.gradingRuleApplied;
      sub.learningAssessment = assess;
    });
    if (state.regradedAssignmentId === assignment.id) {
      state.regradedAssignmentId = null;
      state.regradedStudentIds = [];
      state.gradingRuleNote = "";
    }
    return restoredCnt;
  }

  function findTurnQuoteById(sub, turnId) {
    if (!sub || turnId === null || turnId === undefined) return "";
    var targetId = Number(turnId);
    var sessions = sub.sessions || [];
    for (var sIdx = 0; sIdx < sessions.length; sIdx += 1) {
      var turns = sessions[sIdx].turns || [];
      for (var tIdx = 0; tIdx < turns.length; tIdx += 1) {
        if (Number(turns[tIdx].turnId) === targetId) {
          return turns[tIdx].studentPrompt || "";
        }
      }
    }
    return "";
  }

  function escapeMdTableCell(val) {
    return String(val || "").replace(/\|/g, "｜").replace(/\r?\n/g, " ");
  }

  function buildStudentAssessmentMarkdown(sub, assignment, course) {
    if (!sub) return "";
    var assess = getOrDeriveAssessment(sub, assignment, course);
    var m = assess.mastery || { level: "基本掌握", detail: "" };
    var ind = assess.independence || { level: "协作迭代", detail: "" };
    var con = assess.consistency || { level: "基本一致", detail: "" };
    var bullets = assess.scoreBasisBullets || [];
    var changeText =
      assess.prevSuggestedScore !== undefined && assess.prevSuggestedScore !== null
        ? "（原 " +
          assess.prevSuggestedScore +
          " → 新 " +
          assess.suggestedScore +
          " 分" +
          (assess.gradingRuleApplied ? " · 依据：" + assess.gradingRuleApplied : "") +
          "）"
        : "";

    var lines = [
      "## 一、AI 建议分与给分依据",
      "",
      "**AI 建议分：** **" +
        (assess.suggestedScore !== undefined && assess.suggestedScore !== null ? assess.suggestedScore : "--") +
        " 分**" +
        changeText +
        " — " +
        (assess.scoreReason || "按课程常规批改尺度形成初评"),
      ""
    ];

    bullets.forEach(function (b) {
      lines.push("- " + b);
    });

    lines = lines.concat([
      "",
      "**综合研判：** " + (assess.summary || "暂无综合研判。") + "（掌握度：" + m.level + " · 独立度：" + ind.level + " · 一致性：" + con.level + "）",
      "",
      "---",
      "",
      "## 二、掌握亮点与薄弱点",
      "",
      "### 已体现掌握"
    ]);

    var masteredList = assess.masteredPoints || [];
    if (masteredList.length === 0) {
      lines.push("- 过程记录中暂未观测到可确认的自主掌握证据。");
    } else {
      masteredList.forEach(function (item) {
        var fileTag = item.file ? "（关联文件：`" + item.file + "`）" : "";
        lines.push("- **" + (item.point || "") + "**" + fileTag + "：" + (item.evidence || ""));
        var quote = findTurnQuoteById(sub, item.turnId);
        if (quote) {
          lines.push("> 原话摘录：“" + quote + "”");
        }
      });
    }

    lines.push("");
    lines.push("### 薄弱点 / 依赖 AI / 待确认");

    var weakList = assess.weakPoints || [];
    if (weakList.length === 0) {
      lines.push("- 当前未发现明显薄弱项或过程缺口。");
    } else {
      weakList.forEach(function (item) {
        var fileTag = item.file ? "（关联文件：`" + item.file + "`）" : "";
        lines.push("- **" + (item.point || "") + "**" + fileTag + "：" + (item.evidence || ""));
        var quote = findTurnQuoteById(sub, item.turnId);
        if (quote) {
          lines.push("> 原话摘录：“" + quote + "”");
        }
      });
    }

    lines.push("");
    lines.push("---");
    lines.push("");
    lines.push("## 三、当面抽查追问题（防代写 / 验真懂）");

    var vQuestions = assess.verificationQuestions || [];
    if (vQuestions.length === 0) {
      lines.push("1. 请结合提交源码阐述核心函数的设计思路与边界处理逻辑。");
    } else {
      vQuestions.forEach(function (q, idx) {
        var targetPart = q.target ? "（针对位置：`" + q.target + "`）" : "";
        var expectPart = q.expectedPoint ? " — 预期作答要点：" + q.expectedPoint : "";
        lines.push((idx + 1) + ". **" + (q.question || "") + "**" + targetPart + expectPart);
      });
    }

    lines.push("");
    lines.push("---");
    lines.push("");
    lines.push("## 四、教师评语参考");
    lines.push(assess.suggestedComment || "暂无评语参考。");

    return lines.join("\n");
  }

  function buildUnifiedStudentRows(assignment) {
    if (!assignment) return { all: [], subs: [], drafts: [], notStarted: [] };
    var subs = (assignment.submissions || []).map(function (s) {
      return {
        studentId: s.studentId,
        name: s.name,
        studentNo: s.studentNo,
        className: s.className,
        statusKey: "submitted",
        statusLabel: "已提交",
        badgeCls: "active",
        sub: s,
        unsub: null
      };
    });
    var drafts = [];
    var notStarted = [];
    (assignment.unsubmittedStudents || []).forEach(function (u) {
      var isDraft = u.statusText && u.statusText.indexOf("进行中") !== -1;
      var entry = {
        studentId: u.studentId,
        name: u.name,
        studentNo: u.studentNo,
        className: u.className,
        statusKey: isDraft ? "draft" : "not_started",
        statusLabel: isDraft ? "进行中草稿" : "未开始",
        badgeCls: isDraft ? "skipped" : "",
        sub: null,
        unsub: u
      };
      if (isDraft) drafts.push(entry);
      else notStarted.push(entry);
    });
    return {
      all: subs.concat(drafts).concat(notStarted),
      subs: subs,
      drafts: drafts,
      notStarted: notStarted
    };
  }

  function getFilteredUnifiedRows(assignment) {
    var grouped = buildUnifiedStudentRows(assignment);
    var assignCourse = assignment ? getCourse(assignment.courseId) : null;
    var q = state.detailSearchQuery.trim().toLowerCase();
    var qf = state.detailQuickFilter;
    var bucket = state.evalBucket || "all";
    return grouped.all.filter(function (row) {
      if (assignCourse && state.courseClassFilter !== "all") {
        if (!studentMatchesClass(row.className, assignCourse, state.courseClassFilter)) return false;
      }
      if (assignment && assignment.taGraded && bucket !== "all") {
        if (bucket === "unsubmitted") {
          if (row.sub) return false;
        } else if (bucket === "locked") {
          if (!row.sub || row.sub.gradedStatus !== "graded") return false;
        } else if (bucket === "normal_pending") {
          if (!row.sub || row.sub.gradedStatus === "graded") return false;
          var aNorm = getOrDeriveAssessment(row.sub, assignment, assignCourse);
          if (aNorm && aNorm.needsTeacherReview) return false;
        } else if (bucket === "needs_review") {
          if (!row.sub || row.sub.gradedStatus === "graded") return false;
          var aRev = getOrDeriveAssessment(row.sub, assignment, assignCourse);
          if (!aRev || !aRev.needsTeacherReview) return false;
        }
      }
      if (qf === "submitted" || qf === "draft" || qf === "not_started") {
        if (row.statusKey !== qf) return false;
      } else if (qf !== "all") {
        if (!row.sub || row.sub.behaviorType !== qf) return false;
      }
      if (state.topicFilter !== "all") {
        if (!row.sub || (row.sub.primaryTopic || "").indexOf(state.topicFilter) === -1) return false;
      }
      if (q) {
        var topic = row.sub
          ? row.sub.primaryTopic || ""
          : row.unsub
          ? row.unsub.lastActiveNote || ""
          : "";
        var assess = row.sub ? getOrDeriveAssessment(row.sub, assignment, assignCourse) : null;
        var extra = assess
          ? (assess.mastery ? assess.mastery.level : "") +
            " " +
            (assess.weakPoints || [])
              .map(function (w) {
                return w.point || "";
              })
              .join(" ")
          : "";
        var hay = (row.name + " " + row.studentNo + " " + row.className + " " + topic + " " + extra).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function renderProtoBar() {
    return (
      '<div class="proto-bar" role="region" aria-label="原型演示控制栏">' +
      '  <div class="proto-brand">' +
      '    <span class="proto-pill-tag">原型演示</span>' +
      '    <div class="proto-switcher" role="tablist" aria-label="端视角切换">' +
      '      <button type="button" class="proto-switch-btn' +
      (state.role === "teacher" ? " active" : "") +
      '" data-action="switch-role" data-role="teacher">教师 Web 端</button>' +
      '      <button type="button" class="proto-switch-btn' +
      (state.role === "dsh" ? " active" : "") +
      '" data-action="switch-role" data-role="dsh">学生端 · 定制版 DSH</button>' +
      "    </div>" +
      "  </div>" +
      '  <div class="proto-actions">' +
      '    <button type="button" class="proto-immersive-btn" data-action="toggle-immersive">沉浸式预览</button>' +
      "  </div>" +
      "</div>"
    );
  }

  function renderImmersiveFab() {
    var isTeacher = state.role === "teacher";
    var nextRole = isTeacher ? "dsh" : "teacher";
    var switchLabel = isTeacher ? "切至学生端 DSH" : "切至教师 Web 端";
    return (
      '<div class="immersive-exit-fab" role="region" aria-label="沉浸式预览快捷控制">' +
      '  <span class="immersive-fab-label">' +
      (isTeacher ? "教师 Web 端" : "学生端 DSH") +
      "</span>" +
      '  <button type="button" class="immersive-fab-btn" data-action="switch-role" data-role="' +
      nextRole +
      '">' +
      switchLabel +
      "</button>" +
      '  <button type="button" class="immersive-fab-btn" data-action="toggle-immersive">退出沉浸 (Esc)</button>' +
      "</div>"
    );
  }

  /* ==================== Teacher Login & Registration View ==================== */
  function renderTeacherLogin() {
    var isReg = state.authMode === "register";
    var isRegStudent = state.registerRole === "student";

    var formHtml = !isReg
      ? '<label for="teacherUsername">用户名 / 校园邮箱</label>' +
        '<input id="teacherUsername" type="text" autocomplete="username" placeholder="请输入用户名或校园邮箱，例如 mingzhe_zhou@hust.edu.cn" value="' +
        escapeHtml(state.platformMeta.currentTeacher.email) +
        '">' +
        '<label for="teacherPassword" class="field-gap">登录密码</label>' +
        '<input id="teacherPassword" type="password" autocomplete="current-password" value="••••••••••••">' +
        '<div class="auth-actions single" style="margin-top:14px">' +
        '  <button type="button" class="primary full" data-action="teacher-login">登录进入平台</button>' +
        "</div>"
      : '<label for="regUsername">用户名 / 校园邮箱</label>' +
        '<input id="regUsername" type="text" placeholder="请输入用户名或校园邮箱，例如 lin_prof@hust.edu.cn">' +
        '<label for="regPassword" class="field-gap">设置密码</label>' +
        '<input id="regPassword" type="password" placeholder="请输入登录密码">' +
        '<label for="regPasswordConfirm" class="field-gap">确认密码</label>' +
        '<input id="regPasswordConfirm" type="password" placeholder="请再次输入密码">' +
        '<label class="field-gap">选择身份</label>' +
        '<div class="role-pick-grid">' +
        '  <button type="button" class="role-pick-card' +
        (!isRegStudent ? " active" : "") +
        '" data-action="set-register-role" data-reg-role="teacher">' +
        "    <strong>教师</strong>" +
        '    <span class="muted" style="font-size:11.5px">默认免审直接开课</span>' +
        "  </button>" +
        '  <button type="button" class="role-pick-card' +
        (isRegStudent ? " active" : "") +
        '" data-action="set-register-role" data-reg-role="student">' +
        "    <strong>学生</strong>" +
        '    <span class="muted" style="font-size:11.5px">可绑学号姓名</span>' +
        "  </button>" +
        "</div>" +
        (isRegStudent
          ? '<div class="form-grid" style="margin-bottom:4px">' +
            '  <label>学号（选填）<input id="regStudentNo" type="text" placeholder="如 2025001099"></label>' +
            '  <label>姓名（选填）<input id="regStudentName" type="text" placeholder="如 张伟"></label>' +
            "</div>"
          : "") +
        '<div class="auth-actions single" style="margin-top:14px">' +
        '  <button type="button" class="primary full" data-action="teacher-register">完成注册并进入</button>' +
        "</div>";

    return (
      '<main class="shell">' +
      '  <section class="login-wrap">' +
      '    <div class="brand-mark">TC</div>' +
      '    <p class="eyebrow" style="margin-top:18px">TEACHER CONSOLE</p>' +
      "    <h1>课内教学管理入口</h1>" +
      '    <div class="brand-powered-hero" style="margin:6px auto 12px">华中科技大学校园定制版 · Powered by 浣溪 Labs</div>' +
      '    <p class="muted intro">' +
      (isReg ? "注册校园课内平台账号，教师注册后免审直接开课。" : "凭用户名或校园邮箱登录课内教学管理端。") +
      "</p>" +
      '    <div class="login-card">' +
      '      <div class="auth-mode-tabs" role="tablist" aria-label="登录或注册切换">' +
      '        <button type="button" class="auth-mode-tab' +
      (!isReg ? " active" : "") +
      '" data-action="set-auth-mode" data-mode="login">账号登录</button>' +
      '        <button type="button" class="auth-mode-tab' +
      (isReg ? " active" : "") +
      '" data-action="set-auth-mode" data-mode="register">新用户注册</button>' +
      "      </div>" +
      formHtml +
      "    </div>" +
      "  </section>" +
      "</main>"
    );
  }

  /* ==================== Topbar (Teacher Web Only, NO org-switcher) ==================== */
  function cleanCourseTitle(name) {
    return String(name || "").replace(/^《|》$/g, "").trim();
  }

  function renderTopbar() {
    return (
      '<header class="topbar">' +
      '  <div class="wordmark" style="cursor:pointer" data-action="back-to-courses" title="返回课程管理">' +
      '    <span class="brand-mark small">TC</span>' +
      "    <span>华中科技大学 · 课内教学平台</span>" +
      '    <span class="brand-powered-pill"><i class="brand-powered-dot"></i>Powered by 浣溪 Labs</span>' +
      "  </div>" +
      '  <div class="user-menu">' +
      '    <span class="topbar-user-name">' +
      escapeHtml(state.platformMeta.currentTeacher.name) +
      "</span>" +
      '    <button type="button" class="ghost compact-btn" data-action="teacher-logout">退出</button>' +
      "  </div>" +
      "</header>"
    );
  }

  /* ==================== Teacher Level 1: 课程管理 · 我的课程列表 ==================== */
  function getCourseTags(c) {
    if (!c) return [];
    if (Array.isArray(c.tags)) {
      return c.tags
        .map(function (t) {
          return String(t || "").trim();
        })
        .filter(Boolean);
    }
    return [c.term, c.gradeLevel]
      .map(function (t) {
        return String(t || "").trim();
      })
      .filter(Boolean);
  }

  function parseCourseTagsInput(raw) {
    var parts = String(raw || "").split(/[,，、;；/]+/);
    var out = [];
    parts.forEach(function (part) {
      var clean = part.trim().slice(0, 24);
      if (clean && out.indexOf(clean) === -1 && out.length < 6) {
        out.push(clean);
      }
    });
    return out;
  }

  function renderTeacherCourses() {
    var allCourses = state.courses || [];
    var activeCnt = allCourses.filter(function (c) {
      return c.status !== "archived";
    }).length;
    var archivedCnt = allCourses.length - activeCnt;
    var totalJoined = allCourses.reduce(function (acc, c) {
      return acc + (c.joinedCount || 0);
    }, 0);
    var totalGradingAssigns = state.assignments.filter(function (a) {
      return getAssignmentLifecycleInfo(a).stage === "grading";
    }).length;
    var totalCollectingAssigns = state.assignments.filter(function (a) {
      return getAssignmentLifecycleInfo(a).stage === "collecting";
    }).length;
    var totalCompletedAssigns = state.assignments.filter(function (a) {
      return getAssignmentLifecycleInfo(a).stage === "completed";
    }).length;
    var totalSubmissions = state.assignments.reduce(function (acc, a) {
      return acc + (a.submittedCount || 0);
    }, 0);

    var allTags = [];
    allCourses.forEach(function (c) {
      getCourseTags(c).forEach(function (tag) {
        if (allTags.indexOf(tag) === -1) allTags.push(tag);
      });
    });
    if (state.courseTagFilter !== "all" && allTags.indexOf(state.courseTagFilter) === -1) {
      state.courseTagFilter = "all";
    }

    var q = state.courseSearchQuery.trim().toLowerCase();
    var filtered = allCourses.filter(function (c) {
      var cStatus = c.status === "archived" ? "archived" : "active";
      var cTags = getCourseTags(c);
      if (state.courseStatusFilter !== "all" && cStatus !== state.courseStatusFilter) return false;
      if (state.courseTagFilter !== "all" && cTags.indexOf(state.courseTagFilter) === -1) return false;
      if (q) {
        var clsHay = getCourseClasses(c)
          .map(function (cls) {
            return (cls.name || "") + " " + (cls.code || "");
          })
          .join(" ");
        var hay = (
          c.name +
          " " +
          c.courseCode +
          " " +
          clsHay +
          " " +
          (c.termLabel || "") +
          " " +
          (c.classLabel || "") +
          " " +
          cTags.join(" ")
        ).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    var rowsHtml =
      filtered.length === 0
        ? '<tr><td colspan="7" class="muted">当前筛选条件下暂无课程，可切换标签筛选或点击右上角「＋ 新建课程」。</td></tr>'
        : filtered
            .map(function (c) {
              var cAssigns = getCourseAssignments(c.id);
              var cDraftCnt = 0;
              var cCollectingCnt = 0;
              var cGradingCnt = 0;
              var cCompletedCnt = 0;
              cAssigns.forEach(function (a) {
                var stg = getAssignmentLifecycleInfo(a).stage;
                if (stg === "draft") cDraftCnt += 1;
                else if (stg === "collecting") cCollectingCnt += 1;
                else if (stg === "grading") cGradingCnt += 1;
                else if (stg === "completed") cCompletedCnt += 1;
              });
              var cClasses = getCourseClasses(c);
              var cTags = getCourseTags(c);
              var tagsHtml =
                cTags.length > 0
                  ? cTags
                      .map(function (tg) {
                        return '<span class="badge">' + escapeHtml(tg) + "</span>";
                      })
                      .join("")
                  : '<span class="muted" style="font-size:12px">未设标签</span>';
              var ast = getCourseAssistant(c);
              var matCnt = (ast.materials && ast.materials.length) || 0;
              return (
                "<tr>" +
                "  <td>" +
                '    <button type="button" class="table-title-btn" data-action="enter-course" data-course-id="' +
                escapeHtml(c.id) +
                '">' +
                escapeHtml(cleanCourseTitle(c.name)) +
                "</button>" +
                '    <div class="muted" style="font-size:11.5px;margin-top:2px">' +
                escapeHtml(c.classLabel || c.termLabel || "教学班") +
                "</div>" +
                "  </td>" +
                '  <td><div class="course-tags-cell">' +
                tagsHtml +
                "</div></td>" +
                "  <td>" +
                (matCnt > 0
                  ? '<span class="badge active">' + matCnt + " 份资料</span>"
                  : '<span class="muted" style="font-size:12px">待上传资料</span>') +
                "  </td>" +
                "  <td>" +
                '    <span class="badge">' +
                cClasses.length +
                " 个教学班</span>" +
                '    <div class="muted" style="font-size:11px;margin-top:3px;max-width:160px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="' +
                escapeHtml(
                  cClasses
                    .map(function (cls) {
                      return cls.name + " (" + cls.code + ")";
                    })
                    .join(" / ")
                ) +
                '">' +
                escapeHtml(
                  cClasses
                    .map(function (cls) {
                      return cls.name;
                    })
                    .join(" / ")
                ) +
                "</div>" +
                "</td>" +
                '  <td class="num-col mono">' +
                formatNumber(c.joinedCount || 0) +
                " 人</td>" +
                '  <td class="num-col mono">' +
                (cGradingCnt > 0
                  ? '<span class="badge warning">待批改 ' +
                    cGradingCnt +
                    '</span><div class="muted" style="font-size:11px;margin-top:3px">收集中 ' +
                    cCollectingCnt +
                    " · 已批完 " +
                    cCompletedCnt +
                    "</div>"
                  : "收集中 " +
                    cCollectingCnt +
                    " · 已批完 " +
                    cCompletedCnt +
                    (cDraftCnt > 0 ? '<div class="muted" style="font-size:11px">待发布 ' + cDraftCnt + "</div>" : "")) +
                "</td>" +
                '  <td class="act-col">' +
                '    <div class="table-actions-right">' +
                '      <button type="button" class="outline compact-btn" data-action="open-course-modal" data-mode="edit" data-course-id="' +
                escapeHtml(c.id) +
                '">编辑</button>' +
                '      <button type="button" class="primary compact-primary" data-action="enter-course" data-course-id="' +
                escapeHtml(c.id) +
                '">进入 →</button>' +
                "    </div>" +
                "  </td>" +
                "</tr>"
              );
            })
            .join("");

    var tagPills = ["all"].concat(allTags)
      .map(function (tKey) {
        var label = tKey === "all" ? "全部标签" : tKey;
        return (
          '<button type="button" class="ph-cat' +
          (state.courseTagFilter === tKey ? " active" : "") +
          '" data-action="course-tag-filter" data-tag="' +
          escapeHtml(tKey) +
          '">' +
          escapeHtml(label) +
          "</button>"
        );
      })
      .join("");

    return (
      "<div>" +
      '  <div class="page-head">' +
      "    <div>" +
      "      <h2>课程管理</h2>" +
      '      <p class="muted">学生在定制版 DSH 输入 6 位班级码即可加入对应教学班并同步作业</p>' +
      "    </div>" +
      '    <div class="inline-actions">' +
      '      <button type="button" class="primary compact-primary" data-action="open-course-modal" data-mode="create">＋ 新建课程</button>' +
      "    </div>" +
      "  </div>" +
      '  <div class="stats admin-overview-stats">' +
      '    <div class="stat-card">' +
      "      <span>开设课程</span>" +
      '      <strong class="metric-value">' +
      allCourses.length +
      "</strong>" +
      "      <small>开课中 " +
      activeCnt +
      " · 已结课 " +
      archivedCnt +
      "</small>" +
      "    </div>" +
      '    <div class="stat-card accent">' +
      "      <span>累计加入学生</span>" +
      '      <strong class="metric-value">' +
      formatNumber(totalJoined) +
      "</strong>" +
      "      <small>凭 6 位班级码自助加入对应教学班</small>" +
      "    </div>" +
      '    <div class="stat-card">' +
      "      <span>待批改作业</span>" +
      '      <strong class="metric-value">' +
      totalGradingAssigns +
      "</strong>" +
      "      <small>收集中 " +
      totalCollectingAssigns +
      " 项 · 已批完 " +
      totalCompletedAssigns +
      " 项</small>" +
      "    </div>" +
      '    <div class="stat-card">' +
      "      <span>累计收到提交</span>" +
      '      <strong class="metric-value">' +
      formatNumber(totalSubmissions) +
      "</strong>" +
      "      <small>含对话轨迹与源码</small>" +
      "    </div>" +
      "  </div>" +
      '  <section class="panel" id="courses-table-panel">' +
      '    <div class="member-toolbar">' +
      '      <div class="inline-actions" style="flex-wrap:wrap">' +
      '        <div class="ph-sorts" role="tablist" aria-label="课程状态筛选">' +
      '          <button type="button" class="ph-sort' +
      (state.courseStatusFilter === "all" ? " active" : "") +
      '" data-action="course-status-filter" data-status="all">全部 (' +
      allCourses.length +
      ")</button>" +
      '          <button type="button" class="ph-sort' +
      (state.courseStatusFilter === "active" ? " active" : "") +
      '" data-action="course-status-filter" data-status="active">开课中 (' +
      activeCnt +
      ")</button>" +
      '          <button type="button" class="ph-sort' +
      (state.courseStatusFilter === "archived" ? " active" : "") +
      '" data-action="course-status-filter" data-status="archived">已结课 (' +
      archivedCnt +
      ")</button>" +
      "        </div>" +
      '        <div class="ph-cats" role="tablist" aria-label="开课标签筛选">' +
      tagPills +
      "        </div>" +
      "      </div>" +
      '      <div class="toolbar-search-box">' +
      '        <input id="course-search-input" placeholder="搜索课程 / 标签 / 班级码 / 教学班" value="' +
      escapeHtml(state.courseSearchQuery) +
      '">' +
      '        <button type="button" class="outline" data-action="course-search-btn">搜索</button>' +
      "      </div>" +
      "    </div>" +
      '    <div class="table-scroll">' +
      '      <table class="data-table">' +
      "        <thead>" +
      "          <tr>" +
      "            <th>课程名称</th>" +
      "            <th>开课标签</th>" +
      "            <th>课程资料</th>" +
      "            <th>教学班</th>" +
      '            <th class="num-col">已加入</th>' +
      '            <th class="num-col">作业进度</th>' +
      '            <th class="act-col">操作</th>' +
      "          </tr>" +
      "        </thead>" +
      "        <tbody>" +
      rowsHtml +
      "        </tbody>" +
      "      </table>" +
      "    </div>" +
      "  </section>" +
      "</div>"
    );
  }

  /* ==================== V6 Prompt Engine & Right 340px Free-Chat Teaching Assistant ==================== */
  function scrollAssistantChatToBottom() {
    var run = function () {
      var el = document.getElementById("assistant-chat-stream");
      if (el) el.scrollTop = el.scrollHeight;
    };
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(run);
    } else {
      run();
    }
  }

  function dispatchPromptToCourseAssistant(opts) {
    var course = (opts && opts.course) || getCourse(state.selectedCourseId);
    if (!course) return;
    var ast = getCourseAssistant(course);
    if (!Array.isArray(ast.teacherChat)) ast.teacherChat = [];
    ast.teacherChat.push({
      role: "teacher",
      time: "刚刚",
      nodeLabel: (opts && opts.nodeLabel) || "",
      text: String((opts && opts.promptText) || "").trim()
    });
    var effectRes = typeof (opts && opts.runEffect) === "function" ? opts.runEffect() : null;
    ast.teacherChat.push({
      role: "assistant",
      time: "刚刚",
      text: (effectRes && effectRes.replyText) || "收到，已按您的指令同步更新左侧工作区。",
      actions: (effectRes && effectRes.actions) || []
    });
    renderApp();
    scrollAssistantChatToBottom();
    var toastMsg = (opts && opts.toastText) || (effectRes && effectRes.toastText) || "";
    if (toastMsg) showToast(toastMsg);
  }

  function buildGradebookRiskSummaryData(course) {
    var data = buildCourseGradebookData(course);
    var scoped = data.rows.filter(function (r) {
      return studentMatchesClass(r.className, course, state.courseClassFilter);
    });
    var missingRows = scoped.filter(function (r) {
      return r.missingClosedCount > 0;
    });
    var pendingRows = scoped.filter(function (r) {
      return r.pendingGradeCount > 0;
    });
    var settledAvgs = scoped
      .filter(function (r) {
        return r.avgScore !== null;
      })
      .map(function (r) {
        return r.avgScore;
      });
    var classAvg =
      settledAvgs.length > 0
        ? Math.round(
            settledAvgs.reduce(function (acc, v) {
              return acc + v;
            }, 0) / settledAvgs.length
          )
        : null;
    var clsName = "全部教学班";
    if (state.courseClassFilter && state.courseClassFilter !== "all") {
      var clsObj = getCourseClasses(course).find(function (c) {
        return c.id === state.courseClassFilter;
      });
      if (clsObj) clsName = clsObj.name;
    }
    return {
      className: clsName,
      scopedCount: scoped.length,
      closedCount: data.closedAssigns.length,
      collectingCount: data.collectingAssigns.length,
      unfinishedClosedAssigns: data.unfinishedClosedAssigns,
      missingRows: missingRows,
      pendingRows: pendingRows,
      classAvg: classAvg
    };
  }

  function renderCourseAssistantPanel(course, assignment) {
    if (!course) return "";
    var ast = getCourseAssistant(course);
    var mats = ast.materials || [];
    var faqs = course.qaFaq || [];
    var isGuided = ast.mode !== "open_engineering";
    var cleanTitle = cleanCourseTitle(course.name);
    var shortTitle = cleanTitle.length > 9 ? cleanTitle.slice(0, 9) + "…" : cleanTitle;
    var targetAssign =
      assignment && assignment.courseId === course.id ? assignment : getSelectedAssignment();
    if (targetAssign && targetAssign.courseId !== course.id) {
      targetAssign = getCourseAssignments(course.id)[0] || null;
    }

    var focusLabel = "作业管理";
    if (state.teacherView === "publish") {
      focusLabel = state.editingAssignmentId ? "编辑实验草稿" : "布置作业";
    } else if (state.teacherView === "assignment" && targetAssign) {
      var aShort = targetAssign.title.split("：")[0] || targetAssign.title.slice(0, 12);
      focusLabel = "《" + aShort + "》批改";
    } else if (state.courseSubTab === "analytics") {
      focusLabel = "班级学情";
    } else if (state.courseSubTab === "gradebook") {
      focusLabel = "成绩汇总";
    } else if (state.courseSubTab === "knowledge" || state.courseSubTab === "qa" || state.courseSubTab === "materials") {
      focusLabel = "知识库与 FAQ";
    }

    var chatMsgsHtml = (ast.teacherChat || [])
      .map(function (msg) {
        var isTeacher = msg.role === "teacher";
        var actionsHtml = "";
        if (!isTeacher) {
          var actionBtns = [];
          if (Array.isArray(msg.actions) && msg.actions.length > 0) {
            msg.actions.forEach(function (act) {
              var attrStr = "";
              if (act.attrs) {
                Object.keys(act.attrs).forEach(function (k) {
                  attrStr += " " + k + '="' + escapeHtml(act.attrs[k]) + '"';
                });
              }
              actionBtns.push(
                '<button type="button" class="assistant-inline-cta' +
                  (act.secondary ? " secondary" : "") +
                  '" data-action="' +
                  escapeHtml(act.action) +
                  '"' +
                  attrStr +
                  ">" +
                  escapeHtml(act.label) +
                  "</button>"
              );
            });
          } else {
            if (msg.draftCta) {
              actionBtns.push(
                '<button type="button" class="assistant-inline-cta" data-action="assistant-draft-assignment">按此课件起草实验作业 →</button>'
              );
            }
            if (msg.jumpGradingCta) {
              actionBtns.push(
                '<button type="button" class="assistant-inline-cta" data-action="assistant-jump-grading">去批改《实验 5》→</button>'
              );
            }
          }
          if (actionBtns.length > 0) {
            actionsHtml = '<div class="assistant-msg-actions">' + actionBtns.join("") + "</div>";
          }
        }
        return (
          '<div class="assistant-msg ' +
          (isTeacher ? "teacher" : "bot") +
          '">' +
          (isTeacher && msg.nodeLabel
            ? '  <div class="node-trigger-tag">⚡ 节点联动 · ' + escapeHtml(msg.nodeLabel) + "</div>"
            : "") +
          '  <div class="mono" style="font-size:10.5px;opacity:0.75;margin-bottom:4px">' +
          (isTeacher ? "主讲教师" : "教学助教") +
          " · " +
          escapeHtml(msg.time || "刚刚") +
          "</div>" +
          (isTeacher
            ? '<div style="white-space:pre-wrap">' + escapeHtml(msg.text) + "</div>"
            : renderRichMarkdown(msg.text)) +
          actionsHtml +
          "</div>"
        );
      })
      .join("");

    var quickChips = [];
    if (state.teacherView === "publish") {
      quickChips = [
        { label: "降低难度，去掉递归要求", prompt: "降低难度，去掉递归要求" },
        { label: "补充禁用 STL 容器说明", prompt: "补充禁用 STL 容器说明，要求手写节点" },
        { label: "加一道边界思考题", prompt: "在作业要求里加一道空边界复杂度思考题" }
      ];
    } else if (state.teacherView === "assignment") {
      quickChips = [
        { label: "未释放内存最高 62 分", prompt: "未释放动态内存最高不超过 62 分" },
        { label: "纯看代码·不参考对话", prompt: "纯看代码质量，不参考 DSH 对话轮数" },
        { label: "出 5 分钟课堂讲评提纲", prompt: "结合共性卡点生成 5 分钟课堂讲评提纲" }
      ];
    } else if (state.courseSubTab === "analytics") {
      quickChips = [
        { label: "诊断班级薄弱知识点", prompt: "请基于班级学情诊断当前重点薄弱知识点与常见规范问题" },
        { label: "按薄弱点一键组题", prompt: "结合本课薄弱知识点起草一份巩固强化实验" }
      ];
    } else if (state.courseSubTab === "knowledge" || state.courseSubTab === "qa" || state.courseSubTab === "materials") {
      quickChips = [
        { label: "从高频提问提炼新 FAQ", prompt: "从近期高频提问聚类中提炼待覆盖的新 FAQ 口径" },
        { label: "生成 5 分钟课堂讲评提纲", prompt: "生成 5 分钟课堂讲评提纲" },
        { label: "新增禁用 STL 容器 FAQ", prompt: "新增一条 FAQ 口径：核心数据结构禁止使用 STL 容器，须手写指针实现" }
      ];
    } else if (state.courseSubTab === "gradebook") {
      quickChips = [
        { label: "汇总缺交与待定分学生", prompt: "汇总当前筛选班级的已截止缺交（计 0 分）与待定分学生" },
        { label: "查看等权均分与缺交分布", prompt: "分析当前筛选班级的已截止等权均分与待定分作业进展" }
      ];
    } else {
      quickChips = [
        { label: "按当前课件起草作业", prompt: "结合本课当前课件为我起草下一次实验作业" },
        { label: "拆解大纲实验草稿计划", prompt: "上传大纲并拆解本学期实验草稿计划" },
        { label: "切换禁直出代码导学", prompt: "强化学生端伴学为禁直出代码导学模式" }
      ];
    }

    var quickBtnsHtml = quickChips
      .map(function (c) {
        return (
          '<button type="button" class="outline compact-btn" data-action="assistant-send-preset" data-prompt="' +
          escapeHtml(c.prompt) +
          '">' +
          escapeHtml(c.label) +
          "</button>"
        );
      })
      .join("");

    return (
      '<aside class="assistant-side-drawer" aria-label="本课教学助教对话面板">' +
      '  <div class="assistant-drawer-head">' +
      '    <div class="assistant-head-main">' +
      "      <strong>🤖 本课教学助教</strong>" +
      '      <span class="badge info" title="' +
      escapeHtml(cleanTitle) +
      '">' +
      escapeHtml(shortTitle) +
      "</span>" +
      "    </div>" +
      '    <button type="button" class="ghost compact-btn" data-action="assistant-reset-chat">清空对话</button>' +
      "  </div>" +
      '  <div class="assistant-context-box">' +
      '    <div class="flex-between" style="font-size:11.5px;gap:6px">' +
      '      <span>当前聚焦：<strong>' +
      escapeHtml(focusLabel) +
      "</strong></span>" +
      '      <span class="muted">' +
      mats.length +
      " 课件 · " +
      faqs.length +
      " FAQ</span>" +
      "    </div>" +
      '    <div class="assistant-mode-row" style="margin-top:6px">' +
      '      <button type="button" class="assistant-mode-pill' +
      (isGuided ? " active" : "") +
      '" data-action="assistant-toggle-tutor-mode" title="点击切换学生端伴学边界">' +
      (isGuided ? "基础课引导（禁直出代码）" : "开放多模型工程协作") +
      "</button>" +
      '      <input type="file" id="assistant-ppt-input" accept=".ppt,.pptx,.pdf,.md,.cpp,.py,.zip" style="display:none">' +
      '      <button type="button" class="outline compact-btn" data-action="assistant-upload-material">+ 传课件</button>' +
      "    </div>" +
      "  </div>" +
      '  <div class="assistant-drawer-stream" id="assistant-chat-stream">' +
      chatMsgsHtml +
      "  </div>" +
      '  <div class="assistant-drawer-quick">' +
      quickBtnsHtml +
      "  </div>" +
      '  <div class="assistant-drawer-composer">' +
      '    <textarea id="assistant-chat-input" rows="2" style="flex:1;min-width:0" placeholder="自由提问或继续微调（Enter 发送，Shift+Enter 换行）...">' +
      escapeHtml(state.assistantChatInput || "") +
      "</textarea>" +
      '    <button type="button" class="primary compact-primary" data-action="assistant-send-msg">发送</button>' +
      "  </div>" +
      "</aside>"
    );
  }

  function getCourseRosterRecords(course, filterClsId) {
    if (!course) return [];
    var byKey = {};
    var order = [];
    var joinedSet = {};
    (course.joinedStudentsSample || []).forEach(function (stu) {
      var k = stu.studentNo || stu.name;
      if (!k) return;
      joinedSet[k] = true;
      byKey[k] = {
        studentNo: stu.studentNo || "",
        name: stu.name || "未知学生",
        className: stu.className || "默认教学班",
        joinedAt: stu.joinedAt || "已进班",
        submittedTasksCount: stu.submittedTasksCount || 0,
        hasJoinedCode: true,
        source: "班级码已进班"
      };
      order.push(byKey[k]);
    });
    (course.rosterWhitelist || []).forEach(function (wl) {
      var k = wl.studentNo || wl.name;
      if (!k) return;
      if (byKey[k]) {
        byKey[k].source = wl.source || "教务名单导入";
      } else {
        byKey[k] = {
          studentNo: wl.studentNo || "",
          name: wl.name || "未知学生",
          className: wl.className || "默认教学班",
          joinedAt: "",
          submittedTasksCount: 0,
          hasJoinedCode: !!joinedSet[k],
          source: wl.source || "教务名单导入"
        };
        order.push(byKey[k]);
      }
    });
    if (filterClsId && filterClsId !== "all") {
      return order.filter(function (stu) {
        return studentMatchesClass(stu.className, course, filterClsId);
      });
    }
    return order;
  }

  function deriveKnowledgePointFromMaterial(course, matName, idx) {
    var cleanMat = String(matName || "课程课件")
      .replace(/\.(pptx?|pdf|docx?|md|cpp|py|zip)$/i, "")
      .trim();
    var chapParts = cleanMat.split(/[-·]/);
    var chapter = chapParts.length > 1 ? chapParts[0].trim() : "课程资料解析 · 第 " + (idx + 1) + " 讲";
    var title = chapParts.length > 1 ? chapParts.slice(1).join(" · ").trim() : cleanMat + " 核心规范与实现要点";
    var roster = getCourseRosterRecords(course, "all").filter(function (r) {
      return r.hasJoinedCode;
    });
    var weakNos = roster.length > 0 ? [roster[roster.length - 1].studentNo].filter(Boolean) : [];
    return {
      id: "kp_auto_" + Date.now() + "_" + idx,
      chapter: chapter,
      title: title,
      sourceMaterial: matName,
      wikiSummary:
        "由《" +
        matName +
        "》自动解析并写入静态知识 Wiki：明确该章节核心接口设计、边界校验条件及工程自测规范，并作为本课问答 Agent RAG 边界。",
      viewCount: 36 + idx * 14,
      wikiViews: 22 + idx * 8,
      agentAsks: 14 + idx * 6,
      masteryPct: 76,
      dimensionNote: "代码规范 80% · 边界处理 74% · 自测覆盖 74%",
      isWeak: false,
      weakStudentNos: weakNos,
      sampleQuestions: [
        "### 题目 1：" + title + " 基础实现与边界校验\n依据《" + matName + "》完成核心接口设计，补齐空输入与边界保护并附自测输出。",
        "### 题目 2：" + title + " 异常分支与规范自查\n针对常见易错场景编写回归测试用例，确保零编译器警告与异常状态安全回滚。"
      ]
    };
  }

  function getCourseKnowledgePoints(course) {
    if (!course) return [];
    if (Array.isArray(course.knowledgePoints) && course.knowledgePoints.length > 0) {
      return course.knowledgePoints;
    }
    var ast = getCourseAssistant(course);
    var mats = ast.materials || [];
    if (mats.length === 0) return [];
    course.knowledgePoints = mats.map(function (m, idx) {
      return deriveKnowledgePointFromMaterial(course, m.name, idx);
    });
    return course.knowledgePoints;
  }

  function buildStudentAnalyticsRows(course, filterClsId) {
    var kps = getCourseKnowledgePoints(course);
    var roster = getCourseRosterRecords(course, filterClsId);
    var assigns = getCourseAssignments(course.id).filter(function (a) {
      return a.status !== "draft";
    });
    var lockedScoresByNo = {};
    assigns.forEach(function (a) {
      (a.submissions || []).forEach(function (s) {
        if (s.gradedStatus === "graded" && s.teacherGrade !== null && s.teacherGrade !== undefined && s.studentNo) {
          if (!lockedScoresByNo[s.studentNo]) lockedScoresByNo[s.studentNo] = [];
          lockedScoresByNo[s.studentNo].push(Number(s.teacherGrade));
        }
      });
    });

    return roster.map(function (stu, idx) {
      var lockedArr = lockedScoresByNo[stu.studentNo] || [];
      var basePerf =
        lockedArr.length > 0
          ? Math.round(
              lockedArr.reduce(function (acc, v) {
                return acc + v;
              }, 0) / lockedArr.length
            )
          : stu.hasJoinedCode
          ? Math.max(66, 86 - (idx % 4) * 5)
          : null;

      var kpDetails = kps.map(function (kp, kIdx) {
        var isWeakForStu = (kp.weakStudentNos || []).indexOf(stu.studentNo) !== -1;
        var personalViews = !stu.hasJoinedCode ? 0 : 2 + ((idx + kIdx * 2) % 6) + (isWeakForStu ? 3 : 0);
        var personalAsks = !stu.hasJoinedCode ? 0 : 1 + ((idx + kIdx) % 4) + (isWeakForStu ? 2 : 0);
        var pct = !stu.hasJoinedCode
          ? null
          : isWeakForStu
          ? Math.max(42, Math.min(64, (kp.masteryPct || 60) - (idx % 5)))
          : Math.min(96, Math.max(76, (basePerf || kp.masteryPct || 84) - (kIdx % 3) * 2));
        return {
          kp: kp,
          wikiViews: personalViews,
          agentAsks: personalAsks,
          totalFreq: personalViews + personalAsks,
          masteryPct: pct,
          isWeakForStu: isWeakForStu
        };
      });

      var totalFreq = kpDetails.reduce(function (acc, d) {
        return acc + d.totalFreq;
      }, 0);
      var totalWiki = kpDetails.reduce(function (acc, d) {
        return acc + d.wikiViews;
      }, 0);
      var totalAsks = kpDetails.reduce(function (acc, d) {
        return acc + d.agentAsks;
      }, 0);
      var validPcts = kpDetails
        .filter(function (d) {
          return d.masteryPct !== null;
        })
        .map(function (d) {
          return d.masteryPct;
        });
      var avgMastery =
        validPcts.length > 0
          ? Math.round(
              validPcts.reduce(function (acc, v) {
                return acc + v;
              }, 0) / validPcts.length
            )
          : null;
      var weakItems = kpDetails.filter(function (d) {
        return d.isWeakForStu;
      });
      return {
        studentNo: stu.studentNo,
        name: stu.name,
        className: stu.className,
        hasJoinedCode: stu.hasJoinedCode,
        totalFreq: totalFreq,
        totalWiki: totalWiki,
        totalAsks: totalAsks,
        avgMastery: avgMastery,
        weakCount: weakItems.length,
        goodCount: Math.max(0, kpDetails.length - weakItems.length),
        weakItems: weakItems,
        kpDetails: kpDetails
      };
    });
  }

  function populateDraftFromSelectedKps(course, kpsList, opts) {
    if (!course) return null;
    var baseDraft = makeInitialPublishDraft(course);
    var list = Array.isArray(kpsList) ? kpsList : [];
    var focus = ((opts && opts.focusNote) || "").trim();
    var countLimit = Math.max(1, Math.min(4, (opts && opts.questionCount) || Math.max(2, list.length || 2)));
    var modeLabel = (opts && opts.modeLabel) || "知识点";

    var pickedQuestions = [];
    var atts = [];
    list.forEach(function (kp) {
      if (kp.sourceMaterial && atts.indexOf(kp.sourceMaterial) === -1) {
        atts.push(kp.sourceMaterial);
      }
      var sqs = Array.isArray(kp.sampleQuestions) ? kp.sampleQuestions : [];
      sqs.forEach(function (qText) {
        if (pickedQuestions.length < countLimit) {
          pickedQuestions.push(qText);
        }
      });
    });

    if (pickedQuestions.length === 0) {
      pickedQuestions.push(
        "## 题目 1：" + cleanCourseTitle(course.name) + " 核心实现与边界自测\n- **考察要求**：完成核心数据结构与主要接口实现。\n- **边界与规范注意**：补齐空边界判空、内存安全释放与零编译警告检查。"
      );
    }

    var normalizedMd = pickedQuestions
      .map(function (qBlock, idx) {
        return qBlock.replace(/^#{2,3}\s*题目\s*\d+[：:]/m, "## 题目 " + (idx + 1) + "：");
      })
      .join("\n\n");

    normalizedMd =
      "## 实验说明\n围绕 **" +
      (list.map(function (k) { return k.title; }).slice(0, 2).join("、") || cleanCourseTitle(course.name)) +
      "** 展开实战编码与工程规范验证" +
      (focus ? "（专项侧重：**" + focus + "**）" : "") +
      "。\n\n" +
      normalizedMd +
      "\n\n## 提交与工程自查\n- 在定制版 DSH 中独立完成编写、编译与边界自测\n- 提交前确认无内存泄漏与未处理空指针";

    var firstTitle = list[0] ? list[0].title.replace(/[（(].*?[）)]/g, "").slice(0, 16) : cleanCourseTitle(course.name);
    var prefixTitle = (opts && opts.titlePrefix) || ("专题强化：" + firstTitle);
    var targetScope = (opts && opts.targetScope) || "all";
    var targetStudents = Array.isArray(opts && opts.targetStudents) ? opts.targetStudents.slice() : [];

    state.editingAssignmentId = null;
    state.publishDraft = {
      title: prefixTitle + (list.length > 1 ? "等 " + list.length + " 项" : ""),
      deadline: baseDraft.deadline,
      classDeadlines: deepClone(baseDraft.classDeadlines || {}),
      descriptionMd: normalizedMd,
      mdPreviewMode: false,
      targetScope: targetScope,
      targetStudents: targetStudents,
      knowledgePointIds: list.map(function (k) { return k.id; }),
      attachments: atts.length > 0 ? atts : baseDraft.attachments
    };
    state.lastDraftedByAssistant = true;
    state.teacherView = "publish";
    state.activeTaSkill = "prep";
    state.modal = null;
    if (!opts || !opts.silentMode) {
      renderApp();
      scrollAssistantChatToBottom();
      showToast("已按" + modeLabel + "生成统一格式多题实验草稿");
    }
    return state.publishDraft;
  }

  /* ==================== Teacher Level 2: 单门课程空间 (左竖向班级栏 + 右 4 底线主 Tab) ==================== */
  function renderTeacherCourseSpace() {
    var course = getCourse(state.selectedCourseId);
    var classes = getCourseClasses(course);
    var list = getCourseAssignments(course.id);
    var ast = getCourseAssistant(course);
    var matCount = (ast.materials && ast.materials.length) || 0;
    var joinedCnt = course.joinedCount || 0;
    var faqCount = (course.qaFaq && course.qaFaq.length) || 0;
    var subTab = state.courseSubTab || "assignments";
    if (subTab === "qa" || subTab === "materials") {
      subTab = "knowledge";
      state.courseSubTab = "knowledge";
    }
    if (subTab !== "assignments" && subTab !== "analytics" && subTab !== "gradebook" && subTab !== "knowledge") {
      subTab = "assignments";
      state.courseSubTab = "assignments";
    }
    if (
      state.courseClassFilter !== "all" &&
      !classes.some(function (cls) {
        return cls.id === state.courseClassFilter;
      })
    ) {
      state.courseClassFilter = "all";
    }
    var activeCls =
      state.courseClassFilter === "all"
        ? null
        : classes.find(function (cls) {
            return cls.id === state.courseClassFilter;
          }) || null;

    var classSidebarItemsHtml =
      '<div class="class-nav-item' +
      (state.courseClassFilter === "all" ? " active" : "") +
      '" role="button" tabindex="0" data-action="select-course-class" data-class-id="all">' +
      '  <div class="class-nav-actions">' +
      '    <strong style="font-size:13px">全部班级</strong>' +
      '    <span class="muted mono">' +
      formatNumber(joinedCnt) +
      " 人</span>" +
      "  </div>" +
      '  <div class="muted" style="font-size:11.5px">共 ' +
      classes.length +
      " 个平行教学班</div>" +
      "</div>" +
      classes
        .map(function (cls) {
          var isAct = state.courseClassFilter === cls.id;
          var invTxt = buildClassInviteText(course, cls);
          return (
            '<div class="class-nav-item' +
            (isAct ? " active" : "") +
            '" role="button" tabindex="0" data-action="select-course-class" data-class-id="' +
            escapeHtml(cls.id) +
            '">' +
            '  <div class="class-nav-actions">' +
            '    <strong style="font-size:12.5px;line-height:1.35">' +
            escapeHtml(cls.name) +
            "</strong>" +
            '    <span class="muted mono">' +
            formatNumber(cls.joinedCount || 0) +
            " 人</span>" +
            "  </div>" +
            '  <div class="class-nav-actions">' +
            '    <code style="font-size:11.5px;font-weight:700;color:var(--blue)">' +
            escapeHtml(cls.code) +
            "</code>" +
            '    <div style="display:inline-flex;gap:4px">' +
            '      <button type="button" class="outline compact-btn" style="height:24px;padding:0 7px;font-size:11px" title="复制本班 6 位班级码邀请" data-action="copy-text" data-copy="' +
            escapeHtml(invTxt) +
            '">复制码</button>' +
            '      <button type="button" class="outline compact-btn" style="height:24px;padding:0 7px;font-size:11px" title="查看本班教务名单与双算力配额" data-action="open-joined-students-modal" data-course-id="' +
            escapeHtml(course.id) +
            '" data-class-id="' +
            escapeHtml(cls.id) +
            '">名单</button>' +
            "    </div>" +
            "  </div>" +
            "</div>"
          );
        })
        .join("");

    var classSidebarHtml =
      '<aside class="course-class-sidebar" aria-label="平行教学班导航">' +
      '  <div class="class-sidebar-head">' +
      "    <span>教学班</span>" +
      "    <span>" +
      classes.length +
      " 班</span>" +
      "  </div>" +
      classSidebarItemsHtml +
      '  <button type="button" class="outline compact-btn full" data-action="open-add-class-modal" data-course-id="' +
      escapeHtml(course.id) +
      '">＋ 添加教学班</button>' +
      "</aside>";

    var primaryTabsHtml =
      '<div class="course-primary-tabs" role="tablist" aria-label="课程工作台主导航">' +
      '  <button type="button" class="course-primary-tab' +
      (subTab === "assignments" ? " active" : "") +
      '" data-action="switch-course-subtab" data-subtab="assignments">作业管理 (' +
      list.length +
      ")</button>" +
      '  <button type="button" class="course-primary-tab' +
      (subTab === "analytics" ? " active" : "") +
      '" data-action="switch-course-subtab" data-subtab="analytics">班级学情</button>' +
      '  <button type="button" class="course-primary-tab' +
      (subTab === "gradebook" ? " active" : "") +
      '" data-action="switch-course-subtab" data-subtab="gradebook">成绩汇总</button>' +
      '  <button type="button" class="course-primary-tab' +
      (subTab === "knowledge" ? " active" : "") +
      '" data-action="switch-course-subtab" data-subtab="knowledge">知识库与 FAQ (' +
      (matCount + faqCount) +
      ")</button>" +
      "</div>";

    var subviewBodyHtml = "";
    if (subTab === "analytics") {
      subviewBodyHtml = renderCourseAnalyticsPanel(course);
    } else if (subTab === "gradebook") {
      subviewBodyHtml = renderCourseGradebookPanel(course);
    } else if (subTab === "knowledge") {
      subviewBodyHtml = renderCourseKnowledgeAndFaqPanel(course);
    } else {
      var validFilters = ["all", "draft", "collecting", "grading", "completed"];
      if (validFilters.indexOf(state.publishStatusFilter) === -1) {
        state.publishStatusFilter = "all";
      }
      var draftCnt = 0;
      var collectingCnt = 0;
      var gradingCnt = 0;
      var completedCnt = 0;
      list.forEach(function (a) {
        var stg = getAssignmentLifecycleInfo(a).stage;
        if (stg === "draft") draftCnt += 1;
        else if (stg === "collecting") collectingCnt += 1;
        else if (stg === "grading") gradingCnt += 1;
        else if (stg === "completed") completedCnt += 1;
      });
      var q = state.publishSearchQuery.trim().toLowerCase();
      var filtered = list.filter(function (a) {
        var info = getAssignmentLifecycleInfo(a);
        if (state.publishStatusFilter !== "all" && info.stage !== state.publishStatusFilter) return false;
        if (q) {
          var hay = (a.title + " " + (a.description || "") + " " + (a.weekLabel || "")).toLowerCase();
          if (hay.indexOf(q) === -1) return false;
        }
        return true;
      });

      var rowsHtml =
        filtered.length === 0
          ? '<tr><td colspan="5" class="muted">本课程当前筛选条件下暂无作业，可点击右上角「＋ 布置作业」或传大纲自动拆出实验计划。</td></tr>'
          : filtered
              .map(function (a) {
                var info = getAssignmentLifecycleInfo(a);
                var isDraft = info.stage === "draft";
                var attCount = (a.attachments || []).length;
                var dlText = getAssignmentDeadlineForClass(a, state.courseClassFilter);
                var titleAction = isDraft ? "edit-draft-assignment" : "open-assignment-detail";
                var isTargetedAssign = a.targetScope === "selected" && Array.isArray(a.targetStudents) && a.targetStudents.length > 0;
                var subCnt = a.submittedCount || 0;
                var linkedCnt = isTargetedAssign ? a.targetStudents.length : a.linkedCount || joinedCnt;
                var draftSubCnt = a.draftCount || 0;
                if (!isDraft && activeCls) {
                  var scopedSubs = (a.submissions || []).filter(function (s) {
                    return studentMatchesClass(s.className, course, activeCls.id);
                  });
                  var scopedUnsubs = (a.unsubmittedStudents || []).filter(function (u) {
                    return studentMatchesClass(u.className, course, activeCls.id);
                  });
                  subCnt = scopedSubs.length;
                  draftSubCnt = scopedUnsubs.filter(function (u) {
                    return u.statusText && u.statusText.indexOf("进行中") !== -1;
                  }).length;
                  linkedCnt = isTargetedAssign
                    ? subCnt + scopedUnsubs.length
                    : Math.max(subCnt + scopedUnsubs.length, activeCls.joinedCount || 0);
                }
                var subLineDesc = (attCount > 0 ? attCount + " 附件 · " : "") + (a.description || "");
                var rowActionsHtml = "";
                if (info.stage === "draft") {
                  rowActionsHtml =
                    '<button type="button" class="outline compact-btn" data-action="edit-draft-assignment" data-assignment-id="' +
                    escapeHtml(a.id) +
                    '">编辑</button>' +
                    '<button type="button" class="primary compact-primary" data-action="publish-draft-now" data-assignment-id="' +
                    escapeHtml(a.id) +
                    '">发布开放</button>';
                } else if (info.stage === "collecting") {
                  rowActionsHtml =
                    '<button type="button" class="outline compact-btn" data-action="edit-draft-assignment" data-assignment-id="' +
                    escapeHtml(a.id) +
                    '">编辑/延期</button>' +
                    '<button type="button" class="outline compact-btn" data-action="open-assignment-detail" data-assignment-id="' +
                    escapeHtml(a.id) +
                    '">查看提交</button>';
                } else if (info.stage === "grading") {
                  rowActionsHtml =
                    '<button type="button" class="primary compact-primary" data-action="open-assignment-detail" data-assignment-id="' +
                    escapeHtml(a.id) +
                    '">去批改 →</button>';
                } else {
                  rowActionsHtml =
                    '<button type="button" class="outline compact-btn" data-action="open-assignment-detail" data-assignment-id="' +
                    escapeHtml(a.id) +
                    '">报告与成绩</button>';
                }
                return (
                  "<tr>" +
                  '  <td style="max-width:240px">' +
                  '    <div class="flex-gap" style="margin-bottom:3px;flex-wrap:nowrap;max-width:260px">' +
                  (a.weekLabel ? '<span class="badge" style="font-size:10.5px;flex-shrink:0">' + escapeHtml(a.weekLabel) + "</span>" : "") +
                  (isTargetedAssign ? '<span class="badge info" style="font-size:10.5px;flex-shrink:0">定向 ' + a.targetStudents.length + " 人</span>" : "") +
                  '      <button type="button" class="table-title-btn" style="max-width:220px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:left" title="' +
                  escapeHtml(a.title) +
                  '" data-action="' +
                  titleAction +
                  '" data-assignment-id="' +
                  escapeHtml(a.id) +
                  '">' +
                  escapeHtml(a.title) +
                  "</button>" +
                  "    </div>" +
                  '    <div class="muted" style="font-size:11.5px;max-width:240px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="' +
                  escapeHtml(subLineDesc) +
                  '">' +
                  escapeHtml(subLineDesc) +
                  "</div>" +
                  "  </td>" +
                  '  <td class="num-col" style="white-space:nowrap">' +
                  (isDraft
                    ? '<span class="muted">未开放</span>'
                    : '<span class="mono" style="font-weight:650">' +
                      subCnt +
                      " / " +
                      linkedCnt +
                      '</span><div class="muted" style="font-size:11px">草稿 ' +
                      draftSubCnt +
                      "</div>") +
                  "  </td>" +
                  '  <td class="mono" style="font-size:11.5px;white-space:nowrap">' +
                  escapeHtml(dlText) +
                  "</td>" +
                  "  <td>" +
                  '    <span class="badge ' +
                  info.badgeCls +
                  '">' +
                  escapeHtml(info.label) +
                  "</span>" +
                  '    <div class="lifecycle-subnote">' +
                  escapeHtml(info.subNote) +
                  "</div>" +
                  "  </td>" +
                  '  <td class="act-col">' +
                  '    <div class="table-actions-right">' +
                  rowActionsHtml +
                  "    </div>" +
                  "  </td>" +
                  "</tr>"
                );
              })
              .join("");

      subviewBodyHtml =
        list.length === 0
          ? '<div class="syllabus-onboarding-card">' +
            '  <div style="max-width:520px">' +
            '    <h3 style="margin:0 0 6px;font-size:16px">刚开完新课？上传大纲一键拆出整学期实验计划</h3>' +
            '    <p class="muted" style="margin:0;font-size:13px;line-height:1.55">上传《教学大纲 / 实验指导书》后，助教将自动生成 4 项「待发布草稿」，不直接推送学生，您可随进度逐个修改并发布开放。</p>' +
            "  </div>" +
            '  <div class="inline-actions">' +
            '    <button type="button" class="primary compact-primary" data-action="assistant-import-syllabus">📄 上传《教学大纲 / 实验指导书》自动拆出实验计划</button>' +
            '    <button type="button" class="outline compact-btn" data-action="open-publish-modal">＋ 手动新建作业</button>' +
            "  </div>" +
            "</div>"
          : '<section class="panel" id="publish-table-panel">' +
            '  <div class="panel-head">' +
            "    <div>" +
            "      <h3>作业管理" +
            (activeCls
              ? ' <span class="panel-count-tag">· ' + escapeHtml(activeCls.name) + "</span>"
              : "") +
            "</h3>" +
            "    </div>" +
            "  </div>" +
            '  <div class="member-toolbar">' +
            '    <div class="inline-actions">' +
            '      <div class="ph-sorts" role="tablist" aria-label="作业生命周期筛选">' +
            '        <button type="button" class="ph-sort' +
            (state.publishStatusFilter === "all" ? " active" : "") +
            '" data-action="publish-status-filter" data-status="all">全部 (' +
            list.length +
            ")</button>" +
            '        <button type="button" class="ph-sort' +
            (state.publishStatusFilter === "draft" ? " active" : "") +
            '" data-action="publish-status-filter" data-status="draft">待发布 (' +
            draftCnt +
            ")</button>" +
            '        <button type="button" class="ph-sort' +
            (state.publishStatusFilter === "collecting" ? " active" : "") +
            '" data-action="publish-status-filter" data-status="collecting">收集中 (' +
            collectingCnt +
            ")</button>" +
            '        <button type="button" class="ph-sort' +
            (state.publishStatusFilter === "grading" ? " active" : "") +
            '" data-action="publish-status-filter" data-status="grading">待批改 (' +
            gradingCnt +
            ")</button>" +
            '        <button type="button" class="ph-sort' +
            (state.publishStatusFilter === "completed" ? " active" : "") +
            '" data-action="publish-status-filter" data-status="completed">已批完 (' +
            completedCnt +
            ")</button>" +
            "      </div>" +
            "    </div>" +
            '    <div class="toolbar-search-box">' +
            '      <input id="publish-search-input" placeholder="搜索作业标题" value="' +
            escapeHtml(state.publishSearchQuery) +
            '">' +
            '      <button type="button" class="outline" data-action="publish-search-btn">搜索</button>' +
            "    </div>" +
            "  </div>" +
            '  <div class="table-scroll">' +
            '    <table class="data-table">' +
            "      <thead>" +
            "        <tr>" +
            "          <th>作业名称</th>" +
            '          <th class="num-col">已交</th>' +
            "          <th>截止时间</th>" +
            "          <th>当前阶段</th>" +
            '          <th class="act-col">操作</th>' +
            "        </tr>" +
            "      </thead>" +
            "      <tbody>" +
            rowsHtml +
            "      </tbody>" +
            "    </table>" +
            "  </div>" +
            "</section>";
      subviewBodyHtml = subviewBodyHtml;
    }

    return (
      "<div>" +
      '  <div class="detail-breadcrumb-bar">' +
      '    <div class="detail-breadcrumb-left">' +
      '      <nav class="breadcrumb-trail" aria-label="课程导航">' +
      '        <button type="button" class="breadcrumb-link" data-action="back-to-courses">课程管理</button>' +
      '        <span class="breadcrumb-sep">/</span>' +
      '        <span class="breadcrumb-current">' +
      escapeHtml(cleanCourseTitle(course.name)) +
      "</span>" +
      "      </nav>" +
      "    </div>" +
      "  </div>" +
      '  <div class="page-head">' +
      "    <div>" +
      "      <h2>" +
      escapeHtml(cleanCourseTitle(course.name)) +
      "</h2>" +
      '      <p class="muted">' +
      escapeHtml((getCourseTags(course).join(" · ") || "未设标签") + " · " + classes.length + " 个平行教学班") +
      "</p>" +
      "    </div>" +
      '    <div class="inline-actions">' +
      '      <button type="button" class="outline compact-btn" data-action="open-joined-students-modal" data-course-id="' +
      escapeHtml(course.id) +
      '" data-class-id="' +
      escapeHtml(state.courseClassFilter || "all") +
      '">名单与算力 (' +
      getCourseRosterRecords(course, state.courseClassFilter || "all").length +
      ")</button>" +
      '      <button type="button" class="primary compact-primary" data-action="open-publish-modal">＋ 布置作业</button>' +
      "    </div>" +
      "  </div>" +
      '  <div class="course-detail-layout">' +
      classSidebarHtml +
      '    <div class="course-detail-main">' +
      primaryTabsHtml +
      subviewBodyHtml +
      "    </div>" +
      "  </div>" +
      "</div>"
    );
  }

  function renderCourseAnalyticsPanel(course) {
    var kps = getCourseKnowledgePoints(course);
    var ast = getCourseAssistant(course);
    var matCount = (ast.materials && ast.materials.length) || 0;
    var classes = getCourseClasses(course);
    var activeCls =
      state.courseClassFilter && state.courseClassFilter !== "all"
        ? classes.find(function (cls) {
            return cls.id === state.courseClassFilter;
          })
        : null;
    var clsScale = activeCls
      ? Math.max(0.25, Math.min(1, (activeCls.joinedCount || 30) / Math.max(course.joinedCount || 90, 1)))
      : 1;
    var scopedRoster = getCourseRosterRecords(course, state.courseClassFilter || "all");
    var scopedNoMap = {};
    scopedRoster.forEach(function (r) {
      if (r.studentNo) scopedNoMap[r.studentNo] = true;
    });

    var subMode = state.analyticsSubMode === "individual" ? "individual" : "overall";
    var weakKps = kps.filter(function (kp) {
      return !!kp.isWeak;
    });
    var totalViews = kps.reduce(function (acc, kp) {
      return acc + Math.round((kp.viewCount || 0) * clsScale);
    }, 0);
    var totalWikiViews = kps.reduce(function (acc, kp) {
      return acc + Math.round((kp.wikiViews || 0) * clsScale);
    }, 0);
    var totalAgentAsks = kps.reduce(function (acc, kp) {
      return acc + Math.round((kp.agentAsks || 0) * clsScale);
    }, 0);
    var avgMastery =
      kps.length > 0
        ? Math.round(
            kps.reduce(function (acc, kp) {
              return acc + (kp.masteryPct || 0);
            }, 0) / kps.length
          )
        : 0;
    var maxKpViews = kps.reduce(function (mx, kp) {
      return Math.max(mx, Math.round((kp.viewCount || 0) * clsScale));
    }, 1);

    var headerHtml =
      '<div class="panel-head" style="margin-bottom:14px">' +
      '  <div class="inline-actions" style="gap:12px;flex-wrap:wrap">' +
      "    <h3>班级学情" +
      (activeCls ? ' <span class="panel-count-tag">· ' + escapeHtml(activeCls.name) + "</span>" : "") +
      "</h3>" +
      '    <div class="ph-sorts" role="tablist" aria-label="班级学情视角切换">' +
      '      <button type="button" class="ph-sort' +
      (subMode === "overall" ? " active" : "") +
      '" data-action="set-analytics-submode" data-mode="overall">总体知识点学情</button>' +
      '      <button type="button" class="ph-sort' +
      (subMode === "individual" ? " active" : "") +
      '" data-action="set-analytics-submode" data-mode="individual">学生个人学情</button>' +
      "    </div>" +
      "  </div>" +
      '  <div class="inline-actions">' +
      '    <button type="button" class="outline compact-btn" data-action="ta-diagnose-analytics">🤖 让助教诊断薄弱知识点</button>' +
      '    <button type="button" class="outline compact-btn" data-action="export-analytics-pdf">导出学情报告 PDF</button>' +
      "  </div>" +
      "</div>";

    if (subMode === "overall") {
      if (kps.length === 0) {
        return (
          '<section class="panel">' +
          headerHtml +
          '  <div class="syllabus-onboarding-card">' +
          '    <div><h4 style="margin:0 0 4px">暂未解析课件知识点</h4><p class="muted" style="margin:0;font-size:13px">前往「知识库与 FAQ」上传 PPT / PDF / Markdown 课件，系统将自动解析静态知识 Wiki 与知识点学情维度。</p></div>' +
          '    <button type="button" class="primary compact-primary" data-action="switch-course-subtab" data-subtab="knowledge">去上传课程课件 →</button>' +
          "  </div>" +
          "</section>"
        );
      }

      var kpRowsHtml = kps
        .map(function (kp) {
          var vCount = Math.round((kp.viewCount || 0) * clsScale);
          var wViews = Math.round((kp.wikiViews || 0) * clsScale);
          var aAsks = Math.round((kp.agentAsks || 0) * clsScale);
          var freqPct = Math.max(12, Math.round((vCount / Math.max(maxKpViews, 1)) * 100));
          var mPct = kp.masteryPct || 0;
          var mCls = mPct >= 80 ? "high" : mPct >= 65 ? "mid" : "low";
          var weakStuCnt = activeCls
            ? (kp.weakStudentNos || []).filter(function (no) {
                return !!scopedNoMap[no];
              }).length
            : (kp.weakStudentNos || []).length;

          return (
            "<tr>" +
            '  <td style="padding:9px 8px">' +
            '    <div class="muted" style="font-size:11px">' +
            escapeHtml(kp.chapter || "课程章节") +
            "</div>" +
            '    <div style="font-weight:650;margin-top:2px;line-height:1.35">' +
            escapeHtml(kp.title) +
            "</div>" +
            '    <div class="muted" style="font-size:11px;margin-top:2px;word-break:break-word">来源：' +
            escapeHtml(kp.sourceMaterial || "课程课件") +
            "</div>" +
            "  </td>" +
            '  <td style="padding:9px 8px;width:122px">' +
            '    <div class="freq-heat-bar"><span class="freq-heat-fill" style="width:' +
            freqPct +
            '%"></span></div>' +
            '    <div class="muted mono" style="font-size:11px;margin-top:4px;white-space:nowrap">' +
            vCount +
            " 次 · W" +
            wViews +
            "/问" +
            aAsks +
            "</div>" +
            "  </td>" +
            '  <td style="padding:9px 8px">' +
            '    <div class="mastery-bar-wrap" style="min-width:96px">' +
            '      <div class="mastery-bar-track"><span class="mastery-bar-fill ' +
            mCls +
            '" style="width:' +
            mPct +
            '%"></span></div>' +
            '      <strong class="mono" style="font-size:12px">' +
            mPct +
            "%</strong>" +
            "    </div>" +
            '    <div class="muted" style="font-size:11px;margin-top:3px;line-height:1.35">' +
            escapeHtml(kp.dimensionNote || "代码规范与边界条件表现正常") +
            "</div>" +
            "  </td>" +
            '  <td style="padding:9px 8px;white-space:nowrap">' +
            (kp.isWeak
              ? '<span class="badge warning">重点薄弱 · ' + weakStuCnt + "人</span>"
              : '<span class="badge active">掌握良好</span>') +
            "  </td>" +
            '  <td class="act-col" style="padding:9px 8px;white-space:nowrap">' +
            '    <button type="button" class="outline compact-btn" data-action="compose-from-single-kp" data-kp-id="' +
            escapeHtml(kp.id) +
            '">按此点组题</button>' +
            "  </td>" +
            "</tr>"
          );
        })
        .join("");

      return (
        '<section class="panel">' +
        headerHtml +
        '  <div class="student-grades-summary" style="margin:0 0 14px">' +
        '    <div class="sg-stat">' +
        '      <span class="muted" style="font-size:11.5px">已解析知识点数</span>' +
        '      <strong class="mono" style="font-size:20px;color:var(--ink)">' +
        kps.length +
        "</strong>" +
        '      <span class="muted" style="font-size:11px">源自 ' +
        matCount +
        " 份课程课件</span>" +
        "    </div>" +
        '    <div class="sg-stat">' +
        '      <span class="muted" style="font-size:11.5px">知识点查看与问答总频次</span>' +
        '      <strong class="mono" style="font-size:20px;color:var(--blue)">' +
        formatNumber(totalViews) +
        "</strong>" +
        '      <span class="muted" style="font-size:11px">Wiki ' +
        totalWikiViews +
        " · 问答 " +
        totalAgentAsks +
        "</span>" +
        "    </div>" +
        '    <div class="sg-stat">' +
        '      <span class="muted" style="font-size:11.5px">平均知识点掌握率</span>' +
        '      <strong class="mono" style="font-size:20px;color:var(--ink)">' +
        avgMastery +
        "%</strong>" +
        '      <span class="muted" style="font-size:11px">结合代码、边界与内存安全</span>' +
        "    </div>" +
        '    <div class="sg-stat">' +
        '      <span class="muted" style="font-size:11.5px">重点薄弱知识点数</span>' +
        '      <strong class="mono" style="font-size:20px;color:' +
        (weakKps.length > 0 ? "#b42318" : "var(--green)") +
        '">' +
        weakKps.length +
        "</strong>" +
        '      <span class="muted" style="font-size:11px">' +
        (weakKps.length > 0 ? "高查阅 + 低掌握，建议巩固" : "全班整体掌握稳定") +
        "</span>" +
        "    </div>" +
        "  </div>" +
        (weakKps.length > 0
          ? '<div class="gradebook-scope-bar">' +
            "  <div>已识别 <strong>" +
            weakKps.length +
            "</strong> 个高频困惑且掌握偏低知识点（" +
            weakKps
              .map(function (w) {
                return "《" + escapeHtml(w.title.slice(0, 18)) + "》";
              })
              .join("、") +
            "）</div>" +
            '  <button type="button" class="primary compact-primary" data-action="compose-from-weak-kps">🤖 按班级薄弱知识点一键组题 →</button>' +
            "</div>"
          : "") +
        '  <div class="table-scroll">' +
        '    <table class="data-table">' +
        "      <thead>" +
        "        <tr>" +
        '          <th style="padding:9px 8px">章节 / 知识点</th>' +
        '          <th style="padding:9px 8px;white-space:nowrap">查看与问答频次</th>' +
        '          <th style="padding:9px 8px">知识点掌握情况</th>' +
        '          <th style="padding:9px 8px;white-space:nowrap">诊断状态</th>' +
        '          <th class="act-col" style="padding:9px 8px;white-space:nowrap">操作</th>' +
        "        </tr>" +
        "      </thead>" +
        "      <tbody>" +
        kpRowsHtml +
        "      </tbody>" +
        "    </table>" +
        "  </div>" +
        "</section>"
      );
    }

    var stuRows = buildStudentAnalyticsRows(course, state.courseClassFilter || "all");
    var qAna = (state.analyticsSearch || "").trim().toLowerCase();
    var filteredStuRows = stuRows.filter(function (sr) {
      if (!qAna) return true;
      return (sr.name + " " + sr.studentNo + " " + sr.className).toLowerCase().indexOf(qAna) !== -1;
    });

    var stuRowsHtml =
      filteredStuRows.length === 0
        ? '<tr><td colspan="6" class="muted">当前筛选条件下暂无学生个人学情记录。</td></tr>'
        : filteredStuRows
            .map(function (sr) {
              var masteryCellHtml = !sr.hasJoinedCode
                ? '<span class="badge warning">白名单待进班</span>'
                : '<div class="mastery-bar-wrap">' +
                  '  <div class="mastery-bar-track"><span class="mastery-bar-fill ' +
                  (sr.avgMastery >= 80 ? "high" : sr.avgMastery >= 65 ? "mid" : "low") +
                  '" style="width:' +
                  (sr.avgMastery || 0) +
                  '%"></span></div>' +
                  '  <strong class="mono" style="font-size:12px">' +
                  sr.avgMastery +
                  "%</strong>" +
                  "</div>" +
                  '<div class="muted" style="font-size:11px;margin-top:2px">掌握 ' +
                  sr.goodCount +
                  " / 薄弱 " +
                  sr.weakCount +
                  "</div>";

              var weakDescHtml = !sr.hasJoinedCode
                ? '<span class="muted">输入班级码进班后开始采集学情</span>'
                : sr.weakItems.length === 0
                ? '<span class="badge active">各知识点掌握稳定</span>'
                : sr.weakItems
                    .map(function (wi) {
                      return '<span class="badge warning" style="margin:2px 4px 2px 0">' + escapeHtml(wi.kp.title.slice(0, 14)) + "</span>";
                    })
                    .join("");

              return (
                "<tr>" +
                "  <td>" +
                '    <div style="font-weight:650">' +
                escapeHtml(sr.name) +
                "</div>" +
                '    <div class="muted mono" style="font-size:11px">' +
                escapeHtml(sr.studentNo) +
                "</div>" +
                "  </td>" +
                "  <td>" +
                escapeHtml(sr.className) +
                "</td>" +
                '  <td class="mono" style="font-size:12px">' +
                (sr.hasJoinedCode
                  ? "共 " + sr.totalFreq + ' 次<div class="muted" style="font-size:11px">Wiki ' + sr.totalWiki + " · 问答 " + sr.totalAsks + "</div>"
                  : '<span class="muted">0 次</span>') +
                "</td>" +
                "  <td>" +
                masteryCellHtml +
                "</td>" +
                "  <td>" +
                weakDescHtml +
                "</td>" +
                '  <td class="act-col">' +
                '    <button type="button" class="outline compact-btn" data-action="open-student-analytics-modal" data-student-no="' +
                escapeHtml(sr.studentNo) +
                '">个人学情报告</button>' +
                "  </td>" +
                "</tr>"
              );
            })
            .join("");

    return (
      '<section class="panel">' +
      headerHtml +
      '  <div class="member-toolbar">' +
      '    <div class="muted" style="font-size:12.5px">共 <strong>' +
      filteredStuRows.length +
      "</strong> 名学生（支持点开个人报告查看各知识点明细并定向布置强化作业）</div>" +
      '    <div class="toolbar-search-box">' +
      '      <input id="analytics-search-input" placeholder="搜索姓名 / 学号 / 班级" value="' +
      escapeHtml(state.analyticsSearch || "") +
      '">' +
      '      <button type="button" class="outline" data-action="analytics-search-btn">搜索</button>' +
      "    </div>" +
      "  </div>" +
      '  <div class="table-scroll">' +
      '    <table class="data-table">' +
      "      <thead>" +
      "        <tr>" +
      "          <th>学生</th>" +
      "          <th>教学班</th>" +
      "          <th>Wiki 查阅 &amp; 问答频次</th>" +
      "          <th>知识点掌握概况</th>" +
      "          <th>薄弱知识点与规范短板</th>" +
      '          <th class="act-col">操作</th>' +
      "        </tr>" +
      "      </thead>" +
      "      <tbody>" +
      stuRowsHtml +
      "      </tbody>" +
      "    </table>" +
      "  </div>" +
      "</section>"
    );
  }

  function renderCourseKnowledgeAndFaqPanel(course) {
    var ast = getCourseAssistant(course);
    var mats = ast.materials || [];
    var kps = getCourseKnowledgePoints(course);

    var matRowsHtml =
      mats.length === 0
        ? '<tr><td colspan="4" class="muted">本课暂未上传课件，拖拽或点击上方上传 PPT / PDF / Markdown 即可同步构建 RAG 知识库与静态 Wiki。</td></tr>'
        : mats
            .map(function (m, idx) {
              return (
                "<tr>" +
                '  <td><strong class="mono" style="font-size:12.5px">📄 ' +
                escapeHtml(m.name) +
                "</strong></td>" +
                '  <td><span class="badge">' +
                escapeHtml(m.type || "课程课件") +
                "</span></td>" +
                '  <td><span class="badge active">✓ RAG 向量库 &amp; 静态 Wiki 已同步</span></td>' +
                '  <td class="act-col">' +
                '    <div class="table-actions-right">' +
                '      <button type="button" class="primary compact-primary" data-action="draft-from-material" data-mat-name="' +
                escapeHtml(m.name) +
                '">按此课件组题 →</button>' +
                '      <button type="button" class="outline compact-btn" data-action="remove-course-material" data-mat-idx="' +
                idx +
                '">移除</button>' +
                "    </div>" +
                "  </td>" +
                "</tr>"
              );
            })
            .join("");

    var chapterOrder = [];
    var chapterGroups = {};
    kps.forEach(function (kp) {
      var ch = kp.chapter || "其他章节";
      if (!chapterGroups[ch]) {
        chapterGroups[ch] = [];
        chapterOrder.push(ch);
      }
      chapterGroups[ch].push(kp);
    });

    var wikiTreeHtml =
      chapterOrder.length === 0
        ? '<p class="muted" style="margin:12px 0 0;font-size:12.5px">上传课程课件后，系统将自动解析章节、核心要点与静态知识 Wiki 树。</p>'
        : '<div style="display:flex;flex-direction:column;gap:10px;margin-top:14px">' +
          '  <div class="flex-between" style="flex-wrap:wrap;gap:8px">' +
          '    <strong style="font-size:13.5px">已解析静态知识 Wiki 章节树（' +
          kps.length +
          " 个知识点）</strong>" +
          '    <span class="muted" style="font-size:12px">学生端在 DSH 查阅知识 Wiki 与向本课 Agent 提问共用同一份知识来源</span>' +
          "  </div>" +
          chapterOrder
            .map(function (chName) {
              var chItems = chapterGroups[chName];
              return (
                '<div class="wiki-chapter-card">' +
                '  <div class="flex-between">' +
                '    <strong style="font-size:13px">' +
                escapeHtml(chName) +
                "</strong>" +
                '    <span class="badge">' +
                chItems.length +
                " 个知识点</span>" +
                "  </div>" +
                chItems
                  .map(function (kp) {
                    return (
                      '<div class="wiki-kp-row">' +
                      '  <div style="flex:1;min-width:220px">' +
                      '    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                      '      <strong style="font-size:12.5px">' +
                      escapeHtml(kp.title) +
                      "</strong>" +
                      '      <span class="badge active" style="font-size:10.5px">✓ RAG &amp; Wiki 已同步</span>' +
                      "    </div>" +
                      '    <div class="muted" style="font-size:12px;margin-top:4px;line-height:1.45">' +
                      escapeHtml(kp.wikiSummary) +
                      "</div>" +
                      '    <div class="muted mono" style="font-size:11px;margin-top:4px">来源：' +
                      escapeHtml(kp.sourceMaterial || "课程课件") +
                      " · 累计查看 " +
                      (kp.viewCount || 0) +
                      " 次（Wiki " +
                      (kp.wikiViews || 0) +
                      " · 问答 " +
                      (kp.agentAsks || 0) +
                      "）</div>" +
                      "  </div>" +
                      '  <button type="button" class="outline compact-btn" data-action="compose-from-single-kp" data-kp-id="' +
                      escapeHtml(kp.id) +
                      '">按此点组题 →</button>' +
                      "</div>"
                    );
                  })
                  .join("") +
                "</div>"
              );
            })
            .join("") +
          "</div>";

    var upperKnowledgeHtml =
      '<section class="panel" style="margin-bottom:16px">' +
      '  <div class="panel-head">' +
      '    <div><h3>课程课件与静态知识 Wiki <span class="panel-count-tag">' +
      mats.length +
      " 份课件 · " +
      kps.length +
      " 知识点</span></h3></div>" +
      '    <div class="inline-actions">' +
      '      <input type="file" id="course-material-file" accept=".ppt,.pptx,.pdf,.md,.cpp,.py,.zip" style="display:none">' +
      '      <button type="button" class="outline compact-btn" data-action="assistant-import-syllabus">按大纲拆解实验草稿计划</button>' +
      "    </div>" +
      "  </div>" +
      '  <div class="courseware-dropzone" id="courseware-dropzone" style="margin-bottom:14px">' +
      "    <div>" +
      '      <strong style="font-size:13.5px">拖拽 PPT / PDF / Markdown 课件至此上传</strong>' +
      '      <div class="muted" style="font-size:12.5px;margin-top:3px">一份数据两种用法：构建独立 RAG 知识库限定问答边界，并同步生成静态知识 Wiki</div>' +
      "    </div>" +
      '    <button type="button" class="primary compact-primary" data-action="course-upload-material">＋ 上传课程资料</button>' +
      "  </div>" +
      '  <div class="table-scroll">' +
      '    <table class="data-table">' +
      "      <thead>" +
      "        <tr>" +
      "          <th>资料文件名</th>" +
      "          <th>资料类型</th>" +
      "          <th>同步状态</th>" +
      '          <th class="act-col">操作</th>' +
      "        </tr>" +
      "      </thead>" +
      "      <tbody>" +
      matRowsHtml +
      "      </tbody>" +
      "    </table>" +
      "  </div>" +
      wikiTreeHtml +
      "</section>";

    return upperKnowledgeHtml + renderCourseQaPanel(course);
  }

  function renderCourseQaPanel(course) {
    var faqs = Array.isArray(course.qaFaq) ? course.qaFaq : [];
    var clusters = Array.isArray(course.qaHotClusters) ? course.qaHotClusters : [];
    var q = (state.courseQaSearch || "").trim().toLowerCase();

    var filteredFaqs = faqs.filter(function (f) {
      if (!q) return true;
      return ((f.title || "") + " " + (f.rule || "")).toLowerCase().indexOf(q) !== -1;
    });

    var newFaqFormHtml = state.showNewFaqForm
      ? '<div class="qa-reply-box" style="margin-bottom:14px">' +
        '  <div class="flex-between" style="flex-wrap:wrap;gap:8px">' +
        '    <strong style="font-size:13px">新增课程答疑 FAQ（保存后实时同步学生端 DSH 答疑室）</strong>' +
        "  </div>" +
        '  <div class="form-grid" style="margin-top:6px">' +
        '    <input id="new-faq-title-input" placeholder="问题或口径标题（如：跨平台编译与 ASan 要求）">' +
        '    <input id="new-faq-rule-input" placeholder="统一答复内容（助教回答同类提问时直接遵循）">' +
        "  </div>" +
        '  <div class="inline-actions" style="justify-content:flex-end;margin-top:8px">' +
        '    <button type="button" class="ghost compact-btn" data-action="toggle-new-faq-form">取消</button>' +
        '    <button type="button" class="primary compact-primary" data-action="add-inline-faq">保存 FAQ</button>' +
        "  </div>" +
        "</div>"
      : "";

    var faqListHtml =
      filteredFaqs.length === 0
        ? '<p class="muted" style="font-size:12.5px;margin:0">暂无匹配的课程 FAQ 口径，可点击右上角「＋ 新增 FAQ」或让助教从下方高频提问一键提炼。</p>'
        : '<div class="faq-card-grid">' +
          filteredFaqs
            .map(function (f) {
              if (state.editingFaqId === f.id) {
                return (
                  '<div class="faq-entry-card">' +
                  '  <input id="edit-faq-title-input" value="' +
                  escapeHtml(f.title || "") +
                  '" placeholder="FAQ 标题">' +
                  '  <textarea id="edit-faq-rule-input" rows="2" style="width:100%" placeholder="FAQ 统一答复内容">' +
                  escapeHtml(f.rule || "") +
                  "</textarea>" +
                  '  <div class="inline-actions" style="justify-content:flex-end">' +
                  '    <button type="button" class="ghost compact-btn" data-action="cancel-edit-faq">取消</button>' +
                  '    <button type="button" class="primary compact-primary" data-action="save-edit-faq" data-faq-id="' +
                  escapeHtml(f.id) +
                  '">保存</button>' +
                  "  </div>" +
                  "</div>"
                );
              }
              return (
                '<div class="faq-entry-card">' +
                '  <div class="faq-entry-head">' +
                '    <div class="flex-gap">' +
                '      <strong style="font-size:13.5px">' +
                escapeHtml(f.title || "课程答疑口径") +
                "</strong>" +
                '      <span class="badge active">生效中</span>' +
                '      <span class="muted" style="font-size:11.5px">' +
                escapeHtml((f.updatedAt || "刚刚") + (f.source ? " · " + f.source : "")) +
                "</span>" +
                "    </div>" +
                '    <div class="inline-actions">' +
                '      <button type="button" class="outline compact-btn" data-action="start-edit-faq" data-faq-id="' +
                escapeHtml(f.id) +
                '">编辑</button>' +
                '      <button type="button" class="outline compact-btn" data-action="delete-faq-item" data-faq-id="' +
                escapeHtml(f.id) +
                '">删除</button>' +
                "    </div>" +
                "  </div>" +
                '  <div style="font-size:13px;line-height:1.6;color:var(--ink)">' +
                escapeHtml(f.rule || "") +
                "</div>" +
                "</div>"
              );
            })
            .join("") +
          "</div>";

    var clustersListHtml =
      clusters.length === 0
        ? '<p class="muted" style="font-size:12.5px;margin:0">学生开始在 DSH 提问后，系统将自动聚类高频共性疑问。</p>'
        : '<div class="qa-list">' +
          clusters
            .map(function (hc) {
              var coveredFaq = hc.coveredByFaqId
                ? faqs.find(function (f) {
                    return f.id === hc.coveredByFaqId;
                  })
                : null;
              var isUncovered = !coveredFaq;
              var statusBadgesHtml = coveredFaq
                ? '<span class="badge active">✓ 已由 FAQ《' + escapeHtml(coveredFaq.title) + "》覆盖</span>"
                : (hc.citedRef
                    ? '<span class="badge info">📚 已引用课件自动导学（' + escapeHtml(hc.citedRef) + "）</span> "
                    : "") + '<span class="badge warning">未设专属 FAQ 口径</span>';
              return (
                '<div class="qa-cluster-item' +
                (isUncovered ? " uncovered" : "") +
                '">' +
                '  <div style="flex:1;min-width:260px">' +
                '    <div class="flex-gap" style="margin-bottom:5px">' +
                '      <strong style="font-size:13px">' +
                escapeHtml(hc.question) +
                "</strong>" +
                '      <span class="badge">累计 ' +
                (hc.askCount || 0) +
                " 人次提问</span>" +
                "    </div>" +
                '    <div class="flex-gap">' +
                statusBadgesHtml +
                "    </div>" +
                "  </div>" +
                '  <div>' +
                (isUncovered
                  ? '<button type="button" class="outline compact-btn" data-action="ta-cluster-to-faq" data-cluster-id="' +
                    escapeHtml(hc.id) +
                    '">🤖 让助教生成 FAQ</button>'
                  : '<span class="muted" style="font-size:12px">已覆盖</span>') +
                "  </div>" +
                "</div>"
              );
            })
            .join("") +
          "</div>";

    return (
      '<section class="panel">' +
      '  <div class="panel-head">' +
      "    <div>" +
      '      <h3>本课答疑 FAQ 知识库 <span class="panel-count-tag">' +
      faqs.length +
      " 条生效中</span></h3>" +
      '      <p class="muted" style="margin:3px 0 0;font-size:12px">AI 助教在学生端答疑时自动遵循以下口径，避免重复回答共性问题</p>' +
      "    </div>" +
      '    <div class="inline-actions">' +
      '      <button type="button" class="outline compact-btn" data-action="ta-extract-faq-from-questions">🤖 让助教从高频提问提炼 FAQ</button>' +
      '      <button type="button" class="primary compact-primary" data-action="toggle-new-faq-form">' +
      (state.showNewFaqForm ? "收起新增" : "＋ 新增 FAQ") +
      "</button>" +
      "    </div>" +
      "  </div>" +
      newFaqFormHtml +
      (faqs.length > 0
        ? '  <div class="member-toolbar" style="margin-bottom:12px">' +
          '    <span class="muted" style="font-size:12px">置顶同步至学生端 DSH《' +
          escapeHtml(cleanCourseTitle(course.name)) +
          '》答疑室</span>' +
          '    <div class="toolbar-search-box">' +
          '      <input id="qa-search-input" placeholder="搜索 FAQ 标题或内容" value="' +
          escapeHtml(state.courseQaSearch || "") +
          '">' +
          '      <button type="button" class="outline" data-action="qa-search-btn">搜索</button>' +
          "    </div>" +
          "  </div>"
        : "") +
      faqListHtml +
      "</section>" +
      '<section class="panel">' +
      '  <div class="panel-head">' +
      '    <div><h3>近期学生高频提问统计 <span class="panel-count-tag">共 ' +
      clusters.length +
      " 类高频问题</span></h3></div>" +
      '    <div class="inline-actions">' +
      '      <button type="button" class="outline compact-btn" data-action="ta-generate-qa-outline">🤖 生成 5 分钟课堂讲评提纲</button>' +
      "    </div>" +
      "  </div>" +
      clustersListHtml +
      "</section>"
    );
  }

  function buildCourseGradebookData(course) {
    var publishedAssigns = getCourseAssignments(course.id).filter(function (a) {
      return a.status !== "draft";
    });
    var closedAssigns = publishedAssigns.filter(function (a) {
      return a.status === "closed";
    });
    var collectingAssigns = publishedAssigns.filter(function (a) {
      return a.status !== "closed";
    });
    var rosterMap = {};
    var roster = [];

    function ensureStudentEntry(stuNo, stuId, name, className) {
      var key = stuNo || stuId || name;
      if (!key) return null;
      if (!rosterMap[key]) {
        rosterMap[key] = {
          key: key,
          studentId: stuId || key,
          studentNo: stuNo || "",
          name: name || "未知学生",
          className: className || "教学班",
          cells: {},
          items: [],
          closedTotal: closedAssigns.length,
          collectingTotal: collectingAssigns.length,
          lockedClosedCount: 0,
          missingClosedCount: 0,
          pendingGradeCount: 0,
          avgScore: null
        };
        roster.push(rosterMap[key]);
      }
      return rosterMap[key];
    }

    (course.joinedStudentsSample || []).forEach(function (stu) {
      ensureStudentEntry(stu.studentNo, "", stu.name, stu.className);
    });

    var subByAssign = {};
    var unsubByAssign = {};
    publishedAssigns.forEach(function (a) {
      var sMap = {};
      var uMap = {};
      (a.submissions || []).forEach(function (s) {
        var entry = ensureStudentEntry(s.studentNo, s.studentId, s.name, s.className);
        if (!entry) return;
        if (!entry.studentId || entry.studentId === entry.studentNo) entry.studentId = s.studentId;
        sMap[entry.key] = s;
      });
      (a.unsubmittedStudents || []).forEach(function (u) {
        var entry = ensureStudentEntry(u.studentNo, u.studentId, u.name, u.className);
        if (!entry) return;
        if (!entry.studentId || entry.studentId === entry.studentNo) entry.studentId = u.studentId;
        if (!sMap[entry.key]) uMap[entry.key] = u;
      });
      subByAssign[a.id] = sMap;
      unsubByAssign[a.id] = uMap;
    });

    roster.forEach(function (entry) {
      var settledSum = 0;
      var settledDenom = 0;
      var lockedClosedCount = 0;
      var missingClosedCount = 0;
      var pendingGradeCount = 0;
      entry.items = [];

      publishedAssigns.forEach(function (a) {
        var isClosed = a.status === "closed";
        var s = subByAssign[a.id] ? subByAssign[a.id][entry.key] : null;
        var u = unsubByAssign[a.id] ? unsubByAssign[a.id][entry.key] : null;
        var lc = getAssignmentLifecycleInfo(a);
        var cellType = "";
        var score = null;
        var itemStuId = (s && s.studentId) || (u && u.studentId) || entry.studentId;

        if (!isClosed) {
          if (s) {
            if (s.gradedStatus === "graded" && s.teacherGrade !== null && s.teacherGrade !== undefined) {
              cellType = "collecting_locked";
              score = Number(s.teacherGrade);
            } else {
              cellType = "collecting_submitted";
              score = null;
            }
          } else {
            cellType = "collecting_open";
            score = null;
          }
        } else {
          if (s) {
            if (s.gradedStatus === "graded" && s.teacherGrade !== null && s.teacherGrade !== undefined) {
              cellType = "locked";
              score = Number(s.teacherGrade);
              settledSum += score;
              settledDenom += 1;
              lockedClosedCount += 1;
            } else {
              cellType = "pending_grade";
              score = null;
              pendingGradeCount += 1;
            }
          } else {
            cellType = "missing_zero";
            score = 0;
            missingClosedCount += 1;
            settledSum += 0;
            settledDenom += 1;
          }
        }

        entry.cells[a.id] = {
          cellType: cellType,
          score: score,
          studentId: itemStuId,
          isClosed: isClosed
        };
        entry.items.push({
          assignmentId: a.id,
          title: a.title,
          shortTitle: a.title.split("：")[0] || a.title,
          deadline: a.deadline || "未设",
          isClosed: isClosed,
          lifecycle: lc,
          cellType: cellType,
          score: score,
          studentId: itemStuId,
          hasSubmission: !!s
        });
      });

      entry.closedTotal = closedAssigns.length;
      entry.collectingTotal = collectingAssigns.length;
      entry.lockedClosedCount = lockedClosedCount;
      entry.missingClosedCount = missingClosedCount;
      entry.pendingGradeCount = pendingGradeCount;
      entry.avgScore = settledDenom > 0 ? Math.round(settledSum / settledDenom) : null;
    });

    var unfinishedClosedAssigns = closedAssigns.filter(function (a) {
      return (a.submissions || []).some(function (s) {
        return s.gradedStatus !== "graded" || s.teacherGrade === null || s.teacherGrade === undefined;
      });
    });

    return {
      assignments: publishedAssigns,
      closedAssigns: closedAssigns,
      collectingAssigns: collectingAssigns,
      unfinishedClosedAssigns: unfinishedClosedAssigns,
      rows: roster
    };
  }

  function renderCourseGradebookPanel(course) {
    var data = buildCourseGradebookData(course);
    var closedAssigns = data.closedAssigns;
    var collectingAssigns = data.collectingAssigns;
    var unfinishedClosedAssigns = data.unfinishedClosedAssigns;
    var classScoped = data.rows.filter(function (r) {
      return studentMatchesClass(r.className, course, state.courseClassFilter);
    });
    var activeCls =
      state.courseClassFilter && state.courseClassFilter !== "all"
        ? getCourseClasses(course).find(function (c) {
            return c.id === state.courseClassFilter;
          })
        : null;
    var missingStudentCnt = classScoped.filter(function (r) {
      return r.missingClosedCount > 0;
    }).length;
    var pendingStudentCnt = classScoped.filter(function (r) {
      return r.pendingGradeCount > 0;
    }).length;

    if (["all", "missing", "pending_grade"].indexOf(state.gradebookRiskFilter) === -1) {
      state.gradebookRiskFilter = "all";
    }
    var riskFilter = state.gradebookRiskFilter || "all";
    var q = (state.gradebookSearch || "").trim().toLowerCase();
    var filtered = classScoped.filter(function (r) {
      if (riskFilter === "missing" && r.missingClosedCount <= 0) return false;
      if (riskFilter === "pending_grade" && r.pendingGradeCount <= 0) return false;
      if (q) {
        var hay = (r.name + " " + r.studentNo + " " + r.className).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    var bodyRowsHtml =
      filtered.length === 0
        ? '<tr><td colspan="6" class="muted">当前筛选条件下暂无学生成绩记录。</td></tr>'
        : filtered
            .map(function (r) {
              var progressHtml = "";
              if (r.closedTotal === 0) {
                progressHtml = '<span class="muted">暂无已截止作业</span>';
              } else {
                progressHtml =
                  '<div class="grade-progress-cell">' +
                  '  <span class="mono" style="font-weight:650">已定分 ' +
                  r.lockedClosedCount +
                  " / " +
                  r.closedTotal +
                  "</span>" +
                  (r.pendingGradeCount > 0
                    ? '  <span class="badge warning">待定分 ' + r.pendingGradeCount + "</span>"
                    : "") +
                  (r.lockedClosedCount + r.missingClosedCount === r.closedTotal && r.missingClosedCount === 0
                    ? '  <span class="badge active">✓ 全部核定</span>'
                    : "") +
                  "</div>";
              }

              var missingHtml =
                r.missingClosedCount > 0
                  ? '<span class="grade-zero-pill">缺交 ' + r.missingClosedCount + " 次（计 0 分）</span>"
                  : '<span class="muted">无缺交</span>';

              var avgHtml =
                (r.avgScore !== null
                  ? "<strong>" + r.avgScore + " 分</strong>"
                  : '<span class="muted">待定分</span>') +
                (r.pendingGradeCount > 0
                  ? '<div class="lifecycle-subnote">' + r.pendingGradeCount + " 项待定分未计</div>"
                  : "");

              return (
                "<tr>" +
                "  <td>" +
                '    <div style="font-weight:650">' +
                escapeHtml(r.name) +
                "</div>" +
                '    <div class="muted mono" style="font-size:11px">' +
                escapeHtml(r.studentNo) +
                "</div>" +
                "  </td>" +
                "  <td>" +
                escapeHtml(r.className) +
                "</td>" +
                "  <td>" +
                progressHtml +
                "</td>" +
                "  <td>" +
                missingHtml +
                "</td>" +
                '  <td class="num-col mono">' +
                avgHtml +
                "</td>" +
                '  <td class="act-col">' +
                '    <button type="button" class="outline compact-btn" data-action="open-student-grades-modal" data-student-key="' +
                escapeHtml(r.key || r.studentNo || r.studentId) +
                '">历次明细</button>' +
                "  </td>" +
                "</tr>"
              );
            })
            .join("");

    var scopeActionHtml = "";
    if (unfinishedClosedAssigns.length > 0) {
      var firstUnfin = unfinishedClosedAssigns[0];
      var unfinShort = firstUnfin.title.split("：")[0] || firstUnfin.title;
      scopeActionHtml =
        '<div class="inline-actions" style="gap:8px">' +
        '  <span class="badge warning">尚有 ' +
        unfinishedClosedAssigns.length +
        " 项已截止作业待完成定分</span>" +
        '  <button type="button" class="outline compact-btn" data-action="open-assignment-detail" data-assignment-id="' +
        escapeHtml(firstUnfin.id) +
        '">去完成《' +
        escapeHtml(unfinShort) +
        "》定分 →</button>" +
        "</div>";
    } else if (closedAssigns.length > 0) {
      scopeActionHtml = '<span class="badge active">✓ 已截止作业全部定分归档</span>';
    }

    return (
      '<section class="panel">' +
      '  <div class="panel-head">' +
      '    <div><h3>作业成绩汇总 <span class="panel-count-tag">' +
      filtered.length +
      " / " +
      classScoped.length +
      " 人</span></h3></div>" +
      '    <div class="inline-actions">' +
      '      <button type="button" class="outline compact-btn" data-action="ta-analyze-gradebook">🤖 让助教汇总缺交与待定分</button>' +
      '      <button type="button" class="outline compact-btn" data-action="export-course-gradebook-csv">' +
      (activeCls ? "导出本班成绩 CSV" : "导出全部班级 CSV") +
      "</button>" +
      "    </div>" +
      "  </div>" +
      '  <div class="gradebook-scope-bar">' +
      "    <div>统计范围：已截止作业 <strong>" +
      closedAssigns.length +
      "</strong> 项（等权平均，截止未交按 <strong>0 分</strong>计；另有收集中 <strong>" +
      collectingAssigns.length +
      "</strong> 项暂不计入）</div>" +
      scopeActionHtml +
      "  </div>" +
      '  <div class="member-toolbar">' +
      '    <div class="inline-actions">' +
      '      <div class="ph-sorts" role="tablist" aria-label="成绩汇总筛选">' +
      '        <button type="button" class="ph-sort' +
      (riskFilter === "all" ? " active" : "") +
      '" data-action="set-gradebook-risk-filter" data-filter="all">全部学生 (' +
      classScoped.length +
      ")</button>" +
      '        <button type="button" class="ph-sort' +
      (riskFilter === "missing" ? " active" : "") +
      '" data-action="set-gradebook-risk-filter" data-filter="missing">有缺交记录 (' +
      missingStudentCnt +
      ")</button>" +
      '        <button type="button" class="ph-sort' +
      (riskFilter === "pending_grade" ? " active" : "") +
      '" data-action="set-gradebook-risk-filter" data-filter="pending_grade">含待定分项 (' +
      pendingStudentCnt +
      ")</button>" +
      "      </div>" +
      "    </div>" +
      '    <div class="toolbar-search-box">' +
      '      <input id="gradebook-search-input" placeholder="搜索姓名 / 学号 / 班级" value="' +
      escapeHtml(state.gradebookSearch || "") +
      '">' +
      '      <button type="button" class="outline" data-action="gradebook-search-btn">搜索</button>' +
      "    </div>" +
      "  </div>" +
      '  <div class="table-scroll">' +
      '    <table class="data-table">' +
      "      <thead>" +
      "        <tr>" +
      "          <th>学生</th>" +
      "          <th>教学班</th>" +
      "          <th>已截止完成度</th>" +
      "          <th>已截止缺交</th>" +
      '          <th class="num-col">已截止等权均分</th>' +
      '          <th class="act-col">操作</th>' +
      "        </tr>" +
      "      </thead>" +
      "      <tbody>" +
      bodyRowsHtml +
      "      </tbody>" +
      "    </table>" +
      "  </div>" +
      "</section>"
    );
  }

  /* ==================== Teacher Create / Edit Assignment Form (标题 / 时间 / 正文 / 附件) ==================== */
  function renderTeacherPublishBuilder() {
    var course = getCourse(state.selectedCourseId);
    var classes = getCourseClasses(course);
    var astPub = getCourseAssistant(course);
    var matsPub = astPub.materials || [];
    var draft = state.publishDraft || makeInitialPublishDraft(course);
    state.publishDraft = draft;
    var attachments = draft.attachments || [];
    var editingObj = state.editingAssignmentId ? findAssignmentById(state.editingAssignmentId) : null;
    var isEditingDraft = !!(editingObj && editingObj.status === "draft");
    var isPublishedEdit = !!(editingObj && editingObj.status !== "draft");
    var builderHeading = isPublishedEdit ? "编辑作业与分班截止时间" : isEditingDraft ? "编辑实验草稿" : "布置作业";
    var selectedMatName = state.draftMaterialName || (matsPub[0] ? matsPub[0].name : "");
    var matOptsHtml =
      matsPub.length > 0
        ? matsPub
            .map(function (m) {
              return (
                '<option value="' +
                escapeHtml(m.name) +
                '"' +
                (m.name === selectedMatName ? " selected" : "") +
                ">" +
                escapeHtml(m.name) +
                "</option>"
              );
            })
            .join("")
        : '<option value="">按本课教学目标与常规实验模板</option>';

    var kpsPub = getCourseKnowledgePoints(course);
    var weakKpsPub = kpsPub.filter(function (k) {
      return !!k.isWeak;
    });
    var weakStuNoSet = {};
    weakKpsPub.forEach(function (wk) {
      (wk.weakStudentNos || []).forEach(function (no) {
        weakStuNoSet[no] = true;
      });
    });
    var weakStuNosAll = Object.keys(weakStuNoSet);

    if (["manual_kp", "weak_kp", "manual_input"].indexOf(state.publishComposeMode) === -1) {
      state.publishComposeMode = "manual_kp";
    }
    var composeMode = state.publishComposeMode;
    var selectedKpIds = Array.isArray(state.selectedComposeKpIds) ? state.selectedComposeKpIds : [];
    if (selectedKpIds.length === 0 && kpsPub.length > 0 && composeMode === "manual_kp") {
      selectedKpIds = [kpsPub[0].id];
      state.selectedComposeKpIds = selectedKpIds;
    }

    var composeModeBodyHtml = "";
    if (composeMode === "manual_kp") {
      var kpPillsHtml =
        kpsPub.length === 0
          ? '<span class="muted" style="font-size:12px">本课暂未上传课件，请先在「知识库与 FAQ」上传课件或先切至「手动录入题目」。</span>'
          : '<div class="kp-select-grid">' +
            kpsPub
              .map(function (kp) {
                var isSel = selectedKpIds.indexOf(kp.id) !== -1;
                return (
                  '<button type="button" class="kp-check-pill' +
                  (isSel ? " selected" : "") +
                  (kp.isWeak ? " is-weak" : "") +
                  '" data-action="toggle-compose-kp" data-kp-id="' +
                  escapeHtml(kp.id) +
                  '">' +
                  (isSel ? "✓ " : "") +
                  escapeHtml(kp.title.slice(0, 22)) +
                  (kp.isWeak ? ' <span class="badge warning" style="font-size:10px;padding:1px 5px">薄弱</span>' : "") +
                  "</button>"
                );
              })
              .join("") +
            "</div>";

      composeModeBodyHtml =
        kpPillsHtml +
        '<div class="ta-node-prompt-controls">' +
        '  <select id="compose-kp-count" style="min-width:110px">' +
        '    <option value="1"' +
        (state.composeQuestionCount === 1 ? " selected" : "") +
        ">生成 1 道题</option>" +
        '    <option value="2"' +
        (state.composeQuestionCount === 2 || !state.composeQuestionCount ? " selected" : "") +
        ">生成 2 道题</option>" +
        '    <option value="3"' +
        (state.composeQuestionCount === 3 ? " selected" : "") +
        ">生成 3 道题</option>" +
        "  </select>" +
        '  <input id="ta-draft-focus-input" style="flex:1;min-width:180px" placeholder="补充考察侧重点，如：加强空指针防御与 ASan 零泄漏自查" value="' +
        escapeHtml(state.draftFocusNote || "") +
        '">' +
        '  <button type="button" class="primary compact-primary" data-action="ta-compose-by-kps">🤖 按所选知识点让助教组题</button>' +
        "</div>";
    } else if (composeMode === "weak_kp") {
      composeModeBodyHtml =
        '<div style="font-size:12.5px;line-height:1.5">' +
        (weakKpsPub.length > 0
          ? "已自动锁定本课 <strong>" +
            weakKpsPub.length +
            "</strong> 个薄弱知识点（" +
            weakKpsPub
              .map(function (wk) {
                return "《" + escapeHtml(wk.title.slice(0, 18)) + "》";
              })
              .join("、") +
            "），共涉及 <strong>" +
            weakStuNosAll.length +
            "</strong> 名待强化学生。"
          : "当前未检出显著薄弱知识点，将基于课程核心知识点生成巩固训练。") +
        "</div>" +
        '<div class="inline-actions" style="flex-wrap:wrap">' +
        '  <button type="button" class="primary compact-primary" data-action="ta-compose-by-weakness">🤖 按薄弱知识点自动快速组题</button>' +
        '  <button type="button" class="outline compact-btn" data-action="compose-select-weak-students">同时勾选薄弱学生定向布置</button>' +
        "</div>";
    } else {
      composeModeBodyHtml =
        '<div class="flex-between" style="flex-wrap:wrap;gap:8px">' +
        '  <span class="muted" style="font-size:12.5px">直接在下方「作业正文」中自由编写 1～N 道题目，统一采用 Markdown 格式排版，可用工具栏递增插入新题目结构块。</span>' +
        '  <button type="button" class="outline compact-btn" data-action="builder-md-insert" data-snippet="problem">＋ 插入一道新题目</button>' +
        "</div>";
    }

    var nodePromptBarHtml =
      '<div class="ta-node-prompt-bar">' +
      '  <div class="flex-between" style="flex-wrap:wrap;gap:8px">' +
      "    <strong>⚡ 统一格式多题组题工作台</strong>" +
      '    <div class="compose-mode-tabs" role="tablist" aria-label="组题方式切换">' +
      '      <button type="button" class="compose-mode-tab' +
      (composeMode === "manual_kp" ? " active" : "") +
      '" data-action="set-publish-compose-mode" data-mode="manual_kp">① 手动选知识点 AI 组题</button>' +
      '      <button type="button" class="compose-mode-tab' +
      (composeMode === "weak_kp" ? " active" : "") +
      '" data-action="set-publish-compose-mode" data-mode="weak_kp">② 按班级薄弱点 AI 快速组题</button>' +
      '      <button type="button" class="compose-mode-tab' +
      (composeMode === "manual_input" ? " active" : "") +
      '" data-action="set-publish-compose-mode" data-mode="manual_input">③ 手动录入题目</button>' +
      "    </div>" +
      "  </div>" +
      composeModeBodyHtml +
      "</div>";

    var pubRoster = getCourseRosterRecords(course, "all");
    var tScope = draft.targetScope === "selected" ? "selected" : "all";
    var tStudents = Array.isArray(draft.targetStudents) ? draft.targetStudents : [];
    var existingProblemCount = ((draft.descriptionMd || "").match(/^##\s*题目\s*\d+/gm) || []).length;
    var nextProblemNum = existingProblemCount + 1;

    var targetScopeHtml =
      '<div class="field-gap">' +
      "  <label>发布范围（发放对象）</label>" +
      '  <div class="inline-actions" style="flex-wrap:wrap;margin-top:4px">' +
      '    <button type="button" class="ph-sort' +
      (tScope === "all" ? " active" : "") +
      '" data-action="set-publish-target-scope" data-scope="all">班级全部学生</button>' +
      '    <button type="button" class="ph-sort' +
      (tScope === "selected" ? " active" : "") +
      '" data-action="set-publish-target-scope" data-scope="selected">指定部分学生（定向训练' +
      (tStudents.length > 0 ? " · 已选 " + tStudents.length + " 人" : "") +
      "）</button>" +
      "  </div>" +
      (tScope === "selected"
        ? '<div class="target-student-picker">' +
          '  <div class="flex-between" style="flex-wrap:wrap;gap:8px">' +
          '    <span style="font-size:12px;font-weight:650">已选择 ' +
          tStudents.length +
          " / " +
          pubRoster.length +
          " 名学生（发布后仅向所选学生 DSH 下发）</span>" +
          '    <div class="inline-actions">' +
          '      <button type="button" class="outline compact-btn" data-action="select-weak-target-students">一键勾选薄弱待强化学生</button>' +
          '      <button type="button" class="ghost compact-btn" data-action="select-all-target-students">全选</button>' +
          '      <button type="button" class="ghost compact-btn" data-action="clear-target-students">清空</button>' +
          "    </div>" +
          "  </div>" +
          '  <div class="kp-select-grid">' +
          (pubRoster.length === 0
            ? '<span class="muted" style="font-size:12px">当前课程暂无名单样本，可在「名单与算力」导入教务名单。</span>'
            : pubRoster
                .map(function (stu) {
                  var isPicked = tStudents.indexOf(stu.studentNo) !== -1;
                  var isWeakStu = !!weakStuNoSet[stu.studentNo];
                  return (
                    '<button type="button" class="kp-check-pill' +
                    (isPicked ? " selected" : "") +
                    (isWeakStu ? " is-weak" : "") +
                    '" data-action="toggle-target-student" data-student-no="' +
                    escapeHtml(stu.studentNo) +
                    '">' +
                    (isPicked ? "✓ " : "") +
                    escapeHtml(stu.name) +
                    ' <span class="muted" style="font-size:10.5px">' +
                    escapeHtml(stu.className) +
                    "</span>" +
                    (isWeakStu ? ' <span class="badge warning" style="font-size:10px;padding:1px 4px">薄弱</span>' : "") +
                    "</button>"
                  );
                })
                .join("")) +
          "  </div>" +
          "</div>"
        : "") +
      "</div>";

    var deadlineFieldHtml =
      classes.length > 1
        ? '    <div class="field-gap">' +
          "      <label>各平行班截止时间</label>" +
          '      <div class="class-deadline-grid">' +
          classes
            .map(function (cls, idx) {
              var clsDl =
                (draft.classDeadlines && draft.classDeadlines[cls.id]) || draft.deadline || "2026-12-26 23:59";
              return (
                "<label>" +
                escapeHtml(cls.name) +
                " (" +
                escapeHtml(cls.code) +
                ")" +
                '  <input' +
                (idx === 0 ? ' id="pub-deadline"' : "") +
                ' class="mono class-deadline-input" data-class-id="' +
                escapeHtml(cls.id) +
                '" value="' +
                escapeHtml(clsDl) +
                '" placeholder="例如 2026-12-26 23:59">' +
                "</label>"
              );
            })
            .join("") +
          "      </div>" +
          "    </div>"
        : '      <label>截止时间' +
          '        <input id="pub-deadline" class="mono" value="' +
          escapeHtml(draft.deadline) +
          '" placeholder="例如 2026-12-26 23:59">' +
          "      </label>";

    var mdSectionBody = draft.mdPreviewMode
      ? '<div class="panel" style="padding:16px;background:#fcfdff;min-height:240px;margin-bottom:0">' +
        renderRichMarkdown(draft.descriptionMd) +
        "</div>"
      : '<textarea id="pub-desc" style="min-height:240px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;line-height:1.55" placeholder="输入作业正文说明，支持 ## 标题、列表、表格、```代码块``` 等 Markdown 格式...">' +
        escapeHtml(draft.descriptionMd) +
        "</textarea>";

    var attachChipsHtml =
      attachments.length === 0
        ? '<p class="muted" style="font-size:12.5px;margin:0">暂未添加附件，可上传课件、任务书、初始代码包或数据文件。</p>'
        : '<div class="attachment-chip-list">' +
          attachments
            .map(function (name, idx) {
              return (
                '<span class="attachment-chip-item">' +
                '  <span class="mono">' +
                escapeHtml(name) +
                "</span>" +
                '  <button type="button" class="attachment-chip-remove" data-action="builder-remove-attach" data-idx="' +
                idx +
                '" aria-label="移除附件">×</button>' +
                "</span>"
              );
            })
            .join("") +
          "</div>";

    var formActionsHtml = isPublishedEdit
      ? '<button type="button" class="ghost" data-action="cancel-publish-edit">取消</button>' +
        (editingObj && editingObj.status === "closed"
          ? '<button type="button" class="outline" data-action="reopen-published-assignment">保存并重新开放收集</button>'
          : "") +
        '<button type="button" class="primary" data-action="confirm-publish-assignment">保存修改</button>'
      : '<button type="button" class="ghost" data-action="cancel-publish-edit">取消</button>' +
        '<button type="button" class="outline" data-action="save-draft-assignment">保存为草稿</button>' +
        '<button type="button" class="primary" data-action="confirm-publish-assignment">正式发布开放</button>';

    return (
      "<div>" +
      '  <div class="detail-breadcrumb-bar">' +
      '    <div class="detail-breadcrumb-left">' +
      '      <nav class="breadcrumb-trail" aria-label="布置作业面包屑">' +
      '        <button type="button" class="breadcrumb-link" data-action="back-to-courses">课程管理</button>' +
      '        <span class="breadcrumb-sep">/</span>' +
      '        <button type="button" class="breadcrumb-link" data-action="back-to-course">' +
      escapeHtml(cleanCourseTitle(course.name)) +
      "</button>" +
      '        <span class="breadcrumb-sep">/</span>' +
      '        <span class="breadcrumb-current">' +
      builderHeading +
      "</span>" +
      "      </nav>" +
      "    </div>" +
      "  </div>" +
      '  <div class="page-head">' +
      "    <div>" +
      "      <h2>" +
      builderHeading +
      "</h2>" +
      '      <p class="muted">' +
      escapeHtml(cleanCourseTitle(course.name)) +
      " · 可先存为草稿按教学进度排期，正式发布后自动推送至已加入学生 DSH</p>" +
      "    </div>" +
      '    <div class="inline-actions">' +
      "    </div>" +
      "  </div>" +
      (state.lastDraftedByAssistant
        ? '<div class="notice" style="margin-top:0;margin-bottom:14px"><strong>已由右侧教学助教填入 4 字段实验草稿</strong>，可在下方微调，或在右侧自由对话框说「降低难度」「禁用 STL」继续修改。</div>'
        : "") +
      nodePromptBarHtml +
      '  <section class="panel publish-form-panel">' +
      (classes.length > 1
        ? '    <div>' +
          '      <label>作业标题' +
          '        <input id="pub-title" maxlength="100" value="' +
          escapeHtml(draft.title) +
          '" placeholder="例如：实验 7：循环队列与广度优先搜索">' +
          "      </label>" +
          "    </div>" +
          deadlineFieldHtml
        : '    <div class="form-grid">' +
          '      <label>作业标题' +
          '        <input id="pub-title" maxlength="100" value="' +
          escapeHtml(draft.title) +
          '" placeholder="例如：实验 7：循环队列与广度优先搜索">' +
          "      </label>" +
          deadlineFieldHtml +
          "    </div>") +
      targetScopeHtml +
      '    <div class="field-gap">' +
      '      <label for="pub-desc">作业正文（统一 Markdown 多题格式）</label>' +
      '      <div class="md-toolbar">' +
      '        <div class="inline-actions">' +
      '          <button type="button" class="outline compact-btn" data-action="builder-md-insert" data-snippet="problem">＋ 插入新题目（题目 ' +
      nextProblemNum +
      "）</button>" +
      '          <button type="button" class="outline compact-btn" data-action="builder-md-insert" data-snippet="heading">插入章节标题</button>' +
      '          <button type="button" class="outline compact-btn" data-action="builder-md-insert" data-snippet="code">插入代码块</button>' +
      '          <button type="button" class="outline compact-btn" data-action="builder-md-insert" data-snippet="table">插入表格</button>' +
      "        </div>" +
      '        <div class="ph-sorts" role="tablist" aria-label="正文视图切换">' +
      '          <button type="button" class="ph-sort' +
      (!draft.mdPreviewMode ? " active" : "") +
      '" data-action="builder-toggle-md-preview" data-preview="0">编辑正文</button>' +
      '          <button type="button" class="ph-sort' +
      (draft.mdPreviewMode ? " active" : "") +
      '" data-action="builder-toggle-md-preview" data-preview="1">预览排版</button>' +
      "        </div>" +
      "      </div>" +
      mdSectionBody +
      "    </div>" +
      '    <div class="field-gap">' +
      "      <label>附件</label>" +
      '      <div class="attachment-upload-box">' +
      '        <div class="attachment-upload-head">' +
      '          <div class="inline-actions">' +
      '            <input type="file" id="pub-attach-file" multiple style="display:none">' +
      '            <button type="button" class="outline compact-btn" data-action="builder-pick-attach">上传附件</button>' +
      '            <button type="button" class="ghost compact-btn" data-action="builder-add-sample-attach">+ 添加示例附件</button>' +
      "          </div>" +
      '          <span class="muted" style="font-size:12px">支持课件、任务书、压缩包或代码文件，学生在 DSH 直接下载</span>' +
      "        </div>" +
      attachChipsHtml +
      "      </div>" +
      "    </div>" +
      '    <div class="modal-actions" style="margin-top:20px">' +
      formActionsHtml +
      "    </div>" +
      "  </section>" +
      "</div>"
    );
  }

  /* ==================== Teacher Level 3: 单次作业详情 (整体报告 + 学生提交与过程明细) ==================== */
  function renderTeacherAssignmentDetail() {
    var course = getCourse(state.selectedCourseId);
    var courseAssignments = getCourseAssignments(state.selectedCourseId);
    var assignment = getSelectedAssignment();
    if (!assignment) {
      return (
        "<div>" +
        '  <div class="detail-breadcrumb-bar">' +
        '    <div class="detail-breadcrumb-left">' +
        '      <button type="button" class="ghost compact-btn" data-action="back-to-course">← 返回本课作业</button>' +
        "    </div>" +
        "  </div>" +
        '  <div class="panel empty-state">当前课程暂无作业。</div>' +
        "</div>"
      );
    }

    var assignmentOptions = courseAssignments
      .map(function (a) {
        return (
          '<option value="' +
          escapeHtml(a.id) +
          '"' +
          (a.id === assignment.id ? " selected" : "") +
          ">" +
          escapeHtml(a.title) +
          "</option>"
        );
      })
      .join("");

    var clusters = assignment.topicClusters || [];
    var maxTurns = clusters.reduce(function (mx, c) {
      return Math.max(mx, c.turnCount || 0);
    }, 1);

    var clustersHtml =
      clusters.length === 0
        ? '<p class="muted">暂无足够过程数据生成共性薄弱诊断。</p>'
        : clusters
            .map(function (tc, idx) {
              var pct = Math.max(8, Math.round(((tc.turnCount || 0) / maxTurns) * 100));
              var barCls = idx === 0 ? "high" : "mid";
              return (
                '<div style="padding:10px 0;border-bottom:1px solid var(--line)">' +
                '  <div class="flex-between" style="flex-wrap:wrap;margin-bottom:6px">' +
                '    <div><span class="rank">' +
                (idx + 1) +
                "</span><strong>" +
                escapeHtml(tc.title) +
                "</strong></div>" +
                '    <span class="muted" style="font-size:12px">涉及 ' +
                (tc.studentCount || 0) +
                " 人 · 反复卡壳 / 强依赖 " +
                (tc.highRepeatStudents || 0) +
                " 人</span>" +
                "  </div>" +
                '  <div class="bar-track" style="margin-bottom:5px"><i class="bar ' +
                barCls +
                '" style="width:' +
                pct +
                '%"></i></div>' +
                '  <div class="muted" style="font-size:12px">' +
                escapeHtml(tc.summary) +
                "</div>" +
                "</div>"
              );
            })
            .join("");

    var bd = getAssignmentBehaviorCounts(assignment);
    var bOrder = ["self_decompose", "iterative_refine", "high_repeat_long", "minimal_or_zero_trace"];
    var maxBCount = bOrder.reduce(function (mx, k) {
      return Math.max(mx, bd[k] || 0);
    }, 1);

    var solidCount = (bd.self_decompose || 0) + (bd.iterative_refine || 0);
    var weakCount = bd.high_repeat_long || 0;
    var suspectCount = bd.minimal_or_zero_trace || 0;
    var submittedTotal =
      assignment.submittedCount || solidCount + weakCount + suspectCount;
    var solidPct = submittedTotal > 0 ? Math.round((solidCount / submittedTotal) * 100) : 0;

    var activityBarsHtml = bOrder
      .map(function (key) {
        var meta = DATA.behaviorMeta[key];
        var cnt = bd[key] || 0;
        var pct = Math.round((cnt / maxBCount) * 100);
        var active = state.detailQuickFilter === key;
        return (
          '<button type="button" class="activity-row is-clickable' +
          (active ? " active" : "") +
          '" data-action="toggle-behavior" data-behavior="' +
          escapeHtml(key) +
          '">' +
          "  <span>" +
          escapeHtml(meta.shortLabel) +
          "</span>" +
          '  <div class="bar-track"><i class="bar ' +
          escapeHtml(meta.tone) +
          '" style="width:' +
          pct +
          '%"></i></div>' +
          "  <b>" +
          cnt +
          "</b>" +
          "</button>"
        );
      })
      .join("");

    var suggestionsHtml = (assignment.teachingSuggestions || [])
      .map(function (sg) {
        return '<div class="reward-history-card" style="font-size:12.5px;line-height:1.55">' + escapeHtml(sg) + "</div>";
      })
      .join("");

    var info = getAssignmentLifecycleInfo(assignment);
    var detailTab = state.assignmentDetailTab === "report" ? "report" : "grading";
    state.assignmentDetailTab = detailTab;
    var subsList = assignment.submissions || [];
    var scoreSamples = subsList.map(function (s) {
      return Number(getOrDeriveAssessment(s, assignment, course).suggestedScore) || 0;
    });
    var avgSuggestedScore =
      scoreSamples.length > 0
        ? Math.round(
            scoreSamples.reduce(function (a, b) {
              return a + b;
            }, 0) / scoreSamples.length
          )
        : null;
    var normalPendingTopCnt = subsList.filter(function (s) {
      if (s.gradedStatus === "graded") return false;
      var aObj = getOrDeriveAssessment(s, assignment, course);
      return !(aObj && aObj.needsTeacherReview);
    }).length;
    var needsReviewTopCnt = subsList.filter(function (s) {
      if (s.gradedStatus === "graded") return false;
      var aObj = getOrDeriveAssessment(s, assignment, course);
      return !!(aObj && aObj.needsTeacherReview);
    }).length;
    var lockedTopCnt = subsList.filter(function (s) {
      return s.gradedStatus === "graded";
    }).length;

    var isTaGraded = !!assignment.taGraded;
    var defaultTplText =
      (DATA.rubricTemplates && DATA.rubricTemplates[0] && DATA.rubricTemplates[0].text) ||
      "功能与边界占 60 分，内存释放与安全占 25 分，排错思考参考 15 分；若全程 0 轮对话但代码完整，按代码质量给参考分并标记【需老师复核】，不因无对话直接扣分。";
    var currentRubricText = assignment.teacherRubricText || defaultTplText;
    var rubricTplButtonsHtml = (DATA.rubricTemplates || [])
      .map(function (tpl) {
        var isActiveTpl = currentRubricText.trim() === String(tpl.text || "").trim();
        return (
          '<button type="button" class="ph-cat' +
          (isActiveTpl ? " active" : "") +
          '" data-action="apply-rubric-tpl" data-tpl-id="' +
          escapeHtml(tpl.id) +
          '">' +
          escapeHtml(tpl.label) +
          "</button>"
        );
      })
      .join("");

    var rubricPanelHtml =
      !isTaGraded || state.rubricEditorOpen
        ? '<section class="ta-rubric-panel">' +
          '  <div class="flex-between" style="flex-wrap:wrap;gap:8px">' +
          '    <div class="flex-gap">' +
          '      <strong style="font-size:14.5px">' +
          (isTaGraded ? "调整本次助教初评标准并发给助教重评" : "第一步：设定本次助教初评标准") +
          "</strong>" +
          '      <span class="badge ' +
          (isTaGraded ? "active" : "skipped") +
          '">' +
          (isTaGraded ? "已初评 · 可调整重评" : "待启动助教初评") +
          "</span>" +
          "    </div>" +
          (isTaGraded || info.stage === "collecting"
            ? '<button type="button" class="ghost compact-btn" data-action="toggle-rubric-editor">收起标准面板</button>'
            : '<span class="muted" style="font-size:12px">点击启动后将把本标准自动拼为提示词发给右侧自由对话助教执行批改</span>') +
          "  </div>" +
          '  <div class="rubric-tpl-bar">' +
          '    <span class="muted" style="font-size:12px">常用标准模板：</span>' +
          rubricTplButtonsHtml +
          "  </div>" +
          '  <textarea id="ta-rubric-textarea" rows="3" style="width:100%;margin-top:6px" placeholder="用自然语言写清评分权重、内存/边界红线、0 轮对话是否标记复核等要求...">' +
          escapeHtml(currentRubricText) +
          "</textarea>" +
          '  <div class="flex-between" style="margin-top:10px;flex-wrap:wrap;gap:10px">' +
          '    <span class="muted" style="font-size:12px">已锁定最终分（' +
          lockedTopCnt +
          " 人）在重评时自动保留不被覆盖</span>" +
          '    <div class="inline-actions">' +
          (isTaGraded
            ? '<button type="button" class="primary" data-action="run-ta-initial-grading">按新标准发给助教重评</button>'
            : '<button type="button" class="primary" data-action="run-ta-initial-grading">🤖 生成初评指令发给助教批改</button>') +
          "    </div>" +
          "  </div>" +
          "</section>"
        : '<section class="ta-rubric-panel collapsed">' +
          '  <div style="flex:1;min-width:240px;font-size:12.5px">' +
          '    <span class="badge active" style="margin-right:8px">已按老师标准初评</span>' +
          '    <span class="muted">' +
          escapeHtml(currentRubricText) +
          "</span>" +
          "  </div>" +
          '  <div class="inline-actions">' +
          '    <button type="button" class="outline compact-btn" data-action="toggle-rubric-editor">调整标准重评</button>' +
          "  </div>" +
          "</section>";

    var reportOverviewStatsHtml = isTaGraded
      ? '  <div class="stats admin-overview-stats">' +
        '    <div class="stat-card">' +
        "      <span>定分进度</span>" +
        '      <strong class="metric-value">' +
        lockedTopCnt +
        " / " +
        subsList.length +
        "</strong>" +
        "      <small>已交原始样本 " +
        subsList.length +
        " 份</small>" +
        "    </div>" +
        '    <div class="stat-card accent">' +
        "      <span>全班助教初评均分</span>" +
        '      <strong class="metric-value">' +
        (avgSuggestedScore !== null ? avgSuggestedScore + " 分" : "—") +
        "</strong>" +
        "      <small>" +
        (info.avgLockedScore !== null ? "已锁定均分 " + info.avgLockedScore + " 分" : "待教师定分") +
        "</small>" +
        "    </div>" +
        '    <div class="stat-card">' +
        "      <span>① 待确认 · 常规卷</span>" +
        '      <strong class="metric-value">' +
        normalPendingTopCnt +
        " 人</strong>" +
        "      <small>符合标准且无存疑，可一键确认</small>" +
        "    </div>" +
        '    <div class="stat-card">' +
        "      <span>② 需老师复核</span>" +
        '      <strong class="metric-value">' +
        needsReviewTopCnt +
        " 人</strong>" +
        "      <small>0 对话或触发红线，建议人工复核</small>" +
        "    </div>" +
        "  </div>"
      : "";

    var specAttachList = assignment.attachments || [];
    var specDetailsHtml =
      '<details class="import-spec">' +
      "  <summary>查看作业题目与附件" +
      (specAttachList.length > 0 ? "（" + specAttachList.length + " 个附件）" : "") +
      "</summary>" +
      '  <div class="import-spec-body">' +
      (specAttachList.length > 0
        ? '<div class="notice" style="margin-top:0;margin-bottom:12px">' +
          '  <strong>作业附件：</strong>' +
          '  <div class="flex-gap" style="margin-top:6px">' +
          specAttachList
            .map(function (att) {
              return '<span class="doc-chip mono">' + escapeHtml(att) + "</span>";
            })
            .join(" ") +
          "  </div>" +
          "</div>"
        : "") +
      renderRichMarkdown(assignment.descriptionMd || assignment.description || "") +
      "  </div>" +
      "</details>";

    var detailTabsHtml =
      '<div class="course-primary-tabs" role="tablist" aria-label="作业详情双视图切换" style="margin-top:6px">' +
      '  <button type="button" class="course-primary-tab' +
      (detailTab === "grading" ? " active" : "") +
      '" data-action="switch-assignment-tab" data-tab="grading">提交与批改 (' +
      (isTaGraded
        ? "已定分 " + info.lockedCnt + "/" + info.subsTotal
        : "已交 " + (assignment.submittedCount || 0) + "/" + (assignment.linkedCount || 0)) +
      ")</button>" +
      '  <button type="button" class="course-primary-tab' +
      (detailTab === "report" ? " active" : "") +
      '" data-action="switch-assignment-tab" data-tab="report">全班学情报告</button>' +
      "</div>";

    var tabBodyHtml = "";
    if (detailTab === "report") {
      if (!isTaGraded) {
        tabBodyHtml =
          '<section class="panel" style="padding:28px 24px">' +
          '  <h3 style="margin:0 0 8px">全班整体学情与共性错因报告</h3>' +
          '  <p class="muted" style="margin:0 0 16px;max-width:640px;line-height:1.6">当前尚未启动助教初评。按您的评分标准启动初评后，系统将自动聚合全班高频卡点聚类、DSH 协作行为分布与课堂讲评抽查建议。</p>' +
          '  <button type="button" class="primary" data-action="go-start-rubric-grading">前往设定标准并启动助教初评 →</button>' +
          "</section>";
      } else {
        var om = assignment.objectiveMetrics || {};
        var covPct = assignment.linkedCount > 0 ? Math.round(((assignment.submittedCount || 0) / assignment.linkedCount) * 100) : 0;
        tabBodyHtml =
          '<section class="panel">' +
          '  <div class="panel-head">' +
          '    <div><h3>全班整体学情与共性错因报告</h3></div>' +
          '    <div class="inline-actions">' +
          '      <button type="button" class="outline compact-btn" data-action="ta-grading-followup-report">🤖 让助教生成讲评与抽查建议</button>' +
          "    </div>" +
          "  </div>" +
          '  <div class="reward-preview-summary" style="margin-bottom:14px">' +
          escapeHtml(assignment.objectiveReportSummary || "已完成全班提交过程与源码聚类分析。") +
          "</div>" +
          '  <div class="stats admin-overview-stats">' +
          '    <div class="stat-card"><span>提交覆盖率</span><strong class="metric-value">' +
          covPct +
          "%</strong><small>已交 " +
          (assignment.submittedCount || 0) +
          " / " +
          (assignment.linkedCount || 0) +
          " 人</small></div>" +
          '    <div class="stat-card accent"><span>自主 / 迭代掌握占比</span><strong class="metric-value">' +
          solidPct +
          "%</strong><small>扎实 " +
          (bd.self_decompose || 0) +
          " · 迭代 " +
          (bd.iterative_refine || 0) +
          " 人</small></div>" +
          '    <div class="stat-card"><span>中位对话轮数与耗时</span><strong class="metric-value">' +
          (om.medianTurns || 0) +
          " 轮</strong><small>平均耗时 " +
          (om.avgDurationMinutes || 0) +
          " 分钟</small></div>" +
          '    <div class="stat-card"><span>高频受阻与过程存疑</span><strong class="metric-value">' +
          ((om.highRepeatCount || weakCount) + (om.zeroOrMinimalTraceCount || suspectCount)) +
          " 人</strong><small>强依赖 " +
          (om.highRepeatCount || weakCount) +
          " · 存疑 " +
          (om.zeroOrMinimalTraceCount || suspectCount) +
          " 人</small></div>" +
          "  </div>" +
          '  <div class="diagnostic-split-grid">' +
          "    <div>" +
          '      <h4 style="margin:0 0 8px;font-size:13.5px;font-weight:700">高频提问与共性卡点聚类</h4>' +
          clustersHtml +
          "    </div>" +
          "    <div>" +
          '      <h4 style="margin:0 0 10px;font-size:13.5px;font-weight:700">DSH 协作行为分布</h4>' +
          '      <div class="activity-bars">' +
          activityBarsHtml +
          "      </div>" +
          '      <h4 class="section-title">课堂讲评与抽查建议</h4>' +
          '      <div class="reward-history-list">' +
          suggestionsHtml +
          "      </div>" +
          "    </div>" +
          "  </div>" +
          "</section>";
      }
    } else {
      var stageBannerHtml = "";
      var showRubricAndCardsHtml = "";
      if (info.stage === "collecting" && !isTaGraded && !state.rubricEditorOpen) {
        stageBannerHtml =
          '<div class="collecting-banner">' +
          '  <div style="flex:1;min-width:260px;font-size:13px">' +
          '    <strong>当前处于「收集中」阶段</strong> · 已收到 <strong class="mono">' +
          (assignment.submittedCount || 0) +
          '</strong> 份原始材料（进行中草稿 ' +
          (assignment.draftCount || 0) +
          " 人），建议截止收齐后再统一批改。" +
          "  </div>" +
          '  <div class="inline-actions">' +
          '    <button type="button" class="outline compact-btn" data-action="toggle-rubric-editor">提前试跑助教初评</button>' +
          '    <button type="button" class="primary compact-primary" data-action="close-and-start-grading" data-assignment-id="' +
          escapeHtml(assignment.id) +
          '">截止收集并去批改 →</button>' +
          "  </div>" +
          "</div>";
      } else {
        if (info.stage === "completed") {
          stageBannerHtml =
            '<div class="completed-banner">' +
            '  <div><strong>✓ 本次作业全部已交学生均已完成定分</strong>（均分 ' +
            (info.avgLockedScore !== null ? info.avgLockedScore : "--") +
            " 分），成绩已自动归入本课「作业成绩汇总」。</div>" +
            '  <button type="button" class="outline compact-btn" data-action="switch-assignment-tab" data-tab="report">查看全班学情报告 →</button>' +
            "</div>";
        }
        showRubricAndCardsHtml = rubricPanelHtml + reportOverviewStatsHtml;
      }

      tabBodyHtml =
        stageBannerHtml +
        showRubricAndCardsHtml +
        '  <section class="panel" id="eval-submissions-panel">' +
        renderUnifiedSubmissionsPanel(assignment) +
        "  </section>";
    }

    return (
      "<div>" +
      '  <div class="detail-breadcrumb-bar">' +
      '    <div class="detail-breadcrumb-left">' +
      '      <nav class="breadcrumb-trail" aria-label="作业详情导航">' +
      '        <button type="button" class="breadcrumb-link" data-action="back-to-courses">课程管理</button>' +
      '        <span class="breadcrumb-sep">/</span>' +
      '        <button type="button" class="breadcrumb-link" data-action="back-to-course">' +
      escapeHtml(cleanCourseTitle(course.name)) +
      "</button>" +
      '        <span class="breadcrumb-sep">/</span>' +
      '        <span class="breadcrumb-current">' +
      escapeHtml(assignment.title) +
      "</span>" +
      "      </nav>" +
      "    </div>" +
      '    <select class="compact-select" data-action="change-assignment" aria-label="快捷切换本课作业">' +
      assignmentOptions +
      "</select>" +
      "  </div>" +
      '  <div class="page-head">' +
      "    <div>" +
      "      <h2>" +
      escapeHtml(assignment.title) +
      ' <span class="badge ' +
      info.badgeCls +
      '" style="vertical-align:middle;margin-left:6px;font-size:12px">' +
      escapeHtml(info.label) +
      "</span></h2>" +
      '      <p class="muted">' +
      escapeHtml(cleanCourseTitle(course.name)) +
      " · 截止 " +
      escapeHtml(assignment.deadline || "未设") +
      " · 已交 " +
      assignment.submittedCount +
      " / " +
      assignment.linkedCount +
      " 人</p>" +
      "    </div>" +
      '    <div class="inline-actions">' +
      '      <button type="button" class="outline compact-btn" data-action="edit-draft-assignment" data-assignment-id="' +
      escapeHtml(assignment.id) +
      '" data-from="detail">编辑 / 延期</button>' +
      (info.stage === "collecting"
        ? '<button type="button" class="primary compact-primary" data-action="close-and-start-grading" data-assignment-id="' +
          escapeHtml(assignment.id) +
          '">截止收集并去批改 →</button>'
        : "") +
      '      <button type="button" class="outline compact-btn" data-action="export-csv">导出评估数据 CSV</button>' +
      "    </div>" +
      "  </div>" +
      specDetailsHtml +
      detailTabsHtml +
      tabBodyHtml +
      "</div>"
    );
  }

  function renderUnifiedSubmissionsPanel(assignment, diagParts) {
    var assignCourse = getCourse(assignment.courseId);
    var assignClasses = getCourseClasses(assignCourse);
    var grouped = buildUnifiedStudentRows(assignment);
    var total = grouped.all.length;
    var filtered = getFilteredUnifiedRows(assignment);
    var isTaGraded = !!assignment.taGraded;

    var evalClassSelectHtml =
      assignClasses.length > 1
        ? '<select class="compact-select" data-action="change-course-class-filter" aria-label="按平行班筛选学生">' +
          '  <option value="all"' +
          (state.courseClassFilter === "all" ? " selected" : "") +
          ">全部平行班</option>" +
          assignClasses
            .map(function (cls) {
              return (
                '<option value="' +
                escapeHtml(cls.id) +
                '"' +
                (state.courseClassFilter === cls.id ? " selected" : "") +
                ">" +
                escapeHtml(cls.name) +
                "</option>"
              );
            })
            .join("") +
          "</select>"
        : "";

    if (!isTaGraded) {
      var rawRowsHtml =
        filtered.length === 0
          ? '<tr><td colspan="6" class="muted">当前筛选条件下暂无学生提交记录。</td></tr>'
          : filtered
              .map(function (row, idx) {
                var sub = row.sub;
                var unsub = row.unsub;
                var materialHtml = '<span class="muted">—</span>';
                var statusHtml = '<span class="badge ' + row.badgeCls + '">' + escapeHtml(row.statusLabel) + "</span>";
                var finalGradeHtml = '<span class="muted">未定分</span>';

                if (sub) {
                  var stRaw = sub.objectiveStats || {};
                  var filesCntRaw =
                    stRaw.filesChangedCount ||
                    (sub.artifacts && sub.artifacts.files ? sub.artifacts.files.length : 0);
                  var turnsCntRaw = stRaw.turnsCount || 0;
                  materialHtml =
                    '<div class="flex-gap">' +
                    '  <span class="raw-material-pill">📄 ' +
                    filesCntRaw +
                    " 个文件</span>" +
                    '  <span class="raw-material-pill">💬 ' +
                    turnsCntRaw +
                    " 轮对话</span>" +
                    "</div>";
                  statusHtml =
                    sub.gradedStatus === "graded"
                      ? '<span class="badge active">已人工定分</span>'
                      : '<span class="badge skipped">待启动助教初评</span>';
                  finalGradeHtml =
                    sub.gradedStatus === "graded" && sub.teacherGrade !== null
                      ? '<span class="badge active">' + sub.teacherGrade + " 分 · 已锁定</span>"
                      : '<span class="muted">未定分</span>';
                } else if (unsub) {
                  materialHtml =
                    '<span class="muted" style="font-size:12px">' +
                    escapeHtml(unsub.lastActiveNote || "尚未提交") +
                    "</span>";
                }

                return (
                  "<tr>" +
                  '  <td><span class="rank">' +
                  (idx + 1) +
                  "</span></td>" +
                  '  <td style="white-space:nowrap">' +
                  '    <div style="font-weight:650">' +
                  escapeHtml(row.name) +
                  "</div>" +
                  '    <div class="muted mono" style="font-size:11px">' +
                  escapeHtml(row.studentNo + " · " + row.className) +
                  "</div>" +
                  "  </td>" +
                  "  <td>" +
                  materialHtml +
                  "</td>" +
                  "  <td>" +
                  statusHtml +
                  "</td>" +
                  "  <td>" +
                  finalGradeHtml +
                  "</td>" +
                  '  <td class="act-col"><button type="button" class="outline compact-btn" data-action="open-detail-modal" data-student-id="' +
                  escapeHtml(row.studentId) +
                  '">查看原始材料</button></td>' +
                  "</tr>"
                );
              })
              .join("");

      return (
        '    <div class="panel-head">' +
        '      <div><h3>待批改原始提交 <span class="panel-count-tag">' +
        filtered.length +
        " / " +
        total +
        " 人</span></h3></div>" +
        '      <div class="inline-actions">' +
        evalClassSelectHtml +
        '        <div class="toolbar-search-box">' +
        '          <input id="eval-search-input" placeholder="搜索姓名 / 学号 / 班级" value="' +
        escapeHtml(state.detailSearchQuery) +
        '">' +
        '          <button type="button" class="outline" data-action="eval-search-btn">搜索</button>' +
        "        </div>" +
        "      </div>" +
        "    </div>" +
        '    <div class="table-scroll">' +
        '      <table class="data-table">' +
        "        <thead>" +
        "          <tr>" +
        "            <th>#</th>" +
        "            <th>学生 / 教学班</th>" +
        "            <th>学生原始提交材料</th>" +
        "            <th>助教初评状态</th>" +
        "            <th>教师最终定分</th>" +
        '            <th class="act-col">操作</th>' +
        "          </tr>" +
        "        </thead>" +
        "        <tbody>" +
        rawRowsHtml +
        "        </tbody>" +
        "      </table>" +
        "    </div>"
      );
    }

    var allForCounts = grouped.all.filter(function (row) {
      if (assignCourse && state.courseClassFilter !== "all") {
        return studentMatchesClass(row.className, assignCourse, state.courseClassFilter);
      }
      return true;
    });

    var normalPendingCnt = 0;
    var needsReviewCnt = 0;
    var lockedCnt = 0;
    var unsubCnt = 0;

    allForCounts.forEach(function (row) {
      if (!row.sub) {
        unsubCnt += 1;
        return;
      }
      if (row.sub.gradedStatus === "graded") {
        lockedCnt += 1;
        return;
      }
      var aCnt = getOrDeriveAssessment(row.sub, assignment, assignCourse);
      if (aCnt && aCnt.needsTeacherReview) needsReviewCnt += 1;
      else normalPendingCnt += 1;
    });

    var curBucket = state.evalBucket || "all";
    var validBuckets = ["all", "normal_pending", "needs_review", "locked", "unsubmitted"];
    if (validBuckets.indexOf(curBucket) === -1) {
      curBucket = "all";
      state.evalBucket = "all";
    }
    var bucketTabs = [
      { key: "all", label: "全部 (" + allForCounts.length + ")" },
      { key: "normal_pending", label: "① 待确认 · 常规卷 (" + normalPendingCnt + ")" },
      { key: "needs_review", label: "② 需老师复核 (" + needsReviewCnt + ")" },
      { key: "locked", label: "已锁定最终分 (" + lockedCnt + ")" },
      { key: "unsubmitted", label: "未提交 (" + unsubCnt + ")" }
    ];

    var bucketTabsHtml = bucketTabs
      .map(function (b) {
        var active = curBucket === b.key;
        return (
          '<button type="button" class="ph-sort' +
          (active ? " active" : "") +
          '" data-action="set-eval-bucket" data-bucket="' +
          b.key +
          '">' +
          escapeHtml(b.label) +
          "</button>"
        );
      })
      .join("");

    var hasActiveFilter =
      curBucket !== "all" ||
      state.detailQuickFilter !== "all" ||
      state.topicFilter !== "all" ||
      state.courseClassFilter !== "all" ||
      state.detailSearchQuery.trim() !== "";
    var regradedIds = state.regradedAssignmentId === assignment.id ? state.regradedStudentIds || [] : [];

    var rowsHtml =
      filtered.length === 0
        ? '<tr><td colspan="7" class="muted">当前分组或筛选条件下暂无学生记录。</td></tr>'
        : filtered
            .map(function (row, idx) {
              var sub = row.sub;
              var unsub = row.unsub;
              var statusMasteryCell =
                '<span class="badge ' + row.badgeCls + '">' + escapeHtml(row.statusLabel) + "</span>";
              var aiScoreCell = '<span class="muted">—</span>';
              var reasonCell = '<span class="muted">—</span>';
              var gradeCell = '<span class="muted">—</span>';
              var isRegradedRow = sub && regradedIds.indexOf(sub.studentId) !== -1;

              if (sub) {
                var assess = getOrDeriveAssessment(sub, assignment, assignCourse);
                var sScore = assess && assess.suggestedScore !== undefined ? assess.suggestedScore : 80;
                var mTone = (assess && assess.mastery && assess.mastery.tone) || "blue";
                var mLevel = (assess && assess.mastery && assess.mastery.level) || "基本掌握";
                var isNeedsReview = !!(assess && assess.needsTeacherReview);
                var isLocked = sub.gradedStatus === "graded";
                var isWarnScore = isNeedsReview || mTone === "red" || sScore < 70;
                var hasDelta =
                  assess &&
                  assess.prevSuggestedScore !== undefined &&
                  assess.prevSuggestedScore !== null &&
                  Number(assess.prevSuggestedScore) !== Number(sScore);

                var bMeta = (DATA.behaviorMeta && DATA.behaviorMeta[sub.behaviorType]) || {
                  shortLabel: mLevel,
                  tone: mTone
                };

                if (isLocked) {
                  statusMasteryCell = '<span class="badge active">已锁定最终分</span>';
                } else if (isNeedsReview) {
                  statusMasteryCell = '<span class="badge warn">需老师复核</span>';
                } else {
                  statusMasteryCell =
                    '<span class="badge ' +
                    behaviorBadgeCls(bMeta.tone || mTone) +
                    '">' +
                    escapeHtml(bMeta.shortLabel) +
                    "</span>";
                }

                aiScoreCell =
                  '<div class="score-cell-inline">' +
                  '  <span class="' +
                  (isWarnScore ? "score-chip-warn" : "score-chip-ai") +
                  ' mono">' +
                  sScore +
                  " 分</span>" +
                  (hasDelta
                    ? '  <span class="score-delta-tag">' +
                      assess.prevSuggestedScore +
                      "→" +
                      sScore +
                      "</span>"
                    : isNeedsReview && !isLocked
                    ? '  <span class="muted" style="font-size:10.5px">需老师复核</span>'
                    : "") +
                  "</div>";

                var reasonText =
                  (assess && assess.scoreReason) ||
                  (assess && assess.summary) ||
                  sub.primaryTopic ||
                  "按老师设定标准完成初评";
                reasonCell =
                  '<div style="font-size:12px;line-height:1.45;color:var(--ink);max-width:270px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden" title="' +
                  escapeHtml(reasonText) +
                  '">' +
                  escapeHtml(reasonText) +
                  "</div>";

                gradeCell =
                  isLocked && sub.teacherGrade !== null
                    ? '<span class="badge active">' + sub.teacherGrade + " 分 · 已锁定</span>"
                    : '<button type="button" class="outline compact-btn" data-action="adopt-suggested-score" data-student-id="' +
                      escapeHtml(row.studentId) +
                      '">采纳 ' +
                      sScore +
                      " 分</button>";
              } else if (unsub) {
                reasonCell =
                  '<span class="muted" style="font-size:12px">' +
                  escapeHtml(unsub.lastActiveNote || "—") +
                  "</span>";
              }

              return (
                "<tr" +
                (isRegradedRow ? ' class="row-regraded-flash"' : "") +
                ">" +
                '  <td><span class="rank">' +
                (idx + 1) +
                "</span></td>" +
                '  <td style="white-space:nowrap">' +
                '    <div style="font-weight:650">' +
                escapeHtml(row.name) +
                "</div>" +
                '    <div class="muted mono" style="font-size:11px">' +
                escapeHtml(row.studentNo + " · " + row.className) +
                "</div>" +
                "  </td>" +
                "  <td>" +
                statusMasteryCell +
                "</td>" +
                "  <td>" +
                aiScoreCell +
                "</td>" +
                "  <td>" +
                reasonCell +
                "</td>" +
                "  <td>" +
                gradeCell +
                "</td>" +
                '  <td class="act-col"><button type="button" class="outline compact-btn" data-action="open-detail-modal" data-student-id="' +
                escapeHtml(row.studentId) +
                '">审阅 / 定分</button></td>' +
                "</tr>"
              );
            })
            .join("");

    return (
      '    <div class="panel-head">' +
      "      <div>" +
      '        <h3>助教初评成绩单 <span class="panel-count-tag">' +
      filtered.length +
      " / " +
      allForCounts.length +
      " 人</span></h3>" +
      "      </div>" +
      '      <div class="inline-actions">' +
      (hasActiveFilter
        ? '<button type="button" class="outline compact-btn" data-action="clear-eval-filters">清除筛选</button>'
        : "") +
      '        <button type="button" class="primary compact-primary" data-action="batch-adopt-normal"' +
      (normalPendingCnt === 0 ? " disabled" : "") +
      ">一键确认本组建议分 (" +
      normalPendingCnt +
      " 人)</button>" +
      "      </div>" +
      "    </div>" +
      '    <div class="member-toolbar">' +
      '      <div class="inline-actions">' +
      '        <div class="ph-sorts" role="tablist" aria-label="批改分组筛选">' +
      bucketTabsHtml +
      "        </div>" +
      evalClassSelectHtml +
      "      </div>" +
      '      <div class="toolbar-search-box">' +
      '        <input id="eval-search-input" placeholder="搜索姓名 / 学号 / 班级" value="' +
      escapeHtml(state.detailSearchQuery) +
      '">' +
      '        <button type="button" class="outline" data-action="eval-search-btn">搜索</button>' +
      "      </div>" +
      "    </div>" +
      '    <div class="table-scroll">' +
      '      <table class="data-table">' +
      "        <thead>" +
      "          <tr>" +
      "            <th>#</th>" +
      "            <th>学生</th>" +
      "            <th>初评状态 / 掌握度</th>" +
      "            <th>AI 建议分</th>" +
      "            <th>助教初评依据</th>" +
      "            <th>教师最终分</th>" +
      '            <th class="act-col">操作</th>' +
      "          </tr>" +
      "        </thead>" +
      "        <tbody>" +
      rowsHtml +
      "        </tbody>" +
      "      </table>" +
      "    </div>"
    );
  }

  /* ==================== Spacious 3-Pane Student DSH View (Preserved Intact) ==================== */
  function renderDshLoginOverlay() {
    var st = state.dshData.student || state.platformMeta.currentStudent;
    return (
      '<div class="dsh-login-overlay">' +
      '  <div class="brand-mark">AI</div>' +
      '  <p class="eyebrow" style="margin-top:16px">CAMPUS DSH LOGIN</p>' +
      '  <h2 style="margin:0 0 8px;font-size:26px;letter-spacing:-0.4px;text-align:center">登录校园定制版 DSH，直连个人额度与课程作业</h2>' +
      '  <div class="brand-powered-hero" style="margin:4px auto 12px">华中科技大学校园定制版 · Powered by 浣溪 Labs</div>' +
      '  <p class="muted" style="margin:0 0 22px;text-align:center">使用校园邮箱登录，自动关联个人 Token 额度与已加入课程的全部作业</p>' +
      '  <div class="login-card">' +
      '    <div class="field-group">' +
      '      <label for="dsh-login-id">校园邮箱</label>' +
      '      <input id="dsh-login-id" type="email" autocomplete="email" class="mono" placeholder="请输入校园邮箱" value="' +
      escapeHtml(st.email || "2025001018@mail.hust.edu.cn") +
      '">' +
      "    </div>" +
      '    <div class="field-group">' +
      '      <label for="dsh-login-pw">登录密码</label>' +
      '      <input id="dsh-login-pw" type="password" autocomplete="current-password" value="••••••••••••">' +
      "    </div>" +
      '    <button type="button" class="primary full" data-action="dsh-confirm-login">邮箱登录并同步课程作业</button>' +
      '    <button type="button" class="text-btn center-link" style="width:100%" data-action="dsh-cancel-login">返回工作区</button>' +
      '    <p class="muted" style="font-size:11.5px;text-align:center;margin:14px 0 0;line-height:1.6">个人 Token 余额由校园行校外端平台统一托管，登录后自动同步已加入课程的答疑室与实验作业。</p>' +
      "  </div>" +
      "</div>"
    );
  }

  function renderDshStudentView() {
    var dsh = state.dshData;
    var wss = dsh.workspaces || [];
    var activeWs = getActiveDshWorkspace();
    var student = dsh.student || state.platformMeta.currentStudent;
    var isQaWs = !!(activeWs && activeWs.mode === "qa");

    var joinedCourses = state.courses.filter(function (c) {
      return c.studentDshJoined;
    });
    joinedCourses.forEach(function (c) {
      ensureCourseQaWorkspace(c);
    });

    var courseWss = wss.filter(function (w) {
      if (w.mode === "qa") return true;
      var aObj = w.assignmentId ? findAssignmentById(w.assignmentId) : null;
      return !aObj || aObj.status !== "draft";
    });

    var sidebarCourseGroupsHtml = joinedCourses
      .map(function (c) {
        var cWss = courseWss
          .filter(function (w) {
            return w.courseId === c.id;
          })
          .sort(function (a, b) {
            if (a.mode === "qa" && b.mode !== "qa") return -1;
            if (a.mode !== "qa" && b.mode === "qa") return 1;
            return 0;
          });
        var shortCourseTitle = c.name.replace(/[《》]/g, "").replace(/计算机及程序设计基础（C\+\+）/, "C++ 基础");
        var itemsHtml =
          cWss.length === 0
            ? '<div class="muted" style="font-size:11.5px;padding:6px 8px;border:1px dashed var(--line);border-radius:8px">暂无已发布作业（老师发布后自动同步）</div>'
            : cWss
                .map(function (w) {
                  var active = !state.dshShowLogin && w.key === activeWs.key;
                  var badgeCls =
                    w.mode === "qa"
                      ? "active"
                      : w.lifecycleStatus === "graded" || w.lifecycleStatus === "submitted"
                      ? "active"
                      : w.lifecycleStatus === "pending"
                      ? "skipped"
                      : "info";
                  return (
                    '<button type="button" class="dsh-task-item' +
                    (active ? " active" : "") +
                    '" data-action="dsh-select-ws" data-ws-key="' +
                    escapeHtml(w.key) +
                    '">' +
                    '  <div style="font-weight:650;font-size:12.5px;line-height:1.35">' +
                    escapeHtml(w.taskLabel) +
                    "</div>" +
                    '  <div class="flex-between">' +
                    '    <span class="badge ' +
                    badgeCls +
                    '" style="font-size:10.5px;padding:1px 7px">' +
                    escapeHtml(w.badge) +
                    "</span>" +
                    "  </div>" +
                    "</button>"
                  );
                })
                .join("");
        return (
          '<div class="dsh-course-group">' +
          '  <div class="dsh-course-name">' +
          escapeHtml(shortCourseTitle + " · " + c.courseCode) +
          "</div>" +
          itemsHtml +
          "</div>"
        );
      })
      .join("");

    var joinDemos = (dsh.joinCodeExamples || []).slice();
    state.courses.forEach(function (c) {
      if (!c.studentDshJoined && c.status !== "archived") {
        if (
          !joinDemos.some(function (d) {
            return d.code === c.courseCode;
          })
        ) {
          joinDemos.unshift({
            code: c.courseCode,
            label: c.courseCode + " · " + c.name.replace(/[《》]/g, "")
          });
        }
      }
    });
    var joinDemosHtml = joinDemos
      .map(function (d) {
        return (
          '<button type="button" class="dsh-join-demo-pill" data-action="dsh-quick-join" data-code="' +
          escapeHtml(d.code) +
          '">' +
          escapeHtml(d.label) +
          "</button>"
        );
      })
      .join("");

    var centerHtml = "";
    var inspectorHtml = "";

    if (!state.dshShowLogin) {
      var linkedAssign = activeWs.assignmentId ? findAssignmentById(activeWs.assignmentId) : null;
      var linkedCourse = activeWs.courseId ? getCourse(activeWs.courseId) : null;
      var linkedAst = linkedCourse ? getCourseAssistant(linkedCourse) : null;
      var tutorMode =
        activeWs.tutorMode ||
        (linkedAst && linkedAst.mode) ||
        (activeWs.courseId === "c_se" ? "open_engineering" : "guided_tutor");
      var isGuidedTutor = tutorMode === "guided_tutor";
      var modelList =
        activeWs.availableModels && activeWs.availableModels.length
          ? activeWs.availableModels
          : DATA.availableModels || ["DeepSeek-V3", "DeepSeek-R1", "Qwen-2.5-Coder", "Claude-3.7-Sonnet"];
      var modelOpts = modelList
        .map(function (m) {
          return (
            '<option value="' +
            escapeHtml(m) +
            '"' +
            (m === activeWs.model ? " selected" : "") +
            ">" +
            escapeHtml(m) +
            "</option>"
          );
        })
        .join("");
      var bannerTitle = activeWs.taskFullTitle;
      var bannerRightHtml =
        '<span class="dsh-tutor-badge' +
        (isQaWs || isGuidedTutor ? "" : " open") +
        '">' +
        (isQaWs
          ? "7×24 课程答疑 · 同步 FAQ 口径"
          : isGuidedTutor
          ? "导学模式 · 禁直出代码"
          : "工程协作 · 多模型") +
        "</span>" +
        '<select id="dsh-model-select" class="compact-select" data-action="dsh-change-model" aria-label="切换模型">' +
        modelOpts +
        "</select>" +
        (!isQaWs && !isGuidedTutor
          ? '<button type="button" class="outline compact-btn" data-action="open-ext-agent-modal">外部工具配置</button>'
          : "");

      var bodyAreaHtml = "";
      if (activeWs.lifecycleStatus === "pending") {
        var assignAttachments = (linkedAssign && linkedAssign.attachments) || [];
        var attachChipsHtml = assignAttachments
          .map(function (d) {
            return '<span class="doc-chip mono">' + escapeHtml(d) + "</span>";
          })
          .join(" ");
        var starterList =
          linkedAssign && linkedAssign.starterFiles && linkedAssign.starterFiles.length
            ? linkedAssign.starterFiles
                .map(function (f) {
                  return '<span class="doc-chip mono">' + escapeHtml(f.path) + "</span>";
                })
                .join(" ")
            : "";

        bodyAreaHtml =
          '<div class="dsh-init-wrap">' +
          '  <div class="dsh-init-card">' +
          '    <div class="flex-between" style="flex-wrap:wrap;margin-bottom:8px">' +
          '      <p class="eyebrow" style="margin:0">WORKSPACE INIT · 待开始任务</p>' +
          '      <span class="code-pill">班级码 ' +
          escapeHtml(activeWs.courseCode || "-") +
          "</span>" +
          "    </div>" +
          '    <h3 style="margin:0 0 8px;font-size:21px">' +
          escapeHtml(activeWs.taskFullTitle) +
          "</h3>" +
          '    <p class="muted" style="margin:0 0 14px;font-size:13.5px;line-height:1.65">' +
          escapeHtml((linkedAssign && linkedAssign.description) || "请拉取教师下发的作业资料与初始文件开始本作业。") +
          "</p>" +
          (attachChipsHtml || starterList
            ? '    <div class="field-group">' +
              "      <label>作业附件与初始文件</label>" +
              '      <div class="flex-gap">' +
              attachChipsHtml +
              (attachChipsHtml && starterList ? " " : "") +
              starterList +
              "</div>" +
              "    </div>"
            : "") +
          '    <div class="field-group">' +
          "      <label>本地工作区初始化路径</label>" +
          '      <div class="prompt-pre" style="padding:10px 12px">' +
          escapeHtml(activeWs.workspacePath) +
          "</div>" +
          "    </div>" +
          '    <div class="notice" style="margin-top:8px;margin-bottom:18px">' +
          "      <strong>过程记录说明</strong>" +
          '      <p style="margin-top:6px">• 本作业支持自由切换模型与新建多子会话，提交时一并打包工作区代码与过程记录。</p>' +
          "    </div>" +
          '    <div class="flex-gap">' +
          '      <button type="button" class="primary" data-action="dsh-pull-template">拉取作业资料并开始</button>' +
          (linkedAssign && linkedAssign.deadline
            ? '<span class="muted" style="font-size:12px">截止时间：' + escapeHtml(linkedAssign.deadline) + "</span>"
            : "") +
          "    </div>" +
          "  </div>" +
          "</div>";
      } else {
        var gradedBannerHtml = "";
        if (activeWs.lifecycleStatus === "submitted" || activeWs.lifecycleStatus === "graded") {
          gradedBannerHtml =
            '<div class="dsh-graded-banner" style="background:var(--blue-bg);border-color:#c6d0f8;color:var(--blue)">' +
            '  <div style="flex:1;min-width:240px">' +
            '    <div style="font-weight:800;font-size:14px">已提交至课程教师端（提交于 ' +
            escapeHtml(activeWs.submittedAt || "刚刚") +
            "）</div>" +
            '    <div style="font-size:12px;margin-top:2px">工作区源码与过程记录已打包提交；截止前可点击右侧重新打开会话补充更新</div>' +
            "  </div>" +
            '  <div class="flex-gap">' +
            '    <button type="button" class="outline compact-btn" data-action="dsh-reopen-session">重新打开会话补充更新</button>' +
            "  </div>" +
            "</div>";
        }

        var sessions = activeWs.sessions || [];
        var activeSess =
          sessions.find(function (s) {
            return s.sessionId === activeWs.activeSessionId;
          }) || sessions[0];
        if (activeSess) activeWs.activeSessionId = activeSess.sessionId;

        var sessionBarHtml = "";
        if (!isQaWs) {
          var sessTabsHtml = sessions
            .map(function (s) {
              var isAct = activeSess && s.sessionId === activeSess.sessionId;
              return (
                '<button type="button" class="' +
                (isAct ? "primary" : "outline") +
                ' compact-btn" data-action="dsh-switch-session" data-session-id="' +
                escapeHtml(s.sessionId) +
                '">' +
                escapeHtml(s.label) +
                " (" +
                (s.turns ? s.turns.length : 0) +
                ")</button>"
              );
            })
            .join("");
          sessionBarHtml =
            '<div class="dsh-session-bar">' +
            '  <div class="dsh-session-tabs">' +
            sessTabsHtml +
            (activeWs.lifecycleStatus === "in_progress"
              ? '<button type="button" class="ghost compact-btn" data-action="dsh-new-session">+ 新建子会话</button>'
              : "") +
            "  </div>" +
            '  <span class="muted mono" style="font-size:11.5px">共归集 ' +
            sessions.length +
            " 个会话 · " +
            countWorkspaceTurns(activeWs) +
            " 轮 · " +
            formatNumber(activeWs.tokensUsed) +
            " Token</span>" +
            "</div>";
        } else if (isQaWs) {
          sessionBarHtml =
            '<div class="dsh-session-bar">' +
            '  <div class="dsh-session-tabs"><span class="badge active">课程概念 / 规则答疑通道</span></div>' +
            '  <span class="muted mono" style="font-size:11.5px">已问答 ' +
            countWorkspaceTurns(activeWs) +
            " 轮 · 不计作业耗时</span>" +
            "</div>";
        }

        var turns = activeSess ? activeSess.turns || [] : [];
        var chatHtml =
          turns.length === 0
            ? '<div class="empty-state">已创建子会话。可点击下方快捷体验或直接输入你的思路与问题开始协作。</div>'
            : turns
                .map(function (t) {
                  var attHtml = (t.attachments || [])
                    .map(function (att) {
                      return '<span class="attachment-chip" style="margin-top:6px">附件：' + escapeHtml(att) + "</span>";
                    })
                    .join(" ");
                  var toolsHtml = (t.toolsUsed || [])
                    .map(function (tool) {
                      return '<span class="dsh-tool-pill">' + escapeHtml(tool) + "</span>";
                    })
                    .join("");
                  var citedHtml = (t.citedRefs || [])
                    .map(function (ref) {
                      return '<span class="dsh-tutor-ref">📚 ' + escapeHtml(ref) + "</span>";
                    })
                    .join(" ");
                  return (
                    '<div class="dsh-msg student">' +
                    '  <div style="font-size:11px;opacity:.82;margin-bottom:3px" class="mono">#Turn-' +
                    t.turnId +
                    " · " +
                    escapeHtml(t.time) +
                    " · 我</div>" +
                    "  <div>" +
                    escapeHtml(t.studentPrompt) +
                    "</div>" +
                    (attHtml ? "<div>" + attHtml + "</div>" : "") +
                    "</div>" +
                    '<div class="dsh-msg assistant">' +
                    '  <div style="font-size:11px;color:var(--muted);margin-bottom:4px" class="mono">' +
                    escapeHtml(activeWs.model) +
                    " · 消耗 " +
                    formatNumber(t.tokens) +
                    " Token" +
                    (t.guardrailTriggered ? ' · <span class="badge skipped" style="font-size:10px;padding:1px 6px">导学拆解模式（未直出完整代码）</span>' : "") +
                    "</div>" +
                    "  <div>" +
                    escapeHtml(t.assistantReply) +
                    "</div>" +
                    (citedHtml ? '<div class="flex-gap" style="margin-top:4px">' + citedHtml + "</div>" : "") +
                    (toolsHtml ? "<div>" + toolsHtml + "</div>" : "") +
                    "</div>"
                  );
                })
                .join("");

        var canCompose = activeWs.lifecycleStatus === "in_progress" || isQaWs;
        var composerHtml = "";
        if (canCompose) {
          var chipsHtml = (activeWs.quickChips || [])
            .map(function (chip) {
              return (
                '<button type="button" class="dsh-quick-chip" data-action="dsh-click-chip" data-chip-id="' +
                escapeHtml(chip.id) +
                '">' +
                escapeHtml(chip.label) +
                "</button>"
              );
            })
            .join("");

            composerHtml =
            '<div class="dsh-composer">' +
            '  <div class="dsh-quick-chips">' +
            (chipsHtml ? '<span class="muted" style="font-size:11.5px;font-weight:650">快捷体验：</span>' + chipsHtml : "") +
            (isQaWs
              ? ""
              : '<button type="button" class="' +
                (state.dshDraftAttach ? "primary" : "outline") +
                ' compact-btn" data-action="dsh-toggle-attach">' +
                (state.dshDraftAttach ? "已附带报错截图 (点击取消)" : "上传截图 / 文件") +
                "</button>") +
            "  </div>" +
            '  <div class="dsh-composer-row">' +
            '    <textarea id="dsh-sim-input" placeholder="' +
            (isQaWs
              ? "向本课助教提问概念、报错或实验规则（助教将结合课程课件与置顶 FAQ 实时解答）"
              : "输入你的问题、编译报错或开发需求（当前模型：" + escapeHtml(activeWs.model) + "）") +
            '">' +
            escapeHtml(state.dshDraftInput) +
            "</textarea>" +
            '    <button type="button" class="primary" data-action="dsh-send-turn">发送</button>' +
            "  </div>" +
            "</div>";
        }

        bodyAreaHtml =
          gradedBannerHtml +
          sessionBarHtml +
          '<div class="dsh-chat-stream" id="dsh-chat-stream">' +
          chatHtml +
          "</div>" +
          composerHtml;
      }

      centerHtml =
        '<section class="dsh-center">' +
        '  <div class="dsh-mode-banner">' +
        '    <h3 title="' +
        escapeHtml(bannerTitle) +
        '">' +
        escapeHtml(bannerTitle) +
        "</h3>" +
        '    <div class="flex-gap" style="flex-shrink:0">' +
        bannerRightHtml +
        "    </div>" +
        "  </div>" +
        bodyAreaHtml +
        "</section>";

      if (isQaWs) {
        var qaFaqs = (linkedCourse && linkedCourse.qaFaq) || [];
        var qaMats = (linkedAst && linkedAst.materials) || [];
        var qaFaqCardsHtml =
          qaFaqs.length === 0
            ? '<div class="muted" style="font-size:12px">主讲教师暂未沉淀置顶 FAQ，可在左侧提问或转请老师确认。</div>'
            : qaFaqs
                .map(function (f) {
                  return (
                    '<div class="checklist-card" style="padding:10px 12px">' +
                    '  <div class="flex-between" style="gap:6px">' +
                    '    <strong style="font-size:12.5px">' +
                    escapeHtml(f.title || "课程口径") +
                    "</strong>" +
                    '    <span class="badge active" style="font-size:10px">置顶 FAQ</span>' +
                    "  </div>" +
                    '  <div style="font-size:12px;line-height:1.5;color:var(--ink)">' +
                    escapeHtml(f.rule || "") +
                    "</div>" +
                    "</div>"
                  );
                })
                .join("");

        var qaMatsHtml =
          qaMats.length === 0
            ? '<div class="muted" style="font-size:12px">本课暂未挂载课件。</div>'
            : '<div class="flex-gap">' +
              qaMats
                .map(function (m) {
                  return '<span class="doc-chip mono">📄 ' + escapeHtml(m.name) + "</span>";
                })
                .join(" ") +
              "</div>";

        inspectorHtml =
          '<aside class="dsh-inspector">' +
          '  <div class="checklist-card">' +
          '    <div class="flex-between"><strong style="font-size:13px">课程 FAQ 口径与挂载课件</strong><span class="code-pill">班级码 ' +
          escapeHtml(activeWs.courseCode || "-") +
          "</span></div>" +
          '    <div style="font-size:12px">所属课程：' +
          escapeHtml(activeWs.courseFull || "-") +
          " · " +
          escapeHtml(activeWs.teacherName || "周明哲 副教授") +
          "</div>" +
          "  </div>" +
          '  <div style="font-size:12px;font-weight:700;color:var(--muted)">置顶 FAQ 规则（随教师答疑同步更新）</div>' +
          qaFaqCardsHtml +
          '  <div class="checklist-card">' +
          '    <strong style="font-size:12.5px">已挂载课程课件（助教引用依据）</strong>' +
          qaMatsHtml +
          "  </div>" +
          "</aside>";
      } else {
        var insTab = state.dshInspectorTab;
        var insBodyHtml = "";

        if (insTab === "brief") {
          var docsListHtml =
            linkedAssign && linkedAssign.attachments && linkedAssign.attachments.length
              ? linkedAssign.attachments
                  .map(function (d) {
                    return (
                      '<button type="button" class="doc-chip" style="cursor:pointer" data-action="dsh-download-doc" data-doc-name="' +
                      escapeHtml(d) +
                      '">⬇ ' +
                      escapeHtml(d) +
                      "</button>"
                    );
                  })
                  .join(" ")
              : "";

          insBodyHtml =
            '<div class="checklist-card">' +
            '  <div class="flex-between"><strong style="font-size:13px">课程关联信息</strong><span class="code-pill">班级码 ' +
            escapeHtml(activeWs.courseCode || "-") +
            "</span></div>" +
            '  <div style="font-size:12.5px">所属课程：' +
            escapeHtml(activeWs.courseFull || "-") +
            " · 任课教师：" +
            escapeHtml(activeWs.teacherName || "周明哲 副教授") +
            "</div>" +
            '  <div class="muted mono" style="font-size:11.5px">截止时间：' +
            escapeHtml((linkedAssign && linkedAssign.deadline) || "暂未设置") +
            "</div>" +
            "</div>" +
            '<div class="checklist-card">' +
            '  <strong style="font-size:13px">作业正文与附件</strong>' +
            renderRichMarkdown((linkedAssign && (linkedAssign.descriptionMd || linkedAssign.description)) || activeWs.taskFullTitle) +
            (docsListHtml
              ? '<div style="margin-top:6px"><div class="muted" style="font-size:11.5px;margin-bottom:4px">作业附件（点击下载）：</div><div class="flex-gap">' +
                docsListHtml +
                "</div></div>"
              : "") +
            "</div>";
        } else if (insTab === "code") {
          var codeFiles = activeWs.codeFiles || [];
          if (codeFiles.length === 0) {
            insBodyHtml =
              '<div class="checklist-card">' +
              "  <strong>工作区尚未初始化</strong>" +
              '  <p class="muted" style="margin:0;font-size:12.5px">请点击中间工作区的“拉取作业资料并开始”，初始化本地工作区文件。</p>' +
              "</div>";
          } else {
            var safeFIdx = Math.min(state.dshCodeFileIdx, codeFiles.length - 1);
            var activeCode = codeFiles[safeFIdx];
            insBodyHtml =
              '<div class="file-tree-list">' +
              codeFiles
                .map(function (f, i) {
                  return (
                    '<button type="button" class="file-tree-item' +
                    (i === safeFIdx ? " active" : "") +
                    '" data-action="dsh-select-code-file" data-file-idx="' +
                    i +
                    '">' +
                    '  <span class="mono">' +
                    escapeHtml(f.path) +
                    "</span>" +
                    '  <span class="muted" style="font-size:11px">' +
                    escapeHtml(f.changeStat) +
                    "</span>" +
                    "</button>"
                  );
                })
                .join("") +
              "</div>" +
              '<pre class="prompt-pre" style="max-height:420px;font-size:12px"><code>' +
              escapeHtml(activeCode.content) +
              "</code></pre>";
          }
        } else {
          var canSubmit = activeWs.lifecycleStatus !== "pending";
          var filesBadges = (activeWs.codeFiles || [])
            .map(function (f) {
              return '<span class="doc-chip mono">' + escapeHtml(f.path) + "</span>";
            })
            .join(" ");
          var submitBtnText =
            activeWs.lifecycleStatus === "submitted" || activeWs.lifecycleStatus === "graded"
              ? "更新提交至教师端"
              : "提交本次作业";

          var receiptHtml = "";
          if (activeWs.lifecycleStatus === "submitted" || activeWs.lifecycleStatus === "graded" || activeWs.submittedAt) {
            receiptHtml =
              '<div class="notice" style="margin-top:0">' +
              "  <strong>已提交至课程教师端</strong>" +
              '  <p style="margin-top:4px">提交时间：' +
              escapeHtml(activeWs.submittedAt || "刚刚") +
              "（工作区源码与过程记录已打包提交，截止前可重新打开会话补充更新）</p>" +
              "</div>";
          } else {
            receiptHtml =
              '<div class="notice" style="margin-top:0">' +
              "  <strong>尚未提交</strong>" +
              '  <p style="margin-top:4px">核对左侧多子会话轨迹与源码文件无误后，点击下方按钮提交至教师端。</p>' +
              "</div>";
          }

          var reportBlockHtml = activeWs.reportDoc
            ? '<div class="report-doc-card" style="margin-top:6px">' +
              '  <div class="flex-between"><strong style="font-size:12.5px">📄 ' +
              escapeHtml(activeWs.reportDoc.fileName) +
              '</strong><span class="badge active">已添加</span></div>' +
              '  <div class="muted mono" style="font-size:11px">' +
              escapeHtml(activeWs.reportDoc.sizeLabel) +
              "</div>" +
              '  <div class="flex-gap" style="margin-top:4px">' +
              '    <button type="button" class="outline compact-btn" data-action="dsh-remove-report" style="font-size:11px;padding:3px 8px">移除附件</button>' +
              "  </div>" +
              "</div>"
            : '<div class="flex-between" style="margin-top:4px">' +
              '  <span class="muted" style="font-size:12px">附带文档（选填，如实验报告 PDF）</span>' +
              '  <button type="button" class="outline compact-btn" style="font-size:11px;padding:3px 8px" data-action="dsh-attach-report">+ 添加文档</button>' +
              "</div>";

          var submitRewardHtml = "";
          if (activeWs.lifecycleStatus === "submitted" || activeWs.lifecycleStatus === "graded") {
            submitRewardHtml = activeWs.rewardClaimed
              ? '<div class="dsh-reward-banner" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:10px">' +
                '  <span style="font-size:12px"><strong>✅ 学习激励已到账：</strong>+10,000 Token 已同步至校外端个人额度</span>' +
                '  <span class="badge active">已入账</span>' +
                "</div>"
              : '<div class="dsh-reward-banner" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:10px">' +
                '  <span style="font-size:12px"><strong>🎁 实验完成激励：</strong>已解锁 +10,000 Token（校外端通用）</span>' +
                '  <button type="button" class="primary compact-primary" data-action="dsh-claim-reward">领取 +10,000 Token</button>' +
                "</div>";
          } else {
            submitRewardHtml =
              '<div class="notice" style="margin-top:10px;font-size:12px">提交作业后将自动触发 <strong>+10,000 Token</strong> 实验完成激励（自动发放至校外端个人账户）。</div>';
          }

          insBodyHtml =
            '<div class="checklist-card">' +
            '  <strong style="font-size:13px">提交前清点</strong>' +
            '  <div style="font-size:12.5px">归集子会话：<strong class="mono">' +
            (activeWs.sessions || []).length +
            " 个 · " +
            countWorkspaceTurns(activeWs) +
            " 轮</strong></div>" +
            '  <div style="font-size:12.5px">累计消耗：<strong class="mono">' +
            formatNumber(activeWs.tokensUsed) +
            " Token</strong></div>" +
            '  <div style="font-size:12.5px">打包源码文件：</div>' +
            '  <div class="flex-gap">' +
            (filesBadges || '<span class="muted" style="font-size:12px">尚未初始化工作区</span>') +
            "</div>" +
            reportBlockHtml +
            '  <div class="field-group" style="margin-top:6px;margin-bottom:6px">' +
            '    <label for="dsh-inspector-summary">百字实验小结</label>' +
            '    <textarea id="dsh-inspector-summary" style="min-height:84px" placeholder="简述你的核心实现思路与测试结果...">' +
            escapeHtml(activeWs.summaryNote || "") +
            "</textarea>" +
            "  </div>" +
            '  <button type="button" class="primary full" data-action="dsh-submit-assignment"' +
            (!canSubmit ? " disabled" : "") +
            ">" +
            submitBtnText +
            "</button>" +
            "</div>" +
            receiptHtml +
            submitRewardHtml;
        }

        inspectorHtml =
          '<aside class="dsh-inspector">' +
          '  <div class="tabs" role="tablist" aria-label="作业详情面板">' +
          '    <button type="button" class="tab' +
          (insTab === "brief" ? " active" : "") +
          '" data-action="dsh-inspector-tab" data-tab="brief">题目与要求</button>' +
          '    <button type="button" class="tab' +
          (insTab === "code" ? " active" : "") +
          '" data-action="dsh-inspector-tab" data-tab="code">工作区代码</button>' +
          '    <button type="button" class="tab' +
          (insTab === "submit" ? " active" : "") +
          '" data-action="dsh-inspector-tab" data-tab="submit">提交与回执</button>' +
          "  </div>" +
          insBodyHtml +
          "</aside>";
      }
    }

    return (
      '<main class="content dsh-content">' +
      '  <div class="dsh-window">' +
      '    <div class="dsh-titlebar">' +
      '      <div class="flex-gap">' +
      '        <div class="traffic-lights" aria-hidden="true">' +
      '          <span class="traffic-dot close"></span><span class="traffic-dot min"></span><span class="traffic-dot max"></span>' +
      "        </div>" +
      '        <span class="mono" style="font-weight:650">' +
      escapeHtml(dsh.clientVersion + " — " + activeWs.workspacePath) +
      "</span>" +
      "      </div>" +
      '      <div class="flex-gap">' +
      '        <span class="brand-powered-pill"><i class="brand-powered-dot"></i>Powered by 浣溪 Labs</span>' +
      '        <button type="button" class="ghost compact-btn" data-action="dsh-open-login">' +
      (state.dshShowLogin ? "返回工作区" : "邮箱登录") +
      "</button>" +
      '        <span class="badge ' +
      (isQaWs ? "active" : "info") +
      '">' +
      (isQaWs ? "课程答疑" : "课程作业") +
      "</span>" +
      "      </div>" +
      "    </div>" +
      (state.dshShowLogin
        ? renderDshLoginOverlay()
        : '<div class="dsh-body">' +
          '  <aside class="dsh-sidebar">' +
          "    <div>" +
          '      <div class="dsh-account-card">' +
          '        <div class="flex-between"><strong>' +
          escapeHtml(student.name) +
          '</strong><span class="badge active">校园 SSO</span></div>' +
          '        <div class="muted mono" style="font-size:11px">' +
          escapeHtml(student.email || student.studentNo) +
          "</div>" +
          '        <div class="flex-between" style="margin-top:4px;padding-top:6px;border-top:1px solid var(--line)">' +
          '          <span class="muted" style="font-size:11.5px">校外端可用余额</span>' +
          '          <strong class="mono" style="color:var(--blue);font-size:13px">' +
          formatNumber(student.extraTokenBalance) +
          "</strong>" +
          "        </div>" +
          '        <div class="flex-gap" style="margin-top:4px">' +
          '          <button type="button" class="outline compact-btn" style="flex:1;font-size:11px;padding:5px 6px" data-action="open-extra-modal">去领额度</button>' +
          "        </div>" +
          "      </div>" +
          '      <div class="dsh-join-box">' +
          '        <div style="font-size:11.5px;font-weight:750;color:var(--ink)">+ 输入班级码加入教学班</div>' +
          '        <div class="dsh-join-row">' +
          '          <input id="dsh-join-input" type="text" placeholder="输入 6 位班级码，如 CS101C" value="' +
          escapeHtml(state.dshJoinInput) +
          '">' +
          '          <button type="button" class="primary compact-btn" data-action="dsh-submit-join-code">加入</button>' +
          "        </div>" +
          '        <div class="dsh-join-demos">' +
          joinDemosHtml +
          "        </div>" +
          "      </div>" +
          '      <div class="dsh-sidebar-title">我的课程作业</div>' +
          sidebarCourseGroupsHtml +
          "    </div>" +
          '    <div style="display:flex;flex-direction:column;gap:8px">' +
          '      <div class="brand-powered-sidebar">' +
          '        <span><i class="brand-powered-dot" style="display:inline-block;vertical-align:middle;margin-right:6px"></i>Powered by 浣溪 Labs</span>' +
          '        <button type="button" class="outline compact-btn" style="font-size:11px;padding:3px 8px" data-action="open-extra-modal">校外端额度</button>' +
          "      </div>" +
          '      <div class="muted" style="font-size:11px;line-height:1.5;border-top:1px solid var(--line);padding-top:8px">' +
          "个人额度由校外端统一供给；课程作业在拉取并提交后同步代码与过程记录。" +
          "      </div>" +
          "    </div>" +
          "  </aside>" +
          centerHtml +
          inspectorHtml +
          "</div>") +
      "  </div>" +
      "</main>"
    );
  }

  /* ==================== Teacher & Shared Modals (admin.html .modal-form / .modal-wide) ==================== */
  function renderModal() {
    if (!state.modal) return "";
    var mType = state.modal.type;

    // 1. Course Create / Edit Modal (.modal-form)
    if (mType === "courseModal") {
      var isEdit = state.modal.mode === "edit";
      var editCourse = isEdit ? getCourse(state.modal.courseId) : null;
      var editAst = editCourse ? getCourseAssistant(editCourse) : null;
      var cNameVal = editCourse ? editCourse.name.replace(/[《》]/g, "") : "";
      var cTagsVal = editCourse ? getCourseTags(editCourse).join("、") : "";
      var cClassVal = editCourse ? editCourse.classLabel || editCourse.termLabel || "" : "";
      var cModeVal = editAst ? editAst.mode : "guided_tutor";

      return (
        '<div class="modal" data-action="backdrop-close">' +
        '  <div class="modal-box modal-form" role="dialog" aria-modal="true" aria-labelledby="courseModalTitle">' +
        '    <button type="button" class="close" data-action="close-modal" aria-label="关闭">×</button>' +
        '    <h3 id="courseModalTitle">' +
        (isEdit ? "编辑课程与助教策略" : "新建课程") +
        "</h3>" +
        '    <p class="muted modal-desc">' +
        (isEdit
          ? "修改课程信息与课程助教策略（各教学班 6 位班级码可在课程内管理）。"
          : "输入课程基本信息即可创建，系统将为首开教学班自动生成 6 位班级码。") +
        "</p>" +
        '    <label for="course-name-input">课程名称</label>' +
        '    <input id="course-name-input" maxlength="80" value="' +
        escapeHtml(cNameVal) +
        '" placeholder="例如：操作系统原理">' +
        '    <label for="course-tags-input" class="field-gap">开课标签（选填）</label>' +
        '    <input id="course-tags-input" maxlength="80" value="' +
        escapeHtml(cTagsVal) +
        '" placeholder="自由输入，多个用顿号或逗号分隔，如：2027 春季、大三">' +
        '    <label for="course-class-input" class="field-gap">首开教学班（选填）</label>' +
        '    <input id="course-class-input" maxlength="80" value="' +
        escapeHtml(cClassVal) +
        '" placeholder="例如：计科 2401 班">' +
        (isEdit
          ? '    <label for="course-assistant-mode" class="field-gap">课程助教策略</label>' +
            '    <select id="course-assistant-mode">' +
            '      <option value="guided_tutor"' +
            (cModeVal !== "open_engineering" ? " selected" : "") +
            ">基础课引导（禁直接给代码）</option>" +
            '      <option value="open_engineering"' +
            (cModeVal === "open_engineering" ? " selected" : "") +
            ">开放多模型协作</option>" +
            "    </select>" +
            '    <label for="course-status-select" class="field-gap">课程状态</label>' +
            '    <select id="course-status-select">' +
            '      <option value="active"' +
            (editCourse.status !== "archived" ? " selected" : "") +
            ">开课中</option>" +
            '      <option value="archived"' +
            (editCourse.status === "archived" ? " selected" : "") +
            ">已归档</option>" +
            "    </select>"
          : "") +
        '    <p class="hint">创建后直接进入本课工作台，可传教学大纲拆解实验计划，或随时添加平行班。</p>' +
        '    <div class="modal-actions">' +
        '      <button type="button" class="ghost" data-action="close-modal">取消</button>' +
        '      <button type="button" class="primary" data-action="confirm-course">' +
        (isEdit ? "保存修改" : "确认创建并进入课程") +
        "</button>" +
        "    </div>" +
        "  </div>" +
        "</div>"
      );
    }

    // 1b. Add Parallel Class Modal (.modal-form)
    if (mType === "addClassModal") {
      var acCourse = getCourse(state.modal.courseId || state.selectedCourseId);
      var existingCls = getCourseClasses(acCourse);
      return (
        '<div class="modal" data-action="backdrop-close">' +
        '  <div class="modal-box modal-form" role="dialog" aria-modal="true" aria-labelledby="addClassModalTitle">' +
        '    <button type="button" class="close" data-action="close-modal" aria-label="关闭">×</button>' +
        '    <h3 id="addClassModalTitle">添加平行教学班 · ' +
        escapeHtml(cleanCourseTitle(acCourse.name)) +
        "</h3>" +
        '    <p class="muted modal-desc">同门课可开设多个平行班，各班生成独立 6 位班级码并共享课程资料、大纲与作业。</p>' +
        '    <label for="new-class-name-input">新教学班名称</label>' +
        '    <input id="new-class-name-input" maxlength="60" value="" placeholder="例如：计科 2504 班">' +
        '    <p class="hint">当前已有 ' +
        existingCls.length +
        " 个教学班：" +
        escapeHtml(
          existingCls
            .map(function (cls) {
              return cls.name + " (" + cls.code + ")";
            })
            .join("、")
        ) +
        "</p>" +
        '    <div class="modal-actions">' +
        '      <button type="button" class="ghost" data-action="close-modal">取消</button>' +
        '      <button type="button" class="primary" data-action="confirm-add-class">确认添加并生成班级码</button>' +
        "    </div>" +
        "  </div>" +
        "</div>"
      );
    }

    // 2. Joined Students & Dual Quota Roster Modal (.modal-wide)
    if (mType === "joinedStudentsModal") {
      var jCourse = getCourse(state.modal.courseId || state.selectedCourseId);
      var filterClsId = state.modal.classId || "all";
      var jClasses = getCourseClasses(jCourse);
      var allRoster = getCourseRosterRecords(jCourse, filterClsId);
      var joinedOnlyCnt = allRoster.filter(function (s) {
        return !!s.hasJoinedCode;
      }).length;
      var pendingOnlyCnt = allRoster.filter(function (s) {
        return !s.hasJoinedCode;
      }).length;
      var rosterFilter = state.joinedRosterFilter || "all";
      if (["all", "joined", "pending"].indexOf(rosterFilter) === -1) {
        rosterFilter = "all";
        state.joinedRosterFilter = "all";
      }
      var sampleList = allRoster.filter(function (s) {
        if (rosterFilter === "joined") return !!s.hasJoinedCode;
        if (rosterFilter === "pending") return !s.hasJoinedCode;
        return true;
      });
      var activeClsObj =
        filterClsId && filterClsId !== "all"
          ? jClasses.find(function (cls) {
              return cls.id === filterClsId;
            })
          : null;
      var singleCls = activeClsObj || (jClasses.length === 1 ? jClasses[0] : null);
      var modalCode = singleCls ? singleCls.code : jCourse.courseCode;
      var modalCount = singleCls ? singleCls.joinedCount || joinedOnlyCnt : jCourse.joinedCount || joinedOnlyCnt;
      var tq = jCourse.tokenQuota || {
        labPerStudentWan: 50,
        agentPerStudentWan: 20,
        rewardPerLabWan: 5,
        directAuthEnabled: true
      };

      var copyActionsHtml = singleCls
        ? '<button type="button" class="outline compact-btn" data-action="copy-text" data-copy="' +
          escapeHtml(buildClassInviteText(jCourse, singleCls)) +
          '">复制本班班级码</button>'
        : '<div class="inline-actions" style="flex-wrap:wrap">' +
          jClasses
            .map(function (cls) {
              return (
                '<button type="button" class="outline compact-btn" data-action="copy-text" data-copy="' +
                escapeHtml(buildClassInviteText(jCourse, cls)) +
                '">复制 ' +
                escapeHtml(cls.name) +
                " (" +
                escapeHtml(cls.code) +
                ")</button>"
              );
            })
            .join("") +
          "</div>";

      var modalDescHtml = singleCls
        ? "班级码 <code>" +
          escapeHtml(singleCls.code) +
          "</code> · 已进班激活 " +
          formatNumber(modalCount) +
          " 人 · 白名单样本 " +
          allRoster.length +
          " 人"
        : "共 " +
          jClasses.length +
          " 个教学班 · 已进班激活 " +
          formatNumber(modalCount) +
          " 人 · 名单样本 " +
          allRoster.length +
          " 人";

      var quotaGridHtml =
        '<div class="quota-pool-grid">' +
        '  <div class="quota-pool-card">' +
        '    <span class="muted" style="font-size:11.5px">课程实验算力池</span>' +
        "    <strong>" +
        formatNumber(tq.labPerStudentWan || 50) +
        " 万 Token / 生</strong>" +
        '    <span class="muted" style="font-size:11px">免配 API Key 直连调用</span>' +
        "  </div>" +
        '  <div class="quota-pool-card">' +
        '    <span class="muted" style="font-size:11.5px">课程问答 Agent 池</span>' +
        "    <strong>" +
        formatNumber(tq.agentPerStudentWan || 20) +
        " 万 Token / 生</strong>" +
        '    <span class="muted" style="font-size:11px">限定本课课件 RAG 边界</span>' +
        "  </div>" +
        '  <div class="quota-pool-card">' +
        '    <span class="muted" style="font-size:11.5px">实验完成奖励机制</span>' +
        "    <strong>+" +
        formatNumber(tq.rewardPerLabWan || 5) +
        " 万 Token / 次</strong>" +
        '    <span class="muted" style="font-size:11px">按时提交实验自动奖励</span>' +
        "  </div>" +
        "</div>";

      var importBoxHtml = state.showRosterImportBox
        ? '<div class="target-student-picker" style="margin-top:0;margin-bottom:12px">' +
          '  <div class="flex-between" style="flex-wrap:wrap;gap:8px">' +
          '    <strong style="font-size:12.5px">导入教务学号姓名名单（每行：学号 姓名 班级）</strong>' +
          '    <button type="button" class="outline compact-btn" data-action="fill-sample-roster">填入示例名单</button>' +
          "  </div>" +
          '  <textarea id="roster-import-textarea" rows="3" style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px" placeholder="例如：&#10;2025001122 陈思远 计科 2501 班&#10;2025001135 刘星宇 计科 2502 班">' +
          escapeHtml(state.rosterImportText || "") +
          "</textarea>" +
          '  <div class="inline-actions" style="justify-content:flex-end">' +
          '    <button type="button" class="ghost compact-btn" data-action="toggle-roster-import">取消</button>' +
          '    <button type="button" class="primary compact-primary" data-action="confirm-roster-import">确认导入并配发算力</button>' +
          "  </div>" +
          "</div>"
        : "";

      var jRowsHtml =
        sampleList.length === 0
          ? '<tr><td colspan="5" class="muted">暂无符合条件的名单记录，可复制班级码 ' +
            escapeHtml(modalCode) +
            " 发给学生或点击上方「＋ 导入教务学号姓名名单」。</td></tr>"
          : sampleList
              .map(function (stu) {
                return (
                  "<tr>" +
                  '  <td class="mono">' +
                  escapeHtml(stu.studentNo) +
                  "</td>" +
                  '  <td style="font-weight:650">' +
                  escapeHtml(stu.name) +
                  "</td>" +
                  "  <td>" +
                  escapeHtml(stu.className) +
                  "</td>" +
                  "  <td>" +
                  (stu.hasJoinedCode
                    ? '<span class="badge active">✓ 已进班 · 双算力已激活</span>'
                    : '<span class="badge warning">白名单待进班（输班级码即激活）</span>') +
                  "</td>" +
                  '  <td class="mono">' +
                  (stu.submittedTasksCount || 0) +
                  " 次</td>" +
                  "</tr>"
                );
              })
              .join("");

      return (
        '<div class="modal" data-action="backdrop-close">' +
        '  <div class="modal-box modal-wide" role="dialog" aria-modal="true" aria-labelledby="joinedStudentsModalTitle">' +
        '    <button type="button" class="close" data-action="close-modal" aria-label="关闭">×</button>' +
        '    <div class="flex-between" style="padding-right:30px;flex-wrap:wrap;gap:10px;margin-bottom:12px">' +
        "      <div>" +
        '        <h3 id="joinedStudentsModalTitle" style="margin:0">班级名单与双算力配额 · ' +
        escapeHtml(cleanCourseTitle(jCourse.name)) +
        (activeClsObj ? " · " + escapeHtml(activeClsObj.name) : "") +
        "</h3>" +
        '        <p class="muted modal-desc" style="margin:4px 0 0">' +
        modalDescHtml +
        "</p>" +
        "      </div>" +
        copyActionsHtml +
        "    </div>" +
        quotaGridHtml +
        '    <div class="member-toolbar" style="margin-bottom:10px">' +
        '      <div class="ph-sorts" role="tablist" aria-label="名单状态筛选">' +
        '        <button type="button" class="ph-sort' +
        (rosterFilter === "all" ? " active" : "") +
        '" data-action="set-joined-roster-filter" data-filter="all">全部名单 (' +
        allRoster.length +
        ")</button>" +
        '        <button type="button" class="ph-sort' +
        (rosterFilter === "joined" ? " active" : "") +
        '" data-action="set-joined-roster-filter" data-filter="joined">已进班激活算力 (' +
        joinedOnlyCnt +
        ")</button>" +
        '        <button type="button" class="ph-sort' +
        (rosterFilter === "pending" ? " active" : "") +
        '" data-action="set-joined-roster-filter" data-filter="pending">白名单待进班 (' +
        pendingOnlyCnt +
        ")</button>" +
        "      </div>" +
        '      <button type="button" class="outline compact-btn" data-action="toggle-roster-import">＋ 导入教务学号姓名名单</button>' +
        "    </div>" +
        importBoxHtml +
        '    <div class="table-scroll" style="max-height:330px">' +
        '      <table class="data-table">' +
        "        <thead>" +
        "          <tr>" +
        "            <th>学号</th>" +
        "            <th>姓名</th>" +
        "            <th>教学班</th>" +
        "            <th>进班与算力状态</th>" +
        "            <th>已交作业数</th>" +
        "          </tr>" +
        "        </thead>" +
        "        <tbody>" +
        jRowsHtml +
        "        </tbody>" +
        "      </table>" +
        "    </div>" +
        '    <div class="modal-actions">' +
        '      <button type="button" class="ghost" data-action="close-modal">关闭</button>' +
        "    </div>" +
        "  </div>" +
        "</div>"
      );
    }

    // 3. Split-Review Single-Student Modal (V5: 左原始提交材料 | 右助教初评与定分)
    if (mType === "detailModal") {
      var curAssign = getSelectedAssignment();
      var curCourseForModal = curAssign ? getCourse(curAssign.courseId) : null;
      var rowsList = curAssign ? buildUnifiedStudentRows(curAssign).all : [];
      var rIdx = rowsList.findIndex(function (r) {
        return r.studentId === state.modal.studentId;
      });
      var row = rowsList[rIdx] || rowsList[0];
      if (!row) return "";

      var prevRow = rIdx > 0 ? rowsList[rIdx - 1] : null;
      var nextRow = rIdx >= 0 && rIdx < rowsList.length - 1 ? rowsList[rIdx + 1] : null;
      var sub = row.sub;
      var unsub = row.unsub;
      var st = (sub && sub.objectiveStats) || {};
      var assessModal = sub ? getOrDeriveAssessment(sub, curAssign, curCourseForModal) : null;
      var isTaGradedModal = !!(curAssign && curAssign.taGraded);

      var samplePills = rowsList
        .map(function (item) {
          return (
            '<button type="button" class="ph-sort' +
            (item.studentId === row.studentId ? " active" : "") +
            '" data-action="open-detail-modal" data-student-id="' +
            escapeHtml(item.studentId) +
            '">' +
            escapeHtml(item.name) +
            "</button>"
          );
        })
        .join("");

      var rawTab = state.modalRawTab === "turns" ? "turns" : "code";
      var turnsCount = sub ? st.turnsCount || 0 : 0;
      var filesListModal = sub && sub.artifacts && sub.artifacts.files ? sub.artifacts.files : [];
      var filesCountModal = filesListModal.length;

      var leftBodyHtml = "";
      if (!sub) {
        leftBodyHtml =
          '<div class="notice"><strong>' +
          escapeHtml(row.statusLabel) +
          '</strong><div style="margin-top:6px">' +
          escapeHtml((unsub && unsub.lastActiveNote) || "该生尚未在 DSH 点击提交本次作业。") +
          "</div></div>";
      } else if (rawTab === "turns") {
        var sessions = sub.sessions || [];
        var sFilter = state.modal.sessionFilter || "all";
        var sessPills =
          '<button type="button" class="ph-sort' +
          (sFilter === "all" ? " active" : "") +
          '" data-action="detail-session-filter" data-session-id="all">全部会话 (' +
          sessions.length +
          ")</button>" +
          sessions
            .map(function (ss, i) {
              return (
                '<button type="button" class="ph-sort' +
                (sFilter === ss.sessionId ? " active" : "") +
                '" data-action="detail-session-filter" data-session-id="' +
                escapeHtml(ss.sessionId) +
                '">Session ' +
                (i + 1) +
                "</button>"
              );
            })
            .join("");
        var visibleSess =
          sFilter === "all"
            ? sessions
            : sessions.filter(function (ss) {
                return ss.sessionId === sFilter;
              });
        var turnsHtml =
          sessions.length === 0
            ? '<div class="notice error">无 DSH 过程对话记录（0 轮直接提交，请结合右侧口头核验题当面复核）。</div>'
            : visibleSess
                .map(function (sess) {
                  var cards = (sess.turns || [])
                    .map(function (t) {
                      var atts = (t.attachments || [])
                        .map(function (att) {
                          return '<span class="attachment-chip">附件：' + escapeHtml(att) + "</span>";
                        })
                        .join(" ");
                      var refs = (t.citedRefs || [])
                        .map(function (ref) {
                          return '<span class="dsh-tutor-ref">📚 ' + escapeHtml(ref) + "</span>";
                        })
                        .join(" ");
                      return (
                        '<div id="turn-card-' +
                        t.turnId +
                        '" class="turn-card">' +
                        '  <div class="flex-between" style="margin-bottom:5px">' +
                        '    <div class="flex-gap"><span class="turn-id-tag">#Turn-' +
                        t.turnId +
                        '</span><span class="muted mono" style="font-size:11px">' +
                        escapeHtml(t.time) +
                        "</span>" +
                        atts +
                        "</div>" +
                        (t.topicTag ? '<span class="badge">' + escapeHtml(t.topicTag) + "</span>" : "") +
                        "  </div>" +
                        '  <p style="margin:0 0 5px;font-size:13px;font-weight:500">“' +
                        escapeHtml(t.studentPrompt) +
                        "”</p>" +
                        '  <div class="muted" style="font-size:12px;margin-bottom:4px">助教 / AI 响应：' +
                        escapeHtml(t.aiActionSummary || t.assistantReply || "") +
                        "</div>" +
                        (refs ? '<div class="flex-gap" style="margin-bottom:4px">' + refs + "</div>" : "") +
                        '  <div class="muted mono" style="font-size:11px">' +
                        escapeHtml(t.toolSummary || "") +
                        " · In " +
                        formatNumber(t.inputTokens || 0) +
                        " / Out " +
                        formatNumber(t.outputTokens || 0) +
                        "</div>" +
                        "</div>"
                      );
                    })
                    .join("");
                  return (
                    '<div class="session-group">' +
                    '  <div class="session-group-head"><span>' +
                    escapeHtml(sess.title) +
                    '</span><span class="muted mono">' +
                    formatNumber(sess.tokens || 0) +
                    " Token</span></div>" +
                    '  <div class="turn-list">' +
                    cards +
                    "</div>" +
                    "</div>"
                  );
                })
                .join("");

        leftBodyHtml =
          '<div style="margin-bottom:10px"><div class="ph-sorts">' +
          sessPills +
          "</div></div>" +
          '<div class="session-timeline" id="detail-session-timeline">' +
          turnsHtml +
          "</div>";
      } else {
        var fIdx = Math.min(state.modal.fileIdx || 0, Math.max(filesListModal.length - 1, 0));
        var activeFile = filesListModal[fIdx] || null;
        var reportDoc = sub.artifacts && sub.artifacts.reportDoc;
        var fPills = filesListModal
          .map(function (f, i) {
            return (
              '<button type="button" class="ph-sort' +
              (i === fIdx ? " active" : "") +
              '" data-action="detail-code-file" data-file-idx="' +
              i +
              '">' +
              escapeHtml(f.path) +
              " (" +
              escapeHtml(f.changeStat) +
              ")</button>"
            );
          })
          .join("");
        var reportCardHtml = reportDoc
          ? '<div class="report-doc-card" style="margin-bottom:10px">' +
            '  <div class="flex-between"><strong>📄 附带提交文档：' +
            escapeHtml(reportDoc.fileName) +
            '</strong><span class="badge active">已提交</span></div>' +
            (reportDoc.outlineSummary
              ? '  <div style="font-size:12px;line-height:1.5;margin-top:4px">' +
                escapeHtml(reportDoc.outlineSummary) +
                "</div>"
              : "") +
            "</div>"
          : "";

        leftBodyHtml =
          reportCardHtml +
          '<div class="reward-preview-summary"><strong>学生实验小结：</strong>' +
          escapeHtml((sub.artifacts && sub.artifacts.summaryNote) || "未填写") +
          "</div>" +
          (activeFile
            ? '<div class="ph-sorts" style="margin-bottom:8px">' +
              fPills +
              "</div>" +
              '<pre class="prompt-pre"><code>' +
              escapeHtml(activeFile.content) +
              "</code></pre>"
            : '<p class="muted">无代码文件预览。</p>');
      }

      var rightBadgeHtml = !sub
        ? '<span class="badge">暂未提交</span>'
        : sub.gradedStatus === "graded" && sub.teacherGrade !== null
        ? '<span class="badge active">已锁定 ' + sub.teacherGrade + " 分</span>"
        : !isTaGradedModal
        ? '<span class="badge skipped">待启动助教初评</span>'
        : assessModal && assessModal.needsTeacherReview
        ? '<span class="badge warn">AI 建议 ' + assessModal.suggestedScore + " 分 · 需复核</span>"
        : '<span class="badge info">AI 建议 ' +
          (assessModal && assessModal.suggestedScore !== undefined ? assessModal.suggestedScore : "--") +
          " 分</span>";

      var rightBodyHtml = "";
      if (!sub) {
        rightBodyHtml =
          '<div class="notice">该生尚未在 DSH 提交本次作业，待提交并运行助教初评后将生成详细分析报告与口头核验题。</div>';
      } else {
        var filesCountSub = st.filesChangedCount || filesCountModal;
        var telemetryStripHtml =
          '<div class="eval-telemetry-strip" style="margin-bottom:10px">' +
          "  <span>会话与轮次 <strong>" +
          (st.sessionsCount || 0) +
          " 会话 · " +
          turnsCount +
          " 轮</strong></span>" +
          "  <span>同题追问 <strong>" +
          (st.maxSameTopicRepeatAsk || 0) +
          " 次</strong></span>" +
          "  <span>Token <strong>" +
          formatNumber(st.totalTokens || 0) +
          "</strong></span>" +
          "  <span>变更 <strong>" +
          filesCountSub +
          " 文件</strong></span>" +
          "</div>";

        if (!isTaGradedModal) {
          rightBodyHtml =
            telemetryStripHtml +
            '<div class="notice" style="margin-top:0"><strong>尚未按教师标准启动助教初评</strong><div style="margin-top:6px">您可直接审阅左侧源码与对话并在下方人工定分，或先关闭弹窗在右侧「③ 作业初评」一键生成全班初评参考。</div></div>';
        } else {
          var suggScoreVal =
            assessModal && assessModal.suggestedScore !== undefined && assessModal.suggestedScore !== null
              ? assessModal.suggestedScore
              : "--";
          var reportMd = buildStudentAssessmentMarkdown(sub, curAssign, curCourseForModal);
          rightBodyHtml =
            (assessModal && assessModal.needsTeacherReview
              ? '<div class="notice error" style="margin-top:0;margin-bottom:10px"><strong>⚠️ 需老师复核：</strong>' +
                escapeHtml(assessModal.reviewReason || assessModal.scoreReason || "建议人工抽查核验") +
                "</div>"
              : "") +
            '<div class="notice" style="margin-top:0;margin-bottom:10px"><strong>对照老师标准：</strong>' +
            escapeHtml((assessModal && (assessModal.rubricMatchedNote || assessModal.scoreReason)) || "已完成初评") +
            "</div>" +
            telemetryStripHtml +
            '<article class="eval-md-report">' +
            renderRichMarkdown(reportMd) +
            "</article>" +
            '<div class="eval-comment-bar" style="margin-top:10px">' +
            '  <div style="flex:1;min-width:160px;font-size:12px"><strong>评语参考：</strong>' +
            escapeHtml((assessModal && assessModal.suggestedComment) || "暂无") +
            "</div>" +
            '  <div class="inline-actions">' +
            '    <button type="button" class="outline compact-btn" data-action="apply-suggested-score">填入 ' +
            suggScoreVal +
            " 分</button>" +
            '    <button type="button" class="outline compact-btn" data-action="apply-suggested-comment">填入评语</button>' +
            "  </div>" +
            "</div>";
        }
      }

      var gradeVal = sub && sub.teacherGrade !== null && sub.teacherGrade !== undefined ? sub.teacherGrade : "";
      var nextSubmittedRow = rowsList.find(function (r, idx) {
        return idx > rIdx && !!r.sub;
      });
      var footerHtml = sub
        ? '<div class="split-grade-footer">' +
          '  <div class="inline-actions" style="width:100%">' +
          '    <label for="grade-score-input" style="margin:0;white-space:nowrap">教师最终分</label>' +
          '    <input id="grade-score-input" type="number" min="0" max="100" class="compact-num" placeholder="0~100" value="' +
          escapeHtml(gradeVal) +
          '">' +
          '    <input id="grade-comment-input" style="flex:1;min-width:160px" placeholder="填写评语（保存后同步至学生 DSH）" value="' +
          escapeHtml(sub.teacherComment || "") +
          '">' +
          "  </div>" +
          '  <div class="flex-between" style="width:100%">' +
          '    <span class="muted" style="font-size:11.5px">确认定分后锁定成绩，后续调整标准重评不覆盖</span>' +
          '    <div class="inline-actions">' +
          '      <button type="button" class="outline compact-btn" data-action="save-grade">保存并锁定</button>' +
          '      <button type="button" class="primary compact-primary" data-action="save-grade-and-next">' +
          (nextSubmittedRow || nextRow ? "确认定分并审阅下一位 →" : "确认定分并完成") +
          "</button>" +
          "    </div>" +
          "  </div>" +
          "</div>"
        : '<div class="split-grade-footer">' +
          '  <div class="flex-between" style="width:100%">' +
          '    <span class="muted" style="font-size:12px">该生尚未在 DSH 提交作业</span>' +
          '    <button type="button" class="ghost compact-btn" data-action="close-modal">关闭</button>' +
          "  </div>" +
          "</div>";

      return (
        '<div class="modal" data-action="backdrop-close">' +
        '  <div class="modal-box modal-split-review" role="dialog" aria-modal="true" aria-labelledby="detailModalTitle">' +
        '    <button type="button" class="close" data-action="close-modal" aria-label="关闭">×</button>' +
        '    <div class="flex-between" style="padding-right:30px;flex-wrap:wrap;gap:8px;margin-bottom:8px;flex-shrink:0">' +
        "      <div>" +
        '        <div class="flex-gap">' +
        '          <h3 id="detailModalTitle" style="margin:0">' +
        escapeHtml(row.name) +
        " · 对照审阅档案</h3>" +
        '          <span class="muted mono">' +
        escapeHtml(row.studentNo + " · " + row.className) +
        "</span>" +
        '          <span class="badge ' +
        row.badgeCls +
        '">' +
        escapeHtml(row.statusLabel) +
        "</span>" +
        "        </div>" +
        '        <p class="muted modal-desc" style="margin:3px 0 0">' +
        escapeHtml(curAssign.title) +
        (sub ? " · 提交于 " + escapeHtml(sub.submittedAt) : " · 当前尚未提交") +
        "</p>" +
        "      </div>" +
        '      <div class="inline-actions">' +
        '        <button type="button" class="outline compact-btn" data-action="open-detail-modal" data-student-id="' +
        (prevRow ? escapeHtml(prevRow.studentId) : "") +
        '"' +
        (!prevRow ? " disabled" : "") +
        ">上一位</button>" +
        '        <button type="button" class="outline compact-btn" data-action="open-detail-modal" data-student-id="' +
        (nextRow ? escapeHtml(nextRow.studentId) : "") +
        '"' +
        (!nextRow ? " disabled" : "") +
        ">下一位</button>" +
        "      </div>" +
        "    </div>" +
        '    <div style="margin-bottom:10px;flex-shrink:0"><div class="ph-sorts">' +
        samplePills +
        "</div></div>" +
        '    <div class="split-review-grid">' +
        '      <div class="split-pane-left">' +
        '        <div class="split-pane-head">' +
        "          <strong>学生原始提交材料</strong>" +
        '          <div class="ph-sorts">' +
        '            <button type="button" class="ph-sort' +
        (rawTab === "code" ? " active" : "") +
        '" data-action="modal-raw-tab" data-raw-tab="code">提交源码与文件 (' +
        filesCountModal +
        ")</button>" +
        '            <button type="button" class="ph-sort' +
        (rawTab === "turns" ? " active" : "") +
        '" data-action="modal-raw-tab" data-raw-tab="turns">DSH 原始对话 (' +
        turnsCount +
        " 轮)</button>" +
        "          </div>" +
        "        </div>" +
        '        <div class="split-pane-body">' +
        leftBodyHtml +
        "        </div>" +
        "      </div>" +
        '      <div class="split-pane-right">' +
        '        <div class="split-pane-head">' +
        '          <div class="flex-gap"><strong>助教初评与教师定分</strong>' +
        rightBadgeHtml +
        "</div>" +
        (sub
          ? '          <button type="button" class="outline compact-btn" data-action="ta-diagnose-student" data-student-id="' +
            escapeHtml(row.studentId) +
            '">💬 发给助教剖析该生</button>'
          : "") +
        "        </div>" +
        '        <div class="split-pane-body">' +
        rightBodyHtml +
        "        </div>" +
        footerHtml +
        "      </div>" +
        "    </div>" +
        "  </div>" +
        "</div>"
      );
    }

    // 4. Student DSH External Agent Config Modal (for Open Engineering courses like Software Engineering)
    if (mType === "extAgentModal") {
      var extCfg = (state.dshData && state.dshData.externalAgentConfig) || {
        baseUrl: "https://relay.huanxilabs.cn/v1",
        supportedAgents: ["Codex CLI", "Cursor", "Claude Code", "定制版 DSH"],
        envSnippet:
          "export OPENAI_BASE_URL=https://relay.huanxilabs.cn/v1\nexport OPENAI_API_KEY=sk-hust-stu-2024001082-personal"
      };
      var agentsChips = (extCfg.supportedAgents || [])
        .map(function (ag) {
          return '<span class="doc-chip">' + escapeHtml(ag) + "</span>";
        })
        .join(" ");
      return (
        '<div class="modal" data-action="backdrop-close">' +
        '  <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="modal-ext-agent-title">' +
        '    <button type="button" class="close" data-action="close-modal" aria-label="关闭">×</button>' +
        '    <h3 id="modal-ext-agent-title">自选外部 Agent 接入（工程协作型课程）</h3>' +
        '    <p class="muted" style="font-size:13px;line-height:1.6">软件工程等高年级工程类课程不限制具体工具或模型。可使用校外端个人中转凭证直接接入你熟悉的外部编码 Agent，提交代码与日志同步回 DSH 即可。</p>' +
        '    <div class="ext-agent-box">' +
        '      <div style="font-size:12px;font-weight:700;margin-bottom:6px">支持接入工具：</div>' +
        '      <div class="flex-gap" style="margin-bottom:10px">' +
        agentsChips +
        "</div>" +
        '      <div style="font-size:12px;margin-bottom:6px"><strong>中转 Base URL：</strong><code class="mono">' +
        escapeHtml(extCfg.baseUrl) +
        "</code></div>" +
        '      <pre class="prompt-pre" style="margin:6px 0 0;font-size:11.5px"><code>' +
        escapeHtml(extCfg.envSnippet) +
        "</code></pre>" +
        "    </div>" +
        '    <div class="modal-actions" style="margin-top:14px">' +
        '      <button type="button" class="outline" data-action="copy-text" data-copy="' +
        escapeHtml(extCfg.envSnippet) +
        '">一键复制环境变量配置</button>' +
        '      <button type="button" class="primary" data-action="close-modal">完成</button>' +
        "    </div>" +
        "  </div>" +
        "</div>"
      );
    }

    // 4. Student DSH Extra Token Portal Modal
    if (mType === "extraPortal") {
      var stu = state.dshData.student || state.platformMeta.currentStudent;
      return (
        '<div class="modal" data-action="backdrop-close">' +
        '  <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="modal-extra-title">' +
        '    <button type="button" class="close" data-action="close-modal" aria-label="关闭">×</button>' +
        '    <h3 id="modal-extra-title">校外端个人 Token 账户联动</h3>' +
        '    <p class="muted" style="font-size:13px;line-height:1.6">个人 Token 额度的领取、续充与作品激励均在校园行校外端平台完成。登录校园版 DSH 后，平台自动读取您的校外端可用余额（免手动配置 API Key）。</p>' +
        '    <div class="notice" style="margin-top:12px;margin-bottom:16px">' +
        '      <div>当前学生：<strong class="mono">' +
        escapeHtml(stu.name + " (" + stu.studentNo + ")") +
        "</strong></div>" +
        '      <div style="margin-top:4px">当前可用余额：<strong class="mono">' +
        formatNumber(stu.extraTokenBalance) +
        " Token</strong></div>" +
        "    </div>" +
      '    <div class="modal-actions">' +
      '      <button type="button" class="outline" data-action="close-modal">关闭</button>' +
      '      <button type="button" class="primary" data-action="simulate-extra-topup">模拟在校外端领取 +50,000 Token</button>' +
      "    </div>" +
      "  </div>" +
      "</div>"
      );
    }

    if (mType === "studentGradesModal") {
      var sgCourse = getCourse(state.modal.courseId || state.selectedCourseId);
      var sgData = buildCourseGradebookData(sgCourse);
      var sgKey = state.modal.studentKey || "";
      var sgRow = sgData.rows.find(function (r) {
        return r.key === sgKey || r.studentNo === sgKey || r.studentId === sgKey;
      });
      if (!sgRow) return "";

      var itemsHtml =
        sgRow.items.length === 0
          ? '<tr><td colspan="5" class="muted">暂无已发布作业记录。</td></tr>'
          : sgRow.items
              .map(function (item) {
                var gradeCellHtml = "";
                var actBtnHtml = "";
                if (item.cellType === "locked") {
                  gradeCellHtml = '<strong class="mono">' + item.score + " 分</strong>";
                  actBtnHtml =
                    '<button type="button" class="outline compact-btn" data-action="matrix-open-detail" data-assignment-id="' +
                    escapeHtml(item.assignmentId) +
                    '" data-student-id="' +
                    escapeHtml(item.studentId) +
                    '">查看档案</button>';
                } else if (item.cellType === "missing_zero") {
                  gradeCellHtml = '<span class="grade-zero-pill">0 分（缺交）</span>';
                  actBtnHtml =
                    '<button type="button" class="outline compact-btn" data-action="open-assignment-detail" data-assignment-id="' +
                    escapeHtml(item.assignmentId) +
                    '">查看该作业</button>';
                } else if (item.cellType === "pending_grade") {
                  gradeCellHtml = '<span class="badge warning">待定分</span>';
                  actBtnHtml =
                    '<button type="button" class="primary compact-primary" data-action="matrix-open-detail" data-assignment-id="' +
                    escapeHtml(item.assignmentId) +
                    '" data-student-id="' +
                    escapeHtml(item.studentId) +
                    '">去定分 →</button>';
                } else if (item.cellType === "collecting_locked") {
                  gradeCellHtml =
                    '<strong class="mono">' +
                    item.score +
                    ' 分</strong> <span class="muted" style="font-size:11.5px">（收集中暂不计入）</span>';
                  actBtnHtml =
                    '<button type="button" class="outline compact-btn" data-action="matrix-open-detail" data-assignment-id="' +
                    escapeHtml(item.assignmentId) +
                    '" data-student-id="' +
                    escapeHtml(item.studentId) +
                    '">查看档案</button>';
                } else if (item.cellType === "collecting_submitted") {
                  gradeCellHtml = '<span class="badge info">已交（收集中）</span>';
                  actBtnHtml =
                    '<button type="button" class="primary compact-primary" data-action="matrix-open-detail" data-assignment-id="' +
                    escapeHtml(item.assignmentId) +
                    '" data-student-id="' +
                    escapeHtml(item.studentId) +
                    '">去定分 →</button>';
                } else {
                  gradeCellHtml = '<span class="muted">收集中（未截止）</span>';
                  actBtnHtml =
                    '<button type="button" class="outline compact-btn" data-action="open-assignment-detail" data-assignment-id="' +
                    escapeHtml(item.assignmentId) +
                    '">查看该作业</button>';
                }

                return (
                  "<tr>" +
                  '  <td style="font-weight:600">' +
                  escapeHtml(item.title) +
                  "</td>" +
                  '  <td class="mono" style="font-size:12px">' +
                  escapeHtml(item.deadline) +
                  "</td>" +
                  '  <td><span class="badge ' +
                  escapeHtml(item.lifecycle.badgeCls) +
                  '">' +
                  escapeHtml(item.lifecycle.label) +
                  "</span></td>" +
                  "  <td>" +
                  gradeCellHtml +
                  "</td>" +
                  '  <td class="act-col">' +
                  actBtnHtml +
                  "</td>" +
                  "</tr>"
                );
              })
              .join("");

      return (
        '<div class="modal" data-action="backdrop-close">' +
        '  <div class="modal-box modal-wide" role="dialog" aria-modal="true" aria-labelledby="modal-sg-title">' +
        '    <button type="button" class="close" data-action="close-modal" aria-label="关闭">×</button>' +
        '    <h3 id="modal-sg-title">历次作业成绩明细 · ' +
        escapeHtml(sgRow.name) +
        "</h3>" +
        '    <p class="muted" style="font-size:13px;margin:4px 0 0">' +
        escapeHtml(sgRow.studentNo) +
        " · " +
        escapeHtml(sgRow.className) +
        " · " +
        escapeHtml(cleanCourseTitle(sgCourse.name)) +
        "</p>" +
        '    <div class="student-grades-summary">' +
        '      <div class="sg-stat"><span class="muted" style="font-size:11.5px">已截止作业</span><strong class="mono" style="font-size:16px">' +
        sgRow.closedTotal +
        " 项</strong></div>" +
        '      <div class="sg-stat"><span class="muted" style="font-size:11.5px">已核定得分</span><strong class="mono" style="font-size:16px">' +
        sgRow.lockedClosedCount +
        " 项</strong></div>" +
        '      <div class="sg-stat"><span class="muted" style="font-size:11.5px">已截止缺交</span><strong class="mono" style="font-size:16px' +
        (sgRow.missingClosedCount > 0 ? ";color:#b42318" : "") +
        '">' +
        sgRow.missingClosedCount +
        " 次（计 0 分）</strong></div>" +
        '      <div class="sg-stat"><span class="muted" style="font-size:11.5px">已截止等权均分</span><strong class="mono" style="font-size:16px">' +
        (sgRow.avgScore !== null ? sgRow.avgScore + " 分" : "待定分") +
        "</strong></div>" +
        "    </div>" +
        '    <div class="table-scroll" style="max-height:380px;overflow-y:auto">' +
        '      <table class="data-table">' +
        "        <thead>" +
        "          <tr>" +
        "            <th>作业名称</th>" +
        "            <th>截止时间</th>" +
        "            <th>作业阶段</th>" +
        "            <th>核定成绩</th>" +
        '            <th class="act-col">操作</th>' +
        "          </tr>" +
        "        </thead>" +
        "        <tbody>" +
        itemsHtml +
        "        </tbody>" +
        "      </table>" +
        "    </div>" +
        '    <div class="modal-actions">' +
        '      <button type="button" class="outline" data-action="close-modal">关闭</button>' +
        "    </div>" +
        "  </div>" +
        "</div>"
      );
    }

    if (mType === "studentAnalyticsModal") {
      var saCourse = getCourse(state.modal.courseId || state.selectedCourseId);
      var saNo = state.modal.studentNo || "";
      var saRow = buildStudentAnalyticsRows(saCourse, "all").find(function (sr) {
        return sr.studentNo === saNo;
      });
      if (!saRow) return "";

      var saDetailHtml =
        saRow.kpDetails.length === 0
          ? '<tr><td colspan="4" class="muted">本课暂未解析课件知识点。</td></tr>'
          : saRow.kpDetails
              .map(function (d) {
                var barCls = d.masteryPct === null ? "mid" : d.masteryPct >= 80 ? "high" : d.masteryPct >= 65 ? "mid" : "low";
                return (
                  "<tr>" +
                  "  <td>" +
                  '    <div class="muted" style="font-size:11px">' +
                  escapeHtml(d.kp.chapter) +
                  "</div>" +
                  '    <div style="font-weight:650">' +
                  escapeHtml(d.kp.title) +
                  "</div>" +
                  "  </td>" +
                  '  <td class="mono" style="font-size:12px">' +
                  d.totalFreq +
                  ' 次<div class="muted" style="font-size:11px">Wiki ' +
                  d.wikiViews +
                  " · 问答 " +
                  d.agentAsks +
                  "</div></td>" +
                  '  <td style="min-width:150px">' +
                  (d.masteryPct !== null
                    ? '<div class="mastery-bar-wrap"><div class="mastery-bar-track"><span class="mastery-bar-fill ' +
                      barCls +
                      '" style="width:' +
                      d.masteryPct +
                      '%"></span></div><strong class="mono">' +
                      d.masteryPct +
                      "%</strong></div>"
                    : '<span class="muted">待进班采集</span>') +
                  "  </td>" +
                  "  <td>" +
                  (d.isWeakForStu
                    ? '<span class="badge warning">重点薄弱 · 需强化练习</span>'
                    : d.masteryPct === null
                    ? '<span class="muted">—</span>'
                    : '<span class="badge active">掌握良好</span>') +
                  "  </td>" +
                  "</tr>"
                );
              })
              .join("");

      return (
        '<div class="modal" data-action="backdrop-close">' +
        '  <div class="modal-box modal-wide" role="dialog" aria-modal="true" aria-labelledby="modal-sa-title">' +
        '    <button type="button" class="close" data-action="close-modal" aria-label="关闭">×</button>' +
        '    <h3 id="modal-sa-title">学生个人学情报告 · ' +
        escapeHtml(saRow.name) +
        "</h3>" +
        '    <p class="muted" style="font-size:13px;margin:4px 0 0">' +
        escapeHtml(saRow.studentNo) +
        " · " +
        escapeHtml(saRow.className) +
        " · " +
        escapeHtml(cleanCourseTitle(saCourse.name)) +
        "</p>" +
        '    <div class="student-grades-summary">' +
        '      <div class="sg-stat"><span class="muted" style="font-size:11.5px">关联知识点</span><strong class="mono" style="font-size:16px">' +
        saRow.kpDetails.length +
        " 项</strong></div>" +
        '      <div class="sg-stat"><span class="muted" style="font-size:11.5px">累计查阅 &amp; 问答</span><strong class="mono" style="font-size:16px">' +
        saRow.totalFreq +
        " 次</strong></div>" +
        '      <div class="sg-stat"><span class="muted" style="font-size:11.5px">个人平均掌握率</span><strong class="mono" style="font-size:16px">' +
        (saRow.avgMastery !== null ? saRow.avgMastery + "%" : "待进班") +
        "</strong></div>" +
        '      <div class="sg-stat"><span class="muted" style="font-size:11.5px">待强化薄弱点</span><strong class="mono" style="font-size:16px' +
        (saRow.weakCount > 0 ? ";color:#b42318" : "") +
        '">' +
        saRow.weakCount +
        " 项</strong></div>" +
        "    </div>" +
        '    <div class="table-scroll" style="max-height:360px;overflow-y:auto">' +
        '      <table class="data-table">' +
        "        <thead>" +
        "          <tr>" +
        "            <th>章节 / 知识点</th>" +
        "            <th>个人查阅 &amp; 问答</th>" +
        "            <th>掌握情况</th>" +
        "            <th>诊断提示</th>" +
        "          </tr>" +
        "        </thead>" +
        "        <tbody>" +
        saDetailHtml +
        "        </tbody>" +
        "      </table>" +
        "    </div>" +
        '    <div class="modal-actions">' +
        '      <button type="button" class="outline" data-action="close-modal">关闭</button>' +
        '      <button type="button" class="primary" data-action="compose-targeted-for-student" data-student-no="' +
        escapeHtml(saRow.studentNo) +
        '">给该生定向布置强化作业 →</button>' +
        "    </div>" +
        "  </div>" +
        "</div>"
      );
    }

    return "";
  }

  /* ==================== Render Orchestrator ==================== */
  function renderApp() {
    var shellClasses = ["app-shell"];
    if (state.immersivePreview) {
      shellClasses.push("is-immersive");
    } else {
      shellClasses.push("has-proto-bar");
    }

    var chromeHtml = state.immersivePreview ? "" : renderProtoBar();

    var bodyHtml = "";
    if (state.role === "teacher") {
      if (state.teacherLoggedOut) {
        bodyHtml = renderTeacherLogin();
      } else {
        bodyHtml = renderTopbar();
        var isCoursesView = state.teacherView !== "assignment" && state.teacherView !== "publish" && state.teacherView !== "course";
        var primaryViewHtml = isCoursesView
          ? renderTeacherCourses()
          : state.teacherView === "assignment"
          ? renderTeacherAssignmentDetail()
          : state.teacherView === "publish"
          ? renderTeacherPublishBuilder()
          : renderTeacherCourseSpace();
        if (isCoursesView) {
          bodyHtml += '<main class="teacher-workspace-shell">' + primaryViewHtml + "</main>";
        } else {
          var curCourseForApp = getCourse(state.selectedCourseId);
          var curAssignForApp = getSelectedAssignment();
          if (curAssignForApp && curCourseForApp && curAssignForApp.courseId !== curCourseForApp.id) {
            curAssignForApp = null;
          }
          bodyHtml +=
            '<div class="course-main-with-drawer drawer-open">' +
            '  <div class="course-main-primary">' +
            '    <main class="teacher-workspace-shell">' +
            primaryViewHtml +
            "    </main>" +
            "  </div>" +
            renderCourseAssistantPanel(curCourseForApp, curAssignForApp) +
            "</div>";
        }
      }
    } else {
      bodyHtml = renderDshStudentView();
    }

    var fabHtml = state.immersivePreview ? renderImmersiveFab() : "";

    document.getElementById("app").innerHTML =
      '<div class="' + shellClasses.join(" ") + '">' + chromeHtml + bodyHtml + fabHtml + "</div>";
    renderModalsOnly();
  }

  function renderModalsOnly() {
    document.getElementById("modal-root").innerHTML = renderModal();
  }

  function updateEvalTableOnly() {
    var panel = document.getElementById("eval-submissions-panel");
    var assignment = getSelectedAssignment();
    if (!panel || !assignment) return;
    panel.innerHTML = renderUnifiedSubmissionsPanel(assignment);
    var input = document.getElementById("eval-search-input");
    if (input) {
      input.focus();
      var len = input.value.length;
      input.setSelectionRange(len, len);
    }
  }

  /* ==================== Business Handlers ==================== */
  function buildWorkspaceFromAssignment(assign) {
    var cObj = getCourse(assign.courseId);
    var defaultChips = [
      {
        id: "chip_std_1_" + assign.id,
        label: "梳理边界条件与实现思路",
        prompt: "我先按作业正文拆解了核心模块，想确认一下边界输入和异常分支该怎么验证？",
        attachments: [],
        mockReply:
          "建议先列出正常输入、空输入和极限规模三类用例，再逐个核对核心函数返回值与资源释放，确保所有测试用例稳定通过。"
      },
      {
        id: "chip_std_2_" + assign.id,
        label: "附带报错日志排查问题",
        prompt: "运行自测时出现段错误或断言失败，附带了终端输出，帮忙一起定位原因。",
        attachments: ["debug_trace.png"],
        mockReply:
          "从终端日志看，问题集中在边界索引越界或空指针解引用。建议在访问前增加合法性检查，并配合编译器 sanitizer 重新复测。"
      }
    ];
    var models = (DATA.availableModels && DATA.availableModels.slice()) || [
      "DeepSeek-V3",
      "DeepSeek-R1",
      "Qwen-2.5-Coder",
      "Claude-3.7-Sonnet"
    ];
    return {
      key: "ws_" + assign.id,
      courseId: cObj.id,
      courseCode: cObj.courseCode,
      assignmentId: assign.id,
      teacherName: cObj.teacherName,
      courseShort: cObj.name.replace(/[《》]/g, "").replace(/程序设计.*/, ""),
      courseFull: cObj.name,
      taskLabel: assign.title.slice(0, 18),
      taskFullTitle: assign.title,
      mode: "coursework",
      lifecycleStatus: "pending",
      badge: "待开始",
      reportDoc: null,
      workspacePath: "~/HUST/" + cObj.code + "/" + assign.id.replace(/[^a-zA-Z0-9_-]/g, ""),
      model: models[0],
      availableModels: models,
      activeSessionId: "sess-" + assign.id + "-1",
      summaryNote: "完成核心功能实现与边界测试验证。",
      teacherGrade: null,
      teacherComment: "",
      submittedAt: null,
      commitSha: "init0001",
      tokensUsed: 0,
      sessions: [],
      codeFiles: [],
      quickChips: defaultChips
    };
  }

  function generateUniqueCourseCode() {
    var letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    var num = 200 + ((state.courses.length * 37 + 19) % 700);
    var suffix = letters[state.courses.length % letters.length];
    var candidate = "CS" + num + suffix;
    while (
      state.courses.some(function (c) {
        return (c.courseCode || "").toUpperCase() === candidate;
      })
    ) {
      num += 1;
      candidate = "CS" + num + suffix;
    }
    return candidate;
  }

  function handleAssistantMaterialUpload(course, customFileName, silentMode) {
    if (!course) return null;
    var astUpload = getCourseAssistant(course);
    var sampleUploads = [
      { name: "第 6 章-常见内存越界与 ASan 调试实战课件.pptx", type: "PPT 课件", syncedToDsh: true },
      { name: "实验常见报错定位对照手册.pdf", type: "实验指导", syncedToDsh: true },
      { name: "课程工程规范自查清单.md", type: "规范文档", syncedToDsh: true }
    ];
    var nextMat;
    if (customFileName) {
      nextMat = { name: customFileName, type: "上传课件", syncedToDsh: true };
    } else {
      nextMat =
        sampleUploads.find(function (m) {
          return !(astUpload.materials || []).some(function (em) {
            return em.name === m.name;
          });
        }) || {
          name: "补充教学课件-" + ((astUpload.materials || []).length + 1) + ".pptx",
          type: "PPT 课件",
          syncedToDsh: true
        };
    }
    if (!astUpload.materials) astUpload.materials = [];
    if (
      !astUpload.materials.some(function (em) {
        return em.name === nextMat.name;
      })
    ) {
      astUpload.materials.push(nextMat);
    }
    if (!Array.isArray(course.knowledgePoints)) course.knowledgePoints = [];
    if (
      !course.knowledgePoints.some(function (kp) {
        return kp.sourceMaterial === nextMat.name;
      })
    ) {
      course.knowledgePoints.push(
        deriveKnowledgePointFromMaterial(course, nextMat.name, course.knowledgePoints.length)
      );
    }
    if (silentMode) return nextMat;

    dispatchPromptToCourseAssistant({
      course: course,
      nodeLabel: "课件解析",
      promptText: "我刚上传了课程资料《" + nextMat.name + "》，请同步写入静态知识 Wiki 与 RAG 知识库并梳理实验考点。",
      runEffect: function () {
        return {
          replyText:
            "已读完新上传课件《" +
            nextMat.name +
            "》，已同步更新 **RAG 向量库与静态知识 Wiki**（并在「班级学情」生成对应知识点条目）：\n" +
            "- 指针/内存边界释放与条件更新防越界\n" +
            "- 编译警告清零与异常分支自测覆盖\n" +
            "- 常见报错定位与最小可复现用例拆解",
          actions: [
            {
              label: "按此课件起草实验作业 →",
              action: "draft-from-material",
              attrs: { "data-mat-name": nextMat.name }
            }
          ]
        };
      },
      toastText: "已上传《" + nextMat.name + "》并同步至静态知识 Wiki 与 RAG 知识库"
    });
    return nextMat;
  }

  function populatePublishDraftFromAssistant(course, materialName, focusNote, silentMode) {
    if (!course) return null;
    var ast = getCourseAssistant(course);
    var tpl = ast.draftTemplate || {};
    var mats = ast.materials || [];
    var pickedMat = materialName || (mats.length > 0 ? mats[mats.length - 1].name : "");
    var focus = (focusNote || "").trim();
    var baseAtts = Array.isArray(tpl.attachments) ? tpl.attachments.slice() : [];
    if (pickedMat && baseAtts.indexOf(pickedMat) === -1) {
      baseAtts.unshift(pickedMat);
    }
    var baseDraft = makeInitialPublishDraft(course);
    var cleanTitle = cleanCourseTitle(course.name);
    var matShort = pickedMat
      ? pickedMat
          .replace(/\.(pptx?|pdf|docx?|md|zip|cpp)$/i, "")
          .replace(/^第\s*\d+\s*章[-·\s]*/, "")
      : cleanTitle + " 专题";
    var nextTitle = materialName
      ? "实验：" + matShort + (focus ? "（" + focus.slice(0, 14) + "）" : "专项训练")
      : tpl.title || baseDraft.title;
    var nextDesc =
      materialName || focus
        ? [
            "## 实验目标",
            "结合课程资料《" + (pickedMat || cleanTitle + " 教学大纲") + "》开展实战编码与边界自测" + (focus ? "，重点考察：**" + focus + "**。" : "。"),
            "",
            "## 任务要求",
            "1. 在定制版 DSH 独立拆解模块并完成核心逻辑实现。",
            "2. 覆盖正常输入、空边界及异常回滚场景。",
            focus ? "3. 专项自查：" + focus + "。" : "3. 提交时附带完整自测运行记录与百字实验小结。"
          ].join("\n")
        : tpl.descriptionMd || baseDraft.descriptionMd;

    state.draftMaterialName = pickedMat;
    state.draftFocusNote = focus;
    state.publishDraft = {
      title: nextTitle,
      deadline: tpl.deadline || baseDraft.deadline,
      classDeadlines: deepClone(baseDraft.classDeadlines || {}),
      descriptionMd: nextDesc,
      attachments: baseAtts.length > 0 ? baseAtts : baseDraft.attachments,
      mdPreviewMode: false
    };
    state.lastDraftedByAssistant = true;
    state.teacherView = "publish";
    state.modal = null;
    if (silentMode) return state.publishDraft;
    renderApp();
    scrollAssistantChatToBottom();
    showToast("已按《" + (pickedMat || "本课模板") + "》生成 4 字段实验草稿");
    return state.publishDraft;
  }

  function createCourseEntry(opts) {
    var rawName = String((opts && opts.rawName) || "").trim();
    var formattedName = rawName.indexOf("《") === 0 ? rawName : "《" + rawName.replace(/[《》]/g, "") + "》";
    var cTags = Array.isArray(opts && opts.tags) ? opts.tags.slice() : [];
    var cClass = String((opts && opts.classLabel) || "默认教学班").trim() || "默认教学班";
    var cMode = (opts && opts.mode) || "guided_tutor";
    var isEmptyMaterials = !!(opts && opts.emptyMaterials);
    var newId = "c_new_" + Date.now();
    var newCode = generateUniqueCourseCode();
    var tInfo = state.platformMeta.currentTeacher;
    var termLabel = (cTags.length > 0 ? cTags.join(" · ") + " · " : "") + cClass;
    var inviteText =
      "请同学们打开定制版 DSH，输入班级码 " +
      newCode +
      " 加入" +
      formattedName +
      "（" +
      cClass +
      "），即可自动同步本课全部作业与助教答疑。";

    var newCourse = {
      id: newId,
      code: newCode.slice(0, 5),
      courseCode: newCode,
      name: formattedName,
      tags: cTags,
      term: cTags[0] || "",
      gradeLevel: cTags[1] || "",
      classLabel: cClass,
      termLabel: termLabel,
      gradeLabel: (cTags[0] ? cTags[0] + " · " : "") + "0 人已加入",
      status: "active",
      studentCount: 60,
      joinedCount: 0,
      linkedStudentCount: 0,
      teacherName: tInfo ? tInfo.name : "周明哲 副教授",
      studentDshJoined: false,
      inviteText: inviteText,
      classes: [
        {
          id: "cls_" + newId + "_1",
          name: cClass,
          code: newCode,
          joinedCount: 0,
          scheduleHint: "首开教学班",
          matchClasses: [cClass]
        }
      ],
      qaFaq: [],
      qaThreads: [],
      joinedStudentsSample: [],
      assistant: createDefaultAssistant(formattedName, cMode, { emptyMaterials: isEmptyMaterials })
    };

    state.courses.unshift(newCourse);
    state.selectedCourseId = newId;
    state.lastCreatedCourse = {
      id: newId,
      name: formattedName,
      courseCode: newCode,
      termLabel: newCourse.termLabel,
      inviteText: inviteText
    };
    return newCourse;
  }

  function handleConfirmCourse() {
    var nameEl = document.getElementById("course-name-input");
    var tagsEl = document.getElementById("course-tags-input");
    var classEl = document.getElementById("course-class-input");
    var modeEl = document.getElementById("course-assistant-mode");
    var statusEl = document.getElementById("course-status-select");

    var rawName = nameEl ? nameEl.value.trim() : "";
    var cTags = parseCourseTagsInput(tagsEl ? tagsEl.value : "");
    var cClass = classEl ? classEl.value.trim() : "";
    var cMode = modeEl ? modeEl.value : "guided_tutor";

    if (!rawName) {
      showToast("请填写课程名称");
      if (nameEl) nameEl.focus();
      return;
    }

    var formattedName = rawName.indexOf("《") === 0 ? rawName : "《" + rawName.replace(/[《》]/g, "") + "》";
    var termLabel = (cTags.length > 0 ? cTags.join(" · ") + (cClass ? " · " : "") : "") + (cClass || "");

    if (state.modal && state.modal.mode === "edit" && state.modal.courseId) {
      var editObj = getCourse(state.modal.courseId);
      if (editObj) {
        editObj.name = formattedName;
        editObj.tags = cTags;
        editObj.term = cTags[0] || "";
        editObj.gradeLevel = cTags[1] || "";
        editObj.classLabel = cClass || editObj.classLabel || "";
        editObj.termLabel = termLabel || editObj.classLabel || "";
        if (statusEl && (statusEl.value === "active" || statusEl.value === "archived")) {
          editObj.status = statusEl.value;
        }
        var astEdit = getCourseAssistant(editObj);
        astEdit.mode = cMode;
        astEdit.modeLabel =
          cMode === "open_engineering"
            ? "工程协作（开放多模型与外部工具）"
            : "基础课引导（禁直接给代码）";
        editObj.inviteText =
          "请同学们打开定制版 DSH，输入班级码 " +
          editObj.courseCode +
          " 加入" +
          formattedName +
          "，即可自动同步本课全部作业与助教答疑。";
        (state.dshData.workspaces || []).forEach(function (w) {
          if (w.courseId === editObj.id) {
            w.courseFull = formattedName;
            w.courseShort = formattedName.replace(/[《》]/g, "").replace(/程序设计.*/, "");
            w.tutorMode = cMode;
          }
        });
        state.modal = null;
        renderApp();
        showToast("已更新课程与助教策略：" + formattedName);
      }
      return;
    }

    var createdCourse = createCourseEntry({
      rawName: rawName,
      tags: cTags,
      classLabel: cClass || "默认教学班",
      mode: "guided_tutor",
      emptyMaterials: true
    });
    state.modal = null;
    state.selectedCourseId = createdCourse.id;
    state.selectedAssignmentId = "";
    state.teacherView = "course";
    state.courseSubTab = "assignments";
    state.courseClassFilter = "all";
    state.publishStatusFilter = "all";
    state.publishSearchQuery = "";
    state.publishDraft = makeInitialPublishDraft(createdCourse);
    renderApp();
    showToast("已创建《" + cleanCourseTitle(createdCourse.name) + "》（班级码 " + createdCourse.courseCode + "），已直接进入课程工作台");
  }

  function handleAddParallelClass() {
    var inp = document.getElementById("new-class-name-input");
    var className = inp ? inp.value.trim() : "";
    if (!className) {
      showToast("请输入新教学班名称（例如：计科 2504 班）");
      if (inp) inp.focus();
      return;
    }
    var course = getCourse((state.modal && state.modal.courseId) || state.selectedCourseId);
    if (!course) return;
    if (!Array.isArray(course.classes) || course.classes.length === 0) {
      course.classes = getCourseClasses(course);
    }
    var newClsCode = generateUniqueCourseCode();
    var newCls = {
      id: "cls_" + Date.now(),
      name: className,
      code: newClsCode,
      joinedCount: 0,
      scheduleHint: "平行教学班",
      matchClasses: [className]
    };
    course.classes.push(newCls);
    course.classLabel = course.classes
      .map(function (item) {
        return item.name;
      })
      .join(" / ");
    state.modal = null;
    renderApp();
    showToast("已添加平行班「" + className + "」，班级码 " + newClsCode);
  }

  function handleImportSyllabusPlan(course, customFileName, silentMode) {
    if (!course) return null;
    var ast = getCourseAssistant(course);
    var cleanTitle = cleanCourseTitle(course.name);
    var syllabusName = customFileName || cleanTitle + "-教学大纲与实验指导书.pdf";
    if (!ast.materials) ast.materials = [];
    if (
      !ast.materials.some(function (m) {
        return m.name === syllabusName;
      })
    ) {
      ast.materials.unshift({ name: syllabusName, type: "教学大纲", syncedToDsh: true });
    }

    var existingCount = getCourseAssignments(course.id).length;
    var classes = getCourseClasses(course);
    var planTemplates = [
      {
        weekLabel: "第 3 周计划",
        title: "实验 1：" + cleanTitle + " 基础环境与核心结构实现",
        deadline: "2026-10-18 23:59",
        description: "熟悉课程开发工具链与基本数据结构边界检查，完成初始实验框架编码与自测。",
        descriptionMd:
          "## 实验目标\n结合《" +
          syllabusName +
          "》第 1~3 章完成基础数据结构实现。\n\n## 提交要求\n- 覆盖空输入与异常参数测试\n- 附带核心测试用例运行结果"
      },
      {
        weekLabel: "第 6 周计划",
        title: "实验 2：" + cleanTitle + " 关键机制与并发/边界处理",
        deadline: "2026-11-08 23:59",
        description: "围绕课程核心机制实现状态流转与资源清理，确保压力与边界用例零报错。",
        descriptionMd:
          "## 实验目标\n完成核心机制的状态迁移、异常回滚与资源释放逻辑。\n\n## 提交要求\n- 通过全套边界校验\n- 在实验小结中说明关键不变量"
      },
      {
        weekLabel: "第 10 周计划",
        title: "实验 3：" + cleanTitle + " 性能优化与综合调试",
        deadline: "2026-12-06 23:59",
        description: "定位并消除核心路径的性能瓶颈与内存隐患，形成完整调试记录。",
        descriptionMd:
          "## 实验目标\n对核心执行路径进行复杂度分析与优化，确保无内存泄漏与越界访问。\n\n## 提交要求\n- 提交优化前后对比测试结果\n- 附带关键调试过程记录"
      },
      {
        weekLabel: "第 14 周计划",
        title: "期末综合课程设计：" + cleanTitle + " 完整系统实现",
        deadline: "2026-12-28 23:59",
        description: "综合运用全学期知识完成端到端系统设计、接口实现与全流程回归测试。",
        descriptionMd:
          "## 课程设计目标\n综合全学期核心章节完成完整工程项目，支持多模块协作与完整自测。\n\n## 提交要求\n- 完整源码仓库与测试报告\n- 明确模块划分与边界防御说明"
      }
    ];

    var createdIds = [];
    planTemplates.forEach(function (tpl, idx) {
      var aid = "a_plan_" + Date.now() + "_" + (idx + 1);
      var classDeadlines = {};
      classes.forEach(function (cls) {
        classDeadlines[cls.id] = tpl.deadline;
      });
      var draftAssign = {
        id: aid,
        courseId: course.id,
        weekLabel: tpl.weekLabel,
        title: existingCount > 0 ? "计划 " + (existingCount + idx + 1) + "：" + tpl.title : tpl.title,
        status: "draft",
        taGraded: false,
        teacherRubricText:
          (DATA.rubricTemplates && DATA.rubricTemplates[0] && DATA.rubricTemplates[0].text) ||
          "功能与边界占 60 分，内存释放与安全占 25 分，排错思考参考 15 分。",
        deadline: tpl.deadline,
        classDeadlines: classDeadlines,
        linkedCount: course.joinedCount || 0,
        draftCount: 0,
        submittedCount: 0,
        notStartedCount: course.joinedCount || 0,
        totalCount: course.studentCount || course.joinedCount || 60,
        linkedToStudentDsh: false,
        attachments: [syllabusName],
        description: tpl.description,
        descriptionMd: tpl.descriptionMd,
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
        objectiveReportSummary: "由《" + syllabusName + "》自动拆解的待发布实验草稿，老师确认发布后才会同步至学生 DSH。",
        topicClusters: [],
        behaviorDistribution: {
          self_decompose: 0,
          iterative_refine: 0,
          high_repeat_long: 0,
          minimal_or_zero_trace: 0
        },
        teachingSuggestions: ["待发布开放后，系统将随学生提交自动生成学情诊断。"],
        starterFiles: [
          {
            path: "src/main.cpp",
            lines: 10,
            changeStat: "初始框架",
            language: "cpp",
            content: "// " + tpl.title + "\nint main() {\n    return 0;\n}"
          }
        ],
        unsubmittedStudents: [],
        submissions: []
      };
      state.assignments.push(draftAssign);
      createdIds.push(aid);
    });

    state.courseSubTab = "assignments";
    state.publishStatusFilter = "all";
    if (!state.selectedAssignmentId && createdIds.length > 0) {
      state.selectedAssignmentId = createdIds[0];
    }
    if (silentMode) {
      return { syllabusName: syllabusName, createdIds: createdIds };
    }
    if (!ast.teacherChat) ast.teacherChat = [];
    ast.teacherChat.push({
      role: "assistant",
      time: "刚刚",
      text:
        "已解析《" +
        syllabusName +
        "》并为您拆出 **4 项待发布实验草稿**（实验 1 ~ 实验 3 + 期末综合课程设计）：\n" +
        "- 草稿**不会立即推给学生 DSH**，您可按教学进度逐个微调截止时间并点「发布开放 →」。"
    });
    renderApp();
    scrollAssistantChatToBottom();
    showToast("已从《" + syllabusName + "》拆出 4 项待发布实验草稿");
    return { syllabusName: syllabusName, createdIds: createdIds };
  }

  function syncPublishedAssignmentToDsh(assign, course) {
    if (!assign || !course || assign.status === "draft") return;
    var st = state.dshData.student || state.platformMeta.currentStudent;
    if (!course.studentDshJoined) return;
    if (
      assign.targetScope === "selected" &&
      Array.isArray(assign.targetStudents) &&
      assign.targetStudents.indexOf(st.studentNo) === -1
    ) {
      return;
    }
    assign.linkedToStudentDsh = true;
    var hasStu =
      (assign.submissions || []).some(function (s) {
        return s.studentId === st.id;
      }) ||
      (assign.unsubmittedStudents || []).some(function (u) {
        return u.studentId === st.id;
      });
    if (!hasStu) {
      assign.linkedCount = Math.max(assign.linkedCount || 0, course.joinedCount || 0);
      if (assign.linkedCount === 0) assign.linkedCount = 1;
      assign.notStartedCount = (assign.notStartedCount || 0) + 1;
      if (!Array.isArray(assign.unsubmittedStudents)) assign.unsubmittedStudents = [];
      assign.unsubmittedStudents.unshift({
        studentId: st.id,
        studentNo: st.studentNo,
        name: st.name,
        className: st.className,
        statusText: "已关联未开始",
        lastActiveNote: "已在 DSH 收到新作业，尚未开始"
      });
    }
    var existsWs = (state.dshData.workspaces || []).some(function (w) {
      return w.assignmentId === assign.id;
    });
    if (!existsWs) {
      state.dshData.workspaces.unshift(buildWorkspaceFromAssignment(assign));
    }
  }

  function handleConfirmPublish(asDraft, reopenCollection) {
    syncBuilderDraftFromDom();
    var course = getCourse(state.selectedCourseId);
    var draft = state.publishDraft || makeInitialPublishDraft(course);
    var title = (draft.title || "").trim();
    var descMd = (draft.descriptionMd || "").trim();
    var deadline = (draft.deadline || "").trim();
    var classDeadlines = deepClone(draft.classDeadlines || {});
    var attachments = (draft.attachments || []).filter(Boolean);
    var targetScope = draft.targetScope === "selected" ? "selected" : "all";
    var targetStudents = Array.isArray(draft.targetStudents) ? draft.targetStudents.slice() : [];
    var knowledgePointIds = Array.isArray(draft.knowledgePointIds) ? draft.knowledgePointIds.slice() : [];

    if (!title) {
      showToast("请填写作业标题");
      return;
    }
    if (!asDraft && targetScope === "selected" && targetStudents.length === 0) {
      showToast("请至少勾选 1 名定向发布学生，或切换为「班级全部学生」");
      return;
    }

    var plainDesc = descMd
      .replace(/```[\s\S]*?```/g, "")
      .replace(/^#+\s*/gm, "")
      .replace(/[*`|]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);

    var editAssign = state.editingAssignmentId ? findAssignmentById(state.editingAssignmentId) : null;
    if (editAssign && editAssign.courseId === course.id) {
      var wasDraft = editAssign.status === "draft";
      editAssign.title = title;
      editAssign.deadline = deadline;
      editAssign.classDeadlines = classDeadlines;
      editAssign.attachments = attachments;
      editAssign.targetScope = targetScope;
      editAssign.targetStudents = targetStudents;
      editAssign.knowledgePointIds = knowledgePointIds;
      editAssign.description = plainDesc || editAssign.description || "请按作业正文要求在定制版 DSH 完成并提交。";
      editAssign.descriptionMd = descMd || editAssign.descriptionMd || "## 任务说明\n请按课堂要求完成编码与自测。";

      if (wasDraft) {
        if (asDraft) {
          editAssign.status = "draft";
          state.editingAssignmentId = null;
          state.publishDraft = makeInitialPublishDraft(course);
          state.lastDraftedByAssistant = false;
          state.teacherView = "course";
          state.courseSubTab = "assignments";
          renderApp();
          showToast("已保存草稿《" + title + "》（暂不推送给学生 DSH）");
          return;
        }
        editAssign.status = "evaluating";
        editAssign.linkedCount = targetScope === "selected" ? targetStudents.length : course.joinedCount || 0;
        editAssign.notStartedCount = targetScope === "selected" ? targetStudents.length : Math.max(editAssign.notStartedCount || 0, course.joinedCount || 0);
        syncPublishedAssignmentToDsh(editAssign, course);
        state.selectedAssignmentId = editAssign.id;
        state.editingAssignmentId = null;
        state.publishDraft = makeInitialPublishDraft(course);
        state.lastDraftedByAssistant = false;
        state.modal = null;
        state.teacherView = "course";
        state.courseSubTab = "assignments";
        renderApp();
        showToast(
          targetScope === "selected"
            ? "已定向发布《" + title + "》给所选 " + targetStudents.length + " 名学生"
            : "已正式发布《" + title + "》，已同步至本课各教学班已加入学生 DSH"
        );
        return;
      }

      if (reopenCollection === true) {
        editAssign.status = "evaluating";
      }
      (state.dshData.workspaces || []).forEach(function (w) {
        if (w.assignmentId === editAssign.id) {
          w.taskFullTitle = title;
          w.taskLabel = title.slice(0, 18);
        }
      });
      var backTarget = state.returnToViewAfterEdit === "assignment" ? "assignment" : "course";
      state.selectedAssignmentId = editAssign.id;
      state.editingAssignmentId = null;
      state.returnToViewAfterEdit = "course";
      state.publishDraft = makeInitialPublishDraft(course);
      state.lastDraftedByAssistant = false;
      state.modal = null;
      state.teacherView = backTarget;
      if (backTarget === "course") state.courseSubTab = "assignments";
      renderApp();
      showToast(
        reopenCollection === true
          ? "已保存修改并重新开放《" + title + "》收集"
          : "已保存《" + title + "》的题目与截止时间"
      );
      return;
    }

    var newId = "a_new_" + Date.now();
    var joinedCnt = course.joinedCount || 0;
    var scopedLinkedCnt = targetScope === "selected" ? targetStudents.length : joinedCnt;
    var targetUnsubList =
      targetScope === "selected" && !asDraft
        ? getCourseRosterRecords(course, "all")
            .filter(function (stu) {
              return targetStudents.indexOf(stu.studentNo) !== -1;
            })
            .map(function (stu, idx) {
              return {
                studentId: "stu_t_" + idx + "_" + (stu.studentNo || idx),
                studentNo: stu.studentNo,
                name: stu.name,
                className: stu.className,
                statusText: "定向待开始",
                lastActiveNote: "已向该生定向推送强化作业，等待开始"
              };
            })
        : [];
    var isSe = course.id === "c_se";

    var starterFiles = [
      {
        path: isSe ? "app/service.py" : "src/main.cpp",
        lines: 10,
        changeStat: "初始文件",
        language: isSe ? "python" : "cpp",
        content: isSe
          ? "# " + title + "\n# 请补充核心服务接口与测试用例\ndef run_task():\n    pass"
          : "// " + title + "\n// 请补充核心功能实现与边界测试\nint main() {\n    return 0;\n}"
      }
    ];

    var newAssign = {
      id: newId,
      courseId: course.id,
      title: title,
      status: asDraft ? "draft" : "evaluating",
      taGraded: false,
      teacherRubricText:
        (DATA.rubricTemplates && DATA.rubricTemplates[0] && DATA.rubricTemplates[0].text) ||
        "功能与边界占 60 分，内存释放与安全占 25 分，排错思考参考 15 分。",
      deadline: deadline,
      classDeadlines: classDeadlines,
      targetScope: targetScope,
      targetStudents: targetStudents,
      knowledgePointIds: knowledgePointIds,
      linkedCount: asDraft ? 0 : scopedLinkedCnt,
      draftCount: 0,
      submittedCount: 0,
      notStartedCount: asDraft ? 0 : scopedLinkedCnt,
      totalCount: targetScope === "selected" ? scopedLinkedCnt : course.studentCount || joinedCnt,
      linkedToStudentDsh: !asDraft && !!course.studentDshJoined,
      attachments: attachments,
      description: plainDesc || "请按作业正文要求在定制版 DSH 完成并提交。",
      descriptionMd: descMd || "## 任务说明\n请按课堂要求完成编码与自测。",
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
      objectiveReportSummary: asDraft
        ? "待发布草稿，正式发布开放后将同步至学生 DSH。"
        : targetScope === "selected"
        ? "已向指定的 " + targetStudents.length + " 名学生定向推送强化作业。"
        : "新作业刚发布，已自动推送给本课各教学班已加入的 " + joinedCnt + " 名同学。",
      topicClusters: [],
      behaviorDistribution: {
        self_decompose: 0,
        iterative_refine: 0,
        high_repeat_long: 0,
        minimal_or_zero_trace: 0
      },
      teachingSuggestions: [
        "作业刚发布，待学生开始作业并展开提问后，系统将自动聚类全班高频提问话题。"
      ],
      starterFiles: starterFiles,
      unsubmittedStudents: targetUnsubList,
      submissions: []
    };

    state.assignments.unshift(newAssign);
    state.selectedAssignmentId = newId;
    if (!asDraft) {
      syncPublishedAssignmentToDsh(newAssign, course);
    }

    state.editingAssignmentId = null;
    state.publishDraft = makeInitialPublishDraft(course);
    state.lastDraftedByAssistant = false;
    state.modal = null;
    state.teacherView = "course";
    state.courseSubTab = "assignments";
    renderApp();
    showToast(
      asDraft
        ? "已保存草稿《" + title + "》（暂不推送给学生 DSH）"
        : targetScope === "selected"
        ? "已定向发布《" + title + "》给所选 " + targetStudents.length + " 名学生"
        : "已发布《" + title + "》，已自动同步至本课各教学班已加入的学生 DSH"
    );
  }

  function publishDraftAssignmentNow(assignId) {
    var assign = findAssignmentById(assignId);
    if (!assign) return;
    var course = getCourse(assign.courseId);
    assign.status = "evaluating";
    assign.linkedCount = Math.max(assign.linkedCount || 0, course.joinedCount || 0);
    assign.notStartedCount = Math.max(assign.notStartedCount || 0, course.joinedCount || 0);
    assign.objectiveReportSummary =
      "已开放发布，并自动推送给本课各教学班已加入的同学。";
    syncPublishedAssignmentToDsh(assign, course);
    renderApp();
    showToast("已正式发布《" + assign.title + "》，并推送至学生端 DSH");
  }

  function handleJoinByCode(rawCode) {
    var code = (rawCode || "").trim().toUpperCase();
    if (!code) {
      showToast("请输入 6 位班级码（如 CS101C）");
      return;
    }

    var st = state.dshData.student;
    var match = findCourseAndClassByCode(code);
    if (!match || !match.course) {
      showToast("未找到班级码 " + code + "（可试 CS101C、CS102B 或教师新建教学班的班级码）");
      return;
    }
    var matchedCourse = match.course;
    var matchedClass = match.matchedClass;
    var usedCode = (matchedClass && matchedClass.code) || matchedCourse.courseCode || code;

    var wasJoined = !!matchedCourse.studentDshJoined;
    matchedCourse.studentDshJoined = true;
    matchedCourse.joinedStudentsSample = matchedCourse.joinedStudentsSample || [];
    var hasInSample = matchedCourse.joinedStudentsSample.some(function (s) {
      return s.studentNo === st.studentNo;
    });
    if (!hasInSample) {
      matchedCourse.joinedStudentsSample.unshift({
        studentNo: st.studentNo,
        name: st.name,
        className: (matchedClass && matchedClass.name) || st.className,
        joinedAt: "刚刚",
        submittedTasksCount: 0
      });
    }
    if (!wasJoined) {
      matchedCourse.joinedCount = (matchedCourse.joinedCount || 0) + 1;
      matchedCourse.linkedStudentCount = matchedCourse.joinedCount;
      if (matchedClass) {
        matchedClass.joinedCount = (matchedClass.joinedCount || 0) + 1;
      }
    }

    var qaWs = ensureCourseQaWorkspace(matchedCourse);
    var cAssigns = getCourseAssignments(matchedCourse.id).filter(function (a) {
      return a.status !== "draft";
    });
    var firstKey = null;
    cAssigns.forEach(function (a) {
      var ws = state.dshData.workspaces.find(function (w) {
        return w.assignmentId === a.id;
      });
      if (!ws) {
        ws = buildWorkspaceFromAssignment(a);
        ws.courseCode = usedCode;
        state.dshData.workspaces.unshift(ws);
        a.linkedToStudentDsh = true;
        var hasStu =
          (a.submissions || []).some(function (s) {
            return s.studentId === st.id;
          }) ||
          (a.unsubmittedStudents || []).some(function (u) {
            return u.studentId === st.id;
          });
        if (!hasStu) {
          a.linkedCount += 1;
          a.notStartedCount += 1;
          a.unsubmittedStudents.unshift({
            studentId: st.id,
            studentNo: st.studentNo,
            name: st.name,
            className: st.className,
            statusText: "已关联未开始",
            lastActiveNote: "已通过班级码 " + usedCode + " 加入同步"
          });
        }
      }
      if (!firstKey) firstKey = ws.key;
    });
    if (firstKey) state.dshWorkspaceKey = firstKey;
    else if (qaWs) state.dshWorkspaceKey = qaWs.key;
    state.dshShowLogin = false;
    state.dshJoinInput = "";
    renderApp();
    var clsHint = matchedClass ? "（" + matchedClass.name + "）" : "";
    if (cAssigns.length > 0) {
      showToast("已通过班级码 " + usedCode + clsHint + " 加入" + matchedCourse.name + "（同步 " + cAssigns.length + " 项已发布作业）");
    } else {
      showToast("已通过班级码 " + usedCode + clsHint + " 加入" + matchedCourse.name + "，老师发布作业后将自动同步");
    }
  }

  function handlePullTemplate() {
    var ws = getActiveDshWorkspace();
    var assign = ws.assignmentId ? findAssignmentById(ws.assignmentId) : null;
    var starterFiles =
      assign && assign.starterFiles && assign.starterFiles.length
        ? deepClone(assign.starterFiles)
        : [
            {
              path: ws.courseId === "c_se" ? "app/main.py" : "src/main.cpp",
              lines: 18,
              changeStat: "已初始化",
              language: ws.courseId === "c_se" ? "python" : "cpp",
              content: "// 已初始化工作区文件，可开始编写代码"
            }
          ];
    ws.codeFiles = starterFiles;
    ws.lifecycleStatus = "in_progress";
    ws.badge = "进行中";
    var firstSessId = "sess-" + ws.key + "-1";
    ws.sessions = [
      {
        sessionId: firstSessId,
        label: "Session 1 · 初始思路与编码",
        turns: []
      }
    ];
    ws.activeSessionId = firstSessId;
    state.dshCodeFileIdx = 0;
    state.dshInspectorTab = "brief";

    if (assign && assign.unsubmittedStudents) {
      var st = state.dshData.student;
      assign.unsubmittedStudents.forEach(function (u) {
        if (u.studentId === st.id) {
          if (u.statusText === "已关联未开始" && assign.notStartedCount > 0) {
            assign.notStartedCount -= 1;
            assign.draftCount += 1;
          }
          u.statusText = "进行中（草稿）";
          u.lastActiveNote = "已在 DSH 初始化工作区并开启 Session 1（尚未提交）";
        }
      });
    }

    renderApp();
    showToast("已初始化工作区至 " + ws.workspacePath + "，进入 Session 1");
  }

  function pushDshTurn(ws, promptText, replyText, attachments, toolsUsed, insightTag, citedRefs, guardrailTriggered) {
    if (!ws.sessions || ws.sessions.length === 0) {
      var sid = "sess-" + ws.key + "-1";
      ws.sessions = [{ sessionId: sid, label: "Session 1", turns: [] }];
      ws.activeSessionId = sid;
    }
    var activeSess =
      ws.sessions.find(function (s) {
        return s.sessionId === ws.activeSessionId;
      }) || ws.sessions[0];

    var maxTurnId = 0;
    ws.sessions.forEach(function (s) {
      (s.turns || []).forEach(function (t) {
        if (t.turnId > maxTurnId) maxTurnId = t.turnId;
      });
    });

    var cost = 1950;
    activeSess.turns.push({
      turnId: maxTurnId + 1,
      time: "刚刚",
      studentPrompt: promptText,
      assistantReply: replyText,
      attachments: attachments || [],
      toolsUsed: toolsUsed || [],
      citedRefs: citedRefs || [],
      guardrailTriggered: !!guardrailTriggered,
      topicTag: insightTag || "课堂实时交互",
      tokens: cost
    });
    ws.tokensUsed = (ws.tokensUsed || 0) + cost;

    var st = state.dshData.student;
    st.extraTokenBalance = Math.max(0, (st.extraTokenBalance || 0) - cost);
    state.dshDraftAttach = false;
    state.dshDraftInput = "";
  }

  function handleDshSubmit() {
    var ws = getActiveDshWorkspace();
    var assign = ws.assignmentId ? findAssignmentById(ws.assignmentId) : null;
    var noteEl = document.getElementById("dsh-inspector-summary");
    var summaryNote = noteEl ? noteEl.value.trim() : ws.summaryNote || "";
    ws.summaryNote = summaryNote;
    ws.submittedAt = "2026-12-08 刚刚 (DSH 提交)";
    ws.lifecycleStatus = "submitted";
    ws.badge = "已提交 · 待评";
    ws.teacherGrade = null;
    ws.teacherComment = "";

    var st = state.dshData.student;
    if (assign) {
      var prevUnsub = (assign.unsubmittedStudents || []).find(function (u) {
        return u.studentId === st.id;
      });
      if (prevUnsub) {
        if (prevUnsub.statusText === "进行中（草稿）" && assign.draftCount > 0) {
          assign.draftCount -= 1;
        } else if (assign.notStartedCount > 0) {
          assign.notStartedCount -= 1;
        }
        assign.unsubmittedStudents = assign.unsubmittedStudents.filter(function (u) {
          return u.studentId !== st.id;
        });
      }

      var existingSub = (assign.submissions || []).find(function (s) {
        return s.studentId === st.id;
      });

      var mappedSessions = (ws.sessions || []).map(function (s) {
        var sessTokens = (s.turns || []).reduce(function (acc, t) {
          return acc + (t.tokens || 1950);
        }, 0);
        return {
          sessionId: s.sessionId,
          title: s.label,
          startedAt: "2026-12-08 刚刚",
          durationMinutes: Math.max(15, (s.turns || []).length * 6),
          tokens: sessTokens,
          turns: (s.turns || []).map(function (t) {
            return {
              turnId: t.turnId,
              time: t.time,
              studentPrompt: t.studentPrompt,
              aiActionSummary: t.assistantReply.slice(0, 100) + (t.assistantReply.length > 100 ? "..." : ""),
              toolSummary: (t.toolsUsed || []).join(" · ") || ws.model,
              attachments: t.attachments || [],
              filesChanged: [],
              inputTokens: 950,
              outputTokens: 1000,
              citedRefs: t.citedRefs || [],
              guardrailTriggered: !!t.guardrailTriggered,
              topicTag: t.topicTag || "DSH 同步"
            };
          })
        };
      });

      var totalTurns = countWorkspaceTurns(ws);
      var firstTurn = mappedSessions[0] && mappedSessions[0].turns[0] ? mappedSessions[0].turns[0] : null;
      var firstFilePath =
        (ws.codeFiles && ws.codeFiles[0] && ws.codeFiles[0].path) || "src/main.cpp";
      var newBehaviorType = totalTurns > 0 ? "self_decompose" : "minimal_or_zero_trace";
      var submitCourse = assign ? getCourse(assign.courseId) : null;
      var newAssessment = buildSubmittedAssessment(
        st.name,
        mappedSessions,
        totalTurns,
        firstTurn,
        firstFilePath,
        submitCourse
      );

      if (existingSub) {
        if (assign.behaviorDistribution && existingSub.behaviorType !== newBehaviorType) {
          if (assign.behaviorDistribution[existingSub.behaviorType] > 0) {
            assign.behaviorDistribution[existingSub.behaviorType] -= 1;
          }
          assign.behaviorDistribution[newBehaviorType] =
            (assign.behaviorDistribution[newBehaviorType] || 0) + 1;
        }
        existingSub.behaviorType = newBehaviorType;
        existingSub.submittedAt = ws.submittedAt;
        existingSub.gradedStatus = "pending";
        existingSub.teacherGrade = null;
        existingSub.teacherComment = "";
        existingSub.objectiveStats.sessionsCount = mappedSessions.length;
        existingSub.objectiveStats.turnsCount = totalTurns;
        existingSub.objectiveStats.totalTokens = ws.tokensUsed;
        existingSub.objectiveStats.inputTokens = Math.round(ws.tokensUsed * 0.6);
        existingSub.objectiveStats.outputTokens = Math.round(ws.tokensUsed * 0.4);
        existingSub.objectiveStats.filesChangedCount = (ws.codeFiles || []).length;
        existingSub.sessions = mappedSessions;
        existingSub.learningAssessment = newAssessment;
        existingSub.artifacts.summaryNote = summaryNote;
        existingSub.artifacts.reportDoc = ws.reportDoc ? deepClone(ws.reportDoc) : existingSub.artifacts.reportDoc || null;
        if (ws.codeFiles && ws.codeFiles.length) {
          existingSub.artifacts.files = deepClone(ws.codeFiles);
        }
      } else {
        assign.submittedCount += 1;
        if (assign.behaviorDistribution) {
          assign.behaviorDistribution[newBehaviorType] =
            (assign.behaviorDistribution[newBehaviorType] || 0) + 1;
        }
        if (assign.objectiveMetrics) {
          assign.objectiveMetrics.totalTokens += ws.tokensUsed;
          assign.objectiveMetrics.totalTurns += totalTurns;
        }

        assign.submissions.unshift({
          studentId: st.id,
          studentNo: st.studentNo,
          name: st.name,
          className: st.className,
          behaviorType: newBehaviorType,
          primaryTopic: (firstTurn && firstTurn.topicTag) || "实验实现与提交",
          objectiveTags: totalTurns > 0 ? ["DSH 实时同步提交", "多轮自主推进"] : ["0 对话直接提交"],
          teacherGrade: null,
          teacherComment: "",
          gradedStatus: "pending",
          submittedAt: ws.submittedAt,
          modelsUsed: [ws.model],
          objectiveStats: {
            sessionsCount: mappedSessions.length,
            turnsCount: totalTurns,
            activeDurationMinutes: Math.max(15, totalTurns * 5),
            totalTokens: ws.tokensUsed,
            inputTokens: Math.round(ws.tokensUsed * 0.6),
            outputTokens: Math.round(ws.tokensUsed * 0.4),
            avgPromptLengthChars: firstTurn ? firstTurn.studentPrompt.length : 0,
            maxSameTopicRepeatAsk: 1,
            attachmentsCount: 0,
            promptSimilarityToTitle: 14,
            filesChangedCount: (ws.codeFiles || []).length,
            linesAdded: 64,
            hasSelfHypothesis: totalTurns > 0 ? "结合自身思路分步推进" : "无过程对话记录"
          },
          learningAssessment: newAssessment,
          sessions: mappedSessions,
          artifacts: {
            summaryNote: summaryNote || "完成本实验并提交至教师端。",
            repoUrl: "dsh://hust/" + assign.courseId + "/" + assign.id + "/" + st.studentNo,
            commitSha: ws.commitSha || "dsh9012a",
            reportDoc: ws.reportDoc ? deepClone(ws.reportDoc) : null,
            files: deepClone(ws.codeFiles || [])
          }
        });
      }
    }

    renderApp();
    showToast("已提交《" + ws.taskFullTitle + "》至教师端");
  }

  function exportAssignmentCsv() {
    var assignment = getSelectedAssignment();
    if (!assignment) return;
    var assignCourseCsv = getCourse(assignment.courseId);
    var header = [
      "学号",
      "姓名",
      "班级",
      "行为分类",
      "AI 建议分",
      "知识掌握度",
      "思考独立度",
      "过程一致性",
      "会话数",
      "提问轮次",
      "活跃时长(分钟)",
      "Token 用量",
      "同话题最高追问",
      "主要提问话题",
      "教师评分",
      "教师评语"
    ];
    var rows = (assignment.submissions || []).map(function (s) {
      var st = s.objectiveStats || {};
      var assess = getOrDeriveAssessment(s, assignment, assignCourseCsv);
      var bLabel = (DATA.behaviorMeta[s.behaviorType] && DATA.behaviorMeta[s.behaviorType].label) || s.behaviorType;
      return [
        s.studentNo,
        s.name,
        s.className,
        bLabel,
        assess && assess.suggestedScore !== undefined && assess.suggestedScore !== null ? assess.suggestedScore : "",
        (assess && assess.mastery && assess.mastery.level) || "",
        (assess && assess.independence && assess.independence.level) || "",
        (assess && assess.consistency && assess.consistency.level) || "",
        st.sessionsCount || 0,
        st.turnsCount || 0,
        st.activeDurationMinutes || 0,
        st.totalTokens || 0,
        st.maxSameTopicRepeatAsk || 0,
        s.primaryTopic || "",
        s.teacherGrade !== null ? s.teacherGrade : "",
        s.teacherComment || ""
      ]
        .map(function (cell) {
          return '"' + String(cell).replace(/"/g, '""') + '"';
        })
        .join(",");
    });

    var csvText = "\uFEFF" + header.join(",") + "\n" + rows.join("\n");
    try {
      var blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      var cForDownload = getCourse(assignment.courseId);
      a.download = (cForDownload ? cForDownload.courseCode : assignment.courseId) + "-" + assignment.id + "-objective-report.csv";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 1000);
    } catch (e) {}
    showToast("已导出《" + assignment.title + "》客观数据 CSV（" + rows.length + " 条记录）");
  }

  function exportCourseGradebookCsv(course) {
    if (!course) return;
    var data = buildCourseGradebookData(course);
    var closedAssigns = data.closedAssigns || [];
    var activeCls =
      state.courseClassFilter && state.courseClassFilter !== "all"
        ? getCourseClasses(course).find(function (c) {
            return c.id === state.courseClassFilter;
          })
        : null;
    var scopedRows = data.rows.filter(function (r) {
      return studentMatchesClass(r.className, course, state.courseClassFilter);
    });
    var header = ["学号", "姓名", "教学班"]
      .concat(
        closedAssigns.map(function (a, i) {
          return a.title.split("：")[0] || "作业" + (i + 1);
        })
      )
      .concat(["已截止缺交次数", "待定分项数", "已截止等权均分"]);
    var csvRows = scopedRows.map(function (r) {
      var cells = [r.studentNo, r.name, r.className];
      closedAssigns.forEach(function (a) {
        var c = r.cells[a.id];
        if (!c || c.cellType === "missing_zero") cells.push("0");
        else if (c.cellType === "pending_grade") cells.push("待定分");
        else if (c.cellType === "locked") cells.push(String(c.score));
        else cells.push("0");
      });
      cells.push(String(r.missingClosedCount));
      cells.push(String(r.pendingGradeCount));
      cells.push(r.avgScore !== null ? String(r.avgScore) : "待定分");
      return cells
        .map(function (val) {
          return '"' + String(val || "").replace(/"/g, '""') + '"';
        })
        .join(",");
    });
    var csvText = "\uFEFF" + header.join(",") + "\n" + csvRows.join("\n");
    try {
      var blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = (activeCls ? activeCls.code : course.courseCode || course.id) + "-gradebook.csv";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 1000);
    } catch (e) {}
    showToast(
      "已导出《" +
        cleanCourseTitle(course.name) +
        (activeCls ? " · " + activeCls.name : "") +
        "》作业成绩汇总 CSV（" +
        csvRows.length +
        " 人）"
    );
  }

  function addCourseFaqEntry(course, title, rule, source, clusterId) {
    if (!course) return null;
    if (!Array.isArray(course.qaFaq)) course.qaFaq = [];
    var newId = "faq_" + Date.now() + "_" + Math.floor(Math.random() * 100);
    var entry = {
      id: newId,
      title: (title || "课程答疑口径").trim(),
      rule: (rule || "").trim(),
      updatedAt: "刚刚",
      source: source || "教师新增"
    };
    course.qaFaq.unshift(entry);
    if (clusterId && Array.isArray(course.qaHotClusters)) {
      course.qaHotClusters.forEach(function (hc) {
        if (hc.id === clusterId) hc.coveredByFaqId = newId;
      });
    }
    ensureCourseQaWorkspace(course);
    return entry;
  }

  function matchCourseFaqForQuestion(course, txt) {
    if (!course || !Array.isArray(course.qaFaq) || !txt) return null;
    var qLower = String(txt).toLowerCase();
    var best = null;
    var bestScore = 0;
    course.qaFaq.forEach(function (f) {
      var hay = ((f.title || "") + " " + (f.rule || "")).toLowerCase();
      var score = 0;
      var tokens = qLower.match(/[a-z0-9_+#.-]{2,}|[\u4e00-\u9fa5]{2,}/g) || [];
      tokens.forEach(function (tok) {
        if (tok.length <= 2) {
          if (hay.indexOf(tok) !== -1) score += 2;
        } else {
          for (var i = 0; i <= tok.length - 2; i += 1) {
            var bi = tok.slice(i, i + 2);
            if (hay.indexOf(bi) !== -1) score += 1;
          }
        }
      });
      if (/mac|clang|apple|linux|跨平台|编译/.test(qLower) && /mac|clang|linux|跨平台|编译/.test(hay)) score += 6;
      if (/json|第三方|库/.test(qLower) && /json|第三方|库/.test(hay)) score += 6;
      if (/stl|容器/.test(qLower) && /stl|容器/.test(hay)) score += 6;
      if (/asan|mingw|wsl|泄漏/.test(qLower) && /asan|mingw|wsl|泄漏/.test(hay)) score += 6;
      if (/delete|clear|析构|指针/.test(qLower) && /delete|clear|析构|指针/.test(hay)) score += 6;
      if (score > bestScore) {
        bestScore = score;
        best = f;
      }
    });
    return bestScore >= 2 ? best : null;
  }

  /* ==================== Event Delegation ==================== */
  document.addEventListener("click", function (e) {
    var target = e.target.closest("[data-action]");
    if (!target) return;

    var action = target.getAttribute("data-action");

    if (action === "backdrop-close") {
      if (e.target === target) {
        state.modal = null;
        renderModalsOnly();
      }
      return;
    }

    if (action === "close-modal") {
      state.modal = null;
      renderModalsOnly();
      return;
    }

    if (action === "teacher-logout") {
      state.teacherLoggedOut = true;
      state.modal = null;
      renderApp();
      return;
    }

    if (action === "set-auth-mode") {
      state.authMode = target.getAttribute("data-mode") === "register" ? "register" : "login";
      renderApp();
      return;
    }

    if (action === "set-register-role") {
      state.registerRole = target.getAttribute("data-reg-role") === "student" ? "student" : "teacher";
      renderApp();
      return;
    }

    if (action === "teacher-register") {
      var rUserEl = document.getElementById("regUsername");
      var rPwdEl = document.getElementById("regPassword");
      var rPwd2El = document.getElementById("regPasswordConfirm");
      var rUser = rUserEl ? rUserEl.value.trim() : "";
      var rPwd = rPwdEl ? rPwdEl.value : "";
      var rPwd2 = rPwd2El ? rPwd2El.value : "";
      if (!rUser) {
        showToast("请输入用户名或校园邮箱");
        if (rUserEl) rUserEl.focus();
        return;
      }
      if (!rPwd) {
        showToast("请设置登录密码");
        if (rPwdEl) rPwdEl.focus();
        return;
      }
      if (rPwd !== rPwd2) {
        showToast("两次输入的密码不一致，请核对");
        if (rPwd2El) rPwd2El.focus();
        return;
      }
      if (state.registerRole === "student") {
        var rStuNoEl = document.getElementById("regStudentNo");
        var rStuNameEl = document.getElementById("regStudentName");
        var rStuNo = rStuNoEl ? rStuNoEl.value.trim() : "";
        var rStuName = rStuNameEl ? rStuNameEl.value.trim() : "";
        if (state.dshData && state.dshData.student) {
          if (rStuNo) state.dshData.student.studentNo = rStuNo;
          if (rStuName) state.dshData.student.name = rStuName;
          else if (!rStuName && rUser) state.dshData.student.name = rUser.split("@")[0] || rUser;
        }
        state.teacherLoggedOut = false;
        state.authMode = "login";
        state.role = "dsh";
        state.dshShowLogin = false;
        renderApp();
        showToast("学生账号注册成功，已直接进入定制版 DSH");
        return;
      }
      var displayTeacher = rUser.indexOf("@") !== -1 ? rUser.split("@")[0] : rUser;
      state.platformMeta.currentTeacher.name = displayTeacher || state.platformMeta.currentTeacher.name;
      state.platformMeta.currentTeacher.email = rUser.indexOf("@") !== -1 ? rUser : rUser + "@hust.edu.cn";
      state.teacherLoggedOut = false;
      state.authMode = "login";
      state.role = "teacher";
      renderApp();
      showToast("教师账号注册成功（免审直接开课），已进入教学管理端");
      return;
    }

    if (action === "teacher-login") {
      var tEmailEl = document.getElementById("teacherUsername");
      var tEmail = tEmailEl ? tEmailEl.value.trim() : "";
      if (!tEmail) {
        showToast("请输入用户名或校园邮箱");
        if (tEmailEl) tEmailEl.focus();
        return;
      }
      if (tEmail !== state.platformMeta.currentTeacher.email) {
        state.platformMeta.currentTeacher.email = tEmail.indexOf("@") !== -1 ? tEmail : tEmail + "@hust.edu.cn";
        if (tEmail.indexOf("@") === -1) state.platformMeta.currentTeacher.name = tEmail;
      }
      state.teacherLoggedOut = false;
      renderApp();
      showToast("已登录教学管理端");
      return;
    }

    if (action === "toggle-immersive") {
      state.immersivePreview = !state.immersivePreview;
      renderApp();
      if (state.immersivePreview) {
        showToast("已进入沉浸式预览（按 Esc 或点击右下角退出）");
      }
      return;
    }

    if (action === "switch-role") {
      state.role = target.getAttribute("data-role");
      state.modal = null;
      if (state.role === "dsh") {
        state.dshShowLogin = false;
      }
      renderApp();
      return;
    }

    if (action === "back-to-courses") {
      state.teacherView = "courses";
      state.modal = null;
      renderApp();
      return;
    }

    if (action === "enter-course") {
      var cIdTarget = target.getAttribute("data-course-id");
      if (cIdTarget) state.selectedCourseId = cIdTarget;
      var cAssignsEnter = getCourseAssignments(state.selectedCourseId);
      var preferredEnter = cAssignsEnter.find(function (a) {
        return a.id === "a_cpp_5";
      });
      state.selectedAssignmentId = preferredEnter ? preferredEnter.id : cAssignsEnter[0] ? cAssignsEnter[0].id : "";
      state.teacherView = "course";
      state.courseSubTab = "assignments";
      state.courseClassFilter = "all";
      state.activeTaSkill = "prep";
      state.evalBucket = "all";
      state.rubricEditorOpen = false;
      state.qaOutlineExpanded = false;
      state.editingAssignmentId = null;
      state.lastDraftedByAssistant = false;
      state.publishStatusFilter = "all";
      state.publishSearchQuery = "";
      state.publishDraft = makeInitialPublishDraft(getCourse(state.selectedCourseId));
      state.modal = null;
      renderApp();
      return;
    }

    if (action === "jump-course-qa") {
      var cIdQa = target.getAttribute("data-course-id");
      if (cIdQa) state.selectedCourseId = cIdQa;
      state.teacherView = "course";
      state.courseSubTab = "knowledge";
      state.activeTaSkill = "qa";
      state.courseQaFilter = "pending_teacher";
      state.modal = null;
      renderApp();
      return;
    }

    if (action === "switch-course-subtab") {
      var nextSub = target.getAttribute("data-subtab") || "assignments";
      if (nextSub === "qa" || nextSub === "materials") nextSub = "knowledge";
      state.courseSubTab = nextSub;
      if (nextSub === "knowledge") state.activeTaSkill = "qa";
      else if (nextSub === "assignments") state.activeTaSkill = "prep";
      renderApp();
      return;
    }

    if (action === "select-course-class") {
      state.courseClassFilter = target.getAttribute("data-class-id") || "all";
      renderApp();
      return;
    }

    if (action === "switch-ta-skill") {
      state.activeTaSkill = target.getAttribute("data-skill") || "prep";
      renderApp();
      return;
    }

    if (action === "focus-ta-grading-skill") {
      state.activeTaSkill = "grading";
      renderApp();
      var rubArea = document.getElementById("ta-rubric-textarea");
      if (rubArea) rubArea.focus();
      return;
    }

    if (action === "course-upload-material") {
      var matFileInp = document.getElementById("course-material-file");
      if (matFileInp) {
        matFileInp.click();
      } else {
        handleAssistantMaterialUpload(getCourse(state.selectedCourseId));
      }
      return;
    }

    if (action === "remove-course-material") {
      var rmCourse = getCourse(state.selectedCourseId);
      var rmAst = getCourseAssistant(rmCourse);
      var rmIdx = Number(target.getAttribute("data-mat-idx"));
      if (rmAst.materials && !isNaN(rmIdx) && rmIdx >= 0 && rmIdx < rmAst.materials.length) {
        var removedItem = rmAst.materials.splice(rmIdx, 1)[0];
        renderApp();
        showToast("已移除课程资料《" + (removedItem ? removedItem.name : "") + "》");
      }
      return;
    }

    if (action === "draft-from-material") {
      var matNamePick = target.getAttribute("data-mat-name") || "";
      var draftCourse = getCourse(state.selectedCourseId);
      dispatchPromptToCourseAssistant({
        course: draftCourse,
        nodeLabel: "课件出题",
        promptText:
          "请基于《" +
          (matNamePick || "本课最新课件") +
          "》为《" +
          cleanCourseTitle(draftCourse.name) +
          "》起草 1 份实验作业草稿，填入左侧 4 字段表单（含 Markdown 要求与边界验证点）。",
        runEffect: function () {
          var dObj = populatePublishDraftFromAssistant(draftCourse, matNamePick, state.draftFocusNote || "", true);
          return {
            replyText:
              "已结合《" +
              (matNamePick || "本课课件") +
              "》生成实验草稿并填入左侧 4 字段表单：\n" +
              "- **标题：** " +
              (dObj ? dObj.title : "新实验草稿") +
              "\n- **附件：** " +
              ((dObj && dObj.attachments && dObj.attachments.join("、")) || "已挂载") +
              "\n\n您可直接在右侧继续说「降低难度，去掉递归要求」或「补充禁用 STL 容器说明」进行微调。",
            actions: [
              { label: "预览排版效果", action: "builder-toggle-md-preview", attrs: { "data-preview": "1" }, secondary: true }
            ]
          };
        },
        toastText: "已发给助教按课件起草并填入左侧 4 字段表单"
      });
      return;
    }

    if (action === "ta-fill-focus-chip") {
      var chipFocusTxt = target.getAttribute("data-text") || "";
      state.draftFocusNote = chipFocusTxt;
      var focusInp = document.getElementById("ta-draft-focus-input");
      if (focusInp) focusInp.value = chipFocusTxt;
      return;
    }

    if (action === "ta-generate-assignment-draft") {
      var matSelEl = document.getElementById("ta-draft-material-select");
      var focusEl = document.getElementById("ta-draft-focus-input");
      var matVal = matSelEl ? matSelEl.value : state.draftMaterialName;
      var focusVal = focusEl ? focusEl.value.trim() : state.draftFocusNote;
      var genCourse = getCourse(state.selectedCourseId);
      dispatchPromptToCourseAssistant({
        course: genCourse,
        nodeLabel: "备课出题",
        promptText:
          "请依据课程资料《" +
          (matVal || "当前教学大纲") +
          "》起草一份实验作业" +
          (focusVal ? "，本周考察重点：" + focusVal : "") +
          "，自动填入左侧 4 字段表单。",
        runEffect: function () {
          var dObj = populatePublishDraftFromAssistant(genCourse, matVal, focusVal, true);
          return {
            replyText:
              "已按《" +
              (matVal || "本课大纲") +
              "》" +
              (focusVal ? "（聚焦：**" + focusVal + "**）" : "") +
              "生成 4 字段实验草稿并填入左侧表单：**" +
              (dObj ? dObj.title : "") +
              "**。\n\n如需调整，直接在下方输入「降低难度，去掉递归要求」或「补充禁用 STL」即可同步更新左侧正文。",
            actions: [
              { label: "预览正文排版", action: "builder-toggle-md-preview", attrs: { "data-preview": "1" }, secondary: true }
            ]
          };
        },
        toastText: "已生成提示词并由助教填入左侧 4 字段表单"
      });
      return;
    }

    if (action === "ta-generate-qa-outline") {
      var qaCourseOut = getCourse(state.selectedCourseId);
      dispatchPromptToCourseAssistant({
        course: qaCourseOut,
        nodeLabel: "答疑提纲",
        promptText:
          "请结合《" +
          cleanCourseTitle(qaCourseOut.name) +
          "》近期学生高频提问统计与 FAQ 知识库，生成一份 5 分钟课堂讲评提纲。",
        runEffect: function () {
          var hcs = qaCourseOut.qaHotClusters || [];
          var bullets = hcs.slice(0, 3).map(function (hc, i) {
            return (i + 1) + ". **" + hc.question + "**（累计 " + (hc.askCount || 0) + " 人次）";
          });
          return {
            replyText:
              "已结合近期 **" +
              hcs.length +
              " 类高频提问** 生成下节课 5 分钟讲评提纲：\n" +
              (bullets.length > 0 ? bullets.join("\n") : "- 指针边界判空与动态内存逐节点释放顺序") +
              "\n\n建议讲评后顺手把未覆盖规则补入本课 FAQ。",
            actions: [
              { label: "查看答疑 FAQ 知识库", action: "switch-course-subtab", attrs: { "data-subtab": "qa" }, secondary: true }
            ]
          };
        },
        toastText: "助教已生成 5 分钟课堂讲评提纲"
      });
      return;
    }

    if (action === "ta-extract-faq-from-questions") {
      var extCourse = getCourse(state.selectedCourseId);
      var extFaqs = extCourse.qaFaq || [];
      var uncovered = (extCourse.qaHotClusters || []).filter(function (hc) {
        return !hc.coveredByFaqId || !extFaqs.some(function (f) { return f.id === hc.coveredByFaqId; });
      });
      var pickCluster = uncovered[0] || (extCourse.qaHotClusters || [])[0];
      if (!pickCluster) {
        showToast("当前暂无可提炼的新高频提问");
        return;
      }
      var sugIdExt = "sug_" + Date.now();
      var sugTitleExt = pickCluster.suggestedTitle || pickCluster.question.slice(0, 18);
      var sugRuleExt =
        pickCluster.suggestedRule ||
        "请按照课程规范与实验要求完成核心逻辑与边界自测，并在实验报告中附上完整测试截图。";
      if (!state.pendingSuggestedFaqs) state.pendingSuggestedFaqs = {};
      state.pendingSuggestedFaqs[sugIdExt] = {
        courseId: extCourse.id,
        clusterId: pickCluster.id,
        title: sugTitleExt,
        rule: sugRuleExt
      };
      dispatchPromptToCourseAssistant({
        course: extCourse,
        nodeLabel: "提炼 FAQ",
        promptText:
          "请扫描《" +
          cleanCourseTitle(extCourse.name) +
          "》尚未覆盖专属 FAQ 的高频学生提问，拟定标准 FAQ 口径供我一键加入。",
        runEffect: function () {
          return {
            replyText:
              "扫描发现尚未覆盖的高频问题（**" +
              (pickCluster.askCount || 0) +
              " 人次提问**）：\n> " +
              pickCluster.question +
              "\n\n拟定 FAQ 如下：\n- **标题：** " +
              sugTitleExt +
              "\n- **口径：** " +
              sugRuleExt,
            actions: [
              {
                label: "一键加入本课 FAQ",
                action: "confirm-ta-suggested-faq",
                attrs: { "data-suggest-id": sugIdExt }
              }
            ]
          };
        },
        toastText: "助教已从高频提问提炼出 FAQ 建议"
      });
      return;
    }

    if (action === "ta-cluster-to-faq") {
      var clId = target.getAttribute("data-cluster-id");
      var clCourse = getCourse(state.selectedCourseId);
      var clItem = (clCourse.qaHotClusters || []).find(function (hc) {
        return hc.id === clId;
      });
      if (!clItem) return;
      var sugIdCl = "sug_" + Date.now();
      var sugTitleCl = clItem.suggestedTitle || clItem.question.slice(0, 18);
      var sugRuleCl =
        clItem.suggestedRule ||
        "请遵循本课实验规范完成核心模块实现，并在提交前覆盖基础与空边界自测。";
      if (!state.pendingSuggestedFaqs) state.pendingSuggestedFaqs = {};
      state.pendingSuggestedFaqs[sugIdCl] = {
        courseId: clCourse.id,
        clusterId: clItem.id,
        title: sugTitleCl,
        rule: sugRuleCl
      };
      dispatchPromptToCourseAssistant({
        course: clCourse,
        nodeLabel: "生成 FAQ",
        promptText:
          "近期有 " +
          (clItem.askCount || 0) +
          " 人次学生提问：「" +
          clItem.question +
          "」。请为本课生成一条标准 FAQ 口径，以便学生端 DSH 直接依此解答。",
        runEffect: function () {
          return {
            replyText:
              "已针对该高频问题拟定标准 FAQ：\n- **标题：** " +
              sugTitleCl +
              "\n- **统一答复口径：** " +
              sugRuleCl +
              "\n\n点击下方按钮即可写入本课 FAQ 知识库并实时同步学生端 DSH。",
            actions: [
              {
                label: "确认写入本课 FAQ",
                action: "confirm-ta-suggested-faq",
                attrs: { "data-suggest-id": sugIdCl }
              }
            ]
          };
        },
        toastText: "助教已拟定该高频问题的 FAQ 口径"
      });
      return;
    }

    if (action === "confirm-ta-suggested-faq") {
      var sId = target.getAttribute("data-suggest-id");
      var sugObj = state.pendingSuggestedFaqs && state.pendingSuggestedFaqs[sId];
      if (!sugObj) {
        showToast("该 FAQ 建议已加入或已过期");
        return;
      }
      var sugCourse = getCourse(sugObj.courseId || state.selectedCourseId);
      addCourseFaqEntry(sugCourse, sugObj.title, sugObj.rule, "高频提问提炼", sugObj.clusterId);
      delete state.pendingSuggestedFaqs[sId];
      state.teacherView = "course";
      state.courseSubTab = "knowledge";
      renderApp();
      showToast("已写入本课 FAQ 知识库《" + sugObj.title + "》并同步学生端 DSH");
      return;
    }

    if (action === "ta-analyze-gradebook") {
      var gbCourse = getCourse(state.selectedCourseId);
      var gbSummary = buildGradebookRiskSummaryData(gbCourse);
      dispatchPromptToCourseAssistant({
        course: gbCourse,
        nodeLabel: "成绩汇总",
        promptText:
          "请汇总《" +
          cleanCourseTitle(gbCourse.name) +
          " · " +
          gbSummary.className +
          "》的作业成绩情况（共 " +
          gbSummary.scopedCount +
          " 人，已截止 " +
          gbSummary.closedCount +
          " 项），列出缺交（计 0 分）学生、尚有待定分项及当前已截止等权均分概况。",
        runEffect: function () {
          var mList = gbSummary.missingRows.slice(0, 6).map(function (r) {
            return r.name + "（缺交 " + r.missingClosedCount + " 次）";
          });
          var unfinTitles = gbSummary.unfinishedClosedAssigns.map(function (a) {
            return "《" + (a.title.split("：")[0] || a.title) + "》";
          });
          var pList = gbSummary.pendingRows.slice(0, 6).map(function (r) {
            return r.name + "（待定分 " + r.pendingGradeCount + " 项）";
          });
          return {
            replyText:
              "已完成 **" +
              gbSummary.className +
              "**（" +
              gbSummary.scopedCount +
              " 人，已截止 " +
              gbSummary.closedCount +
              " 项 / 收集中 " +
              gbSummary.collectingCount +
              " 项）成绩汇总：\n" +
              "- **已截止缺交（计 0 分，" +
              gbSummary.missingRows.length +
              " 人）：**" +
              (mList.length > 0 ? mList.join("、") : "全勤无缺交") +
              "\n- **尚有待定分项（" +
              gbSummary.pendingRows.length +
              " 人）：**" +
              (unfinTitles.length > 0 ? unfinTitles.join("、") + " 待定分；" : "") +
              (pList.length > 0 ? pList.join("、") : "所有已交提交均已定分") +
              "\n- **当前已截止等权均分概况：**" +
              (gbSummary.classAvg !== null ? "**" + gbSummary.classAvg + " 分**" : "暂无已核定均分") +
              "（收集中作业未截止，不计入缺交或分母）。",
            actions: [
              { label: "仅看有缺交学生", action: "set-gradebook-risk-filter", attrs: { "data-filter": "missing" } },
              { label: "仅看含待定分项", action: "set-gradebook-risk-filter", attrs: { "data-filter": "pending_grade" }, secondary: true }
            ]
          };
        },
        toastText: "助教已完成当前班级成绩与缺交汇总"
      });
      return;
    }

    if (action === "toggle-rubric-editor") {
      state.rubricEditorOpen = !state.rubricEditorOpen;
      renderApp();
      return;
    }

    if (action === "apply-rubric-tpl") {
      var tplIdPick = target.getAttribute("data-tpl-id");
      var tplFound = (DATA.rubricTemplates || []).find(function (t) {
        return t.id === tplIdPick;
      });
      var tplAssign = getSelectedAssignment();
      if (tplFound && tplAssign) {
        tplAssign.teacherRubricText = tplFound.text;
        var rubTextarea = document.getElementById("ta-rubric-textarea");
        if (rubTextarea) rubTextarea.value = tplFound.text;
        renderApp();
        showToast("已填入评分模板「" + tplFound.label + "」");
      }
      return;
    }

    if (action === "run-ta-initial-grading" || action === "rerun-ta-grading") {
      var grAssign = getSelectedAssignment();
      var grCourse = grAssign ? getCourse(grAssign.courseId) : getCourse(state.selectedCourseId);
      if (!grAssign) return;
      var rubAreaEl = document.getElementById("ta-rubric-textarea");
      var rubInputText = rubAreaEl ? rubAreaEl.value.trim() : grAssign.teacherRubricText || "";
      if (!rubInputText) {
        showToast("请先设定助教初评标准");
        return;
      }
      var wasGraded = !!grAssign.taGraded;
      dispatchPromptToCourseAssistant({
        course: grCourse,
        nodeLabel: "作业初评",
        promptText:
          "请按以下老师标准对《" +
          grAssign.title +
          "》全部未锁定提交执行" +
          (wasGraded ? "重评" : "助教初评") +
          "：\n「" +
          rubInputText +
          "」",
        runEffect: function () {
          var grSummary = runTaInitialGradingForAssignment(grAssign, grCourse, rubInputText);
          state.teacherView = "assignment";
          state.evalBucket = "all";
          return {
            replyText:
              "已完成《" +
              grAssign.title +
              "》" +
              (wasGraded ? "按新标准重评" : "助教初评") +
              "（已跳过锁定成绩 **" +
              grSummary.lockedSkipped +
              "** 人）：\n" +
              "- **① 待确认 · 常规卷：** " +
              grSummary.normalCount +
              " 人\n" +
              "- **② 需老师复核：** " +
              grSummary.reviewCount +
              " 人\n\n您可以在下方继续直接对我说「未释放动态内存最高不超过 62 分」或「纯看代码质量，不参考对话」实时重评。",
            actions: [
              {
                label: "查看需老师复核 (" + grSummary.reviewCount + ")",
                action: "set-eval-bucket",
                attrs: { "data-bucket": "needs_review" }
              },
              {
                label: "一键确认常规卷 (" + grSummary.normalCount + ")",
                action: "batch-adopt-normal",
                secondary: true
              }
            ],
            toastText: wasGraded
              ? "已按新标准重评（变更 " + grSummary.changedCount + " 人，跳过锁定 " + grSummary.lockedSkipped + " 人）"
              : "助教初评完成：常规卷 " + grSummary.normalCount + " 人，需老师复核 " + grSummary.reviewCount + " 人"
          };
        }
      });
      return;
    }

    if (action === "ta-grading-followup-report") {
      var fwAssign = getSelectedAssignment();
      var fwCourse = fwAssign ? getCourse(fwAssign.courseId) : getCourse(state.selectedCourseId);
      if (!fwAssign) return;
      dispatchPromptToCourseAssistant({
        course: fwCourse,
        nodeLabel: "讲评与抽查",
        promptText:
          "请根据《" +
          fwAssign.title +
          "》全班提交表现与过程数据，生成课堂共性卡点讲评提纲与重点抽查学生名单。",
        runEffect: function () {
          var clusters = (fwAssign.topicClusters || []).slice(0, 2).map(function (c) {
            return "- **" + c.title + "**（涉及 " + (c.studentCount || 0) + " 人）";
          });
          var revNames = (fwAssign.submissions || [])
            .filter(function (s) {
              if (s.gradedStatus === "graded") return false;
              var aO = getOrDeriveAssessment(s, fwAssign, fwCourse);
              return !!(aO && aO.needsTeacherReview);
            })
            .map(function (s) {
              return s.name;
            });
          return {
            replyText:
              "《" +
              fwAssign.title +
              "》课堂讲评与抽查建议如下：\n" +
              (clusters.length > 0 ? clusters.join("\n") : "- 建议重点回放空边界处理与内存释放顺序") +
              "\n\n**建议当面/口头抽查：** " +
              (revNames.length > 0 ? revNames.join("、") : "暂无高风险复核样本"),
            actions: [
              { label: "查看全班学情报告", action: "switch-assignment-tab", attrs: { "data-tab": "report" } }
            ]
          };
        },
        toastText: "助教已生成课堂讲评与抽查建议"
      });
      return;
    }

    if (action === "ta-diagnose-student") {
      var diagSid = target.getAttribute("data-student-id");
      var diagAssign = getSelectedAssignment();
      var diagCourse = diagAssign ? getCourse(diagAssign.courseId) : getCourse(state.selectedCourseId);
      var diagSub =
        diagAssign &&
        (diagAssign.submissions || []).find(function (s) {
          return s.studentId === diagSid;
        });
      if (!diagAssign || !diagSub) return;
      var diagAssess = getOrDeriveAssessment(diagSub, diagAssign, diagCourse);
      var diagTurns = (diagSub.objectiveStats && diagSub.objectiveStats.turnsCount) || 0;
      var diagFiles = ((diagSub.artifacts && diagSub.artifacts.files) || []).map(function (f) {
        return f.path;
      });
      state.modal = null;
      dispatchPromptToCourseAssistant({
        course: diagCourse,
        nodeLabel: "单生剖析",
        promptText:
          "请深度剖析学生「" +
          diagSub.name +
          "」（" +
          diagSub.className +
          "）在《" +
          diagAssign.title +
          "》的表现：提交文件 " +
          (diagFiles.join("、") || "主源码") +
          "，DSH 对话 " +
          diagTurns +
          " 轮。请给出源码定位与 2 个口头追问问题。",
        runEffect: function () {
          var vqs = (diagAssess && diagAssess.verificationQuestions) || [];
          var q1 = (vqs[0] && vqs[0].question) || "请脱离 AI 说明核心边界判空或资源释放分支的设计依据。";
          var q2 =
            (vqs[1] && vqs[1].question) ||
            "如果将测试用例改为极端空输入或规模扩大 100 倍，你的代码哪一步会最先暴露隐患？";
          return {
            replyText:
              "### " +
              diagSub.name +
              " · 深度剖析（现建议分 **" +
              (diagAssess ? diagAssess.suggestedScore : "--") +
              " 分**）\n" +
              "- **定位结论：** " +
              ((diagAssess && (diagAssess.summary || diagAssess.scoreReason)) || "已对照源码与对话完成定位。") +
              "\n- **口头追问 1：** " +
              q1 +
              "\n- **口头追问 2：** " +
              q2,
            actions: [
              {
                label: "重新打开该生双栏审阅",
                action: "open-detail-modal",
                attrs: { "data-student-id": diagSub.studentId }
              }
            ]
          };
        },
        toastText: "助教已完成 " + diagSub.name + " 的深度剖析"
      });
      return;
    }

    if (action === "set-eval-bucket") {
      state.evalBucket = target.getAttribute("data-bucket") || "all";
      renderApp();
      return;
    }

    if (action === "open-add-class-modal") {
      var acCid = target.getAttribute("data-course-id") || state.selectedCourseId;
      state.modal = { type: "addClassModal", courseId: acCid };
      renderModalsOnly();
      return;
    }

    if (action === "confirm-add-class") {
      handleAddParallelClass();
      return;
    }

    if (action === "assistant-import-syllabus") {
      var sylCourse = getCourse(state.selectedCourseId);
      dispatchPromptToCourseAssistant({
        course: sylCourse,
        nodeLabel: "大纲拆解",
        promptText: "请读取《" + cleanCourseTitle(sylCourse.name) + "》教学大纲并按学期周次自动拆解 4 项待发布实验草稿（暂不推给学生）。",
        runEffect: function () {
          var sylRes = handleImportSyllabusPlan(sylCourse, null, true);
          return {
            replyText:
              "已解析《" +
              (sylRes ? sylRes.syllabusName : "教学大纲") +
              "》并拆出 **4 项待发布实验草稿**（实验 1 ~ 实验 3 + 期末课程设计），均保持草稿状态不推给学生 DSH。",
            actions: [
              { label: "查看待发布草稿", action: "switch-course-subtab", attrs: { "data-subtab": "assignments" } }
            ]
          };
        },
        toastText: "助教已按大纲拆出 4 项待发布实验草稿"
      });
      return;
    }

    if (action === "edit-draft-assignment") {
      var edId = target.getAttribute("data-assignment-id");
      var edAssign = findAssignmentById(edId);
      if (!edAssign) return;
      var edCourse = getCourse(edAssign.courseId);
      state.selectedCourseId = edAssign.courseId;
      state.editingAssignmentId = edAssign.id;
      state.returnToViewAfterEdit = target.getAttribute("data-from") === "detail" ? "assignment" : "course";
      var dlMap = deepClone(edAssign.classDeadlines || {});
      getCourseClasses(edCourse).forEach(function (cls) {
        if (!dlMap[cls.id]) dlMap[cls.id] = edAssign.deadline || "2026-12-26 23:59";
      });
      state.publishDraft = {
        title: edAssign.title || "",
        deadline: edAssign.deadline || "2026-12-26 23:59",
        classDeadlines: dlMap,
        descriptionMd: edAssign.descriptionMd || edAssign.description || "",
        mdPreviewMode: false,
        targetScope: edAssign.targetScope === "selected" ? "selected" : "all",
        targetStudents: Array.isArray(edAssign.targetStudents) ? edAssign.targetStudents.slice() : [],
        knowledgePointIds: Array.isArray(edAssign.knowledgePointIds) ? edAssign.knowledgePointIds.slice() : [],
        attachments: Array.isArray(edAssign.attachments) ? edAssign.attachments.slice() : []
      };
      state.lastDraftedByAssistant = false;
      state.teacherView = "publish";
      state.modal = null;
      renderApp();
      return;
    }

    if (action === "cancel-publish-edit") {
      var backTargetCancel = state.returnToViewAfterEdit === "assignment" ? "assignment" : "course";
      state.editingAssignmentId = null;
      state.returnToViewAfterEdit = "course";
      state.lastDraftedByAssistant = false;
      state.teacherView = backTargetCancel;
      state.modal = null;
      renderApp();
      return;
    }

    if (action === "publish-draft-now") {
      publishDraftAssignmentNow(target.getAttribute("data-assignment-id"));
      return;
    }

    if (action === "qa-search-btn") {
      var qInp = document.getElementById("qa-search-input");
      if (qInp) state.courseQaSearch = qInp.value;
      renderApp();
      return;
    }

    if (action === "toggle-new-faq-form") {
      state.showNewFaqForm = !state.showNewFaqForm;
      renderApp();
      return;
    }

    if (action === "start-edit-faq") {
      state.editingFaqId = target.getAttribute("data-faq-id");
      renderApp();
      return;
    }

    if (action === "cancel-edit-faq") {
      state.editingFaqId = null;
      renderApp();
      return;
    }

    if (action === "save-edit-faq") {
      var editFaqId = target.getAttribute("data-faq-id");
      var editFaqCourse = getCourse(state.selectedCourseId);
      var tInp = document.getElementById("edit-faq-title-input");
      var rInp = document.getElementById("edit-faq-rule-input");
      var newTitle = tInp ? tInp.value.trim() : "";
      var newRule = rInp ? rInp.value.trim() : "";
      if (!newRule) {
        showToast("FAQ 答复内容不能为空");
        return;
      }
      var faqItem = (editFaqCourse.qaFaq || []).find(function (f) {
        return f.id === editFaqId;
      });
      if (faqItem) {
        faqItem.title = newTitle || faqItem.title;
        faqItem.rule = newRule;
        faqItem.updatedAt = "刚刚";
      }
      state.editingFaqId = null;
      renderApp();
      showToast("已更新 FAQ《" + (faqItem ? faqItem.title : "") + "》并同步学生端 DSH");
      return;
    }

    if (action === "delete-faq-item") {
      var delFaqId = target.getAttribute("data-faq-id");
      var delFaqCourse = getCourse(state.selectedCourseId);
      delFaqCourse.qaFaq = (delFaqCourse.qaFaq || []).filter(function (f) {
        return f.id !== delFaqId;
      });
      (delFaqCourse.qaHotClusters || []).forEach(function (hc) {
        if (hc.coveredByFaqId === delFaqId) hc.coveredByFaqId = "";
      });
      if (state.editingFaqId === delFaqId) state.editingFaqId = null;
      renderApp();
      showToast("已删除该条 FAQ 口径");
      return;
    }

    if (action === "add-inline-faq") {
      var fTitleEl = document.getElementById("new-faq-title-input");
      var fRuleEl = document.getElementById("new-faq-rule-input");
      var fTitle = fTitleEl ? fTitleEl.value.trim() : "";
      var fRule = fRuleEl ? fRuleEl.value.trim() : "";
      if (!fRule) {
        showToast("请填写 FAQ 规则口径内容");
        if (fRuleEl) fRuleEl.focus();
        return;
      }
      var faqCourse = getCourse(state.selectedCourseId);
      addCourseFaqEntry(faqCourse, fTitle || "课程补充口径", fRule, "教师手动新增");
      state.showNewFaqForm = false;
      renderApp();
      showToast("已新增课程 FAQ《" + (fTitle || "课程补充口径") + "》并实时同步至学生端 DSH");
      return;
    }

    if (action === "set-gradebook-risk-filter") {
      state.gradebookRiskFilter = target.getAttribute("data-filter") || "all";
      renderApp();
      return;
    }

    if (action === "gradebook-search-btn") {
      var gInp = document.getElementById("gradebook-search-input");
      if (gInp) state.gradebookSearch = gInp.value;
      renderApp();
      return;
    }

    if (action === "open-student-grades-modal") {
      var sgKeyPick = target.getAttribute("data-student-key");
      if (!sgKeyPick) return;
      state.modal = {
        type: "studentGradesModal",
        courseId: state.selectedCourseId,
        studentKey: sgKeyPick
      };
      renderModalsOnly();
      return;
    }

    if (action === "matrix-open-detail") {
      var mAssignId = target.getAttribute("data-assignment-id");
      var mStuId = target.getAttribute("data-student-id");
      if (!mAssignId || !mStuId) return;
      state.selectedAssignmentId = mAssignId;
      state.teacherView = "assignment";
      state.assignmentDetailTab = "grading";
      state.reportCollapsed = false;
      state.detailQuickFilter = "all";
      state.topicFilter = "all";
      state.detailSearchQuery = "";
      state.modal = {
        type: "detailModal",
        studentId: mStuId,
        tab: "summary",
        sessionFilter: "all",
        fileIdx: 0
      };
      renderApp();
      return;
    }

    if (action === "export-course-gradebook-csv") {
      exportCourseGradebookCsv(getCourse(state.selectedCourseId));
      return;
    }

    if (action === "assistant-toggle-tutor-mode") {
      var cModeCourse = getCourse(state.selectedCourseId);
      var astToggle = getCourseAssistant(cModeCourse);
      var nextMode = astToggle.mode === "open_engineering" ? "guided_tutor" : "open_engineering";
      astToggle.mode = nextMode;
      astToggle.modeLabel =
        nextMode === "open_engineering" ? "工程协作（开放多模型与外部工具）" : "基础课引导（禁直接给代码）";
      (state.dshData.workspaces || []).forEach(function (w) {
        if (w.courseId === cModeCourse.id) w.tutorMode = nextMode;
      });
      astToggle.teacherChat.push({
        role: "assistant",
        time: "刚刚",
        text:
          nextMode === "open_engineering"
            ? "已切换为**开放多模型协作**，本课学生端 DSH 将允许切换外部模型与工具。"
            : "已切换为**基础课引导（禁直接给代码）**，本课学生端 DSH 将结合课件拆解提示、不直接吐出完整实验代码。"
      });
      renderApp();
      scrollAssistantChatToBottom();
      showToast("已切换为：" + astToggle.modeLabel);
      return;
    }

    if (action === "assistant-reset-chat") {
      var rstChatCourse = getCourse(state.selectedCourseId);
      if (rstChatCourse) {
        var rstAst = getCourseAssistant(rstChatCourse);
        rstAst.teacherChat = [
          {
            role: "assistant",
            time: "刚刚",
            text:
              "已清空对话。您可点击左侧任意节点按钮自动发送指令，或在下方直接输入自然语言指示我**起草/微调作业**、**执行/重评初评**、**提炼答疑卡点**或**分析预警名单**。"
          }
        ];
        state.assistantChatInput = "";
        renderApp();
        showToast("已清空本课助教对话流");
      }
      return;
    }

    if (action === "assistant-upload-material") {
      var astFileInp = document.getElementById("assistant-ppt-input");
      if (astFileInp) {
        astFileInp.click();
      } else {
        handleAssistantMaterialUpload(getCourse(state.selectedCourseId));
      }
      return;
    }

    if (action === "assistant-draft-assignment") {
      populatePublishDraftFromAssistant(getCourse(state.selectedCourseId));
      return;
    }

    if (action === "assistant-jump-grading") {
      state.selectedCourseId = "c_cpp";
      state.selectedAssignmentId = "a_cpp_5";
      state.teacherView = "assignment";
      state.reportCollapsed = false;
      state.detailQuickFilter = "all";
      state.topicFilter = "all";
      state.detailSearchQuery = "";
      state.modal = null;
      renderApp();
      return;
    }

    if (action === "assistant-send-preset" || action === "assistant-quick-prompt" || action === "assistant-send-msg") {
      var cChat = getCourse(state.selectedCourseId);
      if (!cChat) return;
      var astChat = getCourseAssistant(cChat);
      var activeAssignChat = state.teacherView === "assignment" ? getSelectedAssignment() : null;
      var promptText = "";
      var presetReply = "";

      if (action === "assistant-send-preset") {
        promptText = (target.getAttribute("data-prompt") || "").trim();
        if (!promptText) return;
      } else if (action === "assistant-quick-prompt") {
        var pid = target.getAttribute("data-prompt-id");
        var allQps = (astChat.prepPrompts || []).concat(astChat.gradingPrompts || []).concat(astChat.qaPrompts || []);
        var qp = allQps.find(function (q) {
          return q.id === pid;
        });
        if (!qp) return;
        promptText = qp.prompt;
        presetReply = qp.reply || "";
      } else {
        var inpChat = document.getElementById("assistant-chat-input");
        promptText = (inpChat ? inpChat.value : state.assistantChatInput || "").trim();
        if (!promptText) {
          showToast("请输入想向教学助教提问或调整的指令");
          if (inpChat) inpChat.focus();
          return;
        }
        state.assistantChatInput = "";
      }

      dispatchPromptToCourseAssistant({
        course: cChat,
        nodeLabel: "",
        promptText: promptText,
        runEffect: function () {
          var targetAssign =
            activeAssignChat && activeAssignChat.courseId === cChat.id
              ? activeAssignChat
              : getCourseAssignments(cChat.id).find(function (a) {
                  return a.id === state.selectedAssignmentId;
                }) ||
                getCourseAssignments(cChat.id).find(function (a) {
                  return a.status !== "draft";
                }) ||
                getCourseAssignments(cChat.id)[0];

          // 1. Check if teacher mentions a specific student name in current assignment
          if (targetAssign && targetAssign.submissions) {
            var mentionedSub = targetAssign.submissions.find(function (s) {
              return s.name && promptText.indexOf(s.name) !== -1;
            });
            if (mentionedSub && !/最高|不超过|纯看代码|恢复|重置/.test(promptText)) {
              var mAssess = getOrDeriveAssessment(mentionedSub, targetAssign, cChat);
              var mTurns = (mentionedSub.objectiveStats && mentionedSub.objectiveStats.turnsCount) || 0;
              var mFiles = ((mentionedSub.artifacts && mentionedSub.artifacts.files) || []).map(function (f) {
                return f.path;
              });
              var vqText =
                mAssess && mAssess.verificationQuestions && mAssess.verificationQuestions[0]
                  ? mAssess.verificationQuestions[0].question
                  : "请脱离 AI 解释核心指针边界与资源释放流程。";
              return {
                replyText:
                  "### " +
                  mentionedSub.name +
                  "（" +
                  mentionedSub.className +
                  "）定位摘要\n" +
                  "- **材料：** " +
                  (mFiles.join("、") || "主源码") +
                  " · DSH 对话 **" +
                  mTurns +
                  " 轮**\n" +
                  "- **现建议分：** **" +
                  (mAssess ? mAssess.suggestedScore : "--") +
                  " 分**" +
                  (mAssess && mAssess.needsTeacherReview ? "（需老师复核）" : "") +
                  "\n- **诊断：** " +
                  ((mAssess && (mAssess.summary || mAssess.scoreReason)) || "已完成分析。") +
                  "\n- **建议口头追问：** " +
                  vqText,
                actions: [
                  {
                    label: "打开该生双栏审阅",
                    action: "open-detail-modal",
                    attrs: { "data-student-id": mentionedSub.studentId }
                  }
                ]
              };
            }
          }

          // 2. Grading & regrade rules
          if (/恢复常规|恢复默认|重置尺度|重置批改/.test(promptText) && targetAssign) {
            var defaultTpl =
              (DATA.rubricTemplates && DATA.rubricTemplates[0] && DATA.rubricTemplates[0].text) ||
              "功能与边界占 60 分，内存释放与安全占 25 分，排错思考参考 15 分；若全程 0 轮对话但代码完整，按代码质量给参考分并标记【需老师复核】，不因无对话直接扣分。";
            var rstRes = runTaInitialGradingForAssignment(targetAssign, cChat, defaultTpl);
            state.selectedAssignmentId = targetAssign.id;
            state.teacherView = "assignment";
            return {
              replyText:
                "已恢复《" +
                targetAssign.title +
                "》的均衡常规初评标准（变更 **" +
                rstRes.changedCount +
                "** 人，跳过已锁定 **" +
                rstRes.lockedSkipped +
                "** 人）。",
              actions: [
                { label: "查看全部成绩单", action: "set-eval-bucket", attrs: { "data-bucket": "all" } }
              ],
              toastText: "已恢复默认常规初评标准"
            };
          }

          if (/纯看代码|不参考.*对话|不看对话/.test(promptText) && targetAssign) {
            var codeOnlyTpl =
              (DATA.rubricTemplates && DATA.rubricTemplates[2] && DATA.rubricTemplates[2].text) ||
              "100% 按提交源码功能完整性、边界用例与内存规范打分，完全不参考 DSH 对话轮数，0 对话不扣分也不标记复核。";
            var codeOnlyRes = runTaInitialGradingForAssignment(targetAssign, cChat, codeOnlyTpl);
            state.selectedAssignmentId = targetAssign.id;
            state.teacherView = "assignment";
            return {
              replyText:
                "已按 **「纯看代码质量 · 不参考对话过程」** 重评《" +
                targetAssign.title +
                "》（跳过锁定 " +
                codeOnlyRes.lockedSkipped +
                " 人）：\n- **常规待确认：** " +
                codeOnlyRes.normalCount +
                " 人\n- **需老师复核：** " +
                codeOnlyRes.reviewCount +
                " 人（0 对话提交已不再标记复核，左侧分桶已同步更新）。",
              actions: [
                { label: "查看待确认常规卷 (" + codeOnlyRes.normalCount + ")", action: "set-eval-bucket", attrs: { "data-bucket": "normal_pending" } }
              ],
              toastText: "已按「纯看代码质量」重评完成"
            };
          }

          if (/最高|不超过|封顶|重评|初评|批改|未释放|内存泄漏/.test(promptText) && targetAssign) {
            var capM = promptText.match(/(\d{2})/);
            var capNum = capM ? Math.max(40, Math.min(95, Number(capM[1]))) : 62;
            var strictRule =
              /未释放|内存|注释/.test(promptText)
                ? "重点检查析构节点释放与边界防御；凡未释放动态内存、或把报错代码注释掉糊弄编译的，最高不超过 " +
                  capNum +
                  " 分；0 轮对话提交复杂代码标【需老师复核】。"
                : (targetAssign.teacherRubricText || "")
                    .replace(/完全不参考\s*DSH\s*对话轮数[，,]?/g, "")
                    .replace(/0\s*对话不扣分也不标记复核[。.]?/g, "") +
                  "；" +
                  promptText;
            var strRes = runTaInitialGradingForAssignment(targetAssign, cChat, strictRule);
            state.selectedAssignmentId = targetAssign.id;
            state.teacherView = "assignment";
            state.evalBucket = "all";
            return {
              replyText:
                "已按新标准重评《" +
                targetAssign.title +
                "》（变更 **" +
                strRes.changedCount +
                "** 人，跳过已锁定 **" +
                strRes.lockedSkipped +
                "** 人）：\n- **① 待确认常规卷：** " +
                strRes.normalCount +
                " 人\n- **② 需老师复核：** " +
                strRes.reviewCount +
                " 人\n\n左侧成绩单已标出分数变化（如 `74→" +
                capNum +
                "`）。",
              actions: [
                { label: "查看需老师复核 (" + strRes.reviewCount + ")", action: "set-eval-bucket", attrs: { "data-bucket": "needs_review" } }
              ],
              toastText: "已按新标准重评 " + strRes.changedCount + " 位未锁定学生"
            };
          }

          // 2.5 Analytics & weakness diagnosis in chat
          if (/诊断.*薄弱|薄弱知识点.*诊断/.test(promptText)) {
            var anaKps = getCourseKnowledgePoints(cChat);
            var weakAnaKps = anaKps.filter(function (k) { return !!k.isWeak; });
            state.teacherView = "course";
            state.courseSubTab = "analytics";
            return {
              replyText:
                "已扫描《" +
                cleanCourseTitle(cChat.name) +
                "》**" +
                anaKps.length +
                " 个课件知识点**学情表现：\n" +
                (weakAnaKps.length > 0
                  ? weakAnaKps
                      .map(function (w) {
                        return "- **《" + w.title + "》**：掌握率 **" + (w.masteryPct || 0) + "%**（查看 " + (w.viewCount || 0) + " 次，" + (w.dimensionNote || "") + "）";
                      })
                      .join("\n")
                  : "- 各知识点均达到良好掌握阈值。") +
                "\n\n点击下方按钮可按薄弱知识点自动生成巩固强化练习。",
              actions: [
                { label: "一键按薄弱点组题 →", action: "compose-from-weak-kps" }
              ]
            };
          }

          if (/按薄弱|薄弱知识点.*起草|薄弱.*组题/.test(promptText)) {
            var wkChatKps = getCourseKnowledgePoints(cChat).filter(function (k) { return !!k.isWeak; });
            if (wkChatKps.length === 0) wkChatKps = getCourseKnowledgePoints(cChat).slice(0, 2);
            populateDraftFromSelectedKps(cChat, wkChatKps, {
              modeLabel: "班级薄弱知识点",
              titlePrefix: "薄弱点巩固强化",
              silentMode: true
            });
            state.publishComposeMode = "weak_kp";
            state.selectedComposeKpIds = wkChatKps.map(function (k) { return k.id; });
            return {
              replyText:
                "已按本课 **" +
                wkChatKps.length +
                " 个薄弱知识点**生成统一格式多题强化实验，填入左侧表单。",
              actions: [
                { label: "同时勾选薄弱学生定向布置", action: "compose-select-weak-students", secondary: true }
              ],
              toastText: "已按薄弱点自动组题填入左侧表单"
            };
          }

          // 3. Draft / publish builder edits
          if (/降低难度|去掉递归|禁用\s*STL|思考题|边界自测|补充|起草|出题|草稿/.test(promptText)) {
            var isPureNewDraft =
              /起草|出题|新实验/.test(promptText) && !/降低|去掉|禁用|补充|思考题|加上/.test(promptText);
            if (isPureNewDraft) {
              var newD = populatePublishDraftFromAssistant(cChat, state.draftMaterialName || "", state.draftFocusNote || "", true);
              return {
                replyText:
                  "已结合本课课件为您生成新作业草稿并填入左侧 4 字段表单：**" +
                  (newD ? newD.title : "") +
                  "**，您可以继续让我微调难度或约束条件。",
                actions: [
                  { label: "预览正文排版", action: "builder-toggle-md-preview", attrs: { "data-preview": "1" }, secondary: true }
                ],
                toastText: "已起草新作业填入左侧表单"
              };
            }
            if (state.teacherView === "publish") syncBuilderDraftFromDom();
            if (!state.publishDraft) state.publishDraft = makeInitialPublishDraft(cChat);
            if (/降低难度|去掉递归/.test(promptText)) {
              state.publishDraft.title =
                String(state.publishDraft.title || "新实验作业").replace(/递归/g, "基础迭代") + "（去掉递归版）";
            }
            state.publishDraft.descriptionMd =
              (state.publishDraft.descriptionMd || "## 实验要求") +
              "\n\n### 助教微调更新（根据教师对话）\n- " +
              promptText;
            state.lastDraftedByAssistant = true;
            state.teacherView = "publish";
            return {
              replyText:
                "已根据您的要求实时更新左侧布置作业表单：\n- **最新要求：** " +
                promptText +
                "\n- 若标题与正文中含递归要求已同步降级替换。",
              actions: [
                { label: "预览排版效果", action: "builder-toggle-md-preview", attrs: { "data-preview": "1" }, secondary: true }
              ],
              toastText: "已同步更新左侧布置作业正文"
            };
          }

          // 4. Syllabus split
          if (/大纲|拆.*计划|实验计划/.test(promptText)) {
            var sRes = handleImportSyllabusPlan(cChat, null, true);
            return {
              replyText:
                "已解析《" +
                (sRes ? sRes.syllabusName : "教学大纲") +
                "》并拆出 **4 项待发布实验草稿**（仅草稿，不推给学生）。",
              actions: [
                { label: "查看作业草稿列表", action: "switch-course-subtab", attrs: { "data-subtab": "assignments" } }
              ],
              toastText: "已拆出 4 项待发布实验草稿"
            };
          }

          // 5. FAQ extraction or addition
          if (/提炼.*FAQ|高频提问.*FAQ|未覆盖.*FAQ/i.test(promptText)) {
            var extList = cChat.qaFaq || [];
            var unc = (cChat.qaHotClusters || []).filter(function (hc) {
              return !hc.coveredByFaqId || !extList.some(function (f) { return f.id === hc.coveredByFaqId; });
            });
            var hcPick = unc[0] || (cChat.qaHotClusters || [])[0];
            if (!hcPick) {
              return { replyText: "当前高频提问已全部覆盖专属 FAQ 口径。" };
            }
            var sIdChat = "sug_" + Date.now();
            var sTit = hcPick.suggestedTitle || hcPick.question.slice(0, 18);
            var sRul = hcPick.suggestedRule || "请遵循课程工程与自测规范完成实现。";
            if (!state.pendingSuggestedFaqs) state.pendingSuggestedFaqs = {};
            state.pendingSuggestedFaqs[sIdChat] = { courseId: cChat.id, clusterId: hcPick.id, title: sTit, rule: sRul };
            return {
              replyText:
                "已从高频提问聚类中提炼出一条待补 FAQ（**" +
                (hcPick.askCount || 0) +
                " 人次提问**）：\n- **标题：** " +
                sTit +
                "\n- **口径：** " +
                sRul,
              actions: [
                { label: "一键加入本课 FAQ", action: "confirm-ta-suggested-faq", attrs: { "data-suggest-id": sIdChat } }
              ]
            };
          }

          if (/FAQ|口径|答疑规则/.test(promptText)) {
            var faqRuleTxt = promptText.replace(/^.*?(?:FAQ|口径)[：:\s]*/i, "").trim();
            if (!faqRuleTxt || faqRuleTxt.length < 4) {
              faqRuleTxt = "允许使用标准库文件流读取输入，核心数据结构与算法须严格手写实现。";
            }
            var addedFaq = addCourseFaqEntry(cChat, faqRuleTxt.slice(0, 16), faqRuleTxt, "助教对话沉淀");
            state.teacherView = "course";
            state.courseSubTab = "knowledge";
            return {
              replyText: "已将新口径《" + (addedFaq ? addedFaq.title : "") + "》写入 FAQ 知识库并实时同步学生端 DSH：\n> " + faqRuleTxt,
              toastText: "已写入课程 FAQ 并同步学生端"
            };
          }

          // 6. QA outline / Gradebook risk / Tutor mode
          if (/提纲|讲评|卡点|答疑/.test(promptText)) {
            var hcsChat = cChat.qaHotClusters || [];
            return {
              replyText:
                presetReply ||
                "已汇总本课 **" +
                  hcsChat.length +
                  " 类高频提问**，建议课堂 5 分钟重点讲评：\n" +
                  (hcsChat.slice(0, 3).map(function (hc, i) {
                    return (i + 1) + ". " + hc.question + "（" + (hc.askCount || 0) + " 人次）";
                  }).join("\n") || "- 空链表判空与内存释放顺序"),
              actions: [
                { label: "打开知识库与 FAQ", action: "switch-course-subtab", attrs: { "data-subtab": "knowledge" }, secondary: true }
              ]
            };
          }

          if (/预警|缺交|待定分|均分|平时分|成绩/.test(promptText)) {
            var gbRisk = buildGradebookRiskSummaryData(cChat);
            state.teacherView = "course";
            state.courseSubTab = "gradebook";
            var mNames = gbRisk.missingRows.slice(0, 5).map(function (r) {
              return r.name + "（缺交 " + r.missingClosedCount + " 次）";
            });
            var uTitles = gbRisk.unfinishedClosedAssigns.map(function (a) {
              return "《" + (a.title.split("：")[0] || a.title) + "》";
            });
            return {
              replyText:
                "**" +
                gbRisk.className +
                "**（" +
                gbRisk.scopedCount +
                " 人，已截止 " +
                gbRisk.closedCount +
                " 项）成绩汇总：\n" +
                "- **已截止缺交（计 0 分）：**" +
                gbRisk.missingRows.length +
                " 人" +
                (mNames.length > 0 ? "（" + mNames.join("、") + "）" : "") +
                "\n- **含待定分项：**" +
                gbRisk.pendingRows.length +
                " 人" +
                (uTitles.length > 0 ? "（" + uTitles.join("、") + "待完成定分）" : "") +
                "\n- **已截止等权均分：**" +
                (gbRisk.classAvg !== null ? gbRisk.classAvg + " 分" : "待定分"),
              actions: [
                { label: "仅看有缺交学生", action: "set-gradebook-risk-filter", attrs: { "data-filter": "missing" } },
                { label: "仅看含待定分项", action: "set-gradebook-risk-filter", attrs: { "data-filter": "pending_grade" }, secondary: true }
              ]
            };
          }

          if (/禁给完整代码|禁直出|导学|开放多模型/.test(promptText)) {
            var nextTMode = /开放/.test(promptText) ? "open_engineering" : "guided_tutor";
            astChat.mode = nextTMode;
            astChat.modeLabel = nextTMode === "open_engineering" ? "工程协作（开放多模型与外部工具）" : "基础课引导（禁直接给代码）";
            (state.dshData.workspaces || []).forEach(function (w) {
              if (w.courseId === cChat.id) w.tutorMode = nextTMode;
            });
            return {
              replyText: "已将学生端 DSH 伴学边界切换为：**" + astChat.modeLabel + "**。",
              toastText: "已切换学生端伴学模式"
            };
          }

          return {
            replyText:
              presetReply ||
              "收到！当前已关联《" +
                cleanCourseTitle(cChat.name) +
                "》全部课件与学情数据。您可以直接让我：\n- **改草稿：** 如「降低难度，去掉递归要求」\n- **改标准重评：** 如「未释放动态内存最高不超过 62 分」或「纯看代码质量」\n- **查单生：** 直接输入学生姓名（如「周子昂」）",
            actions: []
          };
        }
      });
      return;
    }

    if (action === "batch-adopt-normal") {
      var batchAssign = getSelectedAssignment();
      var batchCourse = batchAssign ? getCourse(batchAssign.courseId) : getCourse(state.selectedCourseId);
      if (!batchAssign) return;
      var adoptedNames = [];
      (batchAssign.submissions || []).forEach(function (sub) {
        if (sub.gradedStatus === "graded") return;
        var assessB = getOrDeriveAssessment(sub, batchAssign, batchCourse);
        if (assessB && assessB.needsTeacherReview) return;
        var sVal = Math.round(Number(assessB.suggestedScore) || 75);
        sub.teacherGrade = sVal;
        sub.gradedStatus = "graded";
        if (!sub.teacherComment) {
          sub.teacherComment = assessB.suggestedComment || "已核对 AI 建议分并完成评阅。";
        }
        adoptedNames.push(sub.name + "（" + sVal + " 分）");
      });
      if (adoptedNames.length === 0) {
        showToast("当前没有可一键采纳的常规待确认提交（存疑学生已保留人工核验）");
        return;
      }
      var batchInfoAfter = getAssignmentLifecycleInfo(batchAssign);
      renderApp();
      showToast(
        batchInfoAfter.stage === "completed"
          ? "✓ 本次作业已全部完成定分，状态已更新为「已批完」"
          : "已确认定分 " + adoptedNames.length + " 位常规学生（已归入作业成绩汇总），需复核学生已保留"
      );
      return;
    }

    if (action === "reset-grading-rule") {
      var rstAssign = getSelectedAssignment();
      var rstCourse = rstAssign ? getCourse(rstAssign.courseId) : getCourse(state.selectedCourseId);
      resetAssistantRegrade(rstAssign, rstCourse);
      renderApp();
      showToast("已重置本作业为默认批改尺度");
      return;
    }

    if (action === "back-to-course") {
      state.teacherView = "course";
      state.modal = null;
      renderApp();
      return;
    }

    if (action === "open-course-modal") {
      var cMode = target.getAttribute("data-mode") || "create";
      var cIdEdit = target.getAttribute("data-course-id") || null;
      state.modal = { type: "courseModal", mode: cMode, courseId: cIdEdit };
      renderModalsOnly();
      return;
    }

    if (action === "confirm-course") {
      handleConfirmCourse();
      return;
    }

    if (action === "open-joined-students-modal") {
      var cIdJoin = target.getAttribute("data-course-id") || state.selectedCourseId;
      var clsIdJoin = target.getAttribute("data-class-id") || "all";
      state.joinedRosterFilter = "all";
      state.showRosterImportBox = false;
      state.modal = { type: "joinedStudentsModal", courseId: cIdJoin, classId: clsIdJoin };
      renderModalsOnly();
      return;
    }

    if (action === "set-joined-roster-filter") {
      state.joinedRosterFilter = target.getAttribute("data-filter") || "all";
      renderModalsOnly();
      return;
    }

    if (action === "toggle-roster-import") {
      var boxInp = document.getElementById("roster-import-textarea");
      if (boxInp) state.rosterImportText = boxInp.value;
      state.showRosterImportBox = !state.showRosterImportBox;
      renderModalsOnly();
      return;
    }

    if (action === "fill-sample-roster") {
      state.rosterImportText = "2025001122 陈思远 计科 2501 班\n2025001135 刘星宇 计科 2502 班";
      renderModalsOnly();
      return;
    }

    if (action === "confirm-roster-import") {
      var rCourse = getCourse((state.modal && state.modal.courseId) || state.selectedCourseId);
      var rTextEl = document.getElementById("roster-import-textarea");
      var rawRoster = rTextEl ? rTextEl.value : state.rosterImportText || "";
      var lines = rawRoster
        .split(/\r?\n/)
        .map(function (ln) {
          return ln.trim();
        })
        .filter(Boolean);
      if (lines.length === 0) {
        showToast("请粘贴至少 1 条学生名单（或点击「填入示例名单」）");
        return;
      }
      if (!Array.isArray(rCourse.rosterWhitelist)) rCourse.rosterWhitelist = [];
      var existingNos = {};
      getCourseRosterRecords(rCourse, "all").forEach(function (r) {
        if (r.studentNo) existingNos[r.studentNo] = true;
      });
      var defaultCls = (getCourseClasses(rCourse)[0] && getCourseClasses(rCourse)[0].name) || "默认教学班";
      var addedCnt = 0;
      lines.forEach(function (ln, idx) {
        var parts = ln.split(/[\s,，\t]+/).filter(Boolean);
        if (parts.length < 2) return;
        var sNo = parts[0];
        var sName = parts[1];
        var sClass = parts.slice(2).join(" ") || defaultCls;
        if (!existingNos[sNo]) {
          existingNos[sNo] = true;
          rCourse.rosterWhitelist.push({
            studentNo: sNo,
            name: sName,
            className: sClass,
            source: "教务名单导入"
          });
          addedCnt += 1;
        }
      });
      state.showRosterImportBox = false;
      state.rosterImportText = "";
      renderApp();
      showToast(
        addedCnt > 0
          ? "已导入 " + addedCnt + " 名教务白名单学生，输入班级码后自动激活双算力"
          : "所填学号均已在当前课程名单中"
      );
      return;
    }

    if (action === "set-analytics-submode") {
      state.analyticsSubMode = target.getAttribute("data-mode") === "individual" ? "individual" : "overall";
      renderApp();
      return;
    }

    if (action === "analytics-search-btn") {
      var anaInp = document.getElementById("analytics-search-input");
      if (anaInp) state.analyticsSearch = anaInp.value;
      renderApp();
      return;
    }

    if (action === "open-student-analytics-modal") {
      var stuNoSa = target.getAttribute("data-student-no");
      if (!stuNoSa) return;
      state.modal = {
        type: "studentAnalyticsModal",
        courseId: state.selectedCourseId,
        studentNo: stuNoSa
      };
      renderModalsOnly();
      return;
    }

    if (action === "ta-diagnose-analytics") {
      var diagCourse = getCourse(state.selectedCourseId);
      var diagKps = getCourseKnowledgePoints(diagCourse);
      var diagWeak = diagKps.filter(function (k) {
        return !!k.isWeak;
      });
      dispatchPromptToCourseAssistant({
        course: diagCourse,
        nodeLabel: "学情诊断",
        promptText: "请基于《" + cleanCourseTitle(diagCourse.name) + "》的知识点查阅频次与掌握度表现，诊断当前班级薄弱知识点。",
        runEffect: function () {
          return {
            replyText:
              "已完成 **" +
              diagKps.length +
              " 个课件知识点** 班级学情交叉诊断：\n" +
              (diagWeak.length > 0
                ? diagWeak
                    .map(function (w) {
                      return (
                        "- **《" +
                        w.title +
                        "》**：查阅 " +
                        (w.viewCount || 0) +
                        " 次 / 掌握度 **" +
                        (w.masteryPct || 0) +
                        "%**（" +
                        (w.dimensionNote || "建议巩固") +
                        "）"
                      );
                    })
                    .join("\n")
                : "- 各知识点均已达到良好掌握水平。") +
              "\n\n建议针对上述高查阅低掌握知识点布置 1 次巩固强化实验。",
            actions: [
              { label: "一键按薄弱点组题 →", action: "compose-from-weak-kps" }
            ]
          };
        },
        toastText: "助教已完成班级知识点学情诊断"
      });
      return;
    }

    if (action === "export-analytics-pdf") {
      try {
        window.print();
      } catch (e) {}
      showToast("已生成班级学情报告打印/PDF 视图（已自动隐藏侧栏与导航栏）");
      return;
    }

    if (action === "compose-from-single-kp") {
      var kpIdSingle = target.getAttribute("data-kp-id");
      var kpCourse = getCourse(state.selectedCourseId);
      var kpObj = getCourseKnowledgePoints(kpCourse).find(function (k) {
        return k.id === kpIdSingle;
      });
      if (!kpObj) return;
      state.publishComposeMode = "manual_kp";
      state.selectedComposeKpIds = [kpObj.id];
      populateDraftFromSelectedKps(kpCourse, [kpObj], {
        targetScope: "all",
        modeLabel: "知识点《" + kpObj.title.slice(0, 14) + "》",
        titlePrefix: "专题训练：" + kpObj.title.slice(0, 16)
      });
      return;
    }

    if (action === "compose-from-weak-kps") {
      var wkCourse = getCourse(state.selectedCourseId);
      var wkList = getCourseKnowledgePoints(wkCourse).filter(function (k) {
        return !!k.isWeak;
      });
      if (wkList.length === 0) wkList = getCourseKnowledgePoints(wkCourse).slice(0, 2);
      state.publishComposeMode = "weak_kp";
      state.selectedComposeKpIds = wkList.map(function (k) {
        return k.id;
      });
      populateDraftFromSelectedKps(wkCourse, wkList, {
        targetScope: "all",
        modeLabel: "班级薄弱知识点",
        titlePrefix: "薄弱点巩固强化"
      });
      return;
    }

    if (action === "compose-targeted-for-student") {
      var tStuNo = target.getAttribute("data-student-no");
      var tCourse = getCourse(state.selectedCourseId);
      var stuAnalyticsRow = buildStudentAnalyticsRows(tCourse, "all").find(function (sr) {
        return sr.studentNo === tStuNo;
      });
      if (!stuAnalyticsRow) return;
      var stuWeakKps = stuAnalyticsRow.weakItems.map(function (wi) {
        return wi.kp;
      });
      if (stuWeakKps.length === 0) stuWeakKps = getCourseKnowledgePoints(tCourse).slice(0, 2);
      state.publishComposeMode = "weak_kp";
      state.selectedComposeKpIds = stuWeakKps.map(function (k) {
        return k.id;
      });
      populateDraftFromSelectedKps(tCourse, stuWeakKps, {
        targetScope: "selected",
        targetStudents: [stuAnalyticsRow.studentNo],
        modeLabel: stuAnalyticsRow.name + "个人薄弱点（定向强化）",
        titlePrefix: "定向强化（" + stuAnalyticsRow.name + "）"
      });
      return;
    }

    if (action === "set-publish-compose-mode") {
      syncBuilderDraftFromDom();
      state.publishComposeMode = target.getAttribute("data-mode") || "manual_kp";
      renderApp();
      return;
    }

    if (action === "toggle-compose-kp") {
      syncBuilderDraftFromDom();
      var togKpId = target.getAttribute("data-kp-id");
      if (!togKpId) return;
      var curKpList = Array.isArray(state.selectedComposeKpIds) ? state.selectedComposeKpIds.slice() : [];
      var kPos = curKpList.indexOf(togKpId);
      if (kPos === -1) curKpList.push(togKpId);
      else curKpList.splice(kPos, 1);
      state.selectedComposeKpIds = curKpList;
      renderApp();
      return;
    }

    if (action === "ta-compose-by-kps") {
      syncBuilderDraftFromDom();
      var cmpCourse = getCourse(state.selectedCourseId);
      var allCmpKps = getCourseKnowledgePoints(cmpCourse);
      var selIds = state.selectedComposeKpIds || [];
      var pickedKps = allCmpKps.filter(function (k) {
        return selIds.indexOf(k.id) !== -1;
      });
      if (pickedKps.length === 0 && allCmpKps.length > 0) pickedKps = [allCmpKps[0]];
      var cntEl = document.getElementById("compose-kp-count");
      var qCnt = cntEl ? Number(cntEl.value) || 2 : state.composeQuestionCount || 2;
      state.composeQuestionCount = qCnt;
      var fElCmp = document.getElementById("ta-draft-focus-input");
      var fTxtCmp = fElCmp ? fElCmp.value.trim() : state.draftFocusNote || "";
      state.draftFocusNote = fTxtCmp;
      var keepScope = (state.publishDraft && state.publishDraft.targetScope) || "all";
      var keepTargets = (state.publishDraft && state.publishDraft.targetStudents) || [];
      dispatchPromptToCourseAssistant({
        course: cmpCourse,
        nodeLabel: "知识点组题",
        promptText:
          "请围绕知识点「" +
          pickedKps.map(function (k) { return k.title; }).join("、") +
          "」生成 " +
          qCnt +
          " 道统一 Markdown 格式的实验题目" +
          (fTxtCmp ? "（侧重：" + fTxtCmp + "）" : "") +
          "。",
        runEffect: function () {
          var dBuilt = populateDraftFromSelectedKps(cmpCourse, pickedKps, {
            questionCount: qCnt,
            focusNote: fTxtCmp,
            targetScope: keepScope,
            targetStudents: keepTargets,
            silentMode: true
          });
          return {
            replyText:
              "已按所选 **" +
              pickedKps.length +
              " 个知识点**生成统一格式多题作业：**" +
              (dBuilt ? dBuilt.title : "") +
              "**，已填入左侧表单（含 `## 题目 1`、`## 题目 2` 与工程规范自检要点）。",
            actions: [
              { label: "预览排版效果", action: "builder-toggle-md-preview", attrs: { "data-preview": "1" }, secondary: true }
            ]
          };
        },
        toastText: "已按所选知识点生成统一格式多题草稿"
      });
      return;
    }

    if (action === "ta-compose-by-weakness") {
      syncBuilderDraftFromDom();
      var wkCmpCourse = getCourse(state.selectedCourseId);
      var wkCmpList = getCourseKnowledgePoints(wkCmpCourse).filter(function (k) {
        return !!k.isWeak;
      });
      if (wkCmpList.length === 0) wkCmpList = getCourseKnowledgePoints(wkCmpCourse).slice(0, 2);
      var keepWkScope = (state.publishDraft && state.publishDraft.targetScope) || "all";
      var keepWkTargets = (state.publishDraft && state.publishDraft.targetStudents) || [];
      dispatchPromptToCourseAssistant({
        course: wkCmpCourse,
        nodeLabel: "薄弱点组题",
        promptText:
          "请基于班级薄弱知识点「" +
          wkCmpList.map(function (k) { return k.title; }).join("、") +
          "」自动快速生成巩固强化实验题目，覆盖常见边界与内存规范漏洞。",
        runEffect: function () {
          var dWk = populateDraftFromSelectedKps(wkCmpCourse, wkCmpList, {
            questionCount: Math.max(2, wkCmpList.length),
            targetScope: keepWkScope,
            targetStudents: keepWkTargets,
            titlePrefix: "薄弱点巩固强化",
            silentMode: true
          });
          return {
            replyText:
              "已结合本课 **" +
              wkCmpList.length +
              " 个薄弱知识点**生成巩固强化作业：**" +
              (dWk ? dWk.title : "") +
              "**，已自动填入左侧正文。",
            actions: [
              { label: "同时勾选薄弱学生定向布置", action: "compose-select-weak-students", secondary: true }
            ]
          };
        },
        toastText: "已按班级薄弱知识点快速组题"
      });
      return;
    }

    if (action === "compose-select-weak-students" || action === "select-weak-target-students") {
      syncBuilderDraftFromDom();
      var wCourseTarget = getCourse(state.selectedCourseId);
      var wSet = {};
      getCourseKnowledgePoints(wCourseTarget)
        .filter(function (k) {
          return !!k.isWeak;
        })
        .forEach(function (wk) {
          (wk.weakStudentNos || []).forEach(function (no) {
            wSet[no] = true;
          });
        });
      var wNos = Object.keys(wSet);
      if (wNos.length === 0) {
        wNos = getCourseRosterRecords(wCourseTarget, "all")
          .slice(0, 3)
          .map(function (s) {
            return s.studentNo;
          });
      }
      if (!state.publishDraft) state.publishDraft = makeInitialPublishDraft(wCourseTarget);
      state.publishDraft.targetScope = "selected";
      state.publishDraft.targetStudents = wNos;
      renderApp();
      showToast("已勾选 " + wNos.length + " 名薄弱待强化学生进行定向布置");
      return;
    }

    if (action === "set-publish-target-scope") {
      syncBuilderDraftFromDom();
      var nextScope = target.getAttribute("data-scope") === "selected" ? "selected" : "all";
      if (!state.publishDraft) state.publishDraft = makeInitialPublishDraft(getCourse(state.selectedCourseId));
      state.publishDraft.targetScope = nextScope;
      renderApp();
      return;
    }

    if (action === "toggle-target-student") {
      syncBuilderDraftFromDom();
      var tNo = target.getAttribute("data-student-no");
      if (!tNo || !state.publishDraft) return;
      var curTargets = Array.isArray(state.publishDraft.targetStudents) ? state.publishDraft.targetStudents.slice() : [];
      var tPos = curTargets.indexOf(tNo);
      if (tPos === -1) curTargets.push(tNo);
      else curTargets.splice(tPos, 1);
      state.publishDraft.targetScope = "selected";
      state.publishDraft.targetStudents = curTargets;
      renderApp();
      return;
    }

    if (action === "select-all-target-students") {
      syncBuilderDraftFromDom();
      var allTargets = getCourseRosterRecords(getCourse(state.selectedCourseId), "all").map(function (s) {
        return s.studentNo;
      });
      if (state.publishDraft) {
        state.publishDraft.targetScope = "selected";
        state.publishDraft.targetStudents = allTargets;
      }
      renderApp();
      return;
    }

    if (action === "clear-target-students") {
      syncBuilderDraftFromDom();
      if (state.publishDraft) {
        state.publishDraft.targetStudents = [];
      }
      renderApp();
      return;
    }

    if (action === "course-status-filter") {
      state.courseStatusFilter = target.getAttribute("data-status");
      renderApp();
      return;
    }

    if (action === "course-tag-filter") {
      state.courseTagFilter = target.getAttribute("data-tag") || "all";
      renderApp();
      return;
    }

    if (action === "course-search-btn") {
      var cInp = document.getElementById("course-search-input");
      if (cInp) state.courseSearchQuery = cInp.value;
      renderApp();
      return;
    }

    if (action === "open-assignment-detail") {
      state.selectedAssignmentId = target.getAttribute("data-assignment-id");
      state.teacherView = "assignment";
      state.assignmentDetailTab = "grading";
      state.activeTaSkill = "grading";
      state.evalBucket = "all";
      state.rubricEditorOpen = false;
      state.reportCollapsed = false;
      state.detailQuickFilter = "all";
      state.topicFilter = "all";
      state.detailSearchQuery = "";
      state.modal = null;
      renderApp();
      return;
    }

    if (action === "switch-assignment-tab") {
      state.assignmentDetailTab = target.getAttribute("data-tab") === "report" ? "report" : "grading";
      renderApp();
      return;
    }

    if (action === "go-start-rubric-grading") {
      state.assignmentDetailTab = "grading";
      state.rubricEditorOpen = true;
      renderApp();
      var rubJumpEl = document.getElementById("ta-rubric-textarea");
      if (rubJumpEl) rubJumpEl.focus();
      return;
    }

    if (action === "close-and-start-grading") {
      var closeId = target.getAttribute("data-assignment-id") || state.selectedAssignmentId;
      var closeAssign = findAssignmentById(closeId);
      if (!closeAssign) return;
      closeAssign.status = "closed";
      state.selectedAssignmentId = closeAssign.id;
      state.teacherView = "assignment";
      state.assignmentDetailTab = "grading";
      state.rubricEditorOpen = true;
      renderApp();
      showToast("已截止收缴，请确认初评标准启动批改");
      return;
    }

    if (action === "toggle-report-collapse") {
      state.reportCollapsed = !state.reportCollapsed;
      renderApp();
      return;
    }

    if (action === "copy-text") {
      var text = target.getAttribute("data-copy") || "";
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(function () {});
      }
      showToast("已复制到剪贴板");
      return;
    }

    // Create Assignment form actions
    if (action === "open-publish-modal") {
      state.editingAssignmentId = null;
      state.returnToViewAfterEdit = "course";
      state.publishDraft = makeInitialPublishDraft(getCourse(state.selectedCourseId));
      state.lastDraftedByAssistant = false;
      state.activeTaSkill = "prep";
      state.teacherView = "publish";
      state.modal = null;
      renderApp();
      return;
    }

    if (action === "builder-pick-attach") {
      syncBuilderDraftFromDom();
      var attInp = document.getElementById("pub-attach-file");
      if (attInp) attInp.click();
      return;
    }

    if (action === "builder-add-sample-attach") {
      syncBuilderDraftFromDom();
      var listAtt = state.publishDraft.attachments || [];
      var samples = [
        "课程设计任务书.docx",
        "实验测试数据集.zip",
        "课堂示例源码.cpp",
        "报告格式说明.pdf"
      ];
      var nextSample =
        samples.find(function (s) {
          return listAtt.indexOf(s) === -1;
        }) || "补充附件-" + (listAtt.length + 1) + ".pdf";
      listAtt.push(nextSample);
      state.publishDraft.attachments = listAtt;
      renderApp();
      showToast("已添加附件：" + nextSample);
      return;
    }

    if (action === "builder-remove-attach") {
      syncBuilderDraftFromDom();
      var rmIdx = Number(target.getAttribute("data-idx"));
      var listRm = state.publishDraft.attachments || [];
      if (rmIdx >= 0 && rmIdx < listRm.length) {
        listRm.splice(rmIdx, 1);
      }
      renderApp();
      return;
    }

    if (action === "builder-md-insert") {
      syncBuilderDraftFromDom();
      var snip = target.getAttribute("data-snippet");
      var curDesc = state.publishDraft.descriptionMd || "";
      var appendMd = "";
      if (snip === "problem") {
        var nextNum = (curDesc.match(/^##\s*题目\s*\d+/gm) || []).length + 1;
        appendMd =
          "\n\n## 题目 " +
          nextNum +
          "：<填写题目标题>\n- **考察要求**：\n- **边界与规范注意**：\n";
      } else if (snip === "code") {
        appendMd = "\n\n```bash\ng++ -std=c++17 -Wall -fsanitize=address src/*.cpp -o app && ./app\n```";
      } else if (snip === "table") {
        appendMd = "\n\n| 检查项 | 规范要求 | 说明 |\n|---|---|---|\n| 边界校验 | 处理空输入与越界情况 | 附带自测用例 |";
      } else {
        appendMd = "\n\n## 新增章节标题\n- 请补充具体作业要求";
      }
      state.publishDraft.mdPreviewMode = false;
      state.publishDraft.descriptionMd = curDesc + appendMd;
      renderApp();
      return;
    }

    if (action === "builder-toggle-md-preview") {
      syncBuilderDraftFromDom();
      state.publishDraft.mdPreviewMode = target.getAttribute("data-preview") === "1";
      renderApp();
      return;
    }

    if (action === "save-draft-assignment") {
      handleConfirmPublish(true, false);
      return;
    }

    if (action === "reopen-published-assignment") {
      handleConfirmPublish(false, true);
      return;
    }

    if (action === "confirm-publish-assignment") {
      handleConfirmPublish(false, false);
      return;
    }

    if (action === "publish-status-filter") {
      state.publishStatusFilter = target.getAttribute("data-status");
      renderApp();
      return;
    }

    if (action === "publish-search-btn") {
      var pInp = document.getElementById("publish-search-input");
      if (pInp) state.publishSearchQuery = pInp.value;
      renderApp();
      return;
    }

    if (action === "goto-dsh-with-code") {
      var codeStr = target.getAttribute("data-code");
      state.role = "dsh";
      handleJoinByCode(codeStr);
      return;
    }

    if (action === "toggle-behavior") {
      var bKey = target.getAttribute("data-behavior");
      state.detailQuickFilter = state.detailQuickFilter === bKey ? "all" : bKey;
      renderApp();
      return;
    }

    if (action === "set-detail-quick-filter") {
      state.detailQuickFilter = target.getAttribute("data-filter");
      renderApp();
      return;
    }

    if (action === "set-eval-topic") {
      state.topicFilter = target.getAttribute("data-topic");
      renderApp();
      return;
    }

    if (action === "clear-eval-filters") {
      state.detailQuickFilter = "all";
      state.topicFilter = "all";
      state.courseClassFilter = "all";
      state.detailSearchQuery = "";
      renderApp();
      return;
    }

    if (action === "eval-search-btn") {
      var eInp = document.getElementById("eval-search-input");
      if (eInp) state.detailSearchQuery = eInp.value;
      updateEvalTableOnly();
      return;
    }

    if (action === "export-csv") {
      exportAssignmentCsv();
      return;
    }

    if (action === "open-detail-modal") {
      var sid = target.getAttribute("data-student-id");
      if (!sid) return;
      state.modal = {
        type: "detailModal",
        studentId: sid,
        tab: "summary",
        sessionFilter: "all",
        fileIdx: 0
      };
      renderModalsOnly();
      return;
    }

    if (action === "detail-switch-tab") {
      if (state.modal && state.modal.type === "detailModal") {
        var nextTab = target.getAttribute("data-tab");
        state.modal.tab = nextTab === "turns" || nextTab === "code" ? nextTab : "summary";
        renderModalsOnly();
      }
      return;
    }

    if (action === "detail-session-filter") {
      if (state.modal && state.modal.type === "detailModal") {
        state.modal.sessionFilter = target.getAttribute("data-session-id") || "all";
        renderModalsOnly();
      }
      return;
    }

    if (action === "detail-code-file") {
      if (state.modal && state.modal.type === "detailModal") {
        state.modal.fileIdx = Number(target.getAttribute("data-file-idx")) || 0;
        renderModalsOnly();
      }
      return;
    }

    if (action === "adopt-suggested-score") {
      var adoptSid = target.getAttribute("data-student-id");
      var assignAdopt = getSelectedAssignment();
      var courseAdopt = assignAdopt ? getCourse(assignAdopt.courseId) : null;
      var subAdopt =
        assignAdopt &&
        (assignAdopt.submissions || []).find(function (s) {
          return s.studentId === adoptSid;
        });
      if (!subAdopt) return;
      var assessAdopt = getOrDeriveAssessment(subAdopt, assignAdopt, courseAdopt);
      var adoptedScore =
        assessAdopt && assessAdopt.suggestedScore !== undefined && assessAdopt.suggestedScore !== null
          ? Math.round(assessAdopt.suggestedScore)
          : 80;
      subAdopt.teacherGrade = adoptedScore;
      subAdopt.teacherComment = subAdopt.teacherComment || (assessAdopt && assessAdopt.suggestedComment) || "采纳 AI 建议分并完成评阅。";
      subAdopt.gradedStatus = "graded";
      var adoptInfoAfter = getAssignmentLifecycleInfo(assignAdopt);
      renderApp();
      showToast(
        adoptInfoAfter.stage === "completed"
          ? "✓ 本次作业已全部完成定分，状态已更新为「已批完」"
          : "已确认定分 " + subAdopt.name + "（" + adoptedScore + " 分，已归入作业成绩汇总）"
      );
      return;
    }

    if (action === "apply-suggested-score") {
      if (!state.modal || state.modal.type !== "detailModal") return;
      var curAssignSc = getSelectedAssignment();
      var curCourseSc = curAssignSc ? getCourse(curAssignSc.courseId) : null;
      var curSubSc =
        curAssignSc &&
        (curAssignSc.submissions || []).find(function (s) {
          return s.studentId === state.modal.studentId;
        });
      if (!curSubSc) return;
      var assessSc = getOrDeriveAssessment(curSubSc, curAssignSc, curCourseSc);
      var sInpSc = document.getElementById("grade-score-input");
      if (sInpSc && assessSc && assessSc.suggestedScore !== undefined) {
        sInpSc.value = assessSc.suggestedScore;
        sInpSc.focus();
      }
      showToast("已采纳 AI 建议分（" + (assessSc ? assessSc.suggestedScore : "") + " 分），可继续微调后保存");
      return;
    }

    if (action === "apply-suggested-comment") {
      if (!state.modal || state.modal.type !== "detailModal") return;
      var curAssignSug = getSelectedAssignment();
      var curCourseSug = curAssignSug ? getCourse(curAssignSug.courseId) : null;
      var curSubSug =
        curAssignSug &&
        (curAssignSug.submissions || []).find(function (s) {
          return s.studentId === state.modal.studentId;
        });
      if (!curSubSug) return;
      var assessSug = getOrDeriveAssessment(curSubSug, curAssignSug, curCourseSug);
      var cInpSug = document.getElementById("grade-comment-input");
      if (cInpSug) {
        cInpSug.value = (assessSug && assessSug.suggestedComment) || "";
        cInpSug.focus();
      }
      showToast("已填入个性化评语参考，可继续微调后保存");
      return;
    }

    if (action === "modal-raw-tab") {
      if (state.modal && state.modal.type === "detailModal") {
        var rTab = target.getAttribute("data-raw-tab");
        state.modalRawTab = rTab === "turns" ? "turns" : "code";
        renderModalsOnly();
      }
      return;
    }

    if (action === "save-grade" || action === "save-grade-and-next") {
      if (!state.modal || state.modal.type !== "detailModal") return;
      var curAssign = getSelectedAssignment();
      var curSub =
        curAssign &&
        (curAssign.submissions || []).find(function (s) {
          return s.studentId === state.modal.studentId;
        });
      if (!curSub) return;
      var sInp = document.getElementById("grade-score-input");
      var cInp = document.getElementById("grade-comment-input");
      var parsed = Number(sInp ? sInp.value : "");
      if (isNaN(parsed) || sInp.value.trim() === "" || parsed < 0 || parsed > 100) {
        showToast("请输入 0~100 之间的有效分数");
        return;
      }
      curSub.teacherGrade = Math.round(parsed);
      curSub.teacherComment = cInp ? cInp.value.trim() : "";
      curSub.gradedStatus = "graded";
      var gradeInfoAfter = getAssignmentLifecycleInfo(curAssign);

      if (action === "save-grade-and-next") {
        var allModalRows = buildUnifiedStudentRows(curAssign).all;
        var curModalIdx = allModalRows.findIndex(function (r) {
          return r.studentId === curSub.studentId;
        });
        var nextSubRow = allModalRows.find(function (r, idx) {
          return idx > curModalIdx && !!r.sub;
        });
        if (nextSubRow) {
          state.modal = {
            type: "detailModal",
            studentId: nextSubRow.studentId,
            tab: "summary",
            sessionFilter: "all",
            fileIdx: 0
          };
          renderApp();
          showToast(
            gradeInfoAfter.stage === "completed"
              ? "✓ 本次作业已全部完成定分，状态已更新为「已批完」"
              : "已确认定分 " + curSub.name + "（" + curSub.teacherGrade + " 分，已归入作业成绩汇总），已跳转下一位：" + nextSubRow.name
          );
        } else {
          state.modal = null;
          renderApp();
          showToast(
            gradeInfoAfter.stage === "completed"
              ? "✓ 本次作业已全部完成定分，状态已更新为「已批完」"
              : "已确认定分 " + curSub.name + "（" + curSub.teacherGrade + " 分，已归入作业成绩汇总）"
          );
        }
        return;
      }

      renderApp();
      showToast(
        gradeInfoAfter.stage === "completed"
          ? "✓ 本次作业已全部完成定分，状态已更新为「已批完」"
          : "已确认定分 " + curSub.name + "（" + curSub.teacherGrade + " 分，已归入作业成绩汇总）"
      );
      return;
    }

    // Student DSH actions
    if (action === "dsh-open-login") {
      state.dshShowLogin = !state.dshShowLogin;
      renderApp();
      return;
    }

    if (action === "dsh-confirm-login") {
      var dEmailEl = document.getElementById("dsh-login-id");
      var dEmail = dEmailEl ? dEmailEl.value.trim() : "";
      if (!dEmail || dEmail.indexOf("@") === -1) {
        showToast("请输入有效的校园邮箱地址");
        if (dEmailEl) dEmailEl.focus();
        return;
      }
      state.dshShowLogin = false;
      renderApp();
      showToast("已通过校园邮箱登录，同步校外端 " + formatNumber(state.dshData.student.extraTokenBalance) + " Token");
      return;
    }

    if (action === "dsh-cancel-login") {
      state.dshShowLogin = false;
      renderApp();
      return;
    }

    if (action === "open-extra-modal") {
      state.modal = { type: "extraPortal" };
      renderModalsOnly();
      return;
    }

    if (action === "open-ext-agent-modal") {
      state.modal = { type: "extAgentModal" };
      renderModalsOnly();
      return;
    }

    if (action === "dsh-claim-reward") {
      var rwWs = getActiveDshWorkspace();
      if (!rwWs.rewardClaimed) {
        rwWs.rewardClaimed = true;
        state.dshData.student.extraTokenBalance += 10000;
        renderApp();
        showToast("已领取校外端 +10,000 Token 学习激励！");
      }
      return;
    }

    if (action === "simulate-extra-topup") {
      state.dshData.student.extraTokenBalance += 50000;
      state.modal = null;
      renderApp();
      showToast("已同步校外端新领额度 +50,000 Token");
      return;
    }

    if (action === "dsh-submit-join-code") {
      var joinInp = document.getElementById("dsh-join-input");
      handleJoinByCode(joinInp ? joinInp.value : state.dshJoinInput);
      return;
    }

    if (action === "dsh-quick-join") {
      handleJoinByCode(target.getAttribute("data-code"));
      return;
    }

    if (action === "dsh-select-ws") {
      state.dshShowLogin = false;
      state.dshWorkspaceKey = target.getAttribute("data-ws-key");
      state.dshCodeFileIdx = 0;
      state.dshDraftAttach = false;
      state.dshDraftInput = "";
      renderApp();
      return;
    }

    if (action === "dsh-pull-template") {
      handlePullTemplate();
      return;
    }

    if (action === "dsh-switch-session") {
      var curWs = getActiveDshWorkspace();
      curWs.activeSessionId = target.getAttribute("data-session-id");
      renderApp();
      return;
    }

    if (action === "dsh-new-session") {
      var wsObj = getActiveDshWorkspace();
      var idxNum = (wsObj.sessions || []).length + 1;
      var sidNew = "sess-" + wsObj.key + "-" + idxNum;
      wsObj.sessions.push({
        sessionId: sidNew,
        label: "Session " + idxNum + " · 补充调试",
        turns: []
      });
      wsObj.activeSessionId = sidNew;
      renderApp();
      showToast("已新建 Session " + idxNum + "，提交时将自动合并本作业全部子会话");
      return;
    }

    if (action === "dsh-reopen-session") {
      var rWs = getActiveDshWorkspace();
      rWs.lifecycleStatus = "in_progress";
      rWs.badge = "进行中";
      var nextNumS = (rWs.sessions || []).length + 1;
      var newSId = "sess-" + rWs.key + "-" + nextNumS;
      rWs.sessions.push({
        sessionId: newSId,
        label: "Session " + nextNumS + " · 补充改进",
        turns: []
      });
      rWs.activeSessionId = newSId;
      state.dshInspectorTab = "submit";
      renderApp();
      showToast("已重新打开新会话，完成后可点击更新提交");
      return;
    }

    if (action === "dsh-toggle-attach") {
      var ta = document.getElementById("dsh-sim-input");
      if (ta) state.dshDraftInput = ta.value;
      state.dshDraftAttach = !state.dshDraftAttach;
      renderApp();
      return;
    }

    if (action === "dsh-click-chip") {
      var ws = getActiveDshWorkspace();
      var chipId = target.getAttribute("data-chip-id");
      var chip = (ws.quickChips || []).find(function (c) {
        return c.id === chipId;
      });
      if (!chip) return;
      var chipCourse = ws.courseId ? getCourse(ws.courseId) : null;
      var chipAst = chipCourse ? getCourseAssistant(chipCourse) : null;
      var chipTutorMode = ws.tutorMode || (chipAst && chipAst.mode) || (ws.courseId === "c_se" ? "open_engineering" : "guided_tutor");
      var chipRefs = chip.citedRefs || [];
      if (chipTutorMode === "guided_tutor" && chipRefs.length === 0 && chipAst) {
        var cMat = chipAst.materials && chipAst.materials[0] ? chipAst.materials[0].name : "课程讲义课件";
        var cKp = chipAst.knowledgePoints && chipAst.knowledgePoints[0] ? chipAst.knowledgePoints[0].title : "核心知识点";
        chipRefs = [cMat, "二级知识点：" + cKp];
      }
      var chipGuardrail = !!(chip.guardrailTriggered || chip.id === "chip_ask_full_code");
      pushDshTurn(ws, chip.prompt, chip.mockReply, chip.attachments, [ws.model], "课堂交互", chipRefs, chipGuardrail);
      renderApp();
      var stream = document.getElementById("dsh-chat-stream");
      if (stream) stream.scrollTop = stream.scrollHeight;
      return;
    }

    if (action === "dsh-send-turn") {
      var activeWs = getActiveDshWorkspace();
      var inp = document.getElementById("dsh-sim-input");
      var txt = inp ? inp.value.trim() : "";
      var isQaTurn = activeWs.mode === "qa";
      if (!txt) {
        txt = isQaTurn
          ? "老师，请问本次实验是否允许用第三方库或改用 WSL2 跑 ASan 测试？"
          : "如果边界条件为空输入或单节点，函数指针和返回值应该怎么处理？";
      }
      var sendCourse = activeWs.courseId ? getCourse(activeWs.courseId) : null;
      var sendAst = sendCourse ? getCourseAssistant(sendCourse) : null;
      var sendTutorMode =
        activeWs.tutorMode ||
        (sendAst && sendAst.mode) ||
        (activeWs.courseId === "c_se" ? "open_engineering" : "guided_tutor");
      var matRef = sendAst && sendAst.materials && sendAst.materials[0] ? sendAst.materials[0].name : "课程核心课件.pptx";
      var kpRef = sendAst && sendAst.knowledgePoints && sendAst.knowledgePoints[0] ? sendAst.knowledgePoints[0].title : "核心边界控制";
      var askFullCode = !isQaTurn && sendTutorMode === "guided_tutor" && /完整代码|直接写给我|全部代码|直接给代码|直接给出完整/.test(txt);

      var reply = "";
      var sendRefs = [];
      if (isQaTurn) {
        var matchedFaq = matchCourseFaqForQuestion(sendCourse, txt);
        if (matchedFaq) {
          reply = "[📌 课程 FAQ：" + matchedFaq.title + "] " + matchedFaq.rule;
          sendRefs = ["课程 FAQ：" + matchedFaq.title];
        } else {
          reply =
            "[7×24 课程答疑] 已结合《" +
            matRef +
            "》与本课置顶 FAQ 为你解答：建议遵循核心手写实现规范，先检查空边界与资源生命周期，并在自测中附带编译与运行断言记录。";
          sendRefs = [matRef];
        }
      } else if (askFullCode) {
        reply =
          "[课程助教导学] 任课教师要求本实验不得直接提供完整代码。请对照《" +
          matRef +
          "》按三步拆解：1）先列出空输入、单元素与尾节点三类边界；2）画出指针或状态变量在释放前后的指向；3）自己写出核心循环后如遇报错，再贴报错行排查。";
        sendRefs = [matRef, "二级知识点：" + kpRef];
      } else if (sendTutorMode === "guided_tutor") {
        reply =
          "[" +
          activeWs.model +
          " · 课程助教导学] 结合《" +
          matRef +
          "》建议先校验边界条件再更新指针：释放或修改节点前先暂存后继引用，随后跑一组空表/单节点用例验证无泄漏。";
        sendRefs = [matRef, "二级知识点：" + kpRef];
      } else {
        reply =
          "[" +
          activeWs.model +
          "] 建议按高并发冲突、事务回滚与重放幂等三类边界构造验证用例，并配合压测脚本核对数据库最终状态。";
      }

      var atts = state.dshDraftAttach ? ["GDB_stack_trace.png"] : [];
      pushDshTurn(activeWs, txt, reply, atts, [activeWs.model], isQaTurn ? "课程答疑" : "课堂交互", sendRefs, askFullCode);
      renderApp();
      var strm = document.getElementById("dsh-chat-stream");
      if (strm) strm.scrollTop = strm.scrollHeight;
      return;
    }

    if (action === "dsh-inspector-tab") {
      var noteEl = document.getElementById("dsh-inspector-summary");
      if (noteEl) getActiveDshWorkspace().summaryNote = noteEl.value;
      state.dshInspectorTab = target.getAttribute("data-tab");
      renderApp();
      return;
    }

    if (action === "dsh-select-code-file") {
      state.dshCodeFileIdx = Number(target.getAttribute("data-file-idx")) || 0;
      renderApp();
      return;
    }

    if (action === "dsh-attach-report") {
      var wsRep = getActiveDshWorkspace();
      var stRep = state.dshData.student;
      wsRep.reportDoc = {
        fileName: stRep.name + "-实验说明与测试报告.pdf",
        sizeLabel: "2.4 MB",
        outlineSummary: "包含核心实现思路、边界测试截图与运行结果记录。"
      };
      renderApp();
      showToast("已添加附件文档：" + wsRep.reportDoc.fileName);
      return;
    }

    if (action === "dsh-remove-report") {
      var wsRm = getActiveDshWorkspace();
      wsRm.reportDoc = null;
      renderApp();
      showToast("已移除附件文档");
      return;
    }

    if (action === "dsh-download-doc") {
      var docName = target.getAttribute("data-doc-name") || "作业附件";
      showToast("已模拟下载《" + docName + "》至本地工作区目录");
      return;
    }

    if (action === "dsh-submit-assignment") {
      handleDshSubmit();
      return;
    }

    if (action === "dsh-goto-teacher") {
      var wsCur = getActiveDshWorkspace();
      state.role = "teacher";
      state.teacherLoggedOut = false;
      state.teacherView = "assignment";
      state.reportCollapsed = false;
      if (wsCur.courseId) state.selectedCourseId = wsCur.courseId;
      if (wsCur.assignmentId) state.selectedAssignmentId = wsCur.assignmentId;
      var stId = state.dshData.student.id;
      state.modal = {
        type: "detailModal",
        studentId: stId,
        tab: "summary",
        sessionFilter: "all",
        fileIdx: 0
      };
      renderApp();
      return;
    }
  });

  document.addEventListener("change", function (e) {
    var action = e.target.getAttribute("data-action");
    if (action === "toggle-course-status") {
      var cid = e.target.getAttribute("data-course-id");
      var cTarget = getCourse(cid);
      if (cTarget && cTarget.id === cid) {
        cTarget.status = e.target.value;
        renderApp();
        showToast("课程状态已更新");
      }
      return;
    }

    if (action === "change-course-class-filter") {
      state.courseClassFilter = e.target.value || "all";
      renderApp();
      return;
    }

    if (action === "change-assignment") {
      state.selectedAssignmentId = e.target.value;
      state.modal = null;
      state.evalBucket = "all";
      state.rubricEditorOpen = false;
      state.taGradeFinetuneInput = "";
      state.detailQuickFilter = "all";
      state.topicFilter = "all";
      state.detailSearchQuery = "";
      renderApp();
      return;
    }

    if (e.target.id === "ta-draft-material-select") {
      state.draftMaterialName = e.target.value;
      return;
    }

    if (e.target.id === "assistant-ppt-input" || e.target.id === "course-material-file") {
      var pptFiles = e.target.files ? Array.prototype.slice.call(e.target.files) : [];
      if (pptFiles.length > 0) {
        handleAssistantMaterialUpload(getCourse(state.selectedCourseId), pptFiles[0].name);
      }
      return;
    }

    if (e.target.id === "pub-attach-file") {
      syncBuilderDraftFromDom();
      var files = e.target.files ? Array.prototype.slice.call(e.target.files) : [];
      if (files.length > 0) {
        var curList = state.publishDraft.attachments || [];
        files.forEach(function (f) {
          if (curList.indexOf(f.name) === -1) curList.push(f.name);
        });
        state.publishDraft.attachments = curList;
        renderApp();
        showToast("已添加 " + files.length + " 个附件");
      }
      return;
    }

    if (e.target.id === "compose-kp-count") {
      state.composeQuestionCount = Number(e.target.value) || 2;
      return;
    }

    if (action === "dsh-change-model") {
      var ws = getActiveDshWorkspace();
      ws.model = e.target.value;
      showToast("已切换 DSH 协作模型为：" + ws.model);
      renderApp();
      return;
    }
  });

  document.addEventListener("input", function (e) {
    if (!e.target) return;
    if (e.target.id === "eval-search-input") {
      state.detailSearchQuery = e.target.value;
      updateEvalTableOnly();
    } else if (e.target.id === "course-search-input") {
      state.courseSearchQuery = e.target.value;
    } else if (e.target.id === "publish-search-input") {
      state.publishSearchQuery = e.target.value;
    } else if (e.target.id === "qa-search-input") {
      state.courseQaSearch = e.target.value;
    } else if (e.target.id === "gradebook-search-input") {
      state.gradebookSearch = e.target.value;
    } else if (e.target.id === "analytics-search-input") {
      state.analyticsSearch = e.target.value;
    } else if (e.target.id === "roster-import-textarea") {
      state.rosterImportText = e.target.value;
    } else if (e.target.id === "dsh-sim-input") {
      state.dshDraftInput = e.target.value;
    } else if (e.target.id === "dsh-inspector-summary") {
      getActiveDshWorkspace().summaryNote = e.target.value;
    } else if (e.target.id === "dsh-join-input") {
      state.dshJoinInput = e.target.value;
    } else if (e.target.id === "ta-draft-focus-input") {
      state.draftFocusNote = e.target.value;
    } else if (e.target.id === "ta-finetune-draft-input") {
      state.taDraftFinetuneInput = e.target.value;
    } else if (e.target.id === "ta-quick-faq-input") {
      state.taQuickFaqInput = e.target.value;
    } else if (e.target.id === "ta-finetune-grade-input") {
      state.taGradeFinetuneInput = e.target.value;
    } else if (e.target.id === "ta-rubric-textarea") {
      var rubTarget = getSelectedAssignment();
      if (rubTarget) rubTarget.teacherRubricText = e.target.value;
    } else if (e.target.id === "assistant-chat-input") {
      state.assistantChatInput = e.target.value;
    }
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      if (state.modal) {
        state.modal = null;
        renderModalsOnly();
        return;
      }
      if (state.immersivePreview) {
        state.immersivePreview = false;
        renderApp();
        showToast("已退出沉浸式预览");
        return;
      }
    } else if (e.key === "Enter" && e.target) {
      if (e.target.id === "dsh-join-input") {
        e.preventDefault();
        handleJoinByCode(e.target.value);
      } else if (e.target.id === "assistant-chat-input" && !e.shiftKey) {
        e.preventDefault();
        var sendBtnAst = document.querySelector('[data-action="assistant-send-msg"]');
        if (sendBtnAst) sendBtnAst.click();
      } else if (e.target.id === "course-search-input") {
        e.preventDefault();
        state.courseSearchQuery = e.target.value;
        renderApp();
      } else if (e.target.id === "publish-search-input") {
        e.preventDefault();
        state.publishSearchQuery = e.target.value;
        renderApp();
      } else if (e.target.id === "qa-search-input") {
        e.preventDefault();
        state.courseQaSearch = e.target.value;
        renderApp();
      } else if (e.target.id === "gradebook-search-input") {
        e.preventDefault();
        state.gradebookSearch = e.target.value;
        renderApp();
      } else if (e.target.id === "analytics-search-input") {
        e.preventDefault();
        state.analyticsSearch = e.target.value;
        renderApp();
      } else if (e.target.id === "new-class-name-input") {
        e.preventDefault();
        handleAddParallelClass();
      }
    }
  });

  document.addEventListener("dragover", function (e) {
    var dz = e.target && e.target.closest ? e.target.closest("#courseware-dropzone") : null;
    if (dz) {
      e.preventDefault();
      dz.classList.add("drag-over");
    }
  });

  document.addEventListener("dragleave", function (e) {
    var dz = e.target && e.target.closest ? e.target.closest("#courseware-dropzone") : null;
    if (dz && (!e.relatedTarget || !dz.contains(e.relatedTarget))) {
      dz.classList.remove("drag-over");
    }
  });

  document.addEventListener("drop", function (e) {
    var dz = e.target && e.target.closest ? e.target.closest("#courseware-dropzone") : null;
    if (dz) {
      e.preventDefault();
      dz.classList.remove("drag-over");
      var droppedFiles =
        e.dataTransfer && e.dataTransfer.files ? Array.prototype.slice.call(e.dataTransfer.files) : [];
      var droppedName = droppedFiles[0] ? droppedFiles[0].name : "";
      handleAssistantMaterialUpload(getCourse(state.selectedCourseId), droppedName);
    }
  });

  renderApp();
})();
