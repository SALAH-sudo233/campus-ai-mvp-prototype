/**
 * 创作平台 · 课内教学管理与定制版 DSH 客户端 v7
 * 教师端：单层班级/课堂架构（班级管理 → 单班工作台 → 单次作业批改），纯 6 位班级码 1:1 关联
 * 学生端：宽屏三栏定制版 DSH，通过 6 位班级码加入班级并同步全部作业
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
    return {
      title: isSe
        ? "实验 5：校园消息队列削峰与死信重试服务"
        : "实验 7：循环队列与广度优先搜索边界实验",
      deadline: baseDeadline,
      descriptionMd: isSe
        ? "## 任务要求\n实现校园通知消息队列的削峰缓冲与失败死信重试机制。\n\n## 验证说明\n- 支持批量入队与幂等消费\n- 提供单元测试与并发压测记录"
        : "## 任务要求\n实现固定容量循环队列，并基于循环队列完成无权图广度优先搜索（BFS）最短路径遍历。\n\n## 提交说明\n- 请处理队空、队满边界条件并补充自测用例\n- 在实验工作区完成编写与本地测试后提交",
      mdPreviewMode: false,
      targetScope: "all",
      targetStudents: [],
      knowledgePointIds: [],
      syncSiblingIds: [],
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
    var sibChecks = document.querySelectorAll(".sibling-sync-checkbox");
    if (sibChecks && sibChecks.length > 0) {
      var nextSibs = [];
      sibChecks.forEach(function (chk) {
        if (chk.checked) {
          var sid = chk.getAttribute("data-course-id");
          if (sid) nextSibs.push(sid);
        }
      });
      d.syncSiblingIds = nextSibs;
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
    assistantHighlighted: false,
    qaOutlineExpanded: false,
    lastDraftedByAssistant: false,
    courseSubTab: "assignments", // "assignments" | "analytics" | "gradebook" | "knowledge" | "classes"
    selectedKbFile: "all",
    joinedRosterFilter: "all", // "all" | "joined" | "pending"
    showRosterImportBox: false,
    rosterImportText: "",
    analyticsSubMode: "overall", // "overall" | "individual"
    analyticsSearch: "",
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
    evalBucket: "all", // "all" | "normal_pending" | "needs_review" | "locked" | "unsubmitted"
    reviewingStudentId: null,
    reviewRawTab: "code", // "code" | "turns"
    reviewFileIdx: 0,
    reviewHighlightLines: null, // { filePath, start, end }
    reviewHighlightTurnId: null,
    reviewOnlyNeedsReview: false,
    manualGradeExpanded: false,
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
    //   "studentGradesModal" | "studentAnalyticsModal" | "extraPortal" | "extAgentModal" | "deleteAssignModal"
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
    dshJoinOpen: false,
    dshWikiFileFilter: "all",
    dshHighlightedKpId: null,
    dshCollapsedCourseIds: {},
    qaLogFilter: "all", // "all" | "kb_gap" | "high_freq"
    kbSupplementHint: null,
    // Mutable data
    platformMeta: deepClone(DATA.platformMeta),
    courses: initialCourses,
    assignments: deepClone(DATA.assignments),
    qaLogsByCourse: deepClone(DATA.qaLogsByCourse || {}),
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

  function getCourseSubject(c) {
    return cleanCourseTitle((c && (c.subjectName || c.name)) || "未命名科目");
  }

  function getCourseClassName(c) {
    return String((c && (c.className || c.classLabel || c.termLabel)) || "默认班级").trim();
  }

  function getCourseClassCode(c) {
    return String((c && (c.classCode || c.courseCode)) || "").trim().toUpperCase();
  }

  function findCourseByClassCode(rawCode) {
    var code = String(rawCode || "").trim().toUpperCase();
    if (!code) return null;
    for (var i = 0; i < state.courses.length; i += 1) {
      var c = state.courses[i];
      if (getCourseClassCode(c) === code) {
        return c;
      }
    }
    return null;
  }

  function getSiblingParallelClasses(course) {
    if (!course) return [];
    var subj = getCourseSubject(course);
    return (state.courses || []).filter(function (c) {
      return c.id !== course.id && c.status !== "archived" && getCourseSubject(c) === subj;
    });
  }

  function buildClassInviteText(course) {
    var subj = getCourseSubject(course);
    var clsCode = getCourseClassCode(course);
    var clsName = getCourseClassName(course);
    return (
      "请同学们打开课内实验工作台，输入班级码 " +
      clsCode +
      " 加入" +
      clsName +
      "（" +
      subj +
      "），即可自动同步本班全部作业与课程知识库。"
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
    var shortCourseSubj = cleanName
      .replace(/计算机及程序设计基础（C\+\+）/, "C++ 基础")
      .replace(/高级语言程序设计（C 语言）/, "C 语言")
      .replace(/数据结构与算法设计/, "数据结构")
      .replace(/现代软件工程实践/, "软件工程");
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
      taskLabel: "助教答疑室",
      taskFullTitle: shortCourseSubj + "课程助教 · 答疑室",
      mode: "qa",
      lifecycleStatus: "qa",
      badge: "在线",
      studentQaMode: "guided",
      workspacePath: "~/HUST/" + (course.code || "COURSE") + "/qa",
      model: (DATA.availableModels && DATA.availableModels[0]) || "DeepSeek-V3",
      availableModels: (DATA.availableModels && DATA.availableModels.slice()) || ["DeepSeek-V3", "DeepSeek-R1"],
      activeSessionId: "sess-qa-" + course.id,
      tokensUsed: 0,
      codeFiles: [],
      sessions: [
        {
          sessionId: "sess-qa-" + course.id,
          label: "答疑会话",
          turns: [
            {
              turnId: 1,
              time: "刚刚",
              studentPrompt: "助教你好，想先了解本课平时实验与提交环境有哪些注意事项？",
              assistantReply:
                "你好！我是《" +
                cleanName +
                "》的课程助教。你可以直接问我课堂概念、代码报错、边界条件或实验环境规范，我会依据本班已上传课件与讲义要点为你解答。",
              qaModeLabel: "答疑导引",
              attachments: [],
              toolsUsed: ["讲义要点"],
              citedRefs: matNames,
              topicTag: "助教答疑",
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
            "结合课程讲义与核心知识点建议重点关注：1）空输入与初始状态校验；2）异常分支资源释放顺序；3）极端数据规模下的时间与内存复杂度。"
        },
        {
          id: "qa_chip_rule_" + course.id,
          label: "查询实验环境与依赖库规范",
          prompt: "请问本次实验提交是否允许附带外部解析库或跨平台测试截图？",
          attachments: [],
          mockReply:
            "已为您检索本课讲义与实验规范：核心数据结构与算法须手写实现；编译与内存检查环境要求可参考右侧课程讲义条目。"
        },
        {
          id: "qa_chip_oos_" + course.id,
          label: "超纲提问测试（帮我写个网页贪吃蛇）",
          prompt: "帮我写一个 HTML5 网页贪吃蛇小游戏，带排行榜和音效",
          attachments: [],
          isOutOfScopeTest: true
        }
      ]
    };
    wss.unshift(qaWs);
    return qaWs;
  }

  function getStudentFinalGradeForWorkspace(ws, linkedAssign, student) {
    var st = student || (state.dshData && state.dshData.student) || (state.platformMeta && state.platformMeta.currentStudent) || {};
    var sub = null;
    if (linkedAssign && Array.isArray(linkedAssign.submissions)) {
      sub = linkedAssign.submissions.find(function (s) {
        return (st.id && s.studentId === st.id) || (st.studentNo && s.studentNo === st.studentNo);
      }) || null;
    }
    if (sub && sub.gradedStatus === "graded" && sub.teacherGrade !== null && sub.teacherGrade !== undefined) {
      return {
        isGraded: true,
        isSubmitted: true,
        score: Number(sub.teacherGrade),
        comment: sub.teacherComment || "",
        submittedAt: sub.submittedAt || (ws && ws.submittedAt) || "刚刚"
      };
    }
    if (sub) {
      return {
        isGraded: false,
        isSubmitted: true,
        score: null,
        comment: "",
        submittedAt: sub.submittedAt || (ws && ws.submittedAt) || "刚刚"
      };
    }
    if (ws && ws.lifecycleStatus === "graded" && ws.teacherGrade !== null && ws.teacherGrade !== undefined) {
      return {
        isGraded: true,
        isSubmitted: true,
        score: Number(ws.teacherGrade),
        comment: ws.teacherComment || "",
        submittedAt: ws.submittedAt || "刚刚"
      };
    }
    return {
      isGraded: false,
      isSubmitted: !!(ws && ws.lifecycleStatus === "submitted"),
      score: null,
      comment: "",
      submittedAt: (ws && ws.submittedAt) || null
    };
  }

  function syncAssignmentGradeToDsh(assign) {
    if (!assign || !state.dshData || !Array.isArray(state.dshData.workspaces)) return;
    var st = state.dshData.student || (state.platformMeta && state.platformMeta.currentStudent);
    if (!st) return;
    var sub = (assign.submissions || []).find(function (s) {
      return (st.id && s.studentId === st.id) || (st.studentNo && s.studentNo === st.studentNo);
    });
    if (!sub) return;
    state.dshData.workspaces.forEach(function (w) {
      if (w.assignmentId === assign.id) {
        if (sub.gradedStatus === "graded" && sub.teacherGrade !== null && sub.teacherGrade !== undefined) {
          w.lifecycleStatus = "graded";
          w.teacherGrade = Number(sub.teacherGrade);
          w.teacherComment = sub.teacherComment || "";
          w.badge = "已出分 · " + w.teacherGrade + " 分";
          w.submittedAt = sub.submittedAt || w.submittedAt;
        } else {
          w.lifecycleStatus = "submitted";
          w.teacherGrade = null;
          w.teacherComment = "";
          w.badge = "已提交 · 待批改";
        }
      }
    });
  }

  function ensureQaWorkspaceQuickChips(ws, course) {
    if (!ws || ws.mode !== "qa") return;
    if (!ws.studentQaMode) ws.studentQaMode = "guided";
    if (!Array.isArray(ws.quickChips)) ws.quickChips = [];
    var cid = (course && course.id) || ws.courseId || "course";
    if (
      !ws.quickChips.some(function (c) {
        return c.isOutOfScopeTest || String(c.id || "").indexOf("qa_chip_oos") === 0;
      })
    ) {
      ws.quickChips.push({
        id: "qa_chip_oos_" + cid,
        label: "超纲提问测试（帮我写个网页贪吃蛇）",
        prompt: "帮我写一个 HTML5 网页贪吃蛇小游戏，带排行榜和音效",
        attachments: [],
        isOutOfScopeTest: true
      });
    }
  }

  function buildDshQaReply(course, ws, txt, preferredKp) {
    var ast = course ? getCourseAssistant(course) : null;
    var kps = course ? getCourseKnowledgePoints(course) : [];
    var mats = (ast && ast.materials) || [];
    var matchedWiki = preferredKp || matchCourseWikiForQuestion(course, txt);
    if (!matchedWiki) {
      var kpListMd = kps
        .slice(0, 4)
        .map(function (k) {
          return "- **" + (k.chapter || "课程章节") + "**：" + (k.title || "讲义要点") + "（来源《" + (k.sourceMaterial || "课程讲义") + "》）";
        })
        .join("\n");
      return {
        isOutOfScope: true,
        qaModeLabel: "范围边界提示",
        citedRefs: [],
        citedKpIds: [],
        reply:
          "这个问题超出了本课《" +
          (course ? cleanCourseTitle(course.name) : "当前课程") +
          "》已上传 **" +
          mats.length +
          " 份课程讲义**的覆盖范围。\n\n" +
          "为保证课程答疑准确性，我不会脱离本班讲义编造无关代码或答案。本课当前可解答的讲义章节如下：\n" +
          (kpListMd || "- 本课已上传课件与实验规范") +
          "\n\n请围绕上述课程知识点、代码边界或实验环境规范继续向我提问。"
      };
    }

    var st = (state.dshData && state.dshData.student) || (state.platformMeta && state.platformMeta.currentStudent);
    matchedWiki.agentAsks = (matchedWiki.agentAsks || 0) + 1;
    matchedWiki.viewCount = (matchedWiki.viewCount || 0) + 1;
    if (st && st.studentNo) {
      if (!matchedWiki.extraAsksByNo) matchedWiki.extraAsksByNo = {};
      matchedWiki.extraAsksByNo[st.studentNo] = (matchedWiki.extraAsksByNo[st.studentNo] || 0) + 1;
    }

    var qaMode = ws && ws.studentQaMode === "direct" ? "direct" : "guided";
    var srcMat = matchedWiki.sourceMaterial || "课程讲义";
    if (qaMode === "guided") {
      return {
        isOutOfScope: false,
        qaModeLabel: "启发引导",
        citedRefs: [srcMat, matchedWiki.title],
        citedKpIds: [matchedWiki.id],
        reply:
          "### 启发引导 · " +
          matchedWiki.title +
          "\n已为你翻出讲义《" +
          srcMat +
          "》，先沿着下面 3 个思路线索自己推演一遍：\n" +
          "1. **核心要点提示：** " +
          (matchedWiki.wikiSummary || "请优先核对边界输入与资源生命周期。") +
          "\n2. **思考自问：** 如果把输入换成空值、单元素或极端尾节点，你的判断顺序会不会先访问到无效状态？\n" +
          "3. **动手验证：** 建议先列出 2 组最小边界用例并观察运行输出，再对照修正。\n\n" +
          "> 当前为**启发引导**模式（先给线索不直接吐答案）；如需查看完整定义与标准代码示例，可切换底部**直接解答**后再问。"
      };
    }

    var isSeCourse = course && course.id === "c_se";
    var codeExample = isSeCourse
      ? "```python\ndef handle_with_idempotency(msg_id, store, handler):\n    if store.exists(msg_id):\n        return store.get_result(msg_id)\n    res = handler(msg_id)\n    store.save(msg_id, res)\n    return res\n```"
      : "```cpp\nvoid clearListSafe(Node*& head) {\n    Node* cur = head;\n    while (cur != nullptr) {\n        Node* nxt = cur->next; // 先暂存后继，避免释放后悬空读取\n        delete cur;\n        cur = nxt;\n    }\n    head = nullptr;\n}\n```";

    return {
      isOutOfScope: false,
      qaModeLabel: "直接解答",
      citedRefs: [srcMat, matchedWiki.title],
      citedKpIds: [matchedWiki.id],
      reply:
        "### 讲义精讲与解答 · " +
        matchedWiki.title +
        "\n**1. 核心定义与规范（出自《" +
        srcMat +
        "》）**\n" +
        (matchedWiki.wikiSummary || "严格校验边界条件并保证资源生命周期完整闭合。") +
        "\n\n**2. 标准处理步骤**\n" +
        "1. 入口处显式拦截空输入、单节点及边界索引，确保不触发越界或空指针解引用。\n" +
        "2. 资源释放或状态更新前先保留后继引用，形成清晰、可回滚的执行路径。\n" +
        "3. 编译与验证时开启警告检查与内存检测（如 `-Wall -fsanitize=address`），确认零报错通过。\n\n" +
        "**3. 标准参考示例**\n" +
        codeExample
    };
  }

  function countWorkspaceTurns(ws) {
    return (ws.sessions || []).reduce(function (acc, s) {
      return acc + (s.turns ? s.turns.length : 0);
    }, 0);
  }

  function syncWorkspaceToVersionObj(ws, ver) {
    if (!ws || !ver) return;
    ws.activeVersionId = ver.id;
    ws.codeFiles = deepClone(ver.codeFiles || []);
    var sessId = "sess-" + ws.key + "-" + ver.id;
    ws.sessions = [
      {
        sessionId: sessId,
        label: (ver.label || "版本 " + ver.id) + " 对话",
        turns: deepClone(ver.turns || [])
      }
    ];
    ws.activeSessionId = sessId;
    ws._syncedVerId = ver.id;
  }

  function ensureWorkspaceVersions(ws) {
    if (!ws || ws.mode === "qa") return null;
    if (!Array.isArray(ws.versions)) ws.versions = [];
    if (
      ws.versions.length === 0 &&
      (ws.lifecycleStatus !== "pending" || (ws.codeFiles && ws.codeFiles.length > 0) || countWorkspaceTurns(ws) > 0)
    ) {
      var initTurns = [];
      (ws.sessions || []).forEach(function (s) {
        (s.turns || []).forEach(function (t) {
          initTurns.push(deepClone(t));
        });
      });
      var isSubInit = !!(
        ws.submittedVersionId === "v1" ||
        ws.lifecycleStatus === "submitted" ||
        ws.lifecycleStatus === "graded"
      );
      ws.versions.push({
        id: "v1",
        label: "版本 v1",
        note: "初始版本",
        createdAt: "初始版本",
        turns: initTurns,
        codeFiles: deepClone(ws.codeFiles || []),
        codeSnippet: (ws.codeFiles && ws.codeFiles[0] && ws.codeFiles[0].content) || "",
        isSubmittedVersion: isSubInit
      });
      ws.activeVersionId = "v1";
      if (isSubInit && !ws.submittedVersionId) ws.submittedVersionId = "v1";
      ws._syncedVerId = "v1";
    }
    if (ws.versions.length === 0) return null;
    var activeVer =
      ws.versions.find(function (v) {
        return v.id === ws.activeVersionId;
      }) || ws.versions[ws.versions.length - 1];
    if (activeVer && ws._syncedVerId !== activeVer.id) {
      syncWorkspaceToVersionObj(ws, activeVer);
    }
    return activeVer;
  }

  function saveCurrentVersionSnapshot(ws) {
    if (!ws || ws.mode === "qa" || !Array.isArray(ws.versions) || ws.versions.length === 0) return;
    var curVer = ws.versions.find(function (v) {
      return v.id === ws.activeVersionId;
    });
    if (!curVer) return;
    var flatTurns = [];
    (ws.sessions || []).forEach(function (s) {
      (s.turns || []).forEach(function (t) {
        flatTurns.push(deepClone(t));
      });
    });
    curVer.turns = flatTurns;
    curVer.codeFiles = deepClone(ws.codeFiles || []);
    if (curVer.codeFiles[0] && curVer.codeFiles[0].content !== undefined) {
      curVer.codeSnippet = curVer.codeFiles[0].content;
    }
  }

  function getCourseQaLogs(course) {
    if (!course) return [];
    if (!state.qaLogsByCourse || typeof state.qaLogsByCourse !== "object") {
      state.qaLogsByCourse = {};
    }
    var code = getCourseClassCode(course) || course.courseCode || course.id;
    if (!Array.isArray(state.qaLogsByCourse[code])) {
      state.qaLogsByCourse[code] = Array.isArray(state.qaLogsByCourse[course.id])
        ? state.qaLogsByCourse[course.id]
        : [];
    }
    return state.qaLogsByCourse[code];
  }

  function recordStudentQaLog(course, ws, promptText, qaRes) {
    if (!course || !promptText) return;
    var logs = getCourseQaLogs(course);
    var st = (state.dshData && state.dshData.student) || (state.platformMeta && state.platformMeta.currentStudent) || {};
    var isOos = !!(qaRes && qaRes.isOutOfScope);
    var kpTitle =
      (qaRes && qaRes.citedRefs && (qaRes.citedRefs[1] || qaRes.citedRefs[0])) ||
      (isOos ? "讲义边界外提问" : "课程讲义要点");
    var docTitle = (qaRes && qaRes.citedRefs && qaRes.citedRefs[0]) || "当前讲义库待补充";
    var cleanSummary = String((qaRes && qaRes.reply) || "")
      .replace(/```[\s\S]*?```/g, " [参考代码示例] ")
      .replace(/[#*`>\n]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 150);
    logs.unshift({
      id: "qalog_" + Date.now() + "_" + Math.random().toString(36).slice(2, 5),
      studentName: st.name || "林知夏",
      studentNo: st.studentNo || "2025001018",
      askedAt: "刚刚",
      mode: ws && ws.studentQaMode === "direct" ? "direct" : "guided",
      knowledgePoint: kpTitle,
      sourceDocTitle: docTitle,
      status: isOos ? "kb_gap" : "answered",
      question: promptText,
      answerSummary: cleanSummary || "已依据本班讲义给予答复。",
      teacherHint: isOos
        ? "该提问触及当前讲义覆盖边界，建议补充相关课件说明或规范条文。"
        : "来自学生答疑室的实时提问，已同步累计对应知识点热度。"
    });
  }

  function getCourseTokenPoolSummary(course) {
    var pool = (course && course.classTokenPool) || {
      totalQuota: 300000000,
      perStudentStandard: 10000000,
      perLabRef: 500000,
      sourceLabel: "平台核定配额"
    };
    var totalQuota = Number(pool.totalQuota) || 300000000;
    var perStandard = Number(pool.perStudentStandard) || 10000000;
    var perLabRef = Number(pool.perLabRef) || 500000;
    var roster = getCourseRosterRecords(course);
    var allocatedTotal = roster.reduce(function (acc, stu) {
      return acc + (Number(stu.allocatedTokens) || 0);
    }, 0);
    var usedTotal = roster.reduce(function (acc, stu) {
      return acc + (Number(stu.usedTokens) || 0);
    }, 0);
    return {
      totalQuota: totalQuota,
      perStudentStandard: perStandard,
      perLabRef: perLabRef,
      sourceLabel: pool.sourceLabel || "平台核定配额",
      allocatedTotal: allocatedTotal,
      remainingPool: Math.max(0, totalQuota - allocatedTotal),
      usedTotal: usedTotal,
      rosterCount: roster.length
    };
  }

  function writeStudentTokenAllocation(course, studentNo, nextAllocated, claimStatusOverride) {
    if (!course || !studentNo) return;
    var val = Math.max(0, Math.round(Number(nextAllocated) || 0));
    (course.joinedStudentsSample || []).forEach(function (stu) {
      if (stu.studentNo === studentNo) {
        stu.allocatedTokens = val;
        if (claimStatusOverride) stu.claimStatus = claimStatusOverride;
      }
    });
    (course.rosterWhitelist || []).forEach(function (wl) {
      if (wl.studentNo === studentNo) {
        wl.allocatedTokens = val;
        if (claimStatusOverride) wl.claimStatus = claimStatusOverride;
      }
    });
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

  function createDefaultAssistant(courseName, opts) {
    var cleanName = String(courseName || "本课程").replace(/[《》]/g, "");
    var isEmpty = !!(opts && opts.emptyMaterials);
    return {
      name: cleanName + " · 本课助教",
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
          "## 实验目标\n结合课堂讲义完成核心功能实现，并补充空输入、越界及资源清理边界用例。\n\n## 提交要求\n- 在实验工作区完成实现与本地测试后打包提交\n- 简要说明关键边界的防护思路",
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
          prompt: "汇总最近学生在实验工作台做题时问得最多、错得最多的卡点，生成一份下节课前 10 分钟的讲评提纲。",
          effectType: "lecture_outline",
          reply: "## 下节课 10 分钟讲评提纲\n1. **3 分钟梳理高频卡点**：拆解边界条件与异常分支常见误区。\n2. **4 分钟现场演示排错**：示范如何用单元测试和报错信息定位问题。\n3. **3 分钟随机抽查**：请同学口头讲解核心函数执行路径。"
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
          label: "汇总班级薄弱知识点",
          prompt: "汇总本周学生在课程知识 Wiki 与实验中卡壳最多的知识点。",
          effectType: "qa_summary"
        },
        {
          id: "qp_wiki",
          label: "梳理知识文件要点",
          prompt: "请基于已上传的课程知识文件梳理本周重点规范。",
          effectType: "wiki_summary"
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
    if (!course) return createDefaultAssistant("默认课程");
    if (!course.assistant) {
      course.assistant = createDefaultAssistant(course.name);
    }
    if (!course.assistant.qaPrompts) {
      course.assistant.qaPrompts = createDefaultAssistant(course.name).qaPrompts;
    }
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
          "全程 0 轮实验过程提问或调试记录，建议先抽查确认本人理解后再最终定分"
        ],
        summary:
          studentName +
          " 本次以 0 轮对话记录直接提交代码产物，缺少过程思考拆解与排错收敛轨迹，建议结合源码进行现场口头核验。",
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
            evidence: "未在实验工作区留下任何设计拆解、报错排查或测试验证对话，直接提交代码",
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
        " 在实验工作区完成 " +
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
        detail: "实验对话验证路径与提交文件 " + targetFile + " 的实现逻辑高度一致"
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
          " 自主规划思路清晰，仅用助教做关键核验与测试补充，提交代码与思考过程高度一致。",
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
        scoreReason = "纯看代码质量给 " + score + " 分（按标准不参考过程对话）";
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
    if (mType === "assignSpecModal") {
      var specAssign = findAssignmentById(state.modal.assignmentId) || getSelectedAssignment();
      if (!specAssign) return "";
      var specCourse = getCourse(specAssign.courseId);
      var specAtts = specAssign.attachments || [];
      return (
        '<div class="modal" data-action="backdrop-close">' +
        '  <div class="modal-box modal-wide" role="dialog" aria-modal="true" aria-labelledby="assignSpecModalTitle">' +
        '    <button type="button" class="close" data-action="close-modal" aria-label="关闭">×</button>' +
        '    <h3 id="assignSpecModalTitle">' +
        escapeHtml(specAssign.title) +
        "</h3>" +
        '    <p class="muted modal-desc">' +
        escapeHtml(specCourse ? getCourseClassName(specCourse) + " · " + getCourseSubject(specCourse) : "本课作业") +
        " · 截止 " +
        escapeHtml(specAssign.deadline || "未设") +
        "</p>" +
        (specAtts.length > 0
          ? '<div class="notice" style="margin-top:10px;margin-bottom:12px">' +
            "  <strong>作业附件（" +
            specAtts.length +
            " 个）：</strong>" +
            '  <div class="flex-gap" style="margin-top:6px">' +
            specAtts
              .map(function (att) {
                return '<span class="doc-chip mono">' + escapeHtml(att) + "</span>";
              })
              .join(" ") +
            "  </div>" +
            "</div>"
          : "") +
        '    <div style="max-height:420px;overflow-y:auto;padding-right:4px">' +
        renderRichMarkdown(specAssign.descriptionMd || specAssign.description || "暂无正文要求。") +
        "    </div>" +
        '    <div class="modal-actions">' +
        '      <button type="button" class="outline" data-action="close-modal">关闭</button>' +
        "    </div>" +
        "  </div>" +
        "</div>"
      );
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

  function resetInlineReviewState() {
    state.reviewingStudentId = null;
    state.reviewRawTab = "code";
    state.reviewFileIdx = 0;
    state.reviewHighlightLines = null;
    state.reviewHighlightTurnId = null;
    state.reviewOnlyNeedsReview = false;
    state.manualGradeExpanded = false;
  }

  function openInlineStudentReview(studentId, opts) {
    if (!studentId) return;
    state.modal = null;
    state.teacherView = "assignment";
    state.assignmentDetailTab = "grading";
    state.reviewingStudentId = studentId;
    state.reviewRawTab = (opts && opts.rawTab === "turns") ? "turns" : "code";
    state.reviewFileIdx = (opts && typeof opts.fileIdx === "number") ? opts.fileIdx : 0;
    state.reviewHighlightLines = (opts && opts.highlightLines) || null;
    state.reviewHighlightTurnId = (opts && opts.highlightTurnId !== undefined) ? opts.highlightTurnId : null;
    if (!(opts && opts.preserveScope)) {
      state.reviewOnlyNeedsReview = false;
    }
    state.manualGradeExpanded = false;
  }

  function getStudentEvidenceAnchors(sub, assignment, course) {
    if (!sub) return [];
    if (Array.isArray(sub.evidenceAnchors) && sub.evidenceAnchors.length > 0) {
      return sub.evidenceAnchors;
    }
    var anchors = [];
    var files = (sub.artifacts && sub.artifacts.files) || [];
    if (files.length > 0) {
      var f0 = files[0];
      var lines0 = String(f0.content || "").replace(/\r\n/g, "\n").split("\n");
      var endL = Math.min(lines0.length, 12) || 1;
      anchors.push({
        type: "code",
        label: f0.path + ":1-" + endL,
        filePath: f0.path,
        startLine: 1,
        endLine: endL,
        note: "提交主文件核心片段"
      });
    }
    var sessions = sub.sessions || [];
    var allTurns = [];
    sessions.forEach(function (sess) {
      (sess.turns || []).forEach(function (t) {
        allTurns.push(t);
      });
    });
    if (allTurns.length > 0) {
      var keyTurn =
        allTurns.find(function (t) {
          return Array.isArray(t.filesChanged) && t.filesChanged.length > 0;
        }) || allTurns[allTurns.length - 1];
      anchors.push({
        type: "turn",
        label: "#Turn-" + keyTurn.turnId,
        turnId: keyTurn.turnId,
        note: keyTurn.topicTag || "关键过程对话"
      });
    }
    return anchors;
  }

  function getInlineReviewNavContext(assignment, course, currentStudentId) {
    var grouped = buildUnifiedStudentRows(assignment);
    var submittedRows = grouped.subs || [];
    var needsReviewRows = submittedRows.filter(function (r) {
      var a = getOrDeriveAssessment(r.sub, assignment, course);
      return !!(a && a.needsTeacherReview);
    });
    var ungradedNeedsReviewCnt = needsReviewRows.filter(function (r) {
      return !r.sub || r.sub.gradedStatus !== "graded";
    }).length;
    var activeRow = grouped.all.find(function (r) {
      return r.studentId === currentStudentId;
    }) || null;

    var useScope = !!(assignment && assignment.taGraded && state.reviewOnlyNeedsReview && needsReviewRows.length > 0);
    if (assignment && assignment.taGraded && state.reviewOnlyNeedsReview && needsReviewRows.length === 0) {
      state.reviewOnlyNeedsReview = false;
    }
    var navList = useScope
      ? needsReviewRows
      : activeRow && !activeRow.sub
      ? grouped.all
      : submittedRows;
    var curIdx = navList.findIndex(function (r) {
      return r.studentId === currentStudentId;
    });
    var prevRow = curIdx > 0 ? navList[curIdx - 1] : null;
    var nextRow = curIdx >= 0 && curIdx < navList.length - 1 ? navList[curIdx + 1] : null;
    return {
      grouped: grouped,
      submittedRows: submittedRows,
      needsReviewRows: needsReviewRows,
      ungradedNeedsReviewCnt: ungradedNeedsReviewCnt,
      navList: navList,
      curIdx: curIdx,
      prevRow: prevRow,
      nextRow: nextRow
    };
  }

  function scrollInlineEvidenceIntoView(evType, startLine, turnId) {
    setTimeout(function () {
      var targetEl =
        evType === "turn"
          ? document.getElementById("raw-turn-" + turnId)
          : document.getElementById("code-line-" + startLine);
      if (targetEl && typeof targetEl.scrollIntoView === "function") {
        targetEl.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    }, 30);
  }

  function extractCodeLinesSnippet(sub, filePath, startLine, endLine) {
    if (!sub || !sub.artifacts || !Array.isArray(sub.artifacts.files)) return "";
    var fileObj = sub.artifacts.files.find(function (f) {
      return f.path === filePath;
    }) || sub.artifacts.files[0];
    if (!fileObj || !fileObj.content) return "";
    var lines = String(fileObj.content).replace(/\r\n/g, "\n").split("\n");
    var sIdx = Math.max(0, (Number(startLine) || 1) - 1);
    var eIdx = Math.min(lines.length, Number(endLine) || sIdx + 6);
    if (eIdx - sIdx > 8) eIdx = sIdx + 8;
    return lines
      .slice(sIdx, eIdx)
      .map(function (ln, idx) {
        return (sIdx + idx + 1) + ": " + ln;
      })
      .join("\n");
  }

  function buildAssistantStudentReviewReply(sub, assignment, course, promptText, isCurrentlyReviewing) {
    var assess = getOrDeriveAssessment(sub, assignment, course) || {};
    var st = sub.objectiveStats || {};
    var files = (sub.artifacts && sub.artifacts.files) || [];
    var turnsCount = (sub.sessions || []).reduce(function (acc, sess) {
      return acc + ((sess.turns && sess.turns.length) || 0);
    }, 0) || st.turnsCount || 0;
    var anchors = getStudentEvidenceAnchors(sub, assignment, course);
    var codeAnchor = anchors.find(function (a) {
      return a.type === "code";
    });
    var turnAnchor = anchors.find(function (a) {
      return a.type === "turn";
    });
    var vqs = assess.verificationQuestions || [];
    var q1 =
      (vqs[0] && vqs[0].question) ||
      "请结合提交的 " + (codeAnchor ? codeAnchor.filePath : "核心源码") + " 说明关键实现与边界判断逻辑。";
    var q2 =
      (vqs[1] && vqs[1].question) ||
      "如果输入为空或规模扩大 100 倍，当前实现哪一行会最先触发异常或内存隐患？";

    var isAskingQuestionsOnly =
      /追问|口头|抽查|面试|出.*题/.test(promptText) &&
      !/哪一行|几行|核心问题|主要问题|为什么.*复核|剖析/.test(promptText);

    var lines = [];
    if (isAskingQuestionsOnly) {
      lines.push("### " + sub.name + "（" + sub.studentNo + "）当面抽查追问题");
      lines.push(
        "- **定位依据：** 提交 **" +
          files.length +
          " 个文件** · 过程对话 **" +
          turnsCount +
          " 轮**" +
          (codeAnchor ? " · 源码锚点 `" + codeAnchor.filePath + ":" + codeAnchor.startLine + "-" + codeAnchor.endLine + "`" : "") +
          (turnAnchor ? " · 对话锚点 `#Turn-" + turnAnchor.turnId + "`" : "")
      );
      lines.push("1. **" + q1 + "**" + (vqs[0] && vqs[0].expectedPoint ? "（核验要点：" + vqs[0].expectedPoint + "）" : ""));
      lines.push("2. **" + q2 + "**" + (vqs[1] && vqs[1].expectedPoint ? "（核验要点：" + vqs[1].expectedPoint + "）" : ""));
    } else {
      lines.push(
        "### " +
          sub.name +
          "（" +
          sub.studentNo +
          "）源码与过程精准剖析"
      );
      lines.push(
        "- **材料与轨迹：** " +
          (files.map(function (f) { return "`" + f.path + "`"; }).join("、") || "主源码") +
          "（共 " +
          files.length +
          " 个文件）· 过程对话 **" +
          turnsCount +
          " 轮**"
      );
      lines.push(
        "- **初评与复核判定：** **" +
          (assess.suggestedScore !== undefined ? assess.suggestedScore : "--") +
          " 分**" +
          (assess.needsTeacherReview
            ? " · **需老师复核**" + (assess.reviewReason ? "（" + assess.reviewReason + "）" : "")
            : "")
      );
      lines.push(
        "- **核心问题 / 依据：** " +
          (assess.scoreReason || assess.summary || "已完成源码与对话交叉核验。")
      );
      if (codeAnchor) {
        lines.push(
          "- **源码关键行定位：** `" +
            codeAnchor.filePath +
            ":" +
            codeAnchor.startLine +
            "-" +
            codeAnchor.endLine +
            "`" +
            (codeAnchor.note ? " — " + codeAnchor.note : "")
        );
        var snippet = extractCodeLinesSnippet(sub, codeAnchor.filePath, codeAnchor.startLine, codeAnchor.endLine);
        if (snippet) {
          lines.push("```cpp\n" + snippet + "\n```");
        }
      }
      if (turnAnchor) {
        var turnQuote = findTurnQuoteById(sub, turnAnchor.turnId);
        lines.push(
          "- **关键对话轮次：** `#Turn-" +
            turnAnchor.turnId +
            "`" +
            (turnAnchor.note ? "（" + turnAnchor.note + "）" : "") +
            (turnQuote ? " — 学生原话：“" + turnQuote.slice(0, 72) + (turnQuote.length > 72 ? "..." : "") + "”" : "")
        );
      }
      lines.push("- **建议当面追问 1：** " + q1);
      lines.push("- **建议当面追问 2：** " + q2);
    }

    var actions = [];
    if (isCurrentlyReviewing) {
      if (codeAnchor) {
        actions.push({
          label: "定位代码 " + codeAnchor.filePath.split("/").pop() + ":" + codeAnchor.startLine + "-" + codeAnchor.endLine,
          action: "jump-review-evidence",
          attrs: {
            "data-ev-type": "code",
            "data-file-path": codeAnchor.filePath,
            "data-start-line": String(codeAnchor.startLine),
            "data-end-line": String(codeAnchor.endLine)
          }
        });
      }
      if (turnAnchor) {
        actions.push({
          label: "定位对话 #Turn-" + turnAnchor.turnId,
          action: "jump-review-evidence",
          secondary: true,
          attrs: {
            "data-ev-type": "turn",
            "data-turn-id": String(turnAnchor.turnId)
          }
        });
      }
    } else {
      actions.push({
        label: "打开该生审阅",
        action: "open-detail-modal",
        attrs: { "data-student-id": sub.studentId }
      });
    }

    return {
      replyText: lines.join("\n"),
      actions: actions
    };
  }

  function renderInlineStudentReview(assignment, course, row) {
    var navCtx = getInlineReviewNavContext(assignment, course, row.studentId);
    var sub = row.sub;
    var unsub = row.unsub;
    var isTaGraded = !!(assignment && assignment.taGraded);
    var isStudentEvaluated = isTaGraded || !!(sub && sub.taEvaluated);
    var assess = sub ? getOrDeriveAssessment(sub, assignment, course) : null;
    var st = (sub && sub.objectiveStats) || {};
    var files = (sub && sub.artifacts && sub.artifacts.files) || [];
    var sessions = (sub && sub.sessions) || [];
    var totalTurns = sub
      ? sessions.reduce(function (acc, sess) {
          return acc + ((sess.turns && sess.turns.length) || 0);
        }, 0) || st.turnsCount || 0
      : 0;
    var isNeedsReview = isStudentEvaluated && !!(assess && assess.needsTeacherReview);
    var isLocked = !!(sub && sub.gradedStatus === "graded" && sub.teacherGrade !== null && sub.teacherGrade !== undefined);

    var statusDotHtml = "";
    if (!sub) {
      statusDotHtml =
        '<span class="status-dot-label"><i class="dot-gray"></i>' +
        escapeHtml(row.statusLabel) +
        "</span>";
    } else if (isLocked) {
      statusDotHtml =
        '<span class="status-dot-label"><i class="dot-green"></i>已锁定 ' +
        sub.teacherGrade +
        " 分 · " +
        files.length +
        " 个文件 · " +
        totalTurns +
        " 轮对话</span>";
    } else if (isNeedsReview) {
      statusDotHtml =
        '<span class="status-dot-label"><i class="dot-amber"></i>需复核 · ' +
        files.length +
        " 个文件 · " +
        totalTurns +
        " 轮对话</span>";
    } else {
      statusDotHtml =
        '<span class="status-dot-label"><i class="dot-blue"></i>已交 · ' +
        files.length +
        " 个文件 · " +
        totalTurns +
        " 轮对话</span>";
    }

    var scopeSwitchHtml = "";
    if (isTaGraded && navCtx.needsReviewRows.length > 0) {
      scopeSwitchHtml =
        '<div class="review-scope-switch" role="group" aria-label="切换审阅范围">' +
        '  <button type="button" class="review-scope-pill' +
        (!state.reviewOnlyNeedsReview ? " active" : "") +
        '" data-action="toggle-review-scope" data-scope="all">全部已交 (' +
        navCtx.submittedRows.length +
        ")</button>" +
        '  <button type="button" class="review-scope-pill' +
        (state.reviewOnlyNeedsReview ? " active" : "") +
        '" data-action="toggle-review-scope" data-scope="needs_review">仅待复核 (' +
        navCtx.needsReviewRows.length +
        ")</button>" +
        "</div>";
    }

    var singleGradeBtnHtml =
      !isStudentEvaluated && sub
        ? '<button type="button" class="ta-row-grade-btn" data-action="ta-grade-single-student" data-student-id="' +
          escapeHtml(row.studentId) +
          '">助教批改该生</button>'
        : "";

    var manualToggleBtnHtml =
      !isStudentEvaluated && assignment.status === "closed" && sub
        ? '<button type="button" class="outline compact-btn" data-action="toggle-manual-grade">' +
          (state.manualGradeExpanded ? "收起人工给分" : "人工直接给分") +
          "</button>"
        : "";

    var assignShortTitle =
      (assignment && assignment.title ? assignment.title.split("：")[0] : "") || "作业";
    var navBarHtml =
      '<div class="review-nav-bar">' +
      '  <div class="review-nav-left">' +
      '    <button type="button" class="review-back-btn" data-action="exit-student-review">← 返回《' +
      escapeHtml(assignShortTitle) +
      "》列表</button>" +
      '    <div class="review-student-ident">' +
      '      <span class="review-student-name">' +
      escapeHtml(row.name) +
      "</span>" +
      '      <span class="review-student-no mono">' +
      escapeHtml(row.studentNo) +
      "</span>" +
      statusDotHtml +
      "    </div>" +
      "  </div>" +
      '  <div class="review-nav-right">' +
      scopeSwitchHtml +
      singleGradeBtnHtml +
      manualToggleBtnHtml +
      '    <div class="review-pager-group">' +
      '      <button type="button" class="review-pager-btn" data-action="review-prev-student"' +
      (!navCtx.prevRow ? " disabled" : "") +
      ">← 上一位</button>" +
      '      <button type="button" class="review-pager-btn" data-action="review-next-student"' +
      (!navCtx.nextRow ? " disabled" : "") +
      ">下一位 →</button>" +
      "    </div>" +
      "  </div>" +
      "</div>";

    var gradingBarHtml = "";
    if (sub && isStudentEvaluated) {
      var anchors = getStudentEvidenceAnchors(sub, assignment, course);
      var anchorsHtml = anchors
        .map(function (anc) {
          if (anc.type === "code") {
            var isCodeActive =
              state.reviewRawTab === "code" &&
              state.reviewHighlightLines &&
              state.reviewHighlightLines.filePath === anc.filePath &&
              Number(state.reviewHighlightLines.start) === Number(anc.startLine);
            return (
              '<button type="button" class="evidence-jump-pill' +
              (isCodeActive ? " active" : "") +
              '" data-action="jump-review-evidence" data-ev-type="code" data-file-path="' +
              escapeHtml(anc.filePath) +
              '" data-start-line="' +
              Number(anc.startLine || 1) +
              '" data-end-line="' +
              Number(anc.endLine || anc.startLine || 1) +
              '" title="' +
              escapeHtml(anc.note || "点击跳转定位代码行") +
              '">' +
              escapeHtml(anc.label || (anc.filePath + ":" + anc.startLine + "-" + anc.endLine)) +
              "</button>"
            );
          }
          var isTurnActive =
            state.reviewRawTab === "turns" &&
            state.reviewHighlightTurnId !== null &&
            Number(state.reviewHighlightTurnId) === Number(anc.turnId);
          return (
            '<button type="button" class="evidence-jump-pill' +
            (isTurnActive ? " active" : "") +
            '" data-action="jump-review-evidence" data-ev-type="turn" data-turn-id="' +
            Number(anc.turnId) +
            '" title="' +
            escapeHtml(anc.note || "点击跳转定位对话轮次") +
            '">' +
            escapeHtml(anc.label || ("#Turn-" + anc.turnId)) +
            "</button>"
          );
        })
        .join("");

      var suggScore =
        assess && assess.suggestedScore !== undefined && assess.suggestedScore !== null
          ? assess.suggestedScore
          : "--";
      var prefillScore = isLocked ? sub.teacherGrade : suggScore !== "--" ? suggScore : "";
      var reasonLine =
        (assess && (assess.scoreReason || assess.summary)) || "已对照评分尺度完成初评";
      if (isNeedsReview && assess && assess.reviewReason && reasonLine.indexOf(assess.reviewReason) === -1) {
        reasonLine += " · " + assess.reviewReason;
      }

      gradingBarHtml =
        '<div class="review-grading-bar' +
        (isNeedsReview ? " needs-review" : "") +
        '">' +
        '  <div class="review-grading-top">' +
        '    <div class="review-grading-summary">' +
        '      <span class="review-ai-verdict">AI 建议 ' +
        escapeHtml(String(suggScore)) +
        " 分</span>" +
        (isNeedsReview ? '<span class="badge warn">需老师复核</span>' : "") +
        (isLocked ? '<span class="badge active">已锁定 ' + sub.teacherGrade + " 分</span>" : "") +
        '      <span class="review-reason-text">' +
        escapeHtml(reasonLine) +
        "</span>" +
        "    </div>" +
        (anchorsHtml ? '<div class="review-evidence-list">' + anchorsHtml + "</div>" : "") +
        "  </div>" +
        '  <div class="review-grading-inputs">' +
        '    <label class="review-score-label" for="inline-grade-score">最终分</label>' +
        '    <input id="inline-grade-score" type="number" min="0" max="100" placeholder="0~100" value="' +
        escapeHtml(String(prefillScore)) +
        '">' +
        '    <input id="inline-grade-note" type="text" placeholder="选填：教师评语与反馈（确认定分后，最终分数将同步告知学生端）" value="' +
        escapeHtml(sub.teacherComment || "") +
        '">' +
        '    <div class="review-grading-actions">' +
        '      <button type="button" class="outline compact-btn" data-action="inline-save-grade">保存锁定</button>' +
        '      <button type="button" class="primary compact-primary" data-action="inline-save-grade-next">确认定分并下一位 →</button>' +
        "    </div>" +
        "  </div>" +
        "</div>";
    } else if (sub && !isStudentEvaluated && assignment.status === "closed" && state.manualGradeExpanded) {
      var manualScoreVal = isLocked ? sub.teacherGrade : "";
      gradingBarHtml =
        '<div class="review-grading-bar is-manual">' +
        '  <div class="review-grading-top">' +
        '    <div class="review-grading-summary">' +
        '      <span class="review-ai-verdict">人工直接给分</span>' +
        '      <span class="review-reason-text">作业已截止，可直接录入最终分数并锁定成绩；若需全班智能初评可返回列表点击「去和助教沟通批改」。</span>' +
        "    </div>" +
        "  </div>" +
        '  <div class="review-grading-inputs">' +
        '    <label class="review-score-label" for="inline-grade-score">最终分</label>' +
        '    <input id="inline-grade-score" type="number" min="0" max="100" placeholder="0~100" value="' +
        escapeHtml(String(manualScoreVal)) +
        '">' +
        '    <input id="inline-grade-note" type="text" placeholder="选填：教师评语与反馈（确认定分后，最终分数将同步告知学生端）" value="' +
        escapeHtml(sub.teacherComment || "") +
        '">' +
        '    <div class="review-grading-actions">' +
        '      <button type="button" class="outline compact-btn" data-action="inline-save-grade">保存锁定</button>' +
        '      <button type="button" class="primary compact-primary" data-action="inline-save-grade-next">确认定分并下一位 →</button>' +
        "    </div>" +
        "  </div>" +
        "</div>";
    }

    var rawCardHtml = "";
    if (!sub) {
      rawCardHtml =
        '<div class="raw-material-card">' +
        '  <div class="raw-material-head">' +
        '    <strong>学生原始材料状态</strong>' +
        '    <span class="badge ' +
        escapeHtml(row.badgeCls || "skipped") +
        '">' +
        escapeHtml(row.statusLabel) +
        "</span>" +
        "  </div>" +
        '  <div class="raw-student-summary">' +
        escapeHtml((unsub && unsub.lastActiveNote) || "该生尚未在学生端提交本次作业。") +
        "  </div>" +
        "</div>";
    } else {
      var rawTab = state.reviewRawTab === "turns" ? "turns" : "code";
      var rawHeadHtml =
        '<div class="raw-material-head">' +
        '  <div class="raw-material-tabs" role="tablist" aria-label="原始材料切换">' +
        '    <button type="button" class="raw-tab-btn' +
        (rawTab === "code" ? " active" : "") +
        '" data-action="review-switch-raw-tab" data-raw-tab="code">提交源码与文件 (' +
        files.length +
        ")</button>" +
        '    <button type="button" class="raw-tab-btn' +
        (rawTab === "turns" ? " active" : "") +
        '" data-action="review-switch-raw-tab" data-raw-tab="turns">原始对话回放 (' +
        totalTurns +
        " 轮)</button>" +
        "  </div>" +
        '  <div class="raw-material-meta">' +
        "    <span>提交于 " +
        escapeHtml(sub.submittedAt || "—") +
        "</span>" +
        "    <span>· 活跃 " +
        (st.activeDurationMinutes || 0) +
        " 分钟</span>" +
        '    <span class="mono">· ' +
        formatNumber(st.totalTokens || 0) +
        " Token</span>" +
        "  </div>" +
        "</div>";

      var summaryNoteHtml =
        '<div class="raw-student-summary"><strong>学生实验小结：</strong>' +
        escapeHtml((sub.artifacts && sub.artifacts.summaryNote) || "未填写实验小结") +
        "</div>";

      var rawBodyHtml = "";
      if (rawTab === "code") {
        var safeFileIdx = Math.min(Math.max(0, state.reviewFileIdx || 0), Math.max(files.length - 1, 0));
        var activeFile = files[safeFileIdx] || null;
        var reportDoc = sub.artifacts && sub.artifacts.reportDoc;
        var reportBoxHtml = reportDoc
          ? '<div class="code-report-box">' +
            '  <div class="flex-between"><strong>附带提交文档：' +
            escapeHtml(reportDoc.fileName) +
            '</strong><span class="badge active">已附带</span></div>' +
            (reportDoc.outlineSummary
              ? '<div class="muted" style="font-size:12px;margin-top:4px;line-height:1.5">' +
                escapeHtml(reportDoc.outlineSummary) +
                "</div>"
              : "") +
            "</div>"
          : "";

        if (files.length === 0) {
          rawBodyHtml =
            reportBoxHtml +
            '<div style="padding:20px" class="muted">该生本次未包含可预览的源码文件。</div>';
        } else {
          var sidebarHtml = files
            .map(function (f, idx) {
              var lineCnt =
                f.lines ||
                String(f.content || "").replace(/\r\n/g, "\n").split("\n").length;
              return (
                '<button type="button" class="code-file-btn' +
                (idx === safeFileIdx ? " active" : "") +
                '" data-action="review-select-file" data-file-idx="' +
                idx +
                '">' +
                '  <span class="code-file-path">' +
                escapeHtml(f.path) +
                "</span>" +
                '  <span class="code-file-meta">' +
                "    <span>" +
                lineCnt +
                " 行</span>" +
                '    <span class="code-file-stat-add">' +
                escapeHtml(f.changeStat || "") +
                "</span>" +
                "  </span>" +
                "</button>"
              );
            })
            .join("");

          var codeLines = String((activeFile && activeFile.content) || "")
            .replace(/\r\n/g, "\n")
            .split("\n");
          var hl = state.reviewHighlightLines;
          var hasHlHere = !!(hl && activeFile && hl.filePath === activeFile.path);
          var codeRowsHtml = codeLines
            .map(function (lineText, idx) {
              var ln = idx + 1;
              var isEvLine = hasHlHere && ln >= Number(hl.start) && ln <= Number(hl.end);
              return (
                '<div id="code-line-' +
                ln +
                '" class="code-line-row' +
                (isEvLine ? " is-evidence-line" : "") +
                '">' +
                '  <span class="code-line-num">' +
                ln +
                "</span>" +
                '  <span class="code-line-text">' +
                (escapeHtml(lineText) || " ") +
                "</span>" +
                "</div>"
              );
            })
            .join("");

          rawBodyHtml =
            reportBoxHtml +
            '<div class="code-explorer-grid">' +
            '  <div class="code-file-sidebar">' +
            sidebarHtml +
            "  </div>" +
            '  <div class="code-viewer-pane">' +
            '    <div class="code-viewer-header">' +
            '      <span class="mono" style="font-weight:700">' +
            escapeHtml(activeFile.path) +
            "</span>" +
            '      <div class="flex-gap">' +
            (hasHlHere
              ? '<span class="badge warn">证据高亮 L' +
                Number(hl.start) +
                "–L" +
                Number(hl.end) +
                "</span>"
              : "") +
            '        <span class="mono muted">' +
            codeLines.length +
            " 行" +
            (activeFile.changeStat ? " · " + escapeHtml(activeFile.changeStat) : "") +
            "</span>" +
            "      </div>" +
            "    </div>" +
            '    <div class="code-viewer-scroll">' +
            '      <div class="code-numbered-table">' +
            codeRowsHtml +
            "      </div>" +
            "    </div>" +
            "  </div>" +
            "</div>";
        }
      } else {
        if (sessions.length === 0 || totalTurns === 0) {
          var vqsZero = (assess && assess.verificationQuestions) || [];
          var fallbackFile = (files[0] && files[0].path) || "主工程源码";
          var zeroQuestionsHtml = (
            vqsZero.length > 0
              ? vqsZero.map(function (q) {
                  return q.question;
                })
              : [
                  "请现场打开 " + fallbackFile + "，逐行解释核心数据结构设计及内存/资源生命周期管理。",
                  "若输入边界为空或规模扩大 100 倍，当前实现哪一处最可能发生异常或越界？"
                ]
          )
            .map(function (qStr, qIdx) {
              return "<li>" + (qIdx + 1) + ". " + escapeHtml(qStr) + "</li>";
            })
            .join("");

          rawBodyHtml =
            '<div class="dsh-raw-transcript">' +
            '  <div class="dsh-zero-turn-card">' +
            '    <div class="flex-between">' +
            '      <strong style="font-size:14px">客观过程记录：0 轮课程协作会话</strong>' +
            '      <span class="badge warn">无对话直交样本</span>' +
            "    </div>" +
            '    <div style="font-size:13px;line-height:1.6;color:#334155">' +
            '      该生提交记录显示：活跃耗时 <strong class="mono">' +
            (st.activeDurationMinutes || 1) +
            ' 分钟</strong>、提交 <strong class="mono">' +
            files.length +
            ' 个工程文件</strong>、在实验工作区共有 <strong class="mono">0 轮对话会话（0 Token）</strong>。' +
            "    </div>" +
            '    <div style="font-size:12.5px;color:#475569;border-top:1px dashed #fcd34d;padding-top:10px">' +
            '      <strong style="display:block;margin-bottom:6px;color:#92400e">助教建议当面源码抽查追问题：</strong>' +
            '      <ul style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px">' +
            zeroQuestionsHtml +
            "      </ul>" +
            "    </div>" +
            "  </div>" +
            "</div>";
        } else {
          var sessionsHtml = sessions
            .map(function (sess, sIdx) {
              var turnsHtml = (sess.turns || [])
                .map(function (t) {
                  var isEvTurn =
                    state.reviewHighlightTurnId !== null &&
                    Number(state.reviewHighlightTurnId) === Number(t.turnId);
                  var attChips = (t.attachments || [])
                    .map(function (att) {
                      return '<span class="replay-attach-chip">附件：' + escapeHtml(att) + "</span>";
                    })
                    .join("");
                  var aiText = t.assistantReply || t.aiActionSummary || "（无回复记录）";
                  var filesChangedList = Array.isArray(t.filesChanged) ? t.filesChanged : [];
                  var hasMetaFooter = filesChangedList.length > 0 || t.toolSummary || t.inputTokens || t.outputTokens;
                  var filesFooterHtml = hasMetaFooter
                    ? '<div class="replay-ai-files">' +
                      "  <span>" +
                      (filesChangedList.length > 0
                        ? "变更：" + escapeHtml(filesChangedList.join("、"))
                        : escapeHtml(t.toolSummary || "助教导学响应")) +
                      "</span>" +
                      "  <span>In " +
                      formatNumber(t.inputTokens || 0) +
                      " / Out " +
                      formatNumber(t.outputTokens || 0) +
                      " Token</span>" +
                      "</div>"
                    : "";

                  return (
                    '<div id="raw-turn-' +
                    t.turnId +
                    '" class="replay-turn-pair' +
                    (isEvTurn ? " is-evidence-turn" : "") +
                    '">' +
                    '  <div class="replay-row is-student">' +
                    '    <div class="replay-meta">' +
                    escapeHtml(row.name) +
                    " · " +
                    escapeHtml(t.time || "") +
                    " (#" +
                    t.turnId +
                    ")</div>" +
                    '    <div class="replay-bubble-student">' +
                    "      <div>" +
                    renderInlineMd(t.studentPrompt || "") +
                    "</div>" +
                    (attChips ? '<div class="replay-attach-bar">' + attChips + "</div>" : "") +
                    "    </div>" +
                    "  </div>" +
                    '  <div class="replay-row is-ai">' +
                    '    <div class="replay-ai-avatar" aria-hidden="true">助</div>' +
                    '    <div class="replay-ai-body">' +
                    '      <div class="replay-meta">课程助教对话 · ' +
                    escapeHtml(t.time || "") +
                    "</div>" +
                    '      <div class="replay-bubble-ai">' +
                    renderRichMarkdown(aiText) +
                    filesFooterHtml +
                    "      </div>" +
                    "    </div>" +
                    "  </div>" +
                    "</div>"
                  );
                })
                .join("");

              return (
                '<div class="replay-session-divider">' +
                escapeHtml(sess.title || "Session " + (sIdx + 1)) +
                (sess.startedAt ? " · " + escapeHtml(sess.startedAt) : "") +
                "</div>" +
                turnsHtml
              );
            })
            .join("");

          rawBodyHtml = '<div class="dsh-chat-replay-stream">' + sessionsHtml + "</div>";
        }
      }

      rawCardHtml =
        '<div class="raw-material-card">' +
        rawHeadHtml +
        summaryNoteHtml +
        rawBodyHtml +
        "</div>";
    }

    return (
      '<div class="inline-review-shell">' +
      navBarHtml +
      gradingBarHtml +
      rawCardHtml +
      "</div>"
    );
  }

  function renderWatermarkFooter(isCompact) {
    return (
      '<footer class="subtle-watermark-footer' +
      (isCompact ? " is-compact" : "") +
      '">Powered by 浣溪 Labs</footer>'
    );
  }

  function renderProtoBar() {
    return (
      '<div class="proto-bar" role="region" aria-label="原型演示控制栏">' +
      '  <div class="proto-brand">' +
      '    <span class="proto-pill-tag">原型演示</span>' +
      '    <div class="proto-switcher" role="tablist" aria-label="端视角切换">' +
      '      <button type="button" class="proto-switch-btn' +
      (state.role === "teacher" ? " active" : "") +
      '" data-action="switch-role" data-role="teacher">教师端 · 课内教学平台</button>' +
      '      <button type="button" class="proto-switch-btn' +
      (state.role === "dsh" ? " active" : "") +
      '" data-action="switch-role" data-role="dsh">学生端 · 实验与答疑工作台</button>' +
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
    var switchLabel = isTeacher ? "切至学生端" : "切至教师端";
    return (
      '<div class="immersive-exit-fab" role="region" aria-label="沉浸式预览快捷控制">' +
      '  <span class="immersive-fab-label">' +
      (isTeacher ? "教师端" : "学生端") +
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
      renderWatermarkFooter(false) +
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
      '  <div class="wordmark" style="cursor:pointer" data-action="back-to-courses" title="返回班级管理">' +
      '    <span class="brand-mark small">TC</span>' +
      "    <span>华中科技大学 · 课内教学平台</span>" +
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

  /* ==================== Teacher Level 1: 班级管理（单层独立课堂列表） ==================== */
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
        var hay = (
          getCourseClassName(c) +
          " " +
          getCourseSubject(c) +
          " " +
          getCourseClassCode(c) +
          " " +
          cTags.join(" ")
        ).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    var rowsHtml =
      filtered.length === 0
        ? '<tr><td colspan="7" class="muted">当前筛选条件下暂无班级，可切换标签筛选或点击右上角「＋ 新建班级」。</td></tr>'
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
              var cCode = getCourseClassCode(c);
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
              var progressHtml =
                cGradingCnt > 0
                  ? '<span class="status-dot-label"><i class="dot-amber"></i>待批改 ' +
                    cGradingCnt +
                    '</span><div class="muted" style="font-size:11px;margin-top:3px">收集中 ' +
                    cCollectingCnt +
                    " · 已批完 " +
                    cCompletedCnt +
                    "</div>"
                  : cCollectingCnt > 0
                  ? '<span class="status-dot-label"><i class="dot-blue"></i>收集中 ' +
                    cCollectingCnt +
                    '</span><div class="muted" style="font-size:11px;margin-top:3px">已批完 ' +
                    cCompletedCnt +
                    (cDraftCnt > 0 ? " · 草稿 " + cDraftCnt : "") +
                    "</div>"
                  : '<span class="status-dot-label"><i class="' +
                    (cCompletedCnt > 0 ? "dot-green" : "dot-gray") +
                    '"></i>' +
                    (cCompletedCnt > 0 ? "已批完 " + cCompletedCnt : "待布置作业") +
                    "</span>" +
                    (cDraftCnt > 0 ? '<div class="muted" style="font-size:11px;margin-top:3px">待发布 ' + cDraftCnt + "</div>" : "");

              return (
                "<tr>" +
                "  <td>" +
                '    <button type="button" class="table-title-btn" data-action="enter-course" data-course-id="' +
                escapeHtml(c.id) +
                '">' +
                escapeHtml(getCourseClassName(c)) +
                "</button>" +
                '    <div class="muted" style="font-size:11.5px;margin-top:2px">' +
                escapeHtml(getCourseSubject(c)) +
                "</div>" +
                "  </td>" +
                "  <td>" +
                '    <div class="class-code-inline">' +
                "      <code>" +
                escapeHtml(cCode) +
                "</code>" +
                '      <button type="button" data-action="copy-text" data-copy="' +
                escapeHtml(buildClassInviteText(c)) +
                '">复制</button>' +
                "    </div>" +
                "  </td>" +
                '  <td><div class="course-tags-cell">' +
                tagsHtml +
                "</div></td>" +
                "  <td>" +
                (matCnt > 0
                  ? '<span class="status-dot-label"><i class="dot-green"></i>' + matCnt + " 份文件</span>"
                  : '<span class="muted" style="font-size:12px">待上传文件</span>') +
                "  </td>" +
                '  <td class="num-col mono">' +
                formatNumber(c.joinedCount || 0) +
                " 人</td>" +
                '  <td class="num-col">' +
                progressHtml +
                "  </td>" +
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
      '  <div class="clean-page-head">' +
      "    <div>" +
      "      <h2>班级管理</h2>" +
      '      <p class="muted">新建课堂并指定班级名与教学科目，学生凭 6 位班级码加入对应班级，后续教学均基于单个班级开展</p>' +
      "    </div>" +
      '    <div class="inline-actions">' +
      '      <button type="button" class="primary" data-action="open-course-modal" data-mode="create">＋ 新建班级</button>' +
      "    </div>" +
      "  </div>" +
      '  <div class="flat-kpi-strip">' +
      '    <div class="flat-kpi-cell">' +
      '      <div class="muted" style="font-size:12px">管理班级</div>' +
      '      <strong class="mono" style="font-size:21px;display:block;margin-top:4px">' +
      allCourses.length +
      "</strong>" +
      '      <span class="muted" style="font-size:11.5px">开课中 ' +
      activeCnt +
      " · 已结课 " +
      archivedCnt +
      "</span>" +
      "    </div>" +
      '    <div class="flat-kpi-cell">' +
      '      <div class="muted" style="font-size:12px">已进班学生</div>' +
      '      <strong class="mono" style="font-size:21px;display:block;margin-top:4px">' +
      formatNumber(totalJoined) +
      "</strong>" +
      '      <span class="muted" style="font-size:11.5px">凭 6 位班级码自助加入</span>' +
      "    </div>" +
      '    <div class="flat-kpi-cell">' +
      '      <div class="muted" style="font-size:12px">待批改作业</div>' +
      '      <strong class="mono" style="font-size:21px;display:block;margin-top:4px">' +
      totalGradingAssigns +
      "</strong>" +
      '      <span class="muted" style="font-size:11.5px">收集中 ' +
      totalCollectingAssigns +
      " 项 · 已批完 " +
      totalCompletedAssigns +
      " 项</span>" +
      "    </div>" +
      '    <div class="flat-kpi-cell">' +
      '      <div class="muted" style="font-size:12px">累计收到提交</div>' +
      '      <strong class="mono" style="font-size:21px;display:block;margin-top:4px">' +
      formatNumber(totalSubmissions) +
      "</strong>" +
      '      <span class="muted" style="font-size:11.5px">含对话轨迹与源码</span>' +
      "    </div>" +
      "  </div>" +
      '  <div class="clean-card" id="courses-table-panel">' +
      '    <div class="clean-card-toolbar">' +
      '      <div class="inline-actions" style="flex-wrap:wrap">' +
      '        <div class="ph-sorts" role="tablist" aria-label="班级状态筛选">' +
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
      '        <input id="course-search-input" placeholder="搜索班级 / 科目 / 标签 / 班级码" value="' +
      escapeHtml(state.courseSearchQuery) +
      '">' +
      '        <button type="button" class="outline" data-action="course-search-btn">搜索</button>' +
      "      </div>" +
      "    </div>" +
      '    <div class="table-scroll">' +
      '      <table class="data-table">' +
      "        <thead>" +
      "          <tr>" +
      "            <th>班级名称 / 教学科目</th>" +
      "            <th>6 位班级码</th>" +
      "            <th>开课标签</th>" +
      "            <th>知识库</th>" +
      '            <th class="num-col">本班人数</th>' +
      '            <th class="num-col">作业进度</th>' +
      '            <th class="act-col">操作</th>' +
      "          </tr>" +
      "        </thead>" +
      "        <tbody>" +
      rowsHtml +
      "        </tbody>" +
      "      </table>" +
      "    </div>" +
      "  </div>" +
      "</div>"
    );
  }

  /* ==================== V13 Right-Pane Agent Collaboration Engine ==================== */
  var assistantHighlightTimer = null;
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

  function focusCourseAssistantPanel(focusInput) {
    state.assistantHighlighted = true;
    scrollAssistantChatToBottom();
    var runFocus = function () {
      var panel = document.querySelector(".assistant-quiet-panel");
      if (panel) panel.classList.add("is-highlighted");
      if (focusInput) {
        var inp = document.getElementById("assistant-chat-input");
        if (inp) inp.focus();
      }
    };
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(runFocus);
    } else {
      runFocus();
    }
    if (assistantHighlightTimer) clearTimeout(assistantHighlightTimer);
    assistantHighlightTimer = setTimeout(function () {
      state.assistantHighlighted = false;
      var panel = document.querySelector(".assistant-quiet-panel");
      if (panel) panel.classList.remove("is-highlighted");
    }, 1800);
  }

  function getCourseCollabState(course) {
    var ast = getCourseAssistant(course);
    if (!ast.collabState || typeof ast.collabState !== "object") {
      ast.collabState = { phase: "idle" };
    }
    return ast.collabState;
  }

  function nextProposalId(prefix) {
    return "prop_" + (prefix || "card") + "_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
  }

  function pushCollabMessages(course, opts) {
    if (!course) return;
    var ast = getCourseAssistant(course);
    if (!Array.isArray(ast.teacherChat)) ast.teacherChat = [];
    if (opts && opts.promptText) {
      ast.teacherChat.push({
        role: "teacher",
        time: "刚刚",
        nodeLabel: (opts && opts.nodeLabel) || "",
        text: String(opts.promptText).trim()
      });
    }
    if (opts && opts.replyText) {
      ast.teacherChat.push({
        role: "assistant",
        time: "刚刚",
        text: opts.replyText,
        actions: (opts && opts.actions) || [],
        proposalCard: (opts && opts.proposalCard) || null
      });
    }
    renderApp();
    focusCourseAssistantPanel(!!(opts && opts.focusInput));
    if (opts && opts.toastText) showToast(opts.toastText);
  }

  function buildCanonicalGradingRuleText(spec) {
    if (!spec) {
      return "功能与边界占 60 分，内存释放与安全占 25 分，排错思考参考 15 分；若全程 0 轮对话但代码完整，按代码质量给参考分并标记【需老师复核】，不因无对话直接扣分。";
    }
    if (spec.codeOnly) {
      return "100% 按提交源码功能完整性、边界用例与内存规范打分，完全不参考过程对话轮数，0 对话不扣分也不标记复核。";
    }
    var parts = ["功能与边界占 60 分，内存释放与安全占 25 分"];
    if (spec.strictMem && spec.capScore) {
      parts.push("严控内存泄漏与注释绕过，未释放动态内存最高不超过 " + spec.capScore + " 分");
    }
    if (spec.zeroTraceMode === "deduct") {
      parts.push("0 轮对话直交扣过程分并标记复核");
    } else {
      parts.push("0 轮对话不扣分但标【需老师复核】");
    }
    if (Array.isArray(spec.extraNotes) && spec.extraNotes.length > 0) {
      parts.push("附加规则：" + spec.extraNotes.join("；"));
    }
    return parts.join("；");
  }

  function createGradingProposalCard(assign, spec, isUpdate) {
    var subs = assign.submissions || [];
    var lockedCnt = subs.filter(function (s) {
      return s.gradedStatus === "graded";
    }).length;
    var unlockedCnt = Math.max(0, subs.length - lockedCnt);
    var aShort = assign.title.split("：")[0] || assign.title.slice(0, 14);
    var ruleText = buildCanonicalGradingRuleText(spec);

    var bullets = [];
    if (spec.codeOnly) {
      bullets.push("评分维度：100% 纯看提交代码功能完整性与边界规范");
      bullets.push("过程处理：完全不参考实验对话轮数，0 对话不扣分也不标复核");
    } else {
      bullets.push(
        spec.strictMem && spec.capScore
          ? "内存与边界红线：未释放动态内存/注释绕过最高封顶 " + spec.capScore + " 分"
          : "内存与边界：按常规权重扣分，不额外设封顶线"
      );
      bullets.push(
        spec.zeroTraceMode === "deduct"
          ? "0 轮对话策略：直接扣除过程分并标记【需老师复核】"
          : "0 轮对话策略：按代码质量给分，不扣分但标记【需老师复核】"
      );
    }
    (spec.extraNotes || []).forEach(function (note) {
      bullets.push("附加约定：" + note);
    });
    bullets.push(
      "影响范围：将评估 " +
        unlockedCnt +
        " 份未锁定提交" +
        (lockedCnt > 0 ? "（自动跳过已锁定 " + lockedCnt + " 人）" : "")
    );

    return {
      id: nextProposalId("grade"),
      kind: "grading",
      title: (assign.taGraded ? "待确认重评方案" : "待确认初评方案") + " · 《" + aShort + "》",
      statusTag: isUpdate ? "已更新" : "待确认",
      bullets: bullets,
      buttonLabel: assign.taGraded
        ? "按新尺度一键重评（跳过锁定 " + lockedCnt + " 人）"
        : "一键初评全班（" + unlockedCnt + " 份）",
      executedLabel: "✓ 已按此尺度完成全班初评",
      executed: false,
      payload: {
        assignmentId: assign.id,
        ruleText: ruleText,
        spec: deepClone(spec)
      }
    };
  }

  function startGradingCollab(assign, course, opts) {
    if (!assign || !course) return;
    var subs = assign.submissions || [];
    var lockedCnt = subs.filter(function (s) {
      return s.gradedStatus === "graded";
    }).length;
    var memNames = [];
    var zeroNames = [];

    subs.forEach(function (s) {
      var st = s.objectiveStats || {};
      var baseA = getOrDeriveAssessment(s, assign, course) || {};
      var turnsCnt = st.turnsCount || 0;
      var txt = (baseA.defectType || "") + " " + (baseA.scoreReason || "") + " " + (baseA.summary || "");
      if (turnsCnt === 0 || baseA.defectType === "zero_trace_clean_code") {
        zeroNames.push(s.name);
      } else if (s.behaviorType === "high_repeat_long" || /泄漏|释放|注释|绕过|边界/.test(txt)) {
        memNames.push(s.name);
      }
    });

    var collab = getCourseCollabState(course);
    collab.phase = "grading_ask";
    collab.assignmentId = assign.id;
    collab.gradingSpec = {
      capScore: null,
      strictMem: false,
      codeOnly: false,
      zeroTraceMode: "review_no_deduct",
      extraNotes: []
    };

    var reportLines = [
      "我已预读《" + assign.title + "》的 **" + subs.length + " 份原始提交**（已定分锁定 **" + lockedCnt + " 人**）：",
      "- **高频卡壳 / 疑似内存与边界异常（" + memNames.length + " 人）：**" +
        (memNames.length > 0 ? memNames.join("、") : "暂无明显异常"),
      "- **0 轮对话直交代码（" + zeroNames.length + " 人）：**" +
        (zeroNames.length > 0 ? zeroNames.join("、") : "暂无"),
      "",
      "在正式初评前，请先和我确认两点尺度：",
      "1. 未释放动态内存或注释绕过报错，是按常规权重扣分还是设**最高封顶分**（例如最高 65 / 68 分）？",
      "2. 对 0 轮对话直交代码的同学，是不扣分但标【需老师复核】、直接扣过程分，还是纯看代码不标复核？"
    ];

    pushCollabMessages(course, {
      nodeLabel: (opts && opts.nodeLabel) || "批改沟通",
      promptText: (opts && opts.promptText) || "",
      replyText: reportLines.join("\n"),
      focusInput: true,
      toastText: (opts && opts.toastText) || "右侧助教已预读提交，请确认批改尺度"
    });
  }

  function extractLastScoreCap(text) {
    var allMatches = [];
    var re = /(?:最高|不超过|封顶|放宽到|放宽至|调到|调至|改为|压到|压至)?[^\d\n]{0,6}(\d{2,3})\s*分?/g;
    var m;
    while ((m = re.exec(text)) !== null) {
      var val = Number(m[1]);
      if (val >= 40 && val <= 98) allMatches.push({ num: val, raw: m[0] });
    }
    if (allMatches.length === 0) return null;
    var prefer = allMatches.filter(function (x) {
      return /最高|不超过|封顶|放宽|调|改|压|分/.test(x.raw);
    });
    var chosen = prefer.length > 0 ? prefer[prefer.length - 1] : allMatches[allMatches.length - 1];
    return chosen.num;
  }

  function parseGradingCollabUpdate(assign, course, promptText, collab) {
    var prevSpec = (collab && collab.gradingSpec) || {
      capScore: null,
      strictMem: false,
      codeOnly: false,
      zeroTraceMode: "review_no_deduct",
      extraNotes: []
    };
    var spec = deepClone(prevSpec);
    var wasProposal = collab.phase === "grading_proposal";

    if (/恢复常规|恢复默认|重置尺度|重置批改|均衡尺度/.test(promptText)) {
      spec = {
        capScore: null,
        strictMem: false,
        codeOnly: false,
        zeroTraceMode: "review_no_deduct",
        extraNotes: []
      };
    } else if (/纯看代码|不参考.*对话|不看对话/.test(promptText)) {
      spec.codeOnly = true;
      spec.zeroTraceMode = "ignore";
    } else {
      spec.codeOnly = false;
      if (/0.*不扣|零对话.*不扣|不扣分.*复核|标复核/.test(promptText)) {
        spec.zeroTraceMode = "review_no_deduct";
      } else if (/0.*扣|零对话.*扣|扣过程分/.test(promptText)) {
        spec.zeroTraceMode = "deduct";
      }
      var hasScoreIntent = /最高|不超过|封顶|放宽|太严|调到|调至|改为|内存|泄漏|释放|\d{2,3}\s*分/.test(promptText);
      if (hasScoreIntent) {
        var parsedCap = extractLastScoreCap(promptText);
        if (parsedCap !== null) {
          spec.capScore = parsedCap;
          spec.strictMem = true;
        }
      }
      if (/全局变量|命名|规范|注释|加上|补充|额外|多扣/.test(promptText) && !/放宽/.test(promptText)) {
        if (!Array.isArray(spec.extraNotes)) spec.extraNotes = [];
        var cleanNote = promptText.replace(/^(?:再加上|再补充|另外|还有)[，,：:\s]*/, "").trim();
        if (cleanNote && spec.extraNotes.indexOf(cleanNote) === -1) {
          spec.extraNotes.push(cleanNote.slice(0, 40));
          if (spec.extraNotes.length > 3) spec.extraNotes.shift();
        }
      }
    }

    collab.phase = "grading_proposal";
    collab.assignmentId = assign.id;
    collab.gradingSpec = spec;

    var card = createGradingProposalCard(assign, spec, wasProposal);
    return {
      replyText:
        "好的，已为您对齐批改尺度" +
        (wasProposal ? "并更新方案卡" : "") +
        "。请确认下方方案要点，若无异议可直接点击**「" +
        card.buttonLabel +
        "」**落盘初评（或继续发消息微调）：",
      proposalCard: card
    };
  }

  function buildComposeDraftPayload(course, spec) {
    var baseDraft = makeInitialPublishDraft(course);
    var allKps = getCourseKnowledgePoints(course);
    var kpList = [];
    if (Array.isArray(spec.kpIds) && spec.kpIds.length > 0) {
      kpList = allKps.filter(function (k) {
        return spec.kpIds.indexOf(k.id) !== -1;
      });
    }
    if (kpList.length === 0) {
      kpList = allKps.filter(function (k) {
        return !!k.isWeak;
      });
      if (kpList.length === 0) kpList = allKps.slice(0, 2);
    }

    var qCnt = Math.max(1, Math.min(4, Number(spec.questionCount) || 2));
    var pickedQuestions = [];
    var atts = [];
    if (spec.materialName) atts.push(spec.materialName);

    kpList.forEach(function (kp) {
      if (kp.sourceMaterial && atts.indexOf(kp.sourceMaterial) === -1) {
        atts.push(kp.sourceMaterial);
      }
      (kp.sampleQuestions || []).forEach(function (qText) {
        if (pickedQuestions.length < qCnt) pickedQuestions.push(qText);
      });
    });

    while (pickedQuestions.length < qCnt) {
      var idxNext = pickedQuestions.length + 1;
      var kpRef = kpList[idxNext - 1] || kpList[0];
      var refTitle = kpRef ? kpRef.title : cleanCourseTitle(course.name) + " 核心实践";
      pickedQuestions.push(
        "## 题目 " +
          idxNext +
          "：" +
          refTitle +
          " 边界与工程自测\n- **考察要求**：完成核心模块实现并验证典型边界与异常输入。\n- **自测要求**：补齐空输入与释放检查。"
      );
    }

    var normalizedQuestions = pickedQuestions.slice(0, qCnt).map(function (qBlock, idx) {
      var text = qBlock.replace(/^#{2,3}\s*题目\s*\d+[：:]/m, "## 题目 " + (idx + 1) + "：");
      if (spec.noRecursion) {
        text = text.replace(/递归/g, "非递归迭代");
      }
      return text;
    });

    var constraintBullets = [];
    if (spec.noRecursion) constraintBullets.push("要求采用循环/迭代实现，**禁止使用递归**");
    if (spec.noStl) constraintBullets.push("**禁止使用 STL 容器**（须手写底层节点与指针管理）");
    (spec.focusNotes || []).forEach(function (fn) {
      if (fn) constraintBullets.push(fn);
    });

    var topicSummary =
      kpList
        .map(function (k) {
          return k.title;
        })
        .slice(0, 2)
        .join("、") ||
      spec.materialName ||
      cleanCourseTitle(course.name);

    var mdLines = [
      "## 实验说明",
      "围绕 **" + topicSummary + "** 开展实战编码与边界自测。",
      "",
      normalizedQuestions.join("\n\n"),
      "",
      "## 工程规范与补充要求",
      "- 在实验工作区中独立完成编写、编译与边界自测",
      "- 提交前确认无动态内存泄漏与空指针解引用"
    ];
    constraintBullets.forEach(function (cb) {
      mdLines.push("- " + cb);
    });

    var firstKpTitle = kpList[0] ? kpList[0].title.replace(/[（(].*?[）)]/g, "").slice(0, 14) : cleanCourseTitle(course.name);
    var titlePrefix = spec.titlePrefix || (spec.studentName ? "定向强化（" + spec.studentName + "）" : "专题巩固：" + firstKpTitle);
    var suffixTags = [];
    if (spec.noRecursion) suffixTags.push("迭代版");
    if (spec.noStl) suffixTags.push("禁STL");
    var finalTitle = titlePrefix + (suffixTags.length > 0 ? "（" + suffixTags.join("·") + "）" : "");

    var targetScope = spec.targetScope === "selected" ? "selected" : "all";
    var targetStudents = targetScope === "selected" && Array.isArray(spec.targetStudents) ? spec.targetStudents.slice() : [];

    return {
      title: finalTitle,
      deadline: baseDraft.deadline,
      descriptionMd: mdLines.join("\n"),
      targetScope: targetScope,
      targetStudents: targetStudents,
      knowledgePointIds: kpList.map(function (k) {
        return k.id;
      }),
      attachments: atts.length > 0 ? atts : baseDraft.attachments,
      questionCount: qCnt,
      constraintsSummary: constraintBullets.length > 0 ? constraintBullets.join("；").replace(/\*\*/g, "") : "标准工程边界与内存安全自测"
    };
  }

  function createComposeProposalCard(course, spec, isUpdate) {
    var payload = buildComposeDraftPayload(course, spec);
    var isOnPublish = state.teacherView === "publish";
    var bullets = [
      "拟定标题：《" + payload.title + "》",
      "题目规模：共 " + payload.questionCount + " 道统一 Markdown 实验题",
      "发放范围：" +
        (payload.targetScope === "selected"
          ? "本班定向发送（已圈定 " + payload.targetStudents.length + " 名学生）"
          : "本班全部学生"),
      "约束与附件：" +
        payload.constraintsSummary +
        (payload.attachments.length > 0 ? " · 附件 " + payload.attachments.join("、") : "")
    ];

    return {
      id: nextProposalId("compose"),
      kind: "compose",
      title: "待确认组题方案",
      statusTag: isUpdate ? "已微调" : "待确认",
      bullets: bullets,
      buttonLabel: isOnPublish ? "一键填入作业表单" : "一键填入作业表单 →",
      executedLabel: "✓ 已填入作业表单",
      executed: false,
      payload: payload
    };
  }

  function startComposeCollab(course, mode, opts) {
    if (!course) return;
    var ast = getCourseAssistant(course);
    var mats = ast.materials || [];
    var kps = getCourseKnowledgePoints(course);
    var weakKps = kps.filter(function (k) {
      return !!k.isWeak;
    });
    var collab = getCourseCollabState(course);

    if (mode === "ask") {
      collab.phase = "compose_ask";
      collab.composeSpec = {
        kpIds: weakKps.length > 0 ? weakKps.map(function (k) { return k.id; }) : kps.slice(0, 2).map(function (k) { return k.id; }),
        materialName: mats[0] ? mats[0].name : "",
        questionCount: 2,
        targetScope: "all",
        targetStudents: [],
        studentName: "",
        focusNotes: [],
        noRecursion: false,
        noStl: false,
        titlePrefix: ""
      };
      var weakLabel = weakKps.length > 0
        ? weakKps.map(function (k) { return "《" + k.title + "》"; }).slice(0, 3).join("、")
        : "暂无明显薄弱点";
      pushCollabMessages(course, {
        nodeLabel: "组题沟通",
        replyText:
          "当前班级共有 **" +
          mats.length +
          " 份课件知识文件**，检出重点薄弱知识点：" +
          weakLabel +
          "。\n\n请告诉我本次想考察的**知识点 / 题量（1~4 题）/ 约束要求（如禁用 STL、去掉递归）**及**发放对象（全班或定向薄弱生）**，我将先拟出方案卡供您确认后再填入表单。",
        focusInput: true,
        toastText: "请在右侧与助教沟通组题要求"
      });
      return;
    }

    var spec = {
      kpIds: (opts && opts.kpIds) || (weakKps.length > 0 ? weakKps.map(function (k) { return k.id; }) : kps.slice(0, 2).map(function (k) { return k.id; })),
      materialName: (opts && opts.materialName) || "",
      questionCount: (opts && opts.questionCount) || 2,
      targetScope: (opts && opts.targetScope) || "all",
      targetStudents: (opts && opts.targetStudents) || [],
      studentName: (opts && opts.studentName) || "",
      focusNotes: (opts && opts.focusNotes) || [],
      noRecursion: false,
      noStl: false,
      titlePrefix: (opts && opts.titlePrefix) || ""
    };
    collab.phase = "compose_proposal";
    collab.composeSpec = spec;
    var card = createComposeProposalCard(course, spec, false);

    pushCollabMessages(course, {
      nodeLabel: (opts && opts.nodeLabel) || "组题协作",
      promptText: (opts && opts.promptText) || "",
      replyText:
        "已基于您的选择拟出首版组题方案草案（尚未写入左侧表单）。您可以直接点击下方**「" +
        card.buttonLabel +
        "」**，或继续告诉我调整题量、禁用 STL、去掉递归、切换全班/定向发放：",
      proposalCard: card,
      focusInput: true,
      toastText: (opts && opts.toastText) || "右侧已生成组题方案草案，确认后可一键填入表单"
    });
  }

  function collectWeakStudentNos(course) {
    var set = {};
    getCourseKnowledgePoints(course)
      .filter(function (k) {
        return !!k.isWeak;
      })
      .forEach(function (wk) {
        (wk.weakStudentNos || []).forEach(function (no) {
          set[no] = true;
        });
      });
    var list = Object.keys(set);
    if (list.length === 0) {
      list = getCourseRosterRecords(course, "all")
        .slice(0, 3)
        .map(function (s) {
          return s.studentNo;
        });
    }
    return list;
  }

  function parseComposeCollabUpdate(course, promptText, collab) {
    var allKps = getCourseKnowledgePoints(course);
    var weakKps = allKps.filter(function (k) {
      return !!k.isWeak;
    });
    var spec = deepClone(
      (collab && collab.composeSpec) || {
        kpIds: weakKps.length > 0 ? weakKps.map(function (k) { return k.id; }) : allKps.slice(0, 2).map(function (k) { return k.id; }),
        materialName: "",
        questionCount: 2,
        targetScope: "all",
        targetStudents: [],
        studentName: "",
        focusNotes: [],
        noRecursion: false,
        noStl: false,
        titlePrefix: ""
      }
    );
    var wasProposal = collab.phase === "compose_proposal";

    if (/薄弱|巩固|补练/.test(promptText)) {
      var wkUse = weakKps.length > 0 ? weakKps : allKps.slice(0, 2);
      spec.kpIds = wkUse.map(function (k) {
        return k.id;
      });
      if (!spec.titlePrefix || /专题/.test(spec.titlePrefix)) spec.titlePrefix = "薄弱点巩固强化";
    } else if (/最新课件|常规/.test(promptText)) {
      var astC = getCourseAssistant(course);
      var latestMat = astC.materials && astC.materials[0] ? astC.materials[0].name : "";
      if (latestMat) spec.materialName = latestMat;
      spec.kpIds = allKps.slice(0, 2).map(function (k) {
        return k.id;
      });
      spec.titlePrefix = "实验：" + (latestMat ? latestMat.replace(/\.(pptx?|pdf|docx?|md|zip|cpp)$/i, "").slice(0, 14) : cleanCourseTitle(course.name));
    }

    var cntMatch = promptText.match(/([1-4])\s*(?:道|题|个)/);
    if (cntMatch) {
      spec.questionCount = Math.max(1, Math.min(4, Number(cntMatch[1])));
    } else if (/三\s*(?:道|题)/.test(promptText)) {
      spec.questionCount = 3;
    }

    if (/全班|全体|全部学生/.test(promptText)) {
      spec.targetScope = "all";
      spec.targetStudents = [];
    } else if (/定向|薄弱生|薄弱学生|指定学生/.test(promptText)) {
      spec.targetScope = "selected";
      if (!Array.isArray(spec.targetStudents) || spec.targetStudents.length === 0) {
        spec.targetStudents = collectWeakStudentNos(course);
      }
    }

    if (/去掉递归|不要递归|无递归|不用递归|降低难度/.test(promptText)) {
      spec.noRecursion = true;
    }
    if (/禁用\s*STL|不用\s*STL|禁用容器|手写节点/.test(promptText)) {
      spec.noStl = true;
    }
    if (/边界|内存|ASAN|思考题|补充|加上/.test(promptText) && !/禁用\s*STL/.test(promptText)) {
      if (!Array.isArray(spec.focusNotes)) spec.focusNotes = [];
      var fClean = promptText.trim().slice(0, 42);
      if (fClean && spec.focusNotes.indexOf(fClean) === -1) spec.focusNotes.push(fClean);
    }

    collab.phase = "compose_proposal";
    collab.composeSpec = spec;
    var card = createComposeProposalCard(course, spec, wasProposal);
    return {
      replyText:
        "已根据您的最新要求" +
        (wasProposal ? "微调更新" : "生成") +
        "组题方案卡（尚未写入左侧表单）。核对无误后点击**「" +
        card.buttonLabel +
        "」**即可填入：",
      proposalCard: card
    };
  }

  function buildSyllabusPlanTemplates(course, syllabusName, countLimit, strictMemory) {
    var cleanTitle = cleanCourseTitle(course.name);
    var suffixNote = strictMemory ? "\n- 强制要求 ASan 零内存泄漏与边界判空检查" : "";
    var presets = [
      {
        weekLabel: "第 3 周计划",
        title: "实验 1：" + cleanTitle + " 基础环境与核心结构实现",
        deadline: "2026-10-18 23:59",
        description: "熟悉课程工具链与基本数据结构边界检查，完成初始实验编码与自测。",
        descriptionMd:
          "## 实验目标\n结合《" + syllabusName + "》第 1~3 章完成基础数据结构实现。\n\n## 提交要求\n- 覆盖空输入与异常参数测试" + suffixNote
      },
      {
        weekLabel: "第 6 周计划",
        title: "实验 2：" + cleanTitle + " 关键机制与并发/边界处理",
        deadline: "2026-11-08 23:59",
        description: "围绕课程核心机制实现状态流转与资源清理，确保边界用例零报错。",
        descriptionMd:
          "## 实验目标\n完成核心机制的状态迁移、异常回滚与资源释放逻辑。\n\n## 提交要求\n- 通过全套边界校验" + suffixNote
      },
      {
        weekLabel: "第 10 周计划",
        title: "实验 3：" + cleanTitle + " 性能优化与综合调试",
        deadline: "2026-12-06 23:59",
        description: "定位并消除核心路径的性能瓶颈与内存隐患，形成完整调试记录。",
        descriptionMd:
          "## 实验目标\n对核心执行路径进行复杂度分析与优化，确保无内存泄漏与越界访问。\n\n## 提交要求\n- 提交优化前后对比测试结果" + suffixNote
      },
      {
        weekLabel: "第 14 周计划",
        title: "期末综合课程设计：" + cleanTitle + " 完整系统实现",
        deadline: "2026-12-28 23:59",
        description: "综合运用全学期知识完成端到端系统设计与全流程回归测试。",
        descriptionMd:
          "## 课程设计目标\n综合全学期核心章节完成完整工程项目与全量回归验证。\n\n## 提交要求\n- 完整源码仓库与测试报告" + suffixNote
      }
    ];
    var cnt = Math.max(2, Math.min(4, Number(countLimit) || 4));
    if (cnt === 4) return presets;
    if (cnt === 3) {
      return [
        presets[0],
        {
          weekLabel: "第 7 周计划",
          title: "实验 2：" + cleanTitle + " 核心机制、内存释放与调试优化",
          deadline: "2026-11-18 23:59",
          description: "合并状态流转、边界防御与性能调试模块，集中锤炼内存安全。",
          descriptionMd:
            "## 实验目标\n综合核心机制与性能优化，完成全套边界与资源释放自测。\n\n## 提交要求\n- 提交调试记录与优化前后对比" + suffixNote
        },
        presets[3]
      ];
    }
    return [
      presets[0],
      {
        weekLabel: "第 12 周计划",
        title: "实验 2：" + cleanTitle + " 综合机制与期末系统实践",
        deadline: "2026-12-22 23:59",
        description: "合并核心机制、性能优化与端到端工程设计。",
        descriptionMd: "## 实验目标\n完成端到端系统设计、内存安全校验与综合测试。" + suffixNote
      }
    ];
  }

  function createSyllabusProposalCard(syllabusName, plans, strictMemory, isUpdate) {
    var bullets = plans.map(function (p) {
      return p.weekLabel + " · " + p.title + "（截止 " + p.deadline + "）";
    });
    if (strictMemory) bullets.push("全局要求：强化内存释放与 ASan 边界检查");
    return {
      id: nextProposalId("syllabus"),
      kind: "syllabus",
      title: "待确认实验计划 · " + plans.length + " 次实验",
      statusTag: isUpdate ? "已精简调整" : "待确认",
      bullets: bullets,
      buttonLabel: "一键生成 " + plans.length + " 项待发布草稿",
      executedLabel: "✓ 已生成 " + plans.length + " 项待发布草稿",
      executed: false,
      payload: {
        syllabusName: syllabusName,
        plans: plans
      }
    };
  }

  function startSyllabusCollab(course, customFileName, opts) {
    if (!course) return;
    var cleanTitle = cleanCourseTitle(course.name);
    var syllabusName = customFileName || cleanTitle + "-教学大纲与实验指导书.pdf";
    var plans = buildSyllabusPlanTemplates(course, syllabusName, 4, false);
    var collab = getCourseCollabState(course);
    collab.phase = "syllabus_proposal";
    collab.syllabusSpec = { syllabusName: syllabusName, count: 4, strictMemory: false, plans: plans };
    var card = createSyllabusProposalCard(syllabusName, plans, false, false);

    pushCollabMessages(course, {
      nodeLabel: (opts && opts.nodeLabel) || "大纲拆解",
      promptText: (opts && opts.promptText) || "",
      replyText:
        "已预读《" +
        syllabusName +
        "》，先为您拟出 **4 次递进实验计划草案**（尚未创建草稿）。请问本班课时安排是否合适？如需精简为 3 次或强化某些规范可直接告诉我：",
      proposalCard: card,
      focusInput: true,
      toastText: (opts && opts.toastText) || "右侧已生成实验计划草案，确认后可一键生成草稿"
    });
  }

  function parseSyllabusCollabUpdate(course, promptText, collab) {
    var prev = (collab && collab.syllabusSpec) || {
      syllabusName: cleanCourseTitle(course.name) + "-教学大纲与实验指导书.pdf",
      count: 4,
      strictMemory: false
    };
    var count = prev.count || 4;
    if (/([234])\s*[次项个实验]/.test(promptText)) {
      count = Number(promptText.match(/([234])\s*[次项个实验]/)[1]);
    } else if (/三\s*[次项个]/.test(promptText)) {
      count = 3;
    } else if (/[两二]\s*[次项个]/.test(promptText)) {
      count = 2;
    } else if (/合并|精简|压缩|课时紧/.test(promptText)) {
      count = 3;
    }
    var strictMemory = prev.strictMemory || /内存|安全|边界|强化/.test(promptText);
    var plans = buildSyllabusPlanTemplates(course, prev.syllabusName, count, strictMemory);
    collab.phase = "syllabus_proposal";
    collab.syllabusSpec = {
      syllabusName: prev.syllabusName,
      count: count,
      strictMemory: strictMemory,
      plans: plans
    };
    var card = createSyllabusProposalCard(prev.syllabusName, plans, strictMemory, true);
    return {
      replyText:
        "已为您将实验计划调整为 **" +
        plans.length +
        " 次实验**（尚未写入作业列表），核对无误后点击下方**「" +
        card.buttonLabel +
        "」**即可：",
      proposalCard: card
    };
  }

  function startAnalyticsCollab(course) {
    if (!course) return;
    var kps = getCourseKnowledgePoints(course);
    var weakKps = kps.filter(function (k) {
      return !!k.isWeak;
    });
    var weakStuNos = collectWeakStudentNos(course);
    var collab = getCourseCollabState(course);
    collab.phase = "analytics_ask";
    collab.composeSpec = {
      kpIds: (weakKps.length > 0 ? weakKps : kps.slice(0, 2)).map(function (k) { return k.id; }),
      materialName: "",
      questionCount: 2,
      targetScope: "selected",
      targetStudents: weakStuNos,
      studentName: "",
      focusNotes: [],
      noRecursion: false,
      noStl: false,
      titlePrefix: "薄弱点巩固强化"
    };

    var kpLines =
      weakKps.length > 0
        ? weakKps
            .map(function (w) {
              return (
                "- **《" +
                w.title +
                "》**：查阅 " +
                (w.viewCount || 0) +
                " 次 / 掌握度 **" +
                (w.masteryPct || 0) +
                "%**（" +
                (w.dimensionNote || "高查阅低掌握") +
                "）"
              );
            })
            .join("\n")
        : "- 各知识点均达到良好掌握水平。";

    pushCollabMessages(course, {
      nodeLabel: "学情诊断",
      promptText: "请基于《" + cleanCourseTitle(course.name) + "》班级学情剖析薄弱知识点，并和我商量下一步补练或讲评方案。",
      replyText:
        "已完成 **" +
        kps.length +
        " 个知识点** 交叉诊断（圈出待重点关注学生 **" +
        weakStuNos.length +
        " 人**）：\n" +
        kpLines +
        "\n\n您希望我接下来如何协助？\n1. 为上述薄弱学生拟一套**定向补练实验题**方案卡\n2. 生成下节课 **10 分钟课堂讲评提纲**",
      focusInput: true,
      toastText: "助教已完成班级学情诊断，请在右侧选择后续动作"
    });
  }

  function executeAssistantProposal(course, proposalId) {
    if (!course || !proposalId) return;
    var ast = getCourseAssistant(course);
    var targetMsg = (ast.teacherChat || []).find(function (m) {
      return m.proposalCard && m.proposalCard.id === proposalId;
    });
    if (!targetMsg || !targetMsg.proposalCard) return;
    var card = targetMsg.proposalCard;
    if (card.executed) {
      showToast("该方案已执行落盘");
      return;
    }

    var collab = getCourseCollabState(course);
    var payload = card.payload || {};

    if (card.kind === "grading") {
      var assign = findAssignmentById(payload.assignmentId) || getSelectedAssignment();
      if (!assign) return;
      var grSummary = runTaInitialGradingForAssignment(assign, course, payload.ruleText);
      card.executed = true;
      card.statusTag = "已执行";
      collab.phase = "idle";
      state.selectedCourseId = course.id;
      state.selectedAssignmentId = assign.id;
      state.teacherView = "assignment";
      state.assignmentDetailTab = "grading";
      state.evalBucket = "all";
      ast.teacherChat.push({
        role: "assistant",
        time: "刚刚",
        text:
          "✓ 已完成《" +
          assign.title +
          "》全班初评落盘（跳过已锁定 **" +
          grSummary.lockedSkipped +
          "** 人）：\n- **① 常规待确认：** " +
          grSummary.normalCount +
          " 人\n- **② 需老师复核：** " +
          grSummary.reviewCount +
          " 人",
        actions: [
          {
            label: "查看需复核学生 (" + grSummary.reviewCount + ")",
            action: "set-eval-bucket",
            attrs: { "data-bucket": "needs_review" }
          },
          { label: "一键确认常规卷", action: "batch-adopt-normal", secondary: true }
        ]
      });
      renderApp();
      scrollAssistantChatToBottom();
      showToast("已完成《" + assign.title + "》全班初评");
      return;
    }

    if (card.kind === "compose") {
      var prevDeadline = (state.publishDraft && state.publishDraft.deadline) || makeInitialPublishDraft(course).deadline;
      var prevSibs = (state.publishDraft && state.publishDraft.syncSiblingIds) || [];
      state.publishDraft = {
        title: payload.title || "新实验作业",
        deadline: payload.deadline || prevDeadline,
        descriptionMd: payload.descriptionMd || "## 实验要求\n请完成核心编码与自测。",
        mdPreviewMode: false,
        targetScope: payload.targetScope === "selected" ? "selected" : "all",
        targetStudents: Array.isArray(payload.targetStudents) ? payload.targetStudents.slice() : [],
        knowledgePointIds: Array.isArray(payload.knowledgePointIds) ? payload.knowledgePointIds.slice() : [],
        syncSiblingIds: prevSibs.slice(),
        attachments: Array.isArray(payload.attachments) ? payload.attachments.slice() : []
      };
      if (state.teacherView !== "publish") {
        state.editingAssignmentId = null;
      }
      resetInlineReviewState();
      state.lastDraftedByAssistant = true;
      state.teacherView = "publish";
      state.modal = null;
      card.executed = true;
      card.statusTag = "已执行";
      collab.phase = "idle";
      renderApp();
      scrollAssistantChatToBottom();
      showToast("已将组题方案填入作业表单");
      return;
    }

    if (card.kind === "syllabus") {
      var sylRes = commitSyllabusPlansToDrafts(course, payload.syllabusName, payload.plans || []);
      card.executed = true;
      card.statusTag = "已执行";
      collab.phase = "idle";
      resetInlineReviewState();
      state.teacherView = "course";
      state.courseSubTab = "assignments";
      state.publishStatusFilter = "all";
      renderApp();
      scrollAssistantChatToBottom();
      showToast("已生成 " + (sylRes ? sylRes.createdIds.length : 0) + " 项待发布实验草稿");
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
      text: (effectRes && effectRes.replyText) || "收到，已按您的指令同步更新。",
      actions: (effectRes && effectRes.actions) || [],
      proposalCard: (effectRes && effectRes.proposalCard) || null
    });
    renderApp();
    focusCourseAssistantPanel(false);
    var toastMsg = (opts && opts.toastText) || (effectRes && effectRes.toastText) || "";
    if (toastMsg) showToast(toastMsg);
  }

  function buildGradebookRiskSummaryData(course) {
    var data = buildCourseGradebookData(course);
    var scoped = data.rows;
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
    return {
      className: getCourseClassName(course),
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
    var targetAssign =
      assignment && assignment.courseId === course.id ? assignment : getSelectedAssignment();
    if (targetAssign && targetAssign.courseId !== course.id) {
      targetAssign = getCourseAssignments(course.id)[0] || null;
    }

    var reviewingRow = null;
    if (state.teacherView === "assignment" && targetAssign && state.reviewingStudentId) {
      reviewingRow =
        buildUnifiedStudentRows(targetAssign).all.find(function (r) {
          return r.studentId === state.reviewingStudentId;
        }) || null;
    }

    var focusLabel = "作业管理";
    if (state.teacherView === "publish") {
      focusLabel = state.editingAssignmentId ? "编辑实验草稿" : "布置作业";
    } else if (state.teacherView === "assignment" && reviewingRow) {
      focusLabel = "正在审阅：" + reviewingRow.name;
    } else if (state.teacherView === "assignment" && targetAssign) {
      var aShort = targetAssign.title.split("：")[0] || targetAssign.title.slice(0, 12);
      focusLabel = "《" + aShort + "》批改";
    } else if (state.courseSubTab === "analytics") {
      focusLabel = "班级学情";
    } else if (state.courseSubTab === "gradebook") {
      focusLabel = "成绩汇总";
    } else if (state.courseSubTab === "knowledge" || state.courseSubTab === "qa" || state.courseSubTab === "materials") {
      focusLabel = "课程知识库";
    } else if (state.courseSubTab === "classes") {
      focusLabel = "班级名单";
    }

    var chatMsgsHtml = (ast.teacherChat || [])
      .map(function (msg) {
        var isTeacher = msg.role === "teacher";
        var actionsHtml = "";
        var proposalHtml = "";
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
          if (msg.proposalCard) {
            var pCard = msg.proposalCard;
            var pBullets = (pCard.bullets || [])
              .map(function (b) {
                return "<li>" + escapeHtml(String(b || "").replace(/\*\*/g, "")) + "</li>";
              })
              .join("");
            proposalHtml =
              '<div class="ta-proposal-card' +
              (pCard.executed ? " is-executed" : "") +
              '">' +
              '  <div class="ta-proposal-head">' +
              "    <span>" +
              escapeHtml(pCard.title || "待确认方案") +
              "</span>" +
              '    <span class="badge ' +
              (pCard.executed ? "active" : "info") +
              '" style="font-size:10.5px;padding:1px 7px">' +
              escapeHtml(pCard.statusTag || (pCard.executed ? "已执行" : "待确认")) +
              "</span>" +
              "  </div>" +
              '  <ul class="ta-proposal-list">' +
              pBullets +
              "  </ul>" +
              '  <button type="button" class="primary full ta-proposal-exec-btn" data-action="ta-execute-proposal" data-proposal-id="' +
              escapeHtml(pCard.id) +
              '"' +
              (pCard.executed ? " disabled" : "") +
              ">" +
              escapeHtml(pCard.executed ? pCard.executedLabel || "✓ 已执行" : pCard.buttonLabel || "确认执行") +
              "</button>" +
              "</div>";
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
            ? '  <div class="node-trigger-tag">节点联动 · ' + escapeHtml(msg.nodeLabel) + "</div>"
            : "") +
          '  <div class="mono" style="font-size:10.5px;opacity:0.7;margin-bottom:4px">' +
          (isTeacher ? "主讲教师" : "教学助教") +
          " · " +
          escapeHtml(msg.time || "刚刚") +
          "</div>" +
          (isTeacher
            ? '<div style="white-space:pre-wrap">' + escapeHtml(msg.text) + "</div>"
            : renderRichMarkdown(msg.text)) +
          proposalHtml +
          actionsHtml +
          "</div>"
        );
      })
      .join("");

    var collab = getCourseCollabState(course);
    var quickChips = [];
    if (state.teacherView === "assignment" && reviewingRow) {
      quickChips = [
        {
          label: "剖析" + reviewingRow.name + "的代码与过程",
          prompt: "请结合源码行号与对话轮次剖析" + reviewingRow.name + "的代码实现与过程"
        },
        {
          label: "生成" + reviewingRow.name + "的当面抽问题",
          prompt: "请给" + reviewingRow.name + "生成 2 道针对源码的当面抽查追问题"
        }
      ];
    } else if (collab.phase === "grading_ask" || collab.phase === "grading_proposal") {
      quickChips = [
        { label: "均衡尺度：0对话不扣分但标复核", prompt: "按均衡尺度，未释放内存扣分，0对话不扣分但标复核" },
        { label: "严控内存：未释放最高65分", prompt: "严控内存泄漏，未释放动态内存最高不超过 65 分，0对话不扣分但标复核" },
        { label: "纯看代码，不看对话过程", prompt: "纯看代码质量，不参考过程对话轮数" }
      ];
    } else if (collab.phase === "compose_ask") {
      quickChips = [
        { label: "按薄弱点出 2 道题定向给薄弱生", prompt: "按薄弱知识点出 2 道题，定向发给薄弱学生" },
        { label: "按最新课件出 2 道常规题发全班", prompt: "按最新课件出 2 道常规题发给全班" }
      ];
    } else if (collab.phase === "compose_proposal") {
      var isSelScope = collab.composeSpec && collab.composeSpec.targetScope === "selected";
      quickChips = [
        { label: "补充禁用 STL 容器要求", prompt: "补充禁用 STL 容器要求，要求手写节点" },
        { label: "增加到 3 道题", prompt: "增加到 3 道题" },
        isSelScope
          ? { label: "改为全班发放", prompt: "改为全班发放" }
          : { label: "定向发给薄弱学生", prompt: "改为定向发给薄弱学生" }
      ];
    } else if (collab.phase === "syllabus_proposal") {
      quickChips = [
        { label: "课时紧，合并精简为 3 次实验", prompt: "课时紧，合并精简为 3 次实验" },
        { label: "保留 4 次，强化内存安全要求", prompt: "保留 4 次实验，强化内存安全与边界检查要求" }
      ];
    } else if (collab.phase === "analytics_ask") {
      quickChips = [
        { label: "为薄弱生拟定向补练题", prompt: "为上述薄弱学生拟一套定向补练实验题" },
        { label: "生成下节课 10 分钟讲评提纲", prompt: "生成下节课 10 分钟课堂讲评提纲" }
      ];
    } else if (state.teacherView === "publish") {
      quickChips = [
        { label: "按薄弱点出 2 道题", prompt: "按薄弱知识点出 2 道题" },
        { label: "补充禁用 STL 容器说明", prompt: "补充禁用 STL 容器说明，要求手写节点" }
      ];
    } else if (state.teacherView === "assignment") {
      quickChips = [
        { label: "均衡尺度：0对话不扣分但标复核", prompt: "按均衡尺度，0对话不扣分但标复核" },
        { label: "未释放内存最高 68 分", prompt: "未释放动态内存最高不超过 68 分，0对话不扣分但标复核" }
      ];
    } else if (state.courseSubTab === "analytics") {
      quickChips = [
        { label: "为薄弱生拟定向补练题", prompt: "结合本课薄弱知识点出 2 道题定向发给薄弱学生" },
        { label: "生成下节课讲评提纲", prompt: "生成下节课 10 分钟课堂讲评提纲" }
      ];
    } else if (state.courseSubTab === "knowledge" || state.courseSubTab === "qa" || state.courseSubTab === "materials") {
      quickChips = [
        { label: "按当前课件出 2 道题", prompt: "结合本课最新课件出 2 道常规题" },
        { label: "拆解大纲实验草稿计划", prompt: "读取大纲并拆解本学期实验草稿计划" }
      ];
    } else if (state.courseSubTab === "gradebook") {
      quickChips = [
        { label: "汇总缺交与待定分学生", prompt: "汇总当前班级的已截止缺交（计 0 分）与待定分学生" },
        { label: "查看等权均分概况", prompt: "分析当前班级的已截止等权均分与待定分作业进展" }
      ];
    } else {
      quickChips = [
        { label: "按当前课件出 2 道题", prompt: "结合本课最新课件出 2 道常规题" },
        { label: "拆解大纲实验草稿计划", prompt: "读取大纲并拆解本学期实验草稿计划" }
      ];
    }

    var quickBtnsHtml = quickChips
      .slice(0, 3)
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
      '<aside class="assistant-quiet-panel' +
      (state.assistantHighlighted ? " is-highlighted" : "") +
      '" aria-label="教学助教对话面板">' +
      '  <div class="assistant-quiet-head">' +
      '    <div><strong>教学助教</strong> <span class="muted" style="font-size:12px">· ' +
      escapeHtml(focusLabel) +
      "</span></div>" +
      '    <button type="button" class="ghost compact-btn" data-action="assistant-reset-chat">清空</button>' +
      "  </div>" +
      '  <div class="assistant-quiet-stream" id="assistant-chat-stream">' +
      chatMsgsHtml +
      "  </div>" +
      '  <div class="assistant-drawer-quick">' +
      quickBtnsHtml +
      "  </div>" +
      '  <div class="assistant-drawer-composer">' +
      '    <textarea id="assistant-chat-input" rows="2" style="flex:1;min-width:0" placeholder="输入教学指令或直接追问...">' +
      escapeHtml(state.assistantChatInput || "") +
      "</textarea>" +
      '    <button type="button" class="primary compact-primary" data-action="assistant-send-msg">发送</button>' +
      "  </div>" +
      "</aside>"
    );
  }

  function getCourseRosterRecords(course) {
    if (!course) return [];
    var clsLabel = getCourseClassName(course);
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
        className: stu.className || clsLabel,
        joinedAt: stu.joinedAt || "已进班",
        submittedTasksCount: stu.submittedTasksCount || 0,
        hasJoinedCode: true,
        source: "班级码已进班",
        allocatedTokens: stu.allocatedTokens !== undefined ? Number(stu.allocatedTokens) : 10000000,
        usedTokens: stu.usedTokens !== undefined ? Number(stu.usedTokens) : 0,
        claimStatus: stu.claimStatus || "claimed"
      };
      order.push(byKey[k]);
    });
    (course.rosterWhitelist || []).forEach(function (wl) {
      var k = wl.studentNo || wl.name;
      if (!k) return;
      if (byKey[k]) {
        byKey[k].source = wl.source || "教务名单导入";
        if (wl.allocatedTokens !== undefined && byKey[k].allocatedTokens === undefined) {
          byKey[k].allocatedTokens = Number(wl.allocatedTokens);
        }
      } else {
        byKey[k] = {
          studentNo: wl.studentNo || "",
          name: wl.name || "未知学生",
          className: wl.className || clsLabel,
          joinedAt: "",
          submittedTasksCount: 0,
          hasJoinedCode: !!joinedSet[k],
          source: wl.source || "教务名单导入",
          allocatedTokens: wl.allocatedTokens !== undefined ? Number(wl.allocatedTokens) : 10000000,
          usedTokens: wl.usedTokens !== undefined ? Number(wl.usedTokens) : 0,
          claimStatus: wl.claimStatus || "pending_claim"
        };
        order.push(byKey[k]);
      }
    });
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

  function buildStudentAnalyticsRows(course) {
    var kps = getCourseKnowledgePoints(course);
    var roster = getCourseRosterRecords(course);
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
        var extraViews = (kp.extraViewsByNo && kp.extraViewsByNo[stu.studentNo]) || 0;
        var extraAsks = (kp.extraAsksByNo && kp.extraAsksByNo[stu.studentNo]) || 0;
        var personalViews = (!stu.hasJoinedCode ? 0 : 2 + ((idx + kIdx * 2) % 6) + (isWeakForStu ? 3 : 0)) + extraViews;
        var personalAsks = (!stu.hasJoinedCode ? 0 : 1 + ((idx + kIdx) % 4) + (isWeakForStu ? 2 : 0)) + extraAsks;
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
      "\n\n## 提交与工程自查\n- 在实验工作区中独立完成编写、编译与边界自测\n- 提交前确认无内存泄漏与未处理空指针";

    var firstTitle = list[0] ? list[0].title.replace(/[（(].*?[）)]/g, "").slice(0, 16) : cleanCourseTitle(course.name);
    var prefixTitle = (opts && opts.titlePrefix) || ("专题强化：" + firstTitle);
    var targetScope = (opts && opts.targetScope) || "all";
    var targetStudents = Array.isArray(opts && opts.targetStudents) ? opts.targetStudents.slice() : [];

    state.editingAssignmentId = null;
    state.publishDraft = {
      title: prefixTitle + (list.length > 1 ? "等 " + list.length + " 项" : ""),
      deadline: baseDraft.deadline,
      descriptionMd: normalizedMd,
      mdPreviewMode: false,
      targetScope: targetScope,
      targetStudents: targetStudents,
      knowledgePointIds: list.map(function (k) { return k.id; }),
      syncSiblingIds: [],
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

  /* ==================== Teacher Level 2: 单班三栏工作台左栏导航 ==================== */
  function renderCourseLeftSidebar(course) {
    if (!course) return "";
    var list = getCourseAssignments(course.id);
    var ast = getCourseAssistant(course);
    var mats = ast.materials || [];
    var kps = getCourseKnowledgePoints(course);
    var roster = getCourseRosterRecords(course);
    var closedCnt = list.filter(function (a) {
      return a.status === "closed";
    }).length;
    var className = getCourseClassName(course);
    var subjectName = getCourseSubject(course);
    var classCode = getCourseClassCode(course);

    var subTab = state.courseSubTab || "assignments";
    if (subTab === "qa" || subTab === "materials") {
      subTab = "knowledge";
    }
    var isAssignMenuActive =
      state.teacherView === "publish" ||
      state.teacherView === "assignment" ||
      (state.teacherView === "course" && subTab === "assignments");

    var navItems = [
      { key: "assignments", label: "作业管理", count: String(list.length), active: isAssignMenuActive },
      { key: "analytics", label: "班级学情", count: kps.length + " 点", active: state.teacherView === "course" && subTab === "analytics" },
      { key: "gradebook", label: "成绩汇总", count: closedCnt + " 项", active: state.teacherView === "course" && subTab === "gradebook" },
      { key: "knowledge", label: "课程知识库", count: String(mats.length), active: state.teacherView === "course" && subTab === "knowledge" },
      { key: "classes", label: "班级名单", count: roster.length + " 人", active: state.teacherView === "course" && subTab === "classes" }
    ];

    return (
      '<aside class="course-left-nav" aria-label="班级工作台导航">' +
      '  <button type="button" class="nav-back-btn" data-action="back-to-courses">← 全部班级</button>' +
      '  <div class="class-nav-identity">' +
      '    <strong class="class-nav-title">' +
      escapeHtml(className) +
      "</strong>" +
      '    <span class="class-nav-subject">' +
      escapeHtml(subjectName) +
      "</span>" +
      '    <div class="class-nav-code-bar">' +
      '      <span>班级码 <code>' +
      escapeHtml(classCode) +
      "</code></span>" +
      '      <button type="button" data-action="copy-text" data-copy="' +
      escapeHtml(buildClassInviteText(course)) +
      '">复制</button>' +
      "    </div>" +
      "  </div>" +
      '  <nav class="course-nav-menu" aria-label="班级功能菜单">' +
      navItems
        .map(function (it) {
          return (
            '<button type="button" class="course-nav-link' +
            (it.active ? " active" : "") +
            '" data-action="switch-course-subtab" data-subtab="' +
            it.key +
            '">' +
            "<span>" +
            escapeHtml(it.label) +
            "</span>" +
            '<span class="nav-count mono">' +
            escapeHtml(it.count) +
            "</span>" +
            "</button>"
          );
        })
        .join("") +
      "  </nav>" +
      "</aside>"
    );
  }

  function renderTeacherCourseSpace() {
    var course = getCourse(state.selectedCourseId);
    var list = getCourseAssignments(course.id);
    var joinedCnt = course.joinedCount || 0;
    var subTab = state.courseSubTab || "assignments";
    if (subTab === "qa" || subTab === "materials") {
      subTab = "knowledge";
      state.courseSubTab = "knowledge";
    }
    if (["assignments", "analytics", "gradebook", "knowledge", "classes"].indexOf(subTab) === -1) {
      subTab = "assignments";
      state.courseSubTab = "assignments";
    }

    if (subTab === "analytics") {
      return renderCourseAnalyticsPanel(course);
    }
    if (subTab === "gradebook") {
      return renderCourseGradebookPanel(course);
    }
    if (subTab === "knowledge") {
      return renderCourseKnowledgePanel(course);
    }
    if (subTab === "classes") {
      return renderCourseClassesPanel(course);
    }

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
        ? '<tr><td colspan="5" class="muted">本班当前筛选条件下暂无作业，可点击右上角「＋ 布置作业」或由教学大纲拆解实验计划。</td></tr>'
        : filtered
            .map(function (a) {
              var info = getAssignmentLifecycleInfo(a);
              var isDraft = info.stage === "draft";
              var attCount = (a.attachments || []).length;
              var dlText = a.deadline || "未设";
              var titleAction = isDraft ? "edit-draft-assignment" : "open-assignment-detail";
              var isTargetedAssign = a.targetScope === "selected" && Array.isArray(a.targetStudents) && a.targetStudents.length > 0;
              var subCnt = a.submittedCount || 0;
              var linkedCnt = isTargetedAssign ? a.targetStudents.length : a.linkedCount || joinedCnt;
              var draftSubCnt = a.draftCount || 0;
              var subLineDesc = (attCount > 0 ? attCount + " 附件 · " : "") + (a.description || "");
              var dotCls =
                info.stage === "draft"
                  ? "dot-gray"
                  : info.stage === "collecting"
                  ? "dot-blue"
                  : info.stage === "grading"
                  ? "dot-amber"
                  : "dot-green";
              var statusText = info.stage === "completed" ? "已批完" : info.label;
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
                  '">编辑 / 延期</button>' +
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
              rowActionsHtml +=
                '<button type="button" class="danger-ghost-btn compact-btn" data-action="open-delete-assignment-modal" data-assignment-id="' +
                escapeHtml(a.id) +
                '">删除</button>';
              return (
                "<tr>" +
                '  <td style="max-width:250px">' +
                '    <div class="flex-gap" style="margin-bottom:3px;flex-wrap:nowrap;max-width:250px">' +
                (a.weekLabel ? '<span class="badge" style="font-size:10.5px;flex-shrink:0">' + escapeHtml(a.weekLabel) + "</span>" : "") +
                (isTargetedAssign ? '<span class="badge info" style="font-size:10.5px;flex-shrink:0">定向 ' + a.targetStudents.length + " 人</span>" : "") +
                '      <button type="button" class="table-title-btn" style="max-width:210px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:left" title="' +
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
                '    <span class="status-dot-label"><i class="' +
                dotCls +
                '"></i>' +
                escapeHtml(statusText) +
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

    var bodyCardHtml =
      list.length === 0
        ? '<div class="clean-card" style="padding:24px;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap">' +
          '  <div style="max-width:480px">' +
          '    <strong style="font-size:15px">刚建好新班？上传大纲一键拆出整学期实验计划</strong>' +
          '    <p class="muted" style="margin:6px 0 0;font-size:13px;line-height:1.55">由教学大纲拆解出 4 项待发布实验草稿，不直接推送学生，可随本班进度逐个编辑并发布。</p>' +
          "  </div>" +
          '  <div class="inline-actions">' +
          '    <button type="button" class="outline compact-btn" data-action="assistant-import-syllabus">从教学大纲拆解实验计划</button>' +
          '    <button type="button" class="primary compact-primary" data-action="open-publish-modal">＋ 手动新建作业</button>' +
          "  </div>" +
          "</div>"
        : '<div class="clean-card" id="publish-table-panel">' +
          '  <div class="clean-card-toolbar">' +
          '    <div class="ph-sorts" role="tablist" aria-label="作业生命周期筛选">' +
          '      <button type="button" class="ph-sort' +
          (state.publishStatusFilter === "all" ? " active" : "") +
          '" data-action="publish-status-filter" data-status="all">全部 (' +
          list.length +
          ")</button>" +
          '      <button type="button" class="ph-sort' +
          (state.publishStatusFilter === "draft" ? " active" : "") +
          '" data-action="publish-status-filter" data-status="draft">待发布 (' +
          draftCnt +
          ")</button>" +
          '      <button type="button" class="ph-sort' +
          (state.publishStatusFilter === "collecting" ? " active" : "") +
          '" data-action="publish-status-filter" data-status="collecting">收集中 (' +
          collectingCnt +
          ")</button>" +
          '      <button type="button" class="ph-sort' +
          (state.publishStatusFilter === "grading" ? " active" : "") +
          '" data-action="publish-status-filter" data-status="grading">待批改 (' +
          gradingCnt +
          ")</button>" +
          '      <button type="button" class="ph-sort' +
          (state.publishStatusFilter === "completed" ? " active" : "") +
          '" data-action="publish-status-filter" data-status="completed">已批完 (' +
          completedCnt +
          ")</button>" +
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
          "</div>";

    return (
      "<div>" +
      '  <div class="clean-page-head">' +
      "    <div>" +
      "      <h2>作业管理</h2>" +
      '      <p class="muted">' +
      escapeHtml(getCourseClassName(course)) +
      " · " +
      escapeHtml(getCourseSubject(course)) +
      " · " +
      formatNumber(joinedCnt) +
      " 名学生已加入</p>" +
      "    </div>" +
      '    <div class="inline-actions">' +
      '      <button type="button" class="primary" data-action="open-publish-modal">＋ 布置作业</button>' +
      "    </div>" +
      "  </div>" +
      bodyCardHtml +
      "</div>"
    );
  }

  function renderCourseAnalyticsPanel(course) {
    var kps = getCourseKnowledgePoints(course);
    var ast = getCourseAssistant(course);
    var matCount = (ast.materials && ast.materials.length) || 0;
    var className = getCourseClassName(course);

    var qaLogs = getCourseQaLogs(course);
    var subMode =
      state.analyticsSubMode === "individual"
        ? "individual"
        : state.analyticsSubMode === "qa_logs"
        ? "qa_logs"
        : "overall";
    var weakKps = kps.filter(function (kp) {
      return !!kp.isWeak;
    });
    var totalViews = kps.reduce(function (acc, kp) {
      return acc + (kp.viewCount || 0);
    }, 0);
    var totalWikiViews = kps.reduce(function (acc, kp) {
      return acc + (kp.wikiViews || 0);
    }, 0);
    var totalAgentAsks = kps.reduce(function (acc, kp) {
      return acc + (kp.agentAsks || 0);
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
      return Math.max(mx, kp.viewCount || 0);
    }, 1);

    var pageHeadHtml =
      '<div class="clean-page-head">' +
      "  <div>" +
      "    <h2>班级学情</h2>" +
      '    <p class="muted">' +
      escapeHtml(className) +
      " · 交叉对照知识 Wiki 查阅频次、问答热度与代码掌握情况</p>" +
      "  </div>" +
      '  <div class="inline-actions">' +
      '    <button type="button" class="outline compact-btn" data-action="ta-diagnose-analytics">让助教诊断并商量补练 →</button>' +
      '    <button type="button" class="outline compact-btn" data-action="export-analytics-pdf">导出报告 PDF</button>' +
      '    <button type="button" class="primary" data-action="compose-from-weak-kps">按薄弱点组题</button>' +
      "  </div>" +
      "</div>";

    var kpiStripHtml =
      '<div class="flat-kpi-strip">' +
      '  <div class="flat-kpi-cell">' +
      '    <div class="muted" style="font-size:12px">已解析知识点</div>' +
      '    <strong class="mono" style="font-size:21px;display:block;margin-top:4px">' +
      kps.length +
      "</strong>" +
      '    <span class="muted" style="font-size:11.5px">源自 ' +
      matCount +
      " 份知识文件</span>" +
      "  </div>" +
      '  <div class="flat-kpi-cell">' +
      '    <div class="muted" style="font-size:12px">查阅与问答总频次</div>' +
      '    <strong class="mono" style="font-size:21px;display:block;margin-top:4px">' +
      formatNumber(totalViews) +
      "</strong>" +
      '    <span class="muted" style="font-size:11.5px">Wiki ' +
      totalWikiViews +
      " · 问答 " +
      totalAgentAsks +
      "</span>" +
      "  </div>" +
      '  <div class="flat-kpi-cell">' +
      '    <div class="muted" style="font-size:12px">平均知识点掌握率</div>' +
      '    <strong class="mono" style="font-size:21px;display:block;margin-top:4px">' +
      avgMastery +
      "%</strong>" +
      '    <span class="muted" style="font-size:11.5px">代码规范、边界与内存安全</span>' +
      "  </div>" +
      '  <div class="flat-kpi-cell">' +
      '    <div class="muted" style="font-size:12px">重点薄弱知识点</div>' +
      '    <strong class="mono" style="font-size:21px;display:block;margin-top:4px;color:' +
      (weakKps.length > 0 ? "#b42318" : "#16a34a") +
      '">' +
      weakKps.length +
      "</strong>" +
      '    <span class="muted" style="font-size:11.5px">' +
      (weakKps.length > 0 ? "高查阅低掌握，建议巩固" : "本班整体掌握稳定") +
      "</span>" +
      "  </div>" +
      "</div>";

    var cardToolbarHtml =
      '<div class="clean-card-toolbar">' +
      '  <div class="ph-sorts" role="tablist" aria-label="班级学情视角切换">' +
      '    <button type="button" class="ph-sort' +
      (subMode === "overall" ? " active" : "") +
      '" data-action="set-analytics-submode" data-analytics-view="overall" data-mode="overall">总体知识点学情</button>' +
      '    <button type="button" class="ph-sort' +
      (subMode === "individual" ? " active" : "") +
      '" data-action="set-analytics-submode" data-analytics-view="individual" data-mode="individual">学生个人学情</button>' +
      '    <button type="button" class="ph-sort' +
      (subMode === "qa_logs" ? " active" : "") +
      '" data-action="set-analytics-submode" data-analytics-view="qa_logs" data-mode="qa_logs">助教答疑记录 (' +
      qaLogs.length +
      ")</button>" +
      "  </div>" +
      (subMode === "individual"
        ? '<div class="toolbar-search-box">' +
          '  <input id="analytics-search-input" placeholder="搜索姓名 / 学号" value="' +
          escapeHtml(state.analyticsSearch || "") +
          '">' +
          '  <button type="button" class="outline" data-action="analytics-search-btn">搜索</button>' +
          "</div>"
        : subMode === "qa_logs"
        ? '<span class="muted" style="font-size:12px">学生答疑室实时回流 · 识别讲义盲区并补充课件或加练</span>'
        : '<span class="muted" style="font-size:12px">按薄弱表现筛选并直接发起针对性练习</span>') +
      "</div>";

    if (subMode === "qa_logs") {
      var curQaFilter = state.qaLogFilter || "all";
      if (["all", "kb_gap", "high_freq"].indexOf(curQaFilter) === -1) {
        curQaFilter = "all";
        state.qaLogFilter = "all";
      }
      var kbGapCnt = qaLogs.filter(function (l) {
        return l.status === "kb_gap";
      }).length;
      var highFreqCnt = qaLogs.filter(function (l) {
        return l.status === "high_freq";
      }).length;
      var visibleQaLogs = qaLogs.filter(function (l) {
        if (curQaFilter === "all") return true;
        return l.status === curQaFilter;
      });
      var qaLogCardsHtml =
        visibleQaLogs.length === 0
          ? '<div class="empty-state" style="padding:28px 16px">当前筛选下暂无学生答疑记录。</div>'
          : visibleQaLogs
              .map(function (log) {
                var statusCls =
                  log.status === "kb_gap" ? "is-kb-gap" : log.status === "high_freq" ? "is-high-freq" : "is-answered";
                var statusText =
                  log.status === "kb_gap" ? "建议补充讲义" : log.status === "high_freq" ? "高频卡点" : "已解答";
                var modeLabel = log.mode === "direct" ? "直接解答" : "启发引导";
                return (
                  '<article class="qa-log-card ' +
                  (log.status === "kb_gap" ? "is-kb-gap" : log.status === "high_freq" ? "is-high-freq" : "") +
                  '">' +
                  '  <div class="qa-log-head">' +
                  '    <div class="qa-log-meta">' +
                  "      <strong>" +
                  escapeHtml(log.studentName || "学生") +
                  "</strong>" +
                  '      <span class="mono">' +
                  escapeHtml(log.studentNo || "") +
                  "</span>" +
                  "      <span>· " +
                  escapeHtml(log.askedAt || "刚刚") +
                  "</span>" +
                  '      <span class="qa-log-kp-pill">' +
                  escapeHtml((log.knowledgePoint || "课程知识点") + (log.sourceDocTitle ? " · " + log.sourceDocTitle : "")) +
                  "</span>" +
                  '      <span class="badge">' +
                  modeLabel +
                  "</span>" +
                  "    </div>" +
                  '    <span class="qa-log-status ' +
                  statusCls +
                  '">' +
                  statusText +
                  "</span>" +
                  "  </div>" +
                  '  <div class="qa-log-qa-box">' +
                  '    <div class="qa-log-question"><strong>学生提问：</strong>' +
                  escapeHtml(log.question || "") +
                  "</div>" +
                  '    <div class="qa-log-answer"><strong>助教回复摘要：</strong>' +
                  escapeHtml(log.answerSummary || "") +
                  "</div>" +
                  (log.teacherHint
                    ? '    <div class="qa-log-hint"><strong>教学迭代建议：</strong>' +
                      escapeHtml(log.teacherHint) +
                      "</div>"
                    : "") +
                  "  </div>" +
                  '  <div class="qa-log-actions">' +
                  '    <button type="button" class="outline compact-btn" data-action="qa-jump-kb" data-log-id="' +
                  escapeHtml(log.id) +
                  '">补充课件知识库 →</button>' +
                  '    <button type="button" class="primary compact-primary" data-action="qa-ask-ta-drill" data-log-id="' +
                  escapeHtml(log.id) +
                  '">针对卡点让助教组题 →</button>' +
                  "  </div>" +
                  "</article>"
                );
              })
              .join("");

      return (
        "<div>" +
        pageHeadHtml +
        kpiStripHtml +
        '<div class="clean-card" style="padding:14px">' +
        cardToolbarHtml +
        '  <div class="qa-log-filter-bar">' +
        '    <div class="qa-log-filter-pills" role="tablist" aria-label="答疑记录筛选">' +
        '      <button type="button" class="qa-log-filter-pill' +
        (curQaFilter === "all" ? " active" : "") +
        '" data-action="set-qa-log-filter" data-filter="all">全部 (' +
        qaLogs.length +
        ")</button>" +
        '      <button type="button" class="qa-log-filter-pill' +
        (curQaFilter === "kb_gap" ? " active" : "") +
        '" data-action="set-qa-log-filter" data-filter="kb_gap">建议补充讲义 (' +
        kbGapCnt +
        ")</button>" +
        '      <button type="button" class="qa-log-filter-pill' +
        (curQaFilter === "high_freq" ? " active" : "") +
        '" data-action="set-qa-log-filter" data-filter="high_freq">高频卡点 (' +
        highFreqCnt +
        ")</button>" +
        "    </div>" +
        '    <span class="muted" style="font-size:12px">共记录 ' +
        qaLogs.length +
        " 条学生提问（实时同步自学生端助教答疑室）</span>" +
        "  </div>" +
        '  <div class="qa-log-list">' +
        qaLogCardsHtml +
        "  </div>" +
        "</div>" +
        "</div>"
      );
    }

    if (subMode === "overall") {
      if (kps.length === 0) {
        return (
          "<div>" +
          pageHeadHtml +
          '<div class="clean-card" style="padding:24px;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap">' +
          '  <div><strong style="font-size:14.5px">暂未解析课件知识点</strong><p class="muted" style="margin:4px 0 0;font-size:13px">前往「课程知识库」上传 PPT / PDF / Markdown 文件，系统将自动解析静态知识 Wiki 与学情维度。</p></div>' +
          '  <button type="button" class="primary compact-primary" data-action="switch-course-subtab" data-subtab="knowledge">去上传知识文件 →</button>' +
          "</div>" +
          "</div>"
        );
      }

      var kpRowsHtml = kps
        .map(function (kp) {
          var vCount = kp.viewCount || 0;
          var wViews = kp.wikiViews || 0;
          var aAsks = kp.agentAsks || 0;
          var freqPct = Math.max(12, Math.round((vCount / Math.max(maxKpViews, 1)) * 100));
          var mPct = kp.masteryPct || 0;
          var mCls = mPct >= 80 ? "high" : mPct >= 65 ? "mid" : "low";
          var weakStuCnt = (kp.weakStudentNos || []).length;

          return (
            "<tr>" +
            '  <td style="padding:10px 10px">' +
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
            '  <td style="padding:10px 10px;width:124px">' +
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
            '  <td style="padding:10px 10px">' +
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
            '  <td style="padding:10px 10px;white-space:nowrap">' +
            (kp.isWeak
              ? '<span class="status-dot-label"><i class="dot-amber"></i>重点薄弱 · ' + weakStuCnt + "人</span>"
              : '<span class="status-dot-label"><i class="dot-green"></i>掌握良好</span>') +
            "  </td>" +
            '  <td class="act-col" style="padding:10px 10px;white-space:nowrap">' +
            '    <button type="button" class="outline compact-btn" data-action="compose-from-single-kp" data-kp-id="' +
            escapeHtml(kp.id) +
            '">按此点组题</button>' +
            "  </td>" +
            "</tr>"
          );
        })
        .join("");

      return (
        "<div>" +
        pageHeadHtml +
        kpiStripHtml +
        '<div class="clean-card">' +
        cardToolbarHtml +
        '  <div class="table-scroll">' +
        '    <table class="data-table">' +
        "      <thead>" +
        "        <tr>" +
        '          <th style="padding:10px 10px">章节 / 知识点</th>' +
        '          <th style="padding:10px 10px;white-space:nowrap">查看与问答频次</th>' +
        '          <th style="padding:10px 10px">知识点掌握情况</th>' +
        '          <th style="padding:10px 10px;white-space:nowrap">诊断状态</th>' +
        '          <th class="act-col" style="padding:10px 10px;white-space:nowrap">操作</th>' +
        "        </tr>" +
        "      </thead>" +
        "      <tbody>" +
        kpRowsHtml +
        "      </tbody>" +
        "    </table>" +
        "  </div>" +
        "</div>" +
        "</div>"
      );
    }

    var stuRows = buildStudentAnalyticsRows(course);
    var qAna = (state.analyticsSearch || "").trim().toLowerCase();
    var filteredStuRows = stuRows.filter(function (sr) {
      if (!qAna) return true;
      return (sr.name + " " + sr.studentNo).toLowerCase().indexOf(qAna) !== -1;
    });

    var stuRowsHtml =
      filteredStuRows.length === 0
        ? '<tr><td colspan="6" class="muted">当前筛选条件下暂无学生个人学情记录。</td></tr>'
        : filteredStuRows
            .map(function (sr) {
              var masteryCellHtml = !sr.hasJoinedCode
                ? '<span class="status-dot-label"><i class="dot-amber"></i>待进班</span>'
                : '<div class="mastery-bar-wrap" style="min-width:90px">' +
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
                ? '<span class="muted" style="font-size:12px">输班级码进班后采集</span>'
                : sr.weakItems.length === 0
                ? '<span class="status-dot-label"><i class="dot-green"></i>掌握稳定</span>'
                : sr.weakItems
                    .map(function (wi) {
                      return '<span class="badge warning" style="margin:2px 4px 2px 0">' + escapeHtml(wi.kp.title.slice(0, 12)) + "</span>";
                    })
                    .join("");

              return (
                "<tr>" +
                '  <td style="padding:9px 8px;font-weight:650">' +
                escapeHtml(sr.name) +
                "  </td>" +
                '  <td class="mono" style="padding:9px 8px;font-size:12px;white-space:nowrap">' +
                escapeHtml(sr.studentNo) +
                "  </td>" +
                '  <td class="mono" style="padding:9px 8px;font-size:12px;white-space:nowrap">' +
                (sr.hasJoinedCode
                  ? "共 " + sr.totalFreq + ' 次<div class="muted" style="font-size:11px">W' + sr.totalWiki + " / 问" + sr.totalAsks + "</div>"
                  : '<span class="muted">0 次</span>') +
                "</td>" +
                '  <td style="padding:9px 8px">' +
                masteryCellHtml +
                "</td>" +
                '  <td style="padding:9px 8px">' +
                weakDescHtml +
                "</td>" +
                '  <td class="act-col" style="padding:9px 8px;white-space:nowrap">' +
                '    <button type="button" class="outline compact-btn" data-action="open-student-analytics-modal" data-student-no="' +
                escapeHtml(sr.studentNo) +
                '">个人报告</button>' +
                "  </td>" +
                "</tr>"
              );
            })
            .join("");

    return (
      "<div>" +
      pageHeadHtml +
      kpiStripHtml +
      '<div class="clean-card">' +
      cardToolbarHtml +
      '  <div class="table-scroll">' +
      '    <table class="data-table">' +
      "      <thead>" +
      "        <tr>" +
      '          <th style="padding:9px 8px">学生</th>' +
      '          <th style="padding:9px 8px">学号</th>' +
      '          <th style="padding:9px 8px;white-space:nowrap">查阅与问答</th>' +
      '          <th style="padding:9px 8px">掌握概况</th>' +
      '          <th style="padding:9px 8px">薄弱知识点</th>' +
      '          <th class="act-col" style="padding:9px 8px">操作</th>' +
      "        </tr>" +
      "      </thead>" +
      "      <tbody>" +
      stuRowsHtml +
      "      </tbody>" +
      "    </table>" +
      "  </div>" +
      "</div>" +
      "</div>"
    );
  }

  function renderCourseKnowledgePanel(course) {
    var ast = getCourseAssistant(course);
    var mats = ast.materials || [];
    var kps = getCourseKnowledgePoints(course);
    var kbQaLogsCount = getCourseQaLogs(course).length;
    var kbSuppHint =
      state.kbSupplementHint && state.kbSupplementHint.courseId === course.id ? state.kbSupplementHint : null;
    var selFile = state.selectedKbFile || "all";
    if (
      selFile !== "all" &&
      !mats.some(function (m) {
        return m.name === selFile;
      })
    ) {
      selFile = "all";
      state.selectedKbFile = "all";
    }

    var filteredKps =
      selFile === "all"
        ? kps
        : kps.filter(function (kp) {
            return kp.sourceMaterial === selFile;
          });

    var fileItemsHtml =
      '<div class="kb-file-item' +
      (selFile === "all" ? " active" : "") +
      '" role="button" tabindex="0" data-action="select-kb-file" data-file-name="all">' +
      "  <div>" +
      '    <strong style="font-size:13px">全部知识文件 (' +
      mats.length +
      ")</strong>" +
      '    <div class="muted" style="font-size:11.5px;margin-top:2px">共解析 ' +
      kps.length +
      " 个 Wiki 章节</div>" +
      "  </div>" +
      "</div>" +
      mats
        .map(function (m, idx) {
          var isAct = selFile === m.name;
          var linkedKpCnt = kps.filter(function (kp) {
            return kp.sourceMaterial === m.name;
          }).length;
          return (
            '<div class="kb-file-item' +
            (isAct ? " active" : "") +
            '" role="button" tabindex="0" data-action="select-kb-file" data-file-name="' +
            escapeHtml(m.name) +
            '">' +
            '  <div style="min-width:0;flex:1">' +
            '    <div style="font-size:12.5px;font-weight:600;word-break:break-word">' +
            escapeHtml(m.name) +
            "</div>" +
            '    <div class="muted" style="font-size:11px;margin-top:2px">' +
            escapeHtml((m.type || "课程文档") + (m.size ? " · " + m.size : "")) +
            " · " +
            linkedKpCnt +
            " 条 Wiki</div>" +
            "  </div>" +
            '  <button type="button" class="ghost compact-btn" style="height:24px;padding:0 6px;font-size:11px;flex-shrink:0" data-action="remove-course-material" data-mat-idx="' +
            idx +
            '">移除</button>' +
            "</div>"
          );
        })
        .join("");

    var wikiArticlesHtml =
      filteredKps.length === 0
        ? '<div class="muted" style="font-size:13px;padding:24px 0">该知识文件暂未解析出 Wiki 条目，或请点击左侧上传/拖拽课程文档。</div>'
        : filteredKps
            .map(function (kp) {
              return (
                '<article class="kb-wiki-article">' +
                '  <div class="flex-between" style="gap:10px;flex-wrap:wrap">' +
                "    <div>" +
                '      <div class="muted" style="font-size:11.5px">' +
                escapeHtml(kp.chapter || "课程章节") +
                "</div>" +
                '      <h4 style="margin:3px 0 0;font-size:15px;font-weight:700">' +
                escapeHtml(kp.title) +
                "</h4>" +
                "    </div>" +
                '    <button type="button" class="outline compact-btn" data-action="compose-from-single-kp" data-kp-id="' +
                escapeHtml(kp.id) +
                '">按此点组题</button>' +
                "  </div>" +
                '  <p style="margin:8px 0;font-size:13px;line-height:1.6;color:#334155">' +
                escapeHtml(kp.wikiSummary) +
                "</p>" +
                '  <div class="muted mono" style="font-size:11.5px">来源文件：' +
                escapeHtml(kp.sourceMaterial || "课程知识文档") +
                " · 查阅 " +
                (kp.viewCount || 0) +
                " 次（Wiki " +
                (kp.wikiViews || 0) +
                " · 问答 " +
                (kp.agentAsks || 0) +
                "）</div>" +
                "</article>"
              );
            })
            .join("");

    return (
      "<div>" +
      '  <div class="clean-page-head">' +
      "    <div>" +
      "      <h2>课程知识库</h2>" +
      '      <p class="muted">上传课件、实验指导或说明文档，自动构建 RAG 问答检索边界并同步生成静态知识 Wiki</p>' +
      "    </div>" +
      '    <div class="inline-actions">' +
      '      <input type="file" id="course-material-file" accept=".ppt,.pptx,.pdf,.md,.cpp,.py,.zip" style="display:none">' +
      '      <button type="button" class="outline compact-btn" data-action="open-qa-logs-from-kb">查看学生答疑记录 (' +
      kbQaLogsCount +
      ") →</button>" +
      '      <button type="button" class="primary" data-action="course-upload-material">＋ 上传知识文件</button>' +
      "    </div>" +
      "  </div>" +
      (kbSuppHint
        ? '  <div class="qa-log-hint" style="margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">' +
          '    <span><strong>待补充讲义提示：</strong>针对学生高频卡点「' +
          escapeHtml(kbSuppHint.kpTitle || "课程难点") +
          "」，建议补充或更新课件（参考：" +
          escapeHtml(kbSuppHint.sourceDocTitle || "新上传课件") +
          "）。</span>" +
          '    <button type="button" class="outline compact-btn" data-action="course-upload-material">立即上传补充课件</button>' +
          "  </div>"
        : "") +
      '  <div class="kb-master-detail">' +
      '    <div class="kb-file-sidebar">' +
      '      <div class="kb-mini-dropzone" id="courseware-dropzone" role="button" tabindex="0" data-action="course-upload-material">' +
      '        <strong style="display:block;font-size:12px;color:#334155">拖拽文件至此或点击上传</strong>' +
      '        <span style="font-size:11px">支持 PPT / PDF / Markdown</span>' +
      "      </div>" +
      fileItemsHtml +
      "    </div>" +
      '    <div class="kb-wiki-reader">' +
      '      <div class="flex-between" style="padding-bottom:14px;margin-bottom:16px;border-bottom:1px solid #eef1f6;flex-wrap:wrap;gap:10px">' +
      "        <div>" +
      '          <strong style="font-size:14.5px">' +
      (selFile === "all" ? "全部知识文件 · 静态知识 Wiki" : escapeHtml(selFile) + " · 解析 Wiki") +
      "</strong>" +
      '          <div class="muted" style="font-size:12px;margin-top:2px">学生端查阅讲义要点与向课程助教提问共用此文件来源</div>' +
      "        </div>" +
      '        <div class="inline-actions">' +
      (selFile !== "all"
        ? '<button type="button" class="outline compact-btn" data-action="draft-from-material" data-mat-name="' +
          escapeHtml(selFile) +
          '">按此文件组题</button>'
        : '<button type="button" class="outline compact-btn" data-action="assistant-import-syllabus">按大纲拆解实验计划</button>') +
      "        </div>" +
      "      </div>" +
      wikiArticlesHtml +
      "    </div>" +
      "  </div>" +
      "</div>"
    );
  }

  function renderCourseClassesPanel(course) {
    var className = getCourseClassName(course);
    var subjectName = getCourseSubject(course);
    var classCode = getCourseClassCode(course);
    var allRoster = getCourseRosterRecords(course);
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
    var filteredRoster = allRoster.filter(function (s) {
      if (rosterFilter === "joined") return !!s.hasJoinedCode;
      if (rosterFilter === "pending") return !s.hasJoinedCode;
      return true;
    });

    var importBoxHtml = state.showRosterImportBox
      ? '<div class="target-student-picker" style="margin:12px 16px">' +
        '  <div class="flex-between" style="flex-wrap:wrap;gap:8px">' +
        '    <strong style="font-size:12.5px">导入教务学生名单（每行：学号 姓名）</strong>' +
        '    <button type="button" class="outline compact-btn" data-action="fill-sample-roster">填入示例名单</button>' +
        "  </div>" +
        '  <textarea id="roster-import-textarea" rows="3" style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px" placeholder="例如：&#10;2025001122 陈思远&#10;2025001135 刘星宇">' +
        escapeHtml(state.rosterImportText || "") +
        "</textarea>" +
        '  <div class="inline-actions" style="justify-content:flex-end">' +
        '    <button type="button" class="ghost compact-btn" data-action="toggle-roster-import">取消</button>' +
        '    <button type="button" class="primary compact-primary" data-action="confirm-roster-import">确认导入名单</button>' +
        "  </div>" +
        "</div>"
      : "";

    var poolSummary = getCourseTokenPoolSummary(course);
    var rosterRowsHtml =
      filteredRoster.length === 0
        ? '<tr><td colspan="7" class="muted">当前筛选下暂无学生名单，可点击右上角「＋ 导入教务名单」。</td></tr>'
        : filteredRoster
            .map(function (stu) {
              var allocTok = Number(stu.allocatedTokens) || 0;
              var usedTok = Number(stu.usedTokens) || 0;
              var pctTok = allocTok > 0 ? Math.min(100, Math.round((usedTok / allocTok) * 100)) : 0;
              var fillCls = pctTok >= 90 ? " is-full" : pctTok >= 70 ? " is-high" : "";
              var isClaimed = stu.claimStatus === "claimed" || stu.hasJoinedCode;
              return (
                "<tr>" +
                '  <td class="mono">' +
                escapeHtml(stu.studentNo) +
                "</td>" +
                '  <td style="font-weight:650">' +
                escapeHtml(stu.name) +
                "</td>" +
                "  <td>" +
                (stu.hasJoinedCode
                  ? '<span class="status-dot-label"><i class="dot-green"></i>已进班</span>'
                  : '<span class="status-dot-label"><i class="dot-amber"></i>待进班（待输入班级码）</span>') +
                "  </td>" +
                "  <td>" +
                '    <div class="token-cell-meter">' +
                '      <div class="token-cell-top">' +
                '        <span class="mono">' +
                formatNumber(usedTok) +
                " / " +
                formatNumber(allocTok) +
                "</span>" +
                '        <span class="token-claim-tag ' +
                (isClaimed ? "is-claimed" : "is-pending") +
                '">' +
                (isClaimed ? "已认领" : "待认领") +
                "</span>" +
                "      </div>" +
                '      <div class="token-progress-track"><div class="token-progress-fill' +
                fillCls +
                '" style="width:' +
                pctTok +
                '%"></div></div>' +
                "    </div>" +
                "  </td>" +
                '  <td class="muted" style="font-size:12px">' +
                escapeHtml(stu.source || "教务名单导入") +
                "</td>" +
                '  <td class="mono">' +
                (stu.submittedTasksCount || 0) +
                " 次</td>" +
                '  <td class="act-col">' +
                '    <button type="button" class="outline compact-btn" data-action="roster-adjust-student-token" data-student-no="' +
                escapeHtml(stu.studentNo) +
                '">调整额度</button>' +
                "  </td>" +
                "</tr>"
              );
            })
            .join("");

    return (
      "<div>" +
      '  <div class="clean-page-head">' +
      "    <div>" +
      "      <h2>班级名单</h2>" +
      '      <p class="muted">' +
      escapeHtml(className) +
      "（" +
      escapeHtml(subjectName) +
      "）· 管理本班 6 位班级码邀请、教务名单与课内 Token 分配</p>" +
      "    </div>" +
      '    <div class="inline-actions">' +
      '      <button type="button" class="primary" data-action="toggle-roster-import">＋ 导入教务名单</button>' +
      "    </div>" +
      "  </div>" +
      '  <div class="class-token-pool-bar">' +
      '    <div class="token-pool-metrics">' +
      '      <div class="token-pool-metric">' +
      "        <span>平台核定本班总池</span>" +
      "        <strong>" +
      formatNumber(poolSummary.totalQuota) +
      "</strong>" +
      "        <small>" +
      escapeHtml(poolSummary.sourceLabel) +
      "</small>" +
      "      </div>" +
      '      <div class="token-pool-divider" aria-hidden="true"></div>' +
      '      <div class="token-pool-metric">' +
      "        <span>已分配 / 剩余可分配池</span>" +
      "        <strong>" +
      formatNumber(poolSummary.allocatedTotal) +
      " / " +
      formatNumber(poolSummary.remainingPool) +
      "</strong>" +
      "        <small>共 " +
      poolSummary.rosterCount +
      " 名学生</small>" +
      "      </div>" +
      '      <div class="token-pool-divider" aria-hidden="true"></div>' +
      '      <div class="token-pool-metric">' +
      "        <span>班内累计已消耗</span>" +
      "        <strong>" +
      formatNumber(poolSummary.usedTotal) +
      "</strong>" +
      "        <small>含实验与答疑调用</small>" +
      "      </div>" +
      '      <div class="token-pool-divider" aria-hidden="true"></div>' +
      '      <div class="token-pool-metric">' +
      "        <span>单次实验参考 / 人均基准</span>" +
      "        <strong>50 万 / 1,000 万</strong>" +
      "        <small>单次 " +
      formatNumber(poolSummary.perLabRef) +
      " · 基准 " +
      formatNumber(poolSummary.perStudentStandard) +
      "</small>" +
      "      </div>" +
      "    </div>" +
      '    <button type="button" class="outline compact-btn" data-action="roster-batch-allocate-token">按基准均衡分配（1,000 万/人）</button>' +
      "  </div>" +
      '  <div class="sibling-sync-bar" style="margin-top:0;margin-bottom:14px">' +
      '    <div class="class-code-inline">' +
      '      <span style="font-weight:650">本班班级码：</span>' +
      "      <code>" +
      escapeHtml(classCode) +
      "</code>" +
      '      <button type="button" data-action="copy-text" data-copy="' +
      escapeHtml(buildClassInviteText(course)) +
      '">复制班级码邀请</button>' +
      "    </div>" +
      '    <span class="muted" style="font-size:12px">学生凭此 6 位班级码在课内实验工作台加入本班并同步作业</span>' +
      "  </div>" +
      '  <div class="clean-card">' +
      '    <div class="clean-card-toolbar">' +
      '      <div class="ph-sorts" role="tablist" aria-label="教务名单状态筛选">' +
      '        <button type="button" class="ph-sort' +
      (rosterFilter === "all" ? " active" : "") +
      '" data-action="set-joined-roster-filter" data-filter="all">全部名单 (' +
      allRoster.length +
      ")</button>" +
      '        <button type="button" class="ph-sort' +
      (rosterFilter === "joined" ? " active" : "") +
      '" data-action="set-joined-roster-filter" data-filter="joined">已进班 (' +
      joinedOnlyCnt +
      ")</button>" +
      '        <button type="button" class="ph-sort' +
      (rosterFilter === "pending" ? " active" : "") +
      '" data-action="set-joined-roster-filter" data-filter="pending">待进班 (' +
      pendingOnlyCnt +
      ")</button>" +
      "      </div>" +
      '      <span class="muted" style="font-size:12px">已进班 ' +
      formatNumber(course.joinedCount || joinedOnlyCnt) +
      " 人 · 样本核对 " +
      allRoster.length +
      " 条</span>" +
      "    </div>" +
      importBoxHtml +
      '    <div class="table-scroll">' +
      '      <table class="data-table">' +
      "        <thead>" +
      "          <tr>" +
      "            <th>学号</th>" +
      "            <th>姓名</th>" +
      "            <th>进班状态</th>" +
      "            <th>课内 Token（已用 / 分配额度）</th>" +
      "            <th>名单来源</th>" +
      "            <th>已交作业数</th>" +
      '            <th class="act-col">操作</th>' +
      "          </tr>" +
      "        </thead>" +
      "        <tbody>" +
      rosterRowsHtml +
      "        </tbody>" +
      "      </table>" +
      "    </div>" +
      "  </div>" +
      "</div>"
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
          className: className || "本班",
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
    var classScoped = data.rows;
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
        var hay = (r.name + " " + r.studentNo).toLowerCase();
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
                    ? '  <span class="status-dot-label" style="font-size:11.5px"><i class="dot-amber"></i>待定分 ' + r.pendingGradeCount + "</span>"
                    : "") +
                  (r.lockedClosedCount + r.missingClosedCount === r.closedTotal && r.missingClosedCount === 0
                    ? '  <span class="status-dot-label" style="font-size:11.5px"><i class="dot-green"></i>全部核定</span>'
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
                '  <td style="font-weight:650">' +
                escapeHtml(r.name) +
                "  </td>" +
                '  <td class="mono" style="font-size:12px">' +
                escapeHtml(r.studentNo) +
                "  </td>" +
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

    var unfinBarHtml = "";
    if (unfinishedClosedAssigns.length > 0) {
      var firstUnfin = unfinishedClosedAssigns[0];
      var unfinShort = firstUnfin.title.split("：")[0] || firstUnfin.title;
      unfinBarHtml =
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;margin-bottom:12px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;font-size:12.5px;flex-wrap:wrap">' +
        '  <span class="status-dot-label"><i class="dot-amber"></i>尚有 ' +
        unfinishedClosedAssigns.length +
        " 项已截止作业待完成定分（未定分项暂不计入等权均分）</span>" +
        '  <button type="button" class="outline compact-btn" data-action="open-assignment-detail" data-assignment-id="' +
        escapeHtml(firstUnfin.id) +
        '">去完成《' +
        escapeHtml(unfinShort) +
        "》定分 →</button>" +
        "</div>";
    }

    return (
      "<div>" +
      '  <div class="clean-page-head">' +
      "    <div>" +
      "      <h2>成绩汇总</h2>" +
      '      <p class="muted">' +
      escapeHtml(getCourseClassName(course)) +
      " · 已截止作业 <strong>" +
      closedAssigns.length +
      "</strong> 项（等权平均，截止未交按 <strong>0 分</strong>计；收集中 <strong>" +
      collectingAssigns.length +
      "</strong> 项暂不计入）</p>" +
      "    </div>" +
      '    <div class="inline-actions">' +
      '      <button type="button" class="outline compact-btn" data-action="ta-analyze-gradebook">汇总缺交与待定分</button>' +
      '      <button type="button" class="outline compact-btn" data-action="export-course-gradebook-csv">导出本班成绩 CSV</button>' +
      "    </div>" +
      "  </div>" +
      unfinBarHtml +
      '  <div class="clean-card">' +
      '    <div class="clean-card-toolbar">' +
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
      '      <div class="toolbar-search-box">' +
      '        <input id="gradebook-search-input" placeholder="搜索姓名 / 学号" value="' +
      escapeHtml(state.gradebookSearch || "") +
      '">' +
      '        <button type="button" class="outline" data-action="gradebook-search-btn">搜索</button>' +
      "      </div>" +
      "    </div>" +
      '    <div class="table-scroll">' +
      '      <table class="data-table">' +
      "        <thead>" +
      "          <tr>" +
      "            <th>学生</th>" +
      "            <th>学号</th>" +
      "            <th>已截止完成度</th>" +
      "            <th>已截止缺交</th>" +
      '            <th class="num-col">已截止等权均分</th>' +
      '            <th class="act-col">操作</th>' +
      "          </tr>" +
      "        </thead>" +
      "        <tbody>" +
      bodyRowsHtml +
      "        </tbody>" +
      "      </table>" +
      "    </div>" +
      "  </div>" +
      "</div>"
    );
  }

  /* ==================== Teacher Create / Edit Assignment Form (标题 / 时间 / 正文 / 附件) ==================== */
  function renderTeacherPublishBuilder() {
    var course = getCourse(state.selectedCourseId);
    var siblingClasses = getSiblingParallelClasses(course);
    var astPub = getCourseAssistant(course);
    var matsPub = astPub.materials || [];
    var draft = state.publishDraft || makeInitialPublishDraft(course);
    state.publishDraft = draft;
    var attachments = draft.attachments || [];
    var editingObj = state.editingAssignmentId ? findAssignmentById(state.editingAssignmentId) : null;
    var isEditingDraft = !!(editingObj && editingObj.status === "draft");
    var isPublishedEdit = !!(editingObj && editingObj.status !== "draft");
    var builderHeading = isPublishedEdit ? "编辑作业与截止时间" : isEditingDraft ? "编辑实验草稿" : "布置作业";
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

    var pubRoster = getCourseRosterRecords(course, "all");
    var tScope = draft.targetScope === "selected" ? "selected" : "all";
    var tStudents = Array.isArray(draft.targetStudents) ? draft.targetStudents : [];
    var syncSibIds = Array.isArray(draft.syncSiblingIds) ? draft.syncSiblingIds : [];
    var existingProblemCount = ((draft.descriptionMd || "").match(/^##\s*题目\s*\d+/gm) || []).length;
    var nextProblemNum = existingProblemCount + 1;

    var targetScopeHtml =
      '<div class="field-gap">' +
      "  <label>发布范围（发放对象）</label>" +
      '  <div class="inline-actions" style="flex-wrap:wrap;margin-top:4px">' +
      '    <button type="button" class="ph-sort' +
      (tScope === "all" ? " active" : "") +
      '" data-action="set-publish-target-scope" data-scope="all">本班全部学生</button>' +
      '    <button type="button" class="ph-sort' +
      (tScope === "selected" ? " active" : "") +
      '" data-action="set-publish-target-scope" data-scope="selected">本班指定学生（定向训练' +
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
          " 名学生（发布后仅向所选学生端下发）</span>" +
          '    <div class="inline-actions">' +
          '      <button type="button" class="outline compact-btn" data-action="select-weak-target-students">一键勾选薄弱待强化学生</button>' +
          '      <button type="button" class="ghost compact-btn" data-action="select-all-target-students">全选</button>' +
          '      <button type="button" class="ghost compact-btn" data-action="clear-target-students">清空</button>' +
          "    </div>" +
          "  </div>" +
          '  <div class="kp-select-grid">' +
          (pubRoster.length === 0
            ? '<span class="muted" style="font-size:12px">当前班级暂无名单样本，可在「班级名单」导入教务名单。</span>'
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
                    ' <span class="muted mono" style="font-size:10.5px">' +
                    escapeHtml(stu.studentNo) +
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
      '      <label>截止时间' +
      '        <input id="pub-deadline" class="mono" value="' +
      escapeHtml(draft.deadline) +
      '" placeholder="例如 2026-12-26 23:59">' +
      "      </label>";

    var siblingSyncHtml =
      !editingObj && siblingClasses.length > 0
        ? '<div class="sibling-sync-bar">' +
          '  <div style="font-size:12.5px;font-weight:650;color:var(--ink)">同步生成至同科目平行班草稿（可选）</div>' +
          '  <div class="inline-actions" style="flex-wrap:wrap">' +
          siblingClasses
            .map(function (sib) {
              var checked = syncSibIds.indexOf(sib.id) !== -1;
              return (
                '<label class="inline-actions" style="font-size:12.5px;font-weight:500;cursor:pointer">' +
                '  <input type="checkbox" class="sibling-sync-checkbox" data-course-id="' +
                escapeHtml(sib.id) +
                '"' +
                (checked ? " checked" : "") +
                ">" +
                "  <span>" +
                escapeHtml(getCourseClassName(sib) + " (" + getCourseClassCode(sib) + ")") +
                "</span>" +
                "</label>"
              );
            })
            .join("") +
          "  </div>" +
          '  <div class="muted" style="font-size:11.5px">勾选后将在对应班级自动生成独立待发布草稿，不直接向该班学生推送。</div>' +
          "</div>"
        : "";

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

    var deleteBuilderBtnHtml = editingObj
      ? '<button type="button" class="danger-ghost-btn" style="margin-right:auto" data-action="open-delete-assignment-modal" data-assignment-id="' +
        escapeHtml(editingObj.id) +
        '">删除此作业</button>'
      : "";

    var formActionsHtml = isPublishedEdit
      ? deleteBuilderBtnHtml +
        '<button type="button" class="ghost" data-action="cancel-publish-edit">取消</button>' +
        (editingObj && editingObj.status === "closed"
          ? '<button type="button" class="outline" data-action="reopen-published-assignment">保存并重新开放收集</button>'
          : "") +
        '<button type="button" class="primary" data-action="confirm-publish-assignment">保存修改</button>'
      : deleteBuilderBtnHtml +
        '<button type="button" class="ghost" data-action="cancel-publish-edit">取消</button>' +
        '<button type="button" class="outline" data-action="save-draft-assignment">保存为草稿</button>' +
        '<button type="button" class="primary" data-action="confirm-publish-assignment">正式发布开放</button>';

    return (
      "<div>" +
      '  <div class="clean-page-head">' +
      "    <div>" +
      '      <button type="button" class="nav-back-btn" data-action="back-to-course" style="margin-bottom:6px">← 返回作业列表</button>' +
      "      <h2>" +
      builderHeading +
      "</h2>" +
      '      <p class="muted">' +
      escapeHtml(getCourseClassName(course) + " (" + getCourseClassCode(course) + ") · " + getCourseSubject(course)) +
      " · 可存为草稿或同步推送本班学生端</p>" +
      "    </div>" +
        '    <div class="inline-actions">' +
      '      <button type="button" class="ta-assist-cta-btn" data-action="ta-start-compose-collab">' +
      '        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '          <path d="M12 3l1.9 5.8L20 10.7l-6.1 1.9L12 19l-1.9-6.4L4 10.7l6.1-1.9L12 3z"/>' +
      "        </svg>" +
      "        <span>让助教协助组题 →</span>" +
      "      </button>" +
      "    </div>" +
      "  </div>" +
      '  <section class="panel publish-form-panel">' +
      (!isPublishedEdit
        ? '    <div class="publish-ai-quickbar">' +
          '      <div class="publish-ai-quickbar-text">可用右侧教学助教结合本班课件或薄弱点自动拟题，确认后一键填入下方表单</div>' +
          '      <div class="publish-ai-quickbar-actions">' +
          '        <button type="button" class="publish-ai-chip" data-action="compose-from-weak-kps">按薄弱点组题</button>' +
          '        <button type="button" class="publish-ai-chip" data-action="ta-start-compose-collab">自由沟通组题 →</button>' +
          "      </div>" +
          "    </div>"
        : "") +
      '    <div class="form-grid">' +
      '      <label>作业标题' +
      '        <input id="pub-title" maxlength="100" value="' +
      escapeHtml(draft.title) +
      '" placeholder="例如：实验 7：循环队列与广度优先搜索">' +
      "      </label>" +
      deadlineFieldHtml +
      "    </div>" +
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
      '          <span class="muted" style="font-size:12px">支持课件、任务书、压缩包或代码文件，学生在实验工作台直接下载</span>' +
      "        </div>" +
      attachChipsHtml +
      "      </div>" +
      "    </div>" +
      siblingSyncHtml +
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

    var reportOverviewStatsHtml = isTaGraded
      ? '  <div class="flat-kpi-strip">' +
        '    <div class="flat-kpi-cell">' +
        "      <span>定分进度</span>" +
        '      <strong>' +
        lockedTopCnt +
        " / " +
        subsList.length +
        "</strong>" +
        "      <small>已交原始样本 " +
        subsList.length +
        " 份</small>" +
        "    </div>" +
        '    <div class="flat-kpi-cell">' +
        "      <span>全班助教初评均分</span>" +
        "      <strong>" +
        (avgSuggestedScore !== null ? avgSuggestedScore + " 分" : "—") +
        "</strong>" +
        "      <small>" +
        (info.avgLockedScore !== null ? "已锁定均分 " + info.avgLockedScore + " 分" : "待教师定分") +
        "</small>" +
        "    </div>" +
        '    <div class="flat-kpi-cell">' +
        "      <span>① 待确认 · 常规卷</span>" +
        "      <strong>" +
        normalPendingTopCnt +
        " 人</strong>" +
        "      <small>符合标准且无存疑，可一键确认</small>" +
        "    </div>" +
        '    <div class="flat-kpi-cell">' +
        "      <span>② 需老师复核</span>" +
        "      <strong>" +
        needsReviewTopCnt +
        " 人</strong>" +
        "      <small>0 对话或触发红线，建议人工复核</small>" +
        "    </div>" +
        "  </div>"
      : "";

    var specAttachList = assignment.attachments || [];
    var slimSubbarHintHtml = isTaGraded
      ? '<span class="status-dot-label" title="' +
        escapeHtml(currentRubricText) +
        '"><i class="dot-green"></i><span>已按尺度初评：' +
        escapeHtml(currentRubricText) +
        "</span></span>"
      : '<span title="已收齐 ' +
        subsList.length +
        ' 份原始提交，可先抽看代码或与右侧助教沟通尺度一键初评">已收齐 ' +
        subsList.length +
        " 份原始提交，可先抽看代码或与右侧助教沟通尺度一键初评</span>";

    var detailTabsHtml =
      '<div class="assign-slim-subbar">' +
      '  <div class="assign-slim-tabs" role="tablist" aria-label="作业详情双视图切换">' +
      '    <button type="button" class="assign-slim-tab' +
      (detailTab === "grading" ? " active" : "") +
      '" data-action="switch-assignment-tab" data-tab="grading">提交与批改 (' +
      (isTaGraded
        ? "已定分 " + info.lockedCnt + "/" + info.subsTotal
        : "已交 " + (assignment.submittedCount || 0) + "/" + (assignment.linkedCount || 0)) +
      ")</button>" +
      '    <button type="button" class="assign-slim-tab' +
      (detailTab === "report" ? " active" : "") +
      '" data-action="switch-assignment-tab" data-tab="report">全班学情报告</button>' +
      "  </div>" +
      '  <div class="assign-slim-hint">' +
      slimSubbarHintHtml +
      "  </div>" +
      "</div>";

    var tabBodyHtml = "";
    var inlineReviewTargetRow =
      detailTab === "grading" && state.reviewingStudentId
        ? buildUnifiedStudentRows(assignment).all.find(function (r) {
            return r.studentId === state.reviewingStudentId;
          })
        : null;
    if (detailTab === "grading" && state.reviewingStudentId && !inlineReviewTargetRow) {
      resetInlineReviewState();
    }

    if (detailTab === "grading" && inlineReviewTargetRow) {
      return "<div>" + renderInlineStudentReview(assignment, course, inlineReviewTargetRow) + "</div>";
    }

    if (detailTab === "report") {
      if (!isTaGraded) {
        tabBodyHtml =
          '<section class="panel" style="padding:28px 24px">' +
          '  <h3 style="margin:0 0 8px">全班整体学情与共性错因报告</h3>' +
          '  <p class="muted" style="margin:0 0 16px;max-width:640px;line-height:1.6">当前尚未完成助教初评。与右侧教学助教对齐评分尺度并确认初评后，系统将自动聚合全班高频卡点聚类、实验协作行为分布与课堂讲评抽查建议。</p>' +
          '  <button type="button" class="primary" data-action="ta-start-grading-collab">前往与助教沟通并启动初评 →</button>' +
          "</section>";
      } else {
        var om = assignment.objectiveMetrics || {};
        var covPct = assignment.linkedCount > 0 ? Math.round(((assignment.submittedCount || 0) / assignment.linkedCount) * 100) : 0;
        tabBodyHtml =
          '<section class="panel">' +
          '  <div class="panel-head">' +
          '    <div><h3>全班整体学情与共性错因报告</h3></div>' +
          '    <div class="inline-actions">' +
          '      <button type="button" class="outline compact-btn" data-action="ta-grading-followup-report">助教生成讲评与抽查建议</button>' +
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
          '      <h4 style="margin:0 0 10px;font-size:13.5px;font-weight:700">实验协作行为分布</h4>' +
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
      if (info.stage === "collecting" && !isTaGraded) {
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
          '    <button type="button" class="outline compact-btn" data-action="close-and-start-grading" data-assignment-id="' +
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
            " 分），成绩已自动归入本课「成绩汇总」。</div>" +
            '  <button type="button" class="outline compact-btn" data-action="switch-assignment-tab" data-tab="report">查看全班学情报告 →</button>' +
            "</div>";
        }
        showRubricAndCardsHtml = reportOverviewStatsHtml;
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
      '  <div class="assign-slim-header">' +
      '    <div class="assign-slim-left">' +
      '      <button type="button" class="assign-slim-back" data-action="back-to-course">← 列表</button>' +
      '      <span class="assign-slim-sep" aria-hidden="true"></span>' +
      '      <h2 class="assign-slim-title" title="' +
      escapeHtml(assignment.title) +
      '">' +
      escapeHtml(assignment.title) +
      "</h2>" +
      '      <span class="badge ' +
      info.badgeCls +
      '" style="flex-shrink:0">' +
      escapeHtml(info.label) +
      "</span>" +
      '      <span class="assign-slim-deadline">截止 ' +
      escapeHtml(assignment.deadline || "未设") +
      "</span>" +
      "    </div>" +
      '    <div class="assign-slim-actions">' +
      '      <button type="button" class="outline compact-btn" data-action="open-assignment-spec-modal" data-assignment-id="' +
      escapeHtml(assignment.id) +
      '">题目 (' +
      specAttachList.length +
      ")</button>" +
      '      <button type="button" class="outline compact-btn" data-action="edit-draft-assignment" data-assignment-id="' +
      escapeHtml(assignment.id) +
      '" data-from="detail">编辑</button>' +
      '      <button type="button" class="outline compact-btn" data-action="export-assignment-csv">导出</button>' +
      '      <button type="button" class="danger-ghost-btn compact-btn" data-action="open-delete-assignment-modal" data-assignment-id="' +
      escapeHtml(assignment.id) +
      '">删除</button>' +
      '      <button type="button" class="' +
      (isTaGraded ? "outline compact-btn" : "primary compact-primary") +
      '" data-action="ta-start-grading-collab">' +
      (isTaGraded ? "调整尺度重评" : "去和助教沟通批改 →") +
      "</button>" +
      "    </div>" +
      "  </div>" +
      detailTabsHtml +
      tabBodyHtml +
      "</div>"
    );
  }

  function renderUnifiedSubmissionsPanel(assignment, diagParts) {
    var assignCourse = getCourse(assignment.courseId);
    var grouped = buildUnifiedStudentRows(assignment);
    var total = grouped.all.length;
    var filtered = getFilteredUnifiedRows(assignment);
    var isTaGraded = !!assignment.taGraded;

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
                    '  <span class="raw-material-pill">' +
                    filesCntRaw +
                    " 个文件</span>" +
                    '  <span class="raw-material-pill">' +
                    turnsCntRaw +
                    " 轮对话</span>" +
                    "</div>";
                  var isSingleEval = !!sub.taEvaluated;
                  var singleAssess = isSingleEval ? getOrDeriveAssessment(sub, assignment, assignCourse) : null;
                  var singleScore =
                    singleAssess && singleAssess.suggestedScore !== undefined ? singleAssess.suggestedScore : 80;
                  var singleNeedsRev = !!(singleAssess && singleAssess.needsTeacherReview);
                  statusHtml =
                    sub.gradedStatus === "graded"
                      ? '<span class="badge active">已锁定最终分</span>'
                      : isSingleEval
                      ? '<span class="badge ' +
                        (singleNeedsRev ? "warn" : "info") +
                        '">AI 建议 ' +
                        singleScore +
                        " 分" +
                        (singleNeedsRev ? " · 需复核" : "") +
                        "</span>"
                      : '<span class="badge skipped">待启动助教初评</span>';
                  finalGradeHtml =
                    sub.gradedStatus === "graded" && sub.teacherGrade !== null
                      ? '<span class="badge active">' + sub.teacherGrade + " 分 · 已锁定</span>"
                      : isSingleEval
                      ? '<button type="button" class="outline compact-btn" data-action="adopt-suggested-score" data-student-id="' +
                        escapeHtml(row.studentId) +
                        '">采纳 ' +
                        singleScore +
                        " 分</button>"
                      : '<span class="muted">未定分</span>';
                } else if (unsub) {
                  materialHtml =
                    '<span class="muted" style="font-size:12px">' +
                    escapeHtml(unsub.lastActiveNote || "尚未提交") +
                    "</span>";
                }

                var isSingleEvalRow = !!(sub && sub.taEvaluated);
                var isLockedRow = !!(sub && sub.gradedStatus === "graded");
                var actCellHtml = sub
                  ? '<div class="table-actions-right">' +
                    '  <button type="button" class="outline compact-btn" data-action="open-detail-modal" data-student-id="' +
                    escapeHtml(row.studentId) +
                    '">' +
                    (isSingleEvalRow || isLockedRow ? "审阅定分" : "查看原始材料") +
                    "</button>" +
                    (!isLockedRow
                      ? '  <button type="button" class="ta-row-grade-btn" data-action="ta-grade-single-student" data-student-id="' +
                        escapeHtml(row.studentId) +
                        '">' +
                        (isSingleEvalRow ? "重新批改" : "助教批改") +
                        "</button>"
                      : "") +
                    "</div>"
                  : '<span class="muted" style="font-size:12px">尚未提交</span>';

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
                  '  <td class="act-col">' +
                  actCellHtml +
                  "</td>" +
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
        '        <div class="toolbar-search-box">' +
        '          <input id="eval-search-input" placeholder="搜索姓名 / 学号" value="' +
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
        "            <th>学生 / 学号</th>" +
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

    var allForCounts = grouped.all;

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
                    : "") +
                  "</div>";

                var reasonText =
                  (assess && assess.scoreReason) ||
                  (assess && assess.summary) ||
                  sub.primaryTopic ||
                  "按老师设定标准完成初评";
                reasonCell =
                  '<div style="font-size:12px;line-height:1.45;color:var(--ink);max-width:200px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden" title="' +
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
                escapeHtml(row.studentNo) +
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
                '">审阅定分</button></td>' +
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
      "      </div>" +
      '      <div class="toolbar-search-box">' +
      '        <input id="eval-search-input" placeholder="搜索姓名 / 学号" value="' +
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
      '  <p class="eyebrow" style="margin-top:16px">STUDENT WORKSPACE LOGIN</p>' +
      '  <h2 style="margin:0 0 8px;font-size:26px;letter-spacing:-0.4px;text-align:center">登录课内实验工作台，直连个人额度与课程作业</h2>' +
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
      '    <p class="muted" style="font-size:11.5px;text-align:center;margin:14px 0 0;line-height:1.6">个人可用 Token 余额由课内平台统一同步，登录后自动关联已加入班级的答疑室与实验作业。</p>' +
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
      if (aObj && aObj.status === "draft") return false;
      if (
        aObj &&
        aObj.targetScope === "selected" &&
        Array.isArray(aObj.targetStudents) &&
        student.studentNo &&
        aObj.targetStudents.indexOf(student.studentNo) === -1
      ) {
        return false;
      }
      return true;
    });
    if (
      activeWs &&
      !courseWss.some(function (w) {
        return w.key === activeWs.key;
      }) &&
      courseWss.length > 0
    ) {
      activeWs = courseWss[0];
      state.dshWorkspaceKey = activeWs.key;
      isQaWs = activeWs.mode === "qa";
    }
    if (activeWs && activeWs.mode === "qa") {
      ensureQaWorkspaceQuickChips(activeWs, activeWs.courseId ? getCourse(activeWs.courseId) : null);
    }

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
        var shortCourseTitle = getCourseSubject(c)
          .replace(/计算机及程序设计基础（C\+\+）/, "C++ 基础")
          .replace(/高级语言程序设计（C 语言）/, "C 语言")
          .replace(/数据结构与算法设计/, "数据结构")
          .replace(/现代软件工程实践/, "软件工程");
        var qaWsItem = cWss.find(function (w) {
          return w.mode === "qa";
        });
        var hwWss = cWss.filter(function (w) {
          return w.mode !== "qa";
        });
        var qaEntryHtml = "";
        if (qaWsItem) {
          var qaActive = !state.dshShowLogin && qaWsItem.key === activeWs.key;
          qaEntryHtml =
            '<button type="button" class="dsh-nav-row is-qa-room' +
            (qaActive ? " active" : "") +
            '" data-action="dsh-select-ws" data-ws-key="' +
            escapeHtml(qaWsItem.key) +
            '" title="' +
            escapeHtml(qaWsItem.taskFullTitle || "助教答疑室") +
            '">' +
            '  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>' +
            "  </svg>" +
            '  <span class="dsh-nav-label">助教答疑室</span>' +
            '  <span class="dsh-qa-online-pill"><span class="dsh-qa-online-dot"></span>在线</span>' +
            "</button>";
        }
        var hwItemsHtml =
          hwWss.length === 0
            ? '<div class="muted" style="font-size:11.5px;padding:6px 8px;border:1px dashed var(--line);border-radius:8px">暂无已发布作业（老师发布后自动同步）</div>'
            : hwWss
                .map(function (w) {
                  var active = !state.dshShowLogin && w.key === activeWs.key;
                  var aItem = w.assignmentId ? findAssignmentById(w.assignmentId) : null;
                  var fgItem = getStudentFinalGradeForWorkspace(w, aItem, student);
                  var dotCls = "is-slate";
                  var metaText = "进行中";
                  var metaExtraCls = "";
                  if (fgItem && fgItem.isGraded) {
                    dotCls = "is-green";
                    metaText = fgItem.score + "分";
                    metaExtraCls = " is-graded";
                  } else if (fgItem && fgItem.isSubmitted) {
                    dotCls = "is-blue";
                    metaText = "待批";
                  } else if (w.lifecycleStatus === "pending") {
                    dotCls = "is-slate";
                    metaText = "待开始";
                  } else {
                    dotCls = "is-amber";
                    metaText = "进行中";
                  }
                  var isTargeted = !!(aItem && aItem.targetScope === "selected");
                  return (
                    '<button type="button" class="dsh-nav-row' +
                    (active ? " active" : "") +
                    '" data-action="dsh-select-ws" data-ws-key="' +
                    escapeHtml(w.key) +
                    '" title="' +
                    escapeHtml(w.taskFullTitle || w.taskLabel) +
                    '">' +
                    '  <span class="dsh-nav-dot ' +
                    dotCls +
                    '"></span>' +
                    '  <span class="dsh-nav-label">' +
                    escapeHtml(w.taskLabel) +
                    "</span>" +
                    (isTargeted
                      ? '  <span class="badge info" style="font-size:9.5px;padding:0 5px;flex-shrink:0">定向加练</span>'
                      : "") +
                    '  <span class="dsh-nav-meta' +
                    metaExtraCls +
                    '">' +
                    escapeHtml(metaText) +
                    "</span>" +
                    "</button>"
                  );
                })
                .join("");
        var isCollapsedGroup = !!(state.dshCollapsedCourseIds && state.dshCollapsedCourseIds[c.id]);
        var subjNameRaw = getCourseSubject(c);
        var subjBadgeText =
          c.id === "c_cpp" || c.id === "c_cpp_b" || /C\+\+/i.test(subjNameRaw)
            ? "C+"
            : c.id === "c_se" || /软件工程/.test(subjNameRaw)
            ? "SE"
            : c.id === "c_c" || /C\s*语言/.test(subjNameRaw)
            ? "C"
            : c.id === "c_arch" || /数据结构/.test(subjNameRaw)
            ? "DS"
            : shortCourseTitle.slice(0, 2).toUpperCase();
        var childrenTreeHtml = !isCollapsedGroup
          ? '<div class="dsh-class-children">' +
            qaEntryHtml +
            (qaEntryHtml ? '<div class="dsh-tree-divider" aria-hidden="true"></div>' : "") +
            hwItemsHtml +
            "</div>"
          : "";
        return (
          '<div class="dsh-class-group">' +
          '  <button type="button" class="dsh-class-header" data-action="dsh-toggle-class-group" data-course-id="' +
          escapeHtml(c.id) +
          '" aria-expanded="' +
          (!isCollapsedGroup ? "true" : "false") +
          '">' +
          '    <span class="dsh-class-caret" aria-hidden="true">' +
          (isCollapsedGroup ? "▸" : "▾") +
          "</span>" +
          '    <span class="dsh-class-badge">' +
          escapeHtml(subjBadgeText) +
          "</span>" +
          '    <span class="dsh-class-title">' +
          escapeHtml(shortCourseTitle + " · " + getCourseClassName(c)) +
          "</span>" +
          '    <span class="dsh-class-code">' +
          escapeHtml(getCourseClassCode(c)) +
          "</span>" +
          "  </button>" +
          childrenTreeHtml +
          "</div>"
        );
      })
      .join("");

    var joinDemos = (dsh.joinCodeExamples || []).slice();
    state.courses.forEach(function (c) {
      if (!c.studentDshJoined && c.status !== "archived") {
        var cCode = getCourseClassCode(c);
        if (
          cCode &&
          !joinDemos.some(function (d) {
            return d.code === cCode;
          })
        ) {
          joinDemos.unshift({
            code: cCode,
            label: cCode + " · " + getCourseClassName(c) + "（" + getCourseSubject(c) + "）"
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
      var activeFg = isQaWs ? null : getStudentFinalGradeForWorkspace(activeWs, linkedAssign, student);
      var isAssignClosed = !!(linkedAssign && linkedAssign.status === "closed");
      var activeVer = !isQaWs ? ensureWorkspaceVersions(activeWs) : null;
      var isVersionLocked = !!(isAssignClosed || (activeFg && activeFg.isGraded));
      var qaMode = activeWs.studentQaMode === "direct" ? "direct" : "guided";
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
      var qaMatsCount = (linkedAst && linkedAst.materials ? linkedAst.materials.length : 0);
      var qaShortSubj = (linkedCourse ? cleanCourseTitle(linkedCourse.name) : activeWs.courseFull || "本课")
        .replace(/计算机及程序设计基础（C\+\+）/, "C++ 基础")
        .replace(/高级语言程序设计（C 语言）/, "C 语言")
        .replace(/数据结构与算法设计/, "数据结构")
        .replace(/现代软件工程实践/, "软件工程");
      var taHeaderTitle = qaShortSubj + "助教 · 答疑室";
      var taHeaderSub =
        ((linkedCourse && linkedCourse.teacherName) || activeWs.teacherName || "周明哲 副教授") +
        "课程 · 依据本班 " +
        qaMatsCount +
        " 份课件与规范解答";
      var mainStatusHtml = "";
      if (isQaWs) {
        mainStatusHtml = "";
      } else if (activeFg && activeFg.isGraded) {
        mainStatusHtml =
          '<span class="dsh-main-status is-graded"><span class="dsh-nav-dot is-green"></span><span>已出分 · ' +
          activeFg.score +
          " 分</span></span>";
      } else if (activeFg && activeFg.isSubmitted) {
        mainStatusHtml =
          '<span class="dsh-main-status"><span class="dsh-nav-dot is-blue"></span><span>已提交 · 待批改</span></span>';
      } else {
        mainStatusHtml =
          '<span class="dsh-main-status"><span class="dsh-nav-dot is-amber"></span><span>' +
          escapeHtml(linkedAssign && linkedAssign.deadline ? "截止 " + linkedAssign.deadline : "进行中") +
          "</span></span>";
      }

      var sessions = activeWs.sessions || [];
      var activeSess =
        sessions.find(function (s) {
          return s.sessionId === activeWs.activeSessionId;
        }) || sessions[0];
      if (activeSess) activeWs.activeSessionId = activeSess.sessionId;

      var headerRightHtml = "";
      if (isQaWs) {
        headerRightHtml =
          '<span class="dsh-source-pill">已绑定 ' +
          qaMatsCount +
          " 份课件</span>" +
          '<button type="button" class="outline compact-btn" data-action="dsh-reset-qa-thread">＋ 新提问</button>';
      } else if (activeWs.lifecycleStatus !== "pending") {
        var sessPillsHtml = sessions
          .map(function (s, sIdx) {
            var isAct = activeSess && s.sessionId === activeSess.sessionId;
            var shortSessName = (s.label || "Session " + (sIdx + 1)).split(" · ")[0];
            return (
              '<button type="button" class="dsh-session-pill' +
              (isAct ? " active" : "") +
              '" data-action="dsh-switch-session" data-session-id="' +
              escapeHtml(s.sessionId) +
              '">' +
              escapeHtml(shortSessName) +
              " (" +
              (s.turns ? s.turns.length : 0) +
              ")</button>"
            );
          })
          .join("");
        headerRightHtml =
          '<div class="dsh-session-pills" role="tablist" aria-label="子会话切换">' +
          sessPillsHtml +
          (activeWs.lifecycleStatus === "in_progress" && !isAssignClosed
            ? '<button type="button" class="dsh-session-pill" data-action="dsh-new-session" title="新建子会话">＋</button>'
            : "") +
          "</div>";
      }

      var mainBodyHtml = "";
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

        mainBodyHtml =
          '<div class="dsh-thread-scroll">' +
          '  <div class="dsh-thread-inner">' +
          '    <div class="dsh-init-card">' +
          '      <div class="flex-between" style="flex-wrap:wrap;margin-bottom:8px">' +
          '        <p class="eyebrow" style="margin:0">WORKSPACE INIT · 待开始任务</p>' +
          '        <span class="code-pill">班级码 ' +
          escapeHtml(activeWs.courseCode || "-") +
          "</span>" +
          "      </div>" +
          '      <h3 style="margin:0 0 8px;font-size:20px">' +
          escapeHtml(activeWs.taskFullTitle) +
          "</h3>" +
          '      <div style="margin:0 0 14px;font-size:13.5px;line-height:1.65">' +
          renderRichMarkdown(
            (linkedAssign && (linkedAssign.descriptionMd || linkedAssign.description)) ||
              "请拉取教师下发的作业资料与初始文件开始本作业。"
          ) +
          "</div>" +
          (attachChipsHtml || starterList
            ? '      <div class="field-group">' +
              "        <label>作业附件与初始文件</label>" +
              '        <div class="flex-gap">' +
              attachChipsHtml +
              (attachChipsHtml && starterList ? " " : "") +
              starterList +
              "</div>" +
              "      </div>"
            : "") +
          '      <div class="field-group">' +
          "        <label>本地工作区初始化路径</label>" +
          '        <div class="prompt-pre" style="padding:10px 12px">' +
          escapeHtml(activeWs.workspacePath) +
          "</div>" +
          "      </div>" +
          '      <div class="notice" style="margin-top:8px;margin-bottom:18px">' +
          "        <strong>过程记录说明</strong>" +
          '        <p style="margin-top:6px">• 本作业支持自由切换模型与新建多子会话，提交时一并打包工作区代码与过程记录。</p>' +
          "      </div>" +
          '      <div class="flex-gap">' +
          '        <button type="button" class="primary" data-action="dsh-pull-template">拉取作业资料并开始</button>' +
          (linkedAssign && linkedAssign.deadline
            ? '<span class="muted" style="font-size:12px">截止时间：' + escapeHtml(linkedAssign.deadline) + "</span>"
            : "") +
          "      </div>" +
          "    </div>" +
          "  </div>" +
          "</div>";
      } else {
        var courseKpsForCite = linkedCourse ? getCourseKnowledgePoints(linkedCourse) : [];
        var qaWelcomeHtml = "";
        if (isQaWs) {
          var welcomeKpBtns = courseKpsForCite
            .slice(0, 3)
            .map(function (kp) {
              return (
                '<button type="button" class="dsh-composer-chip" data-action="dsh-ask-about-kp" data-kp-id="' +
                escapeHtml(kp.id) +
                '">问：' +
                escapeHtml(kp.title) +
                "</button>"
              );
            })
            .join("");
          qaWelcomeHtml =
            '<div class="dsh-qa-welcome-card">' +
            '  <h4 class="dsh-qa-welcome-title"><span class="dsh-qa-online-dot"></span>你好，我是《' +
            escapeHtml(linkedCourse ? cleanCourseTitle(linkedCourse.name) : activeWs.courseFull || "本课") +
            "》课程助教</h4>" +
            '  <ul class="dsh-qa-welcome-list">' +
            "    <li><strong>可解答范围：</strong>课堂概念难点、代码机制剖析、编译与 ASan 规范及作业边界要求（已关联右侧 " +
            qaMatsCount +
            " 份课程讲义）。</li>" +
            "    <li><strong>严谨原则：</strong>严格依据本班已上传课件与讲义作答；超出本班课程范围的问题会坦诚告知，不编造答案。</li>" +
            "  </ul>" +
            (welcomeKpBtns
              ? '  <div class="dsh-qa-welcome-chips"><span class="muted" style="font-size:11.5px;font-weight:600">高频章节开问：</span>' +
                welcomeKpBtns +
                "</div>"
              : "") +
            "</div>";
        }
        var turns = activeSess ? activeSess.turns || [] : [];
        var emptyCwMsg =
          activeVer && activeVer.createdNotice
            ? '<div class="dsh-qa-welcome-card"><p style="margin:0;font-size:13px;line-height:1.6;color:#334155"><strong>' +
              escapeHtml(activeVer.label || ("版本 " + activeVer.id)) +
              "：</strong>" +
              escapeHtml(activeVer.createdNotice) +
              "</p></div>"
            : '<div class="empty-state">已创建当前会话。可点击下方快捷提问或直接输入你的思路与问题开始协作。</div>';
        var chatHtml =
          turns.length === 0
            ? isQaWs
              ? ""
              : emptyCwMsg
            : turns
                .map(function (t) {
                  var attHtml = (t.attachments || [])
                    .map(function (att) {
                      return '<span class="attachment-chip">附件：' + escapeHtml(att) + "</span>";
                    })
                    .join(" ");
                  var citedHtml = "";
                  if (isQaWs) {
                    var kpIdSet = {};
                    var citeBtns = [];
                    (t.citedKpIds || []).forEach(function (kid) {
                      var foundKp = courseKpsForCite.find(function (k) {
                        return k.id === kid;
                      });
                      if (foundKp && !kpIdSet[foundKp.id]) {
                        kpIdSet[foundKp.id] = true;
                        citeBtns.push(
                          '<button type="button" class="dsh-cite-jump-btn" data-action="dsh-jump-wiki" data-kp-id="' +
                            escapeHtml(foundKp.id) +
                            '">翻阅讲义：' +
                            escapeHtml(foundKp.title) +
                            " →</button>"
                        );
                      }
                    });
                    (t.citedRefs || []).forEach(function (ref) {
                      var baseRef = String(ref || "").split(" · ")[0].trim();
                      var matchedKpRef = courseKpsForCite.find(function (k) {
                        return (
                          k.sourceMaterial === ref ||
                          (baseRef && k.sourceMaterial === baseRef) ||
                          k.title === ref ||
                          (k.sourceMaterial && String(ref || "").indexOf(k.sourceMaterial) !== -1)
                        );
                      });
                      if (matchedKpRef && !kpIdSet[matchedKpRef.id]) {
                        kpIdSet[matchedKpRef.id] = true;
                        citeBtns.push(
                          '<button type="button" class="dsh-cite-jump-btn" data-action="dsh-jump-wiki" data-kp-id="' +
                            escapeHtml(matchedKpRef.id) +
                            '">翻阅讲义：' +
                            escapeHtml(matchedKpRef.title) +
                            " →</button>"
                        );
                      }
                    });
                    if (citeBtns.length === 0 && Array.isArray(t.citedRefs) && t.citedRefs.length > 0) {
                      citeBtns = t.citedRefs.slice(0, 2).map(function (ref) {
                        return '<span class="dsh-tutor-ref">' + escapeHtml(ref) + "</span>";
                      });
                    }
                    citedHtml = citeBtns.join("");
                  } else if (Array.isArray(t.citedRefs) && t.citedRefs.length > 0) {
                    var seenRef = {};
                    citedHtml = t.citedRefs
                      .filter(function (ref) {
                        if (!ref || seenRef[ref]) return false;
                        seenRef[ref] = true;
                        return true;
                      })
                      .slice(0, 3)
                      .map(function (ref) {
                        return '<span class="dsh-tutor-ref">' + escapeHtml(ref) + "</span>";
                      })
                      .join("");
                  }
                  var userMetaHtml = isQaWs
                    ? '<div class="dsh-turn-user-meta">我 · ' + escapeHtml(t.time || "刚刚") + "</div>"
                    : '<div class="dsh-turn-user-meta mono">#Turn-' +
                      t.turnId +
                      " · " +
                      escapeHtml(t.time || "") +
                      "</div>";
                  var aiMetaHtml = isQaWs
                    ? '<div class="dsh-ta-reply-head">' +
                      '  <span class="dsh-ta-reply-avatar" aria-hidden="true">助教</span>' +
                      "  <span>" +
                      escapeHtml(qaShortSubj) +
                      "课程助教</span>" +
                      '  <span class="dsh-ta-reply-mode">' +
                      escapeHtml(t.qaModeLabel || (t.isOutOfScope ? "范围边界提示" : "启发引导")) +
                      "</span>" +
                      "</div>"
                    : '<div class="dsh-turn-ai-meta">' +
                      '  <span class="mono">' +
                      escapeHtml(activeWs.model) +
                      "</span>" +
                      '  <span class="mono">· ' +
                      formatNumber(t.tokens) +
                      " Token</span>" +
                      "</div>";

                  return (
                    '<div class="dsh-turn-user">' +
                    '  <div class="dsh-turn-user-body">' +
                    renderInlineMd(t.studentPrompt || "") +
                    "</div>" +
                    (attHtml ? '<div class="flex-gap">' + attHtml + "</div>" : "") +
                    userMetaHtml +
                    "</div>" +
                    '<div class="dsh-turn-ai">' +
                    aiMetaHtml +
                    (t.isOutOfScope
                      ? '<div class="dsh-out-of-scope-banner"><strong>超出课程讲义范围：</strong>未命中本班已上传课件与规范，已拒绝自由编造回答。</div>'
                      : "") +
                    '  <div class="dsh-turn-ai-body">' +
                    renderRichMarkdown(t.assistantReply) +
                    "</div>" +
                    (citedHtml ? '<div class="dsh-turn-cites">' + citedHtml + "</div>" : "") +
                    "</div>"
                  );
                })
                .join("");

        var isCurrentVerSubmitted = !!(activeVer && activeVer.isSubmittedVersion);
        var canCompose =
          isQaWs ||
          (!isAssignClosed &&
            !(activeFg && activeFg.isGraded) &&
            activeWs.lifecycleStatus !== "pending" &&
            !isCurrentVerSubmitted &&
            (activeWs.lifecycleStatus === "in_progress" || (activeVer && activeWs.versions && activeWs.versions.length > 0)));
        var bottomWrapHtml = "";
        if (canCompose) {
          var chipsHtml = (activeWs.quickChips || [])
            .map(function (chip) {
              return (
                '<button type="button" class="dsh-composer-chip" data-action="dsh-click-chip" data-chip-id="' +
                escapeHtml(chip.id) +
                '">' +
                escapeHtml(chip.label) +
                "</button>"
              );
            })
            .join("");

          var qaModeSwitchHtml = isQaWs
            ? '<div class="dsh-qa-mode-switch" role="group" aria-label="助教答疑方式">' +
              '  <button type="button" class="dsh-qa-mode-btn' +
              (qaMode === "guided" ? " active" : "") +
              '" data-action="dsh-set-qa-mode" data-qa-mode="guided">启发引导</button>' +
              '  <button type="button" class="dsh-qa-mode-btn' +
              (qaMode === "direct" ? " active" : "") +
              '" data-action="dsh-set-qa-mode" data-qa-mode="direct">直接解答</button>' +
              "</div>"
            : "";

          var cwToolsHtml = !isQaWs
            ? '<select id="dsh-model-select" class="dsh-composer-select" data-action="dsh-change-model" aria-label="切换模型">' +
              modelOpts +
              "</select>" +
              '<button type="button" class="dsh-composer-tool-btn' +
              (state.dshDraftAttach ? " active" : "") +
              '" data-action="dsh-toggle-attach">' +
              (state.dshDraftAttach ? "已附报错截图 (取消)" : "附截图") +
              "</button>" +
              (activeWs.courseId === "c_se"
                ? '<button type="button" class="dsh-composer-tool-btn" data-action="open-ext-agent-modal">外部工具</button>'
                : "")
            : "";

          bottomWrapHtml =
            '<div class="dsh-composer-wrap">' +
            '  <div class="dsh-composer-inner">' +
            (chipsHtml ? '<div class="dsh-composer-prompts">' + chipsHtml + "</div>" : "") +
            '    <div class="dsh-composer-card">' +
            '      <textarea id="dsh-sim-input" placeholder="' +
            (isQaWs
              ? "向本课助教提问概念、报错或实验规范（Shift+Enter 换行，Enter 发送）..."
              : "输入你的问题、编译报错或思路（当前模型：" + escapeHtml(activeWs.model) + "）...") +
            '">' +
            escapeHtml(state.dshDraftInput) +
            "</textarea>" +
            '      <div class="dsh-composer-toolbar">' +
            '        <div class="dsh-composer-tools">' +
            qaModeSwitchHtml +
            cwToolsHtml +
            "        </div>" +
            '        <button type="button" class="primary dsh-composer-send-btn" data-action="dsh-send-turn">发送</button>' +
            "      </div>" +
            "    </div>" +
            "  </div>" +
            "</div>";
        } else if (!isQaWs && isAssignClosed) {
          bottomWrapHtml =
            '<div class="dsh-composer-wrap">' +
            '  <div class="dsh-readonly-bar">' +
            "    <span>本次作业已截止收交 · 当前为只读归档记录</span>" +
            (activeFg && activeFg.isGraded
              ? '<span class="mono" style="color:#15803d;font-weight:700">最终成绩：' + activeFg.score + " 分</span>"
              : "") +
            "  </div>" +
            "</div>";
        } else if (
          !isQaWs &&
          ((activeFg && activeFg.isSubmitted) ||
            activeWs.lifecycleStatus === "submitted" ||
            activeWs.lifecycleStatus === "graded")
        ) {
          bottomWrapHtml =
            '<div class="dsh-composer-wrap">' +
            '  <div class="dsh-submitted-bar">' +
            "    <span>已提交至课程教师端（" +
            escapeHtml((activeFg && activeFg.submittedAt) || activeWs.submittedAt || "刚刚") +
            "）</span>" +
            '    <button type="button" class="outline compact-btn" data-action="dsh-reopen-session">重新打开新会话补充更新</button>' +
            "  </div>" +
            "</div>";
        }

        mainBodyHtml =
          '<div class="dsh-thread-scroll" id="dsh-chat-stream">' +
          '  <div class="dsh-thread-inner">' +
          qaWelcomeHtml +
          chatHtml +
          "  </div>" +
          "</div>" +
          bottomWrapHtml;
      }

      var headerLeftHtml = isQaWs
        ? '<div class="dsh-ta-header-ident">' +
          '  <div class="dsh-ta-header-avatar" aria-hidden="true">助教</div>' +
          '  <div class="dsh-ta-header-text">' +
          '    <h3 title="' +
          escapeHtml(taHeaderTitle) +
          '">' +
          escapeHtml(taHeaderTitle) +
          "</h3>" +
          '    <small title="' +
          escapeHtml(taHeaderSub) +
          '">' +
          escapeHtml(taHeaderSub) +
          "</small>" +
          "  </div>" +
          "</div>"
        : '<div class="dsh-main-header-left">' +
          '  <h3 class="dsh-main-title" title="' +
          escapeHtml(bannerTitle) +
          '">' +
          escapeHtml(bannerTitle) +
          "</h3>" +
          mainStatusHtml +
          "</div>";

      var versionBarHtml = "";
      if (!isQaWs && activeWs.lifecycleStatus !== "pending" && activeWs.versions && activeWs.versions.length > 0) {
        var verPillsHtml = activeWs.versions
          .map(function (v) {
            var isActVer = activeVer && v.id === activeVer.id;
            return (
              '<button type="button" class="dsh-version-pill' +
              (isActVer ? " active" : "") +
              '" data-action="dsh-switch-version" data-version-id="' +
              escapeHtml(v.id) +
              '" title="' +
              escapeHtml(v.note || v.label) +
              '">' +
              escapeHtml(v.label || ("版本 " + v.id)) +
              (isActVer ? " · 当前" : "") +
              (v.isSubmittedVersion ? '<span class="dsh-version-submitted-tag">已提交</span>' : "") +
              "</button>"
            );
          })
          .join("");
        versionBarHtml =
          '<div class="dsh-version-bar">' +
          '  <div class="dsh-version-list" role="tablist" aria-label="实验版本切换">' +
          verPillsHtml +
          "  </div>" +
          '  <div class="dsh-version-actions">' +
          (!isVersionLocked
            ? '<button type="button" class="dsh-version-create-btn" data-action="dsh-create-version">＋ 新建版本</button>' +
              '<span class="dsh-version-create-hint">重置干净对话上下文</span>'
            : '<span class="dsh-version-create-hint">已定稿只读归档</span>') +
          "  </div>" +
          "</div>";
      }

      centerHtml =
        '<section class="dsh-main-pane">' +
        '  <div class="dsh-main-header">' +
        headerLeftHtml +
        (headerRightHtml ? '<div class="dsh-main-header-right">' + headerRightHtml + "</div>" : "") +
        "  </div>" +
        versionBarHtml +
        mainBodyHtml +
        "</section>";

      if (isQaWs) {
        var qaWikiKps = linkedCourse ? getCourseKnowledgePoints(linkedCourse) : [];
        var qaMats = (linkedAst && linkedAst.materials) || [];
        var curWikiFilter = state.dshWikiFileFilter || "all";
        if (
          curWikiFilter !== "all" &&
          !qaMats.some(function (m) {
            return m.name === curWikiFilter;
          })
        ) {
          curWikiFilter = "all";
          state.dshWikiFileFilter = "all";
        }
        var visibleWikiKps =
          curWikiFilter === "all"
            ? qaWikiKps
            : qaWikiKps.filter(function (kp) {
                return kp.sourceMaterial === curWikiFilter;
              });

        var wikiFilterBarHtml =
          qaMats.length > 0
            ? '<div class="dsh-wiki-filter-bar">' +
              '  <button type="button" class="dsh-wiki-filter-pill' +
              (curWikiFilter === "all" ? " active" : "") +
              '" data-action="dsh-filter-wiki-file" data-file-name="all">全部 (' +
              qaWikiKps.length +
              ")</button>" +
              qaMats
                .map(function (m) {
                  var shortFile = m.name.replace(/\.(pptx?|pdf|docx?|md|zip|cpp)$/i, "");
                  return (
                    '<button type="button" class="dsh-wiki-filter-pill' +
                    (curWikiFilter === m.name ? " active" : "") +
                    '" data-action="dsh-filter-wiki-file" data-file-name="' +
                    escapeHtml(m.name) +
                    '" title="' +
                    escapeHtml(m.name) +
                    '">' +
                    escapeHtml(shortFile) +
                    "</button>"
                  );
                })
                .join("") +
              "</div>"
            : "";

        var qaWikiCardsHtml =
          visibleWikiKps.length === 0
            ? '<div class="muted" style="font-size:12px">当前文件暂无已解析讲义要点。</div>'
            : visibleWikiKps
                .map(function (kp) {
                  var isHlKp = state.dshHighlightedKpId === kp.id;
                  return (
                    '<div id="dsh-wiki-kp-' +
                    escapeHtml(kp.id) +
                    '" class="dsh-wiki-card' +
                    (isHlKp ? " is-highlighted" : "") +
                    '" data-action="dsh-view-wiki" data-kp-id="' +
                    escapeHtml(kp.id) +
                    '" role="button" tabindex="0">' +
                    '  <div class="flex-between" style="gap:6px;align-items:flex-start">' +
                    '    <strong style="font-size:12.5px;line-height:1.35;flex:1;min-width:0">' +
                    escapeHtml(kp.title || "课程讲义要点") +
                    "</strong>" +
                    '    <button type="button" class="dsh-ask-kp-btn" data-action="dsh-ask-about-kp" data-kp-id="' +
                    escapeHtml(kp.id) +
                    '">问助教这节 →</button>' +
                    "  </div>" +
                    '  <div style="font-size:12px;line-height:1.55;color:#334155">' +
                    escapeHtml(kp.wikiSummary || "") +
                    "</div>" +
                    '  <div class="flex-between muted mono" style="font-size:10.5px;margin-top:2px">' +
                    "    <span>" +
                    escapeHtml((kp.chapter ? kp.chapter + " · " : "") + (kp.sourceMaterial || "课程讲义")) +
                    "</span>" +
                    "    <span>查阅 " +
                    (kp.viewCount || 0) +
                    " 次</span>" +
                    "  </div>" +
                    "</div>"
                  );
                })
                .join("");

        inspectorHtml =
          '<aside class="dsh-right-pane">' +
          '  <div class="dsh-right-header">' +
          '    <strong style="font-size:13px">课程讲义与知识要点</strong>' +
          '    <span class="muted mono" style="font-size:11px">' +
          qaWikiKps.length +
          " 节 · " +
          qaMats.length +
          " 份</span>" +
          "  </div>" +
          '  <div class="dsh-right-body">' +
          wikiFilterBarHtml +
          '    <div class="dsh-wiki-list">' +
          qaWikiCardsHtml +
          "    </div>" +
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
                      '">' +
                      escapeHtml(d) +
                      "</button>"
                    );
                  })
                  .join(" ")
              : "";

          insBodyHtml =
            '<div class="dsh-summary-card">' +
            '  <div class="flex-between"><strong style="font-size:13px">课程关联信息</strong><span class="code-pill">班级码 ' +
            escapeHtml(activeWs.courseCode || "-") +
            "</span></div>" +
            '  <div style="font-size:12.5px">所属课程：' +
            escapeHtml(activeWs.courseFull || "-") +
            " · " +
            escapeHtml(activeWs.teacherName || "周明哲 副教授") +
            "</div>" +
            '  <div class="muted mono" style="font-size:11.5px">截止时间：' +
            escapeHtml((linkedAssign && linkedAssign.deadline) || "暂未设置") +
            "</div>" +
            "</div>" +
            '<div class="dsh-summary-card">' +
            '  <strong style="font-size:13px">作业正文与附件</strong>' +
            renderRichMarkdown((linkedAssign && (linkedAssign.descriptionMd || linkedAssign.description)) || activeWs.taskFullTitle) +
            (docsListHtml
              ? '<div style="margin-top:4px"><div class="muted" style="font-size:11.5px;margin-bottom:4px">作业附件（点击下载）：</div><div class="flex-gap">' +
                docsListHtml +
                "</div></div>"
              : "") +
            "</div>";
        } else if (insTab === "code") {
          var codeFiles = activeWs.codeFiles || [];
          if (codeFiles.length === 0) {
            insBodyHtml =
              '<div class="dsh-summary-card">' +
              "  <strong>工作区尚未初始化</strong>" +
              '  <p class="muted" style="margin:0;font-size:12.5px">请点击中间工作区的“拉取作业资料并开始”，初始化本地工作区文件。</p>' +
              "</div>";
          } else {
            var safeFIdx = Math.min(state.dshCodeFileIdx, codeFiles.length - 1);
            var activeCode = codeFiles[safeFIdx];
            var dshCodeLines = String((activeCode && activeCode.content) || "")
              .replace(/\r\n/g, "\n")
              .split("\n");
            var dshCodeRowsHtml = dshCodeLines
              .map(function (lnText, lnIdx) {
                return (
                  '<div class="code-line-row">' +
                  '  <span class="code-line-num">' +
                  (lnIdx + 1) +
                  "</span>" +
                  '  <span class="code-line-text">' +
                  (escapeHtml(lnText) || " ") +
                  "</span>" +
                  "</div>"
                );
              })
              .join("");
            insBodyHtml =
              '<div class="dsh-code-file-strip">' +
              codeFiles
                .map(function (f, i) {
                  return (
                    '<button type="button" class="dsh-code-file-chip' +
                    (i === safeFIdx ? " active" : "") +
                    '" data-action="dsh-select-code-file" data-file-idx="' +
                    i +
                    '" title="' +
                    escapeHtml(f.path) +
                    '">' +
                    escapeHtml(f.path) +
                    "</button>"
                  );
                })
                .join("") +
              "</div>" +
              '<div class="dsh-code-viewer-box">' +
              '  <div class="code-viewer-header">' +
              '    <span class="mono" style="font-weight:700">' +
              escapeHtml(activeCode.path) +
              "</span>" +
              '    <span class="mono muted">' +
              dshCodeLines.length +
              " 行" +
              (activeCode.changeStat ? " · " + escapeHtml(activeCode.changeStat) : "") +
              "</span>" +
              "  </div>" +
              '  <div class="code-viewer-scroll">' +
              '    <div class="code-numbered-table">' +
              dshCodeRowsHtml +
              "    </div>" +
              "  </div>" +
              "</div>";
          }
        } else {
          var canSubmit = activeWs.lifecycleStatus !== "pending" && !isAssignClosed && !(activeFg && activeFg.isGraded);
          var submitVerTurns = activeVer ? (activeVer.turns || []).length : countWorkspaceTurns(activeWs);
          var submitVerFiles = (activeWs.codeFiles || []).length;
          var submitVersionSelectOpts =
            activeWs.versions && activeWs.versions.length > 0
              ? activeWs.versions
                  .map(function (v) {
                    return (
                      '<option value="' +
                      escapeHtml(v.id) +
                      '"' +
                      (activeVer && v.id === activeVer.id ? " selected" : "") +
                      ">" +
                      escapeHtml((v.label || ("版本 " + v.id)) + (v.isSubmittedVersion ? "（已提交）" : "")) +
                      "</option>"
                    );
                  })
                  .join("")
              : "";
          var submitVersionBoxHtml =
            activeVer
              ? '<div class="dsh-submit-version-box">' +
                '  <div class="flex-between" style="gap:8px;flex-wrap:wrap">' +
                "    <span>当前提交版本：<strong>" +
                escapeHtml(activeVer.label || ("版本 " + activeVer.id)) +
                "</strong>（" +
                submitVerTurns +
                " 轮对话 · " +
                submitVerFiles +
                " 个代码文件）</span>" +
                "  </div>" +
                (activeWs.versions && activeWs.versions.length > 1 && canSubmit
                  ? '  <select id="dsh-submit-version-select" data-action="dsh-select-submit-version" style="height:28px;font-size:12px">' +
                    submitVersionSelectOpts +
                    "</select>"
                  : "") +
                "</div>"
              : "";
          var filesBadges = (activeWs.codeFiles || [])
            .map(function (f) {
              return '<span class="doc-chip mono">' + escapeHtml(f.path) + "</span>";
            })
            .join(" ");
          var isAlreadySubmitted =
            (activeFg && (activeFg.isGraded || activeFg.isSubmitted)) ||
            activeWs.lifecycleStatus === "submitted" ||
            activeWs.lifecycleStatus === "graded";
          var submitBtnText = isAlreadySubmitted ? "更新提交至教师端" : "提交本次作业";

          var finalGradeCardHtml =
            activeFg && activeFg.isGraded
              ? '<div class="dsh-final-grade-card">' +
                '  <div class="flex-between">' +
                '    <strong style="font-size:13px">最终成绩回执</strong>' +
                '    <span class="badge active">教师已锁定</span>' +
                "  </div>" +
                '  <div class="dsh-final-score-num">' +
                activeFg.score +
                ' <span style="font-size:13px;font-weight:600;color:#475569">/ 100 分</span></div>' +
                '  <div class="dsh-final-grade-comment">' +
                escapeHtml(activeFg.comment || "教师已核定最终成绩（无附加文字评语）。") +
                "</div>" +
                "</div>"
              : isAlreadySubmitted
              ? '<div class="dsh-summary-card">' +
                '  <div class="flex-between"><strong>提交状态</strong><span class="badge info">已提交 · 待批改</span></div>' +
                '  <div class="muted mono" style="font-size:11.5px">提交时间：' +
                escapeHtml((activeFg && activeFg.submittedAt) || activeWs.submittedAt || "刚刚") +
                "</div>" +
                "</div>"
              : "";

          var reportBlockHtml = activeWs.reportDoc
            ? '<div class="report-doc-card" style="margin-top:4px">' +
              '  <div class="flex-between"><strong style="font-size:12.5px">' +
              escapeHtml(activeWs.reportDoc.fileName) +
              '</strong><span class="badge active">已附带</span></div>' +
              '  <div class="muted mono" style="font-size:11px">' +
              escapeHtml(activeWs.reportDoc.sizeLabel) +
              "</div>" +
              (!isAssignClosed
                ? '  <div class="flex-gap" style="margin-top:4px"><button type="button" class="outline compact-btn" data-action="dsh-remove-report" style="font-size:11px;padding:3px 8px">移除附件</button></div>'
                : "") +
              "</div>"
            : !isAssignClosed
            ? '<div class="flex-between" style="margin-top:4px">' +
              '  <span class="muted" style="font-size:12px">附带文档（选填，如实验报告 PDF）</span>' +
              '  <button type="button" class="outline compact-btn" style="font-size:11px;padding:3px 8px" data-action="dsh-attach-report">+ 添加文档</button>' +
              "</div>"
            : "";

          var submitSummaryBodyHtml = isAssignClosed
            ? '  <div style="font-size:12px;color:#475569;padding-top:4px;border-top:1px dashed #e2e8f0">' +
              '    <strong style="display:block;margin-bottom:3px;color:var(--ink)">实验小结（已归档）</strong>' +
              '    <div style="line-height:1.55">' +
              escapeHtml(activeWs.summaryNote || "未填写实验小结") +
              "</div>" +
              "  </div>"
            : '  <div class="field-group" style="margin-top:4px;margin-bottom:4px">' +
              '    <label for="dsh-inspector-summary">百字实验小结</label>' +
              '    <textarea id="dsh-inspector-summary" style="min-height:80px" placeholder="简述你的核心实现思路与测试结果...">' +
              escapeHtml(activeWs.summaryNote || "") +
              "</textarea>" +
              "  </div>" +
              '  <button type="button" class="primary full" data-action="dsh-submit-assignment"' +
              (!canSubmit ? " disabled" : "") +
              ">" +
              submitBtnText +
              "</button>";

          var submitRewardHtml = "";
          if (isAlreadySubmitted) {
            submitRewardHtml = activeWs.rewardClaimed
              ? '<div class="dsh-reward-card is-claimed">' +
                '  <div class="flex-between">' +
                '    <span class="status-dot-label"><i class="dot-green"></i><strong>学习激励已到账</strong></span>' +
                '    <span class="badge active">已入账</span>' +
                "  </div>" +
                '  <div class="muted" style="font-size:12px">+10,000 Token 已同步至个人可用 Token</div>' +
                "</div>"
              : '<div class="dsh-reward-card">' +
                '  <div class="flex-between">' +
                '    <span class="status-dot-label"><i class="dot-blue"></i><strong>实验完成激励</strong></span>' +
                '    <span class="mono" style="font-size:12px;font-weight:700;color:var(--blue)">+10,000 Token</span>' +
                "  </div>" +
                '  <div class="muted" style="font-size:12px">已解锁实验完成激励，点击下方手动领取至个人可用余额</div>' +
                '  <button type="button" class="primary compact-primary" data-action="dsh-claim-reward">领取 +10,000 Token</button>' +
                "</div>";
          } else {
            submitRewardHtml =
              '<div class="dsh-summary-card"><span class="muted" style="font-size:12px">提交作业后可手动领取 <strong>+10,000 Token</strong> 实验完成激励（发放至个人可用余额）。</span></div>';
          }

          insBodyHtml =
            finalGradeCardHtml +
            '<div class="dsh-summary-card">' +
            '  <strong style="font-size:13px">' +
            (isAssignClosed ? "归档清点" : "提交前清点") +
            "</strong>" +
            submitVersionBoxHtml +
            '  <div style="font-size:12.5px">过程记录：<strong class="mono">' +
            submitVerTurns +
            " 轮对话</strong></div>" +
            '  <div style="font-size:12.5px">累计消耗：<strong class="mono">' +
            formatNumber(activeWs.tokensUsed) +
            " Token</strong></div>" +
            '  <div style="font-size:12.5px">打包源码文件：</div>' +
            '  <div class="flex-gap">' +
            (filesBadges || '<span class="muted" style="font-size:12px">尚未初始化工作区</span>') +
            "</div>" +
            reportBlockHtml +
            submitSummaryBodyHtml +
            "</div>" +
            submitRewardHtml;
        }

        inspectorHtml =
          '<aside class="dsh-right-pane">' +
          '  <div class="dsh-right-header">' +
          '    <div class="dsh-right-tabs" role="tablist" aria-label="作业详情面板">' +
          '      <button type="button" class="dsh-right-tab-btn' +
          (insTab === "brief" ? " active" : "") +
          '" data-action="dsh-inspector-tab" data-tab="brief">题目要求</button>' +
          '      <button type="button" class="dsh-right-tab-btn' +
          (insTab === "code" ? " active" : "") +
          '" data-action="dsh-inspector-tab" data-tab="code">工作区代码</button>' +
          '      <button type="button" class="dsh-right-tab-btn' +
          (insTab === "submit" ? " active" : "") +
          '" data-action="dsh-inspector-tab" data-tab="submit">提交与成绩</button>' +
          "    </div>" +
          "  </div>" +
          '  <div class="dsh-right-body">' +
          insBodyHtml +
          "  </div>" +
          "</aside>";
      }
    }

    var joinPopoverHtml = state.dshJoinOpen
      ? '<div class="dsh-join-popover">' +
        '  <div style="font-size:11.5px;font-weight:700;color:var(--ink)">输入 6 位班级码加入班级</div>' +
        '  <div class="dsh-join-row">' +
        '    <input id="dsh-join-input" type="text" placeholder="如 CS102B" value="' +
        escapeHtml(state.dshJoinInput) +
        '">' +
        '    <button type="button" class="primary compact-btn" data-action="dsh-submit-join-code">加入</button>' +
        "  </div>" +
        '  <div class="dsh-join-demos">' +
        joinDemosHtml +
        "  </div>" +
        "</div>"
      : "";

    var leftRailHtml =
      '<aside class="dsh-left-rail" aria-label="课程与作业导航">' +
      '  <div class="dsh-rail-header">' +
      '    <span class="dsh-rail-brand">课内实验工作台</span>' +
      '    <button type="button" class="dsh-join-toggle-btn' +
      (state.dshJoinOpen ? " active" : "") +
      '" data-action="dsh-toggle-join">＋ 加入班级</button>' +
      "  </div>" +
      joinPopoverHtml +
      '  <div class="dsh-rail-scroll">' +
      sidebarCourseGroupsHtml +
      "  </div>" +
      '  <div class="dsh-account-dock">' +
      '    <div class="dsh-dock-user-row">' +
      '      <span class="dsh-dock-user-ident"><span>' +
      escapeHtml(student.name) +
      '</span><span class="mono">' +
      escapeHtml(student.studentNo || "") +
      "</span></span>" +
      '      <button type="button" class="dsh-dock-switch-btn" data-action="dsh-open-login">' +
      (state.dshShowLogin ? "返回工作区" : "登录/切换") +
      "</button>" +
      "    </div>" +
      '    <div class="dsh-dock-quota-row">' +
      '      <span class="dsh-dock-quota-val"><span>可用 Token</span><strong>' +
      formatNumber(student.extraTokenBalance) +
      "</strong></span>" +
      '      <button type="button" class="dsh-dock-topup-btn" data-action="open-extra-modal">去领额度</button>' +
      "    </div>" +
      "  </div>" +
      renderWatermarkFooter(true) +
      "</aside>";

    return (
      '<main class="content dsh-content is-v15">' +
      (state.dshShowLogin
        ? '<div class="dsh-shell-3col two-pane">' +
          leftRailHtml +
          '<section class="dsh-main-pane" style="overflow-y:auto">' +
          renderDshLoginOverlay() +
          "</section>" +
          "</div>"
        : '<div class="dsh-shell-3col">' +
          leftRailHtml +
          centerHtml +
          inspectorHtml +
          "</div>") +
      "</main>"
    );
  }

  /* ==================== Teacher & Shared Modals (admin.html .modal-form / .modal-wide) ==================== */
  function renderModal() {
    if (!state.modal) return "";
    var mType = state.modal.type;

    // 1. Class Create / Edit Modal (.modal-form)
    if (mType === "courseModal") {
      var isEdit = state.modal.mode === "edit";
      var editCourse = isEdit ? getCourse(state.modal.courseId) : null;
      var cClassVal = editCourse ? getCourseClassName(editCourse) : "";
      var cSubjectVal = editCourse ? getCourseSubject(editCourse) : "";
      var cTagsVal = editCourse ? getCourseTags(editCourse).join("、") : "";
      var reusableCourses = !isEdit
        ? state.courses.filter(function (c) {
            var ca = getCourseAssistant(c);
            return (ca.materials && ca.materials.length > 0) || (ca.knowledgePoints && ca.knowledgePoints.length > 0);
          })
        : [];
      var reuseOptsHtml =
        '<option value="">暂不复用（从零上传本班知识库）</option>' +
        reusableCourses
          .map(function (c) {
            var matCnt = (getCourseAssistant(c).materials || []).length;
            return (
              '<option value="' +
              escapeHtml(c.id) +
              '">' +
              escapeHtml(getCourseClassName(c) + " · " + getCourseSubject(c) + "（" + matCnt + " 份文件）") +
              "</option>"
            );
          })
          .join("");

      return (
        '<div class="modal" data-action="backdrop-close">' +
        '  <div class="modal-box modal-form" role="dialog" aria-modal="true" aria-labelledby="courseModalTitle">' +
        '    <button type="button" class="close" data-action="close-modal" aria-label="关闭">×</button>' +
        '    <h3 id="courseModalTitle">' +
        (isEdit ? "编辑班级信息" : "新建班级") +
        "</h3>" +
        '    <p class="muted modal-desc">' +
        (isEdit
          ? "修改班级名称、教学科目与开课标签。"
          : "输入班级名称与教学科目即可创建，系统自动生成唯一 6 位班级码。") +
        "</p>" +
        '    <label for="course-name-input">班级名称</label>' +
        '    <input id="course-name-input" maxlength="80" value="' +
        escapeHtml(cClassVal) +
        '" placeholder="例如：计科 2504 班">' +
        '    <label for="course-subject-input" class="field-gap">教学科目</label>' +
        '    <input id="course-subject-input" maxlength="80" value="' +
        escapeHtml(cSubjectVal) +
        '" placeholder="例如：计算机及程序设计基础（C++）">' +
        '    <label for="course-tags-input" class="field-gap">开课标签（选填）</label>' +
        '    <input id="course-tags-input" maxlength="80" value="' +
        escapeHtml(cTagsVal) +
        '" placeholder="多个用顿号或逗号分隔，如：2026 秋、大一">' +
        (!isEdit
          ? '    <label for="course-reuse-kb-select" class="field-gap">从已有班级复用知识库（选填）</label>' +
            '    <select id="course-reuse-kb-select">' +
            reuseOptsHtml +
            "</select>"
          : '    <label for="course-status-select" class="field-gap">班级状态</label>' +
            '    <select id="course-status-select">' +
            '      <option value="active"' +
            (editCourse.status !== "archived" ? " selected" : "") +
            ">开课中</option>" +
            '      <option value="archived"' +
            (editCourse.status === "archived" ? " selected" : "") +
            ">已结课归档</option>" +
            "    </select>") +
        '    <p class="hint">创建后直接进入本班工作台，可上传课件知识文件，或复制 6 位班级码发给学生加入。</p>' +
        (!isEdit
          ? '    <div class="notice" style="margin-top:10px;font-size:12px">平台默认核配班级课内总池 <strong>300,000,000 Token</strong>（人均基准 1,000 万），入班后可在「班级名单」调整分配。</div>'
          : "") +
        '    <div class="modal-actions">' +
        '      <button type="button" class="ghost" data-action="close-modal">取消</button>' +
        '      <button type="button" class="primary" data-action="confirm-course">' +
        (isEdit ? "保存修改" : "确认创建并进入班级") +
        "</button>" +
        "    </div>" +
        "  </div>" +
        "</div>"
      );
    }

    // 3. Student DSH External Agent Config Modal
    if (mType === "extAgentModal") {
      var extCfg = (state.dshData && state.dshData.externalAgentConfig) || {
        baseUrl: "https://relay.huanxilabs.cn/v1",
        supportedAgents: ["Codex CLI", "Cursor", "Claude Code", "课内实验工作台"],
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
        '    <h3 id="modal-ext-agent-title">自选外部 Agent 接入（自定义工具配置）</h3>' +
        '    <p class="muted" style="font-size:13px;line-height:1.6">软件工程等高年级工程类课程不限制具体工具或模型。可使用个人中转凭证直接接入你熟悉的外部编码 Agent，提交代码与日志同步回实验工作台即可。</p>' +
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

    // 4. Student Token Portal Modal (Class allocation + Platform claim)
    if (mType === "extraPortal") {
      var stu = state.dshData.student || state.platformMeta.currentStudent;
      var joinedClassTokenRowsHtml = state.courses
        .filter(function (c) {
          return !!c.studentDshJoined;
        })
        .map(function (c) {
          var poolC = getCourseTokenPoolSummary(c);
          var rosterStu = getCourseRosterRecords(c).find(function (r) {
            return (stu.studentNo && r.studentNo === stu.studentNo) || (stu.name && r.name === stu.name);
          });
          var allocNum = rosterStu ? Number(rosterStu.allocatedTokens) || 0 : poolC.perStudentStandard;
          var usedNum = rosterStu ? Number(rosterStu.usedTokens) || 0 : 0;
          var cClaimed = rosterStu ? rosterStu.claimStatus === "claimed" || rosterStu.hasJoinedCode : true;
          return (
            '<div class="token-portal-row">' +
            "  <div>" +
            "    <strong>" +
            escapeHtml(getCourseClassName(c)) +
            "：" +
            formatNumber(allocNum) +
            " Token</strong>" +
            '    <div class="muted" style="font-size:11.5px">已用 ' +
            formatNumber(usedNum) +
            " · 单次实验参考 " +
            formatNumber(poolC.perLabRef) +
            " Token</div>" +
            "  </div>" +
            '  <span class="token-claim-tag ' +
            (cClaimed ? "is-claimed" : "is-pending") +
            '">' +
            (cClaimed ? "已发放" : "待认领") +
            "</span>" +
            "</div>"
          );
        })
        .join("");
      return (
        '<div class="modal" data-action="backdrop-close">' +
        '  <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="modal-extra-title">' +
        '    <button type="button" class="close" data-action="close-modal" aria-label="关闭">×</button>' +
        '    <h3 id="modal-extra-title">Token 额度认领与账户明细</h3>' +
        '    <p class="muted" style="font-size:13px;line-height:1.6">查看各班级课内分配额度与当前个人可用余额，可在平台认领补给额度与实验完成激励。</p>' +
        '    <div class="token-portal-section">' +
        '      <div style="font-size:12.5px;font-weight:700;color:var(--ink)">1. 本班课内分配额度</div>' +
        (joinedClassTokenRowsHtml || '<div class="muted" style="font-size:12px">暂未加入班级，加入后自动同步本班课内分配额度。</div>') +
        "    </div>" +
        '    <div class="token-portal-section">' +
        '      <div style="font-size:12.5px;font-weight:700;color:var(--ink)">2. 平台额度认领与完成激励</div>' +
        '      <div class="token-portal-row">' +
        "        <span>当前学生：<strong class=\"mono\">" +
        escapeHtml(stu.name + " (" + stu.studentNo + ")") +
        "</strong></span>" +
        '        <span>可用 Token：<strong class="mono">' +
        formatNumber(stu.extraTokenBalance) +
        "</strong></span>" +
        "      </div>" +
        '      <div class="muted" style="font-size:12px">每完成并提交 1 次实验，可在右栏「提交与成绩」领取 +10,000 Token 实验完成激励（发放至个人可用余额）。</div>' +
        "    </div>" +
        '    <div class="modal-actions">' +
        '      <button type="button" class="outline" data-action="close-modal">关闭</button>' +
        '      <button type="button" class="primary" data-action="simulate-extra-topup">在平台认领 +500,000 Token</button>' +
        "    </div>" +
        "  </div>" +
        "</div>"
      );
    }

    if (mType === "adjustTokenModal") {
      var adjCourse = getCourse(state.modal.courseId || state.selectedCourseId);
      var adjStuNo = state.modal.studentNo || "";
      var adjStu = getCourseRosterRecords(adjCourse).find(function (r) {
        return r.studentNo === adjStuNo;
      });
      if (!adjCourse || !adjStu) return "";
      var adjPool = getCourseTokenPoolSummary(adjCourse);
      var curAlloc = Number(adjStu.allocatedTokens) || 0;
      var curUsed = Number(adjStu.usedTokens) || 0;
      var maxAllowed = adjPool.remainingPool + curAlloc;
      var presetList = [
        { val: 5000000, label: "500 万" },
        { val: 10000000, label: "1,000 万（标准）" },
        { val: 15000000, label: "1,500 万（课设加额）" }
      ];
      var presetBtnsHtml = presetList
        .map(function (p) {
          var isActP = Number(state.modal.draftAllocatedTokens !== undefined ? state.modal.draftAllocatedTokens : curAlloc) === p.val;
          return (
            '<button type="button" class="token-preset-btn' +
            (isActP ? " active" : "") +
            '" data-action="pick-token-preset" data-amount="' +
            p.val +
            '">' +
            escapeHtml(p.label) +
            "</button>"
          );
        })
        .join("");
      var inputVal = state.modal.draftAllocatedTokens !== undefined ? state.modal.draftAllocatedTokens : curAlloc;
      return (
        '<div class="modal" data-action="backdrop-close">' +
        '  <div class="modal-box modal-form" role="dialog" aria-modal="true" aria-labelledby="adjustTokenTitle">' +
        '    <button type="button" class="close" data-action="close-modal" aria-label="关闭">×</button>' +
        '    <h3 id="adjustTokenTitle">调整学生课内 Token 分配额度</h3>' +
        '    <p class="muted modal-desc">' +
        escapeHtml(adjStu.name + "（" + adjStu.studentNo + "）· " + getCourseClassName(adjCourse)) +
        "</p>" +
        '    <div class="token-portal-section">' +
        '      <div class="token-portal-row"><span>学生当前已消耗</span><strong class="mono">' +
        formatNumber(curUsed) +
        " Token</strong></div>" +
        '      <div class="token-portal-row"><span>本生最高可分配上限（含本班剩余池）</span><strong class="mono">' +
        formatNumber(maxAllowed) +
        " Token</strong></div>" +
        "    </div>" +
        '    <label style="margin-top:8px">快捷档位</label>' +
        '    <div class="token-preset-row">' +
        presetBtnsHtml +
        "    </div>" +
        '    <label for="adjust-token-input" class="field-gap">自定义分配额度（Token）</label>' +
        '    <input id="adjust-token-input" type="number" min="' +
        curUsed +
        '" max="' +
        maxAllowed +
        '" step="100000" value="' +
        escapeHtml(String(inputVal)) +
        '">' +
        '    <div class="modal-actions">' +
        '      <button type="button" class="ghost" data-action="close-modal">取消</button>' +
        '      <button type="button" class="primary" data-action="confirm-adjust-student-token">确认调整</button>' +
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

    if (mType === "deleteAssignModal") {
      var delAssign = findAssignmentById(state.modal.assignmentId);
      if (!delAssign) return "";
      var delCourse = getCourse(delAssign.courseId);
      var delInfo = getAssignmentLifecycleInfo(delAssign);
      var isDraftDel = delAssign.status === "draft";
      var subCount = (delAssign.submissions && delAssign.submissions.length) || delAssign.submittedCount || 0;
      var gradedCount = (delAssign.submissions || []).filter(function (s) {
        return s.gradedStatus === "graded";
      }).length;
      var stageNoticeHtml = isDraftDel
        ? '<div class="notice" style="margin:12px 0">该草稿尚未向学生端开放，删除后将从当前班级作业列表移除且不可恢复。</div>'
        : '<div class="notice" style="margin:12px 0;background:#fef2f2;border-color:#fecaca;color:#991b1b">' +
          "<strong>高影响操作提示：</strong>该作业当前处于「" +
          escapeHtml(delInfo.label) +
          "」阶段，" +
          (subCount > 0
            ? "已有 <strong>" +
              subCount +
              " 份</strong>学生提交记录" +
              (gradedCount > 0 ? "（其中 <strong>" + gradedCount + " 人</strong>已完成教师定分）" : "") +
              "。"
            : "当前尚无学生提交记录。") +
          "删除后将<strong>同步从学生端任务栏移除，且不再计入本班「成绩汇总」</strong>，操作不可恢复。" +
          "</div>";

      return (
        '<div class="modal" data-action="backdrop-close">' +
        '  <div class="modal-box modal-form" role="dialog" aria-modal="true" aria-labelledby="deleteAssignModalTitle">' +
        '    <button type="button" class="close" data-action="close-modal" aria-label="关闭">×</button>' +
        '    <h3 id="deleteAssignModalTitle">确认删除作业</h3>' +
        '    <p class="muted modal-desc">班级：' +
        escapeHtml(delCourse ? getCourseClassName(delCourse) + " (" + getCourseClassCode(delCourse) + ")" : "当前班级") +
        "</p>" +
        '    <div style="padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:#f8fafc">' +
        '      <div style="font-size:12px;color:var(--muted);margin-bottom:2px">待删除作业</div>' +
        '      <div style="font-weight:700;font-size:14px">' +
        escapeHtml(delAssign.title) +
        "</div>" +
        "    </div>" +
        stageNoticeHtml +
        '    <div class="modal-actions">' +
        '      <button type="button" class="ghost" data-action="close-modal">取消</button>' +
        '      <button type="button" class="danger-primary-btn" data-action="confirm-delete-assignment">确认删除</button>' +
        "    </div>" +
        "  </div>" +
        "</div>"
      );
    }

    if (mType === "assignSpecModal") {
      var specAssign = findAssignmentById(state.modal.assignmentId) || getSelectedAssignment();
      if (!specAssign) return "";
      var specCourse = getCourse(specAssign.courseId);
      var specAtts = specAssign.attachments || [];
      return (
        '<div class="modal" data-action="backdrop-close">' +
        '  <div class="modal-box modal-wide" role="dialog" aria-modal="true" aria-labelledby="assignSpecModalTitle">' +
        '    <button type="button" class="close" data-action="close-modal" aria-label="关闭">×</button>' +
        '    <h3 id="assignSpecModalTitle">' +
        escapeHtml(specAssign.title) +
        "</h3>" +
        '    <p class="muted modal-desc">' +
        escapeHtml(specCourse ? getCourseClassName(specCourse) + " · " + getCourseSubject(specCourse) : "本课作业") +
        " · 截止 " +
        escapeHtml(specAssign.deadline || "未设") +
        "</p>" +
        (specAtts.length > 0
          ? '<div class="notice" style="margin-top:10px;margin-bottom:12px">' +
            "  <strong>作业附件（" +
            specAtts.length +
            " 个）：</strong>" +
            '  <div class="flex-gap" style="margin-top:6px">' +
            specAtts
              .map(function (att) {
                return '<span class="doc-chip mono">' + escapeHtml(att) + "</span>";
              })
              .join(" ") +
            "  </div>" +
            "</div>"
          : "") +
        '    <div style="max-height:420px;overflow-y:auto;padding-right:4px">' +
        renderRichMarkdown(specAssign.descriptionMd || specAssign.description || "暂无正文要求。") +
        "    </div>" +
        '    <div class="modal-actions">' +
        '      <button type="button" class="outline" data-action="close-modal">关闭</button>' +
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
          bodyHtml +=
            '<main class="teacher-workspace-shell">' +
            primaryViewHtml +
            renderWatermarkFooter(false) +
            "</main>";
        } else {
          var curCourseForApp = getCourse(state.selectedCourseId);
          var curAssignForApp = getSelectedAssignment();
          if (curAssignForApp && curCourseForApp && curAssignForApp.courseId !== curCourseForApp.id) {
            curAssignForApp = null;
          }
          bodyHtml +=
            '<div class="course-shell-3col">' +
            renderCourseLeftSidebar(curCourseForApp) +
            '  <main class="course-center-canvas">' +
            primaryViewHtml +
            renderWatermarkFooter(false) +
            "  </main>" +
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
      activeVersionId: "v1",
      submittedVersionId: null,
      versions: [],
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
    state.selectedKbFile = nextMat.name;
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
            "1. 在实验工作区独立拆解模块并完成核心逻辑实现。",
            "2. 覆盖正常输入、空边界及异常回滚场景。",
            focus ? "3. 专项自查：" + focus + "。" : "3. 提交时附带完整自测运行记录与百字实验小结。"
          ].join("\n")
        : tpl.descriptionMd || baseDraft.descriptionMd;

    state.draftMaterialName = pickedMat;
    state.draftFocusNote = focus;
    state.publishDraft = {
      title: nextTitle,
      deadline: tpl.deadline || baseDraft.deadline,
      descriptionMd: nextDesc,
      attachments: baseAtts.length > 0 ? baseAtts : baseDraft.attachments,
      mdPreviewMode: false,
      targetScope: "all",
      targetStudents: [],
      knowledgePointIds: [],
      syncSiblingIds: []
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
    var clsName = String((opts && (opts.className || opts.classLabel)) || "默认班级").trim() || "默认班级";
    var rawSubj = String((opts && (opts.subjectName || opts.rawName)) || clsName).trim();
    var formattedSubject = rawSubj.replace(/[《》]/g, "");
    var cTags = Array.isArray(opts && opts.tags) ? opts.tags.slice() : [];
    var reuseCourse = (opts && opts.reuseFromCourse) || null;
    var isEmptyMaterials = !!(opts && opts.emptyMaterials) && !reuseCourse;
    var newId = "c_new_" + Date.now();
    var newCode = generateUniqueCourseCode();
    var tInfo = state.platformMeta.currentTeacher;
    var termLabel = (cTags.length > 0 ? cTags.join(" · ") + " · " : "") + clsName;
    var inviteText = buildClassInviteText({
      name: formattedSubject,
      subjectName: formattedSubject,
      className: clsName,
      classCode: newCode,
      courseCode: newCode
    });

    var astObj = createDefaultAssistant(formattedSubject, { emptyMaterials: isEmptyMaterials });
    if (reuseCourse) {
      var srcAst = getCourseAssistant(reuseCourse);
      astObj.materials = deepClone(srcAst.materials || []);
      astObj.knowledgePoints = deepClone(srcAst.knowledgePoints || []);
      if (srcAst.draftTemplate) astObj.draftTemplate = deepClone(srcAst.draftTemplate);
      if (astObj.teacherChat && astObj.teacherChat[0]) {
        astObj.teacherChat[0].text =
          "已创建班级「" +
          clsName +
          "」（科目《" +
          formattedSubject +
          "》，班级码 **" +
          newCode +
          "**），并已从「" +
          getCourseClassName(reuseCourse) +
          "」复用 **" +
          astObj.materials.length +
          " 份知识文件**与 **" +
          astObj.knowledgePoints.length +
          " 个知识点 Wiki**。学生名单与作业提交完全独立隔离。";
      }
    }

    var newCourse = {
      id: newId,
      code: newCode.slice(0, 5),
      courseCode: newCode,
      classCode: newCode,
      name: formattedSubject,
      subjectName: formattedSubject,
      className: clsName,
      classLabel: clsName,
      scheduleHint: cTags[0] || "新建班级",
      tags: cTags,
      term: cTags[0] || "",
      gradeLevel: cTags[1] || "",
      termLabel: termLabel,
      gradeLabel: (cTags[0] ? cTags[0] + " · " : "") + "0 人已加入",
      status: "active",
      studentCount: 60,
      joinedCount: 0,
      linkedStudentCount: 0,
      teacherName: tInfo ? tInfo.name : "周明哲 副教授",
      studentDshJoined: false,
      inviteText: inviteText,
      classTokenPool: {
        totalQuota: 300000000,
        perStudentStandard: 10000000,
        perLabRef: 500000,
        sourceLabel: "平台核定配额"
      },
      rosterWhitelist: [],
      joinedStudentsSample: [],
      assistant: astObj
    };

    state.courses.unshift(newCourse);
    state.selectedCourseId = newId;
    state.lastCreatedCourse = {
      id: newId,
      name: formattedSubject,
      className: clsName,
      courseCode: newCode,
      classCode: newCode,
      termLabel: newCourse.termLabel,
      inviteText: inviteText
    };
    return newCourse;
  }

  function handleConfirmCourse() {
    var nameEl = document.getElementById("course-name-input");
    var subjEl = document.getElementById("course-subject-input");
    var tagsEl = document.getElementById("course-tags-input");
    var statusEl = document.getElementById("course-status-select");
    var reuseEl = document.getElementById("course-reuse-kb-select");

    var clsName = nameEl ? nameEl.value.trim() : "";
    var subjName = subjEl ? subjEl.value.trim().replace(/[《》]/g, "") : "";
    var cTags = parseCourseTagsInput(tagsEl ? tagsEl.value : "");

    if (!clsName) {
      showToast("请填写班级名称");
      if (nameEl) nameEl.focus();
      return;
    }
    if (!subjName) {
      showToast("请填写教学科目");
      if (subjEl) subjEl.focus();
      return;
    }

    var termLabel = (cTags.length > 0 ? cTags.join(" · ") + " · " : "") + clsName;

    if (state.modal && state.modal.mode === "edit" && state.modal.courseId) {
      var editObj = getCourse(state.modal.courseId);
      if (editObj) {
        editObj.className = clsName;
        editObj.classLabel = clsName;
        editObj.subjectName = subjName;
        editObj.name = subjName;
        editObj.tags = cTags;
        editObj.term = cTags[0] || "";
        editObj.gradeLevel = cTags[1] || "";
        editObj.termLabel = termLabel;
        if (statusEl && (statusEl.value === "active" || statusEl.value === "archived")) {
          editObj.status = statusEl.value;
        }
        editObj.inviteText = buildClassInviteText(editObj);
        (state.dshData.workspaces || []).forEach(function (w) {
          if (w.courseId === editObj.id) {
            w.courseFull = subjName;
            w.courseShort = subjName.replace(/程序设计.*/, "");
          }
        });
        state.modal = null;
        renderApp();
        showToast("已更新班级「" + clsName + "」信息");
      }
      return;
    }

    var reuseCourse = reuseEl && reuseEl.value ? getCourse(reuseEl.value) : null;
    var createdCourse = createCourseEntry({
      className: clsName,
      subjectName: subjName,
      tags: cTags,
      reuseFromCourse: reuseCourse,
      emptyMaterials: !reuseCourse
    });
    state.modal = null;
    state.selectedCourseId = createdCourse.id;
    state.selectedAssignmentId = "";
    state.teacherView = "course";
    state.courseSubTab = "assignments";
    state.publishStatusFilter = "all";
    state.publishSearchQuery = "";
    state.publishDraft = makeInitialPublishDraft(createdCourse);
    renderApp();
    showToast(
      "已创建班级「" +
        getCourseClassName(createdCourse) +
        "」（班级码 " +
        getCourseClassCode(createdCourse) +
        "），已直接进入班级工作台"
    );
  }

  function commitSyllabusPlansToDrafts(course, syllabusName, planTemplates) {
    if (!course) return null;
    var ast = getCourseAssistant(course);
    if (!ast.materials) ast.materials = [];
    if (
      syllabusName &&
      !ast.materials.some(function (m) {
        return m.name === syllabusName;
      })
    ) {
      ast.materials.unshift({ name: syllabusName, type: "教学大纲", syncedToDsh: true });
    }
    var existingCount = getCourseAssignments(course.id).length;
    var createdIds = [];
    (planTemplates || []).forEach(function (tpl, idx) {
      var aid = "a_plan_" + Date.now() + "_" + (idx + 1);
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
        linkedCount: course.joinedCount || 0,
        draftCount: 0,
        submittedCount: 0,
        notStartedCount: course.joinedCount || 0,
        totalCount: course.studentCount || course.joinedCount || 60,
        linkedToStudentDsh: false,
        attachments: syllabusName ? [syllabusName] : [],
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
        objectiveReportSummary: "由《" + (syllabusName || "教学大纲") + "》拆解的待发布实验草稿，老师确认发布后才会同步至学生端。",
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
    return { syllabusName: syllabusName, createdIds: createdIds };
  }

  function handleImportSyllabusPlan(course, customFileName, silentMode) {
    if (!course) return null;
    var cleanTitle = cleanCourseTitle(course.name);
    var syllabusName = customFileName || cleanTitle + "-教学大纲与实验指导书.pdf";
    var planTemplates = buildSyllabusPlanTemplates(course, syllabusName, 4, false);
    var res = commitSyllabusPlansToDrafts(course, syllabusName, planTemplates);
    if (silentMode) return res;
    var ast = getCourseAssistant(course);
    if (!ast.teacherChat) ast.teacherChat = [];
    ast.teacherChat.push({
      role: "assistant",
      time: "刚刚",
      text: "已解析《" + syllabusName + "》并为您生成 **4 项待发布实验草稿**。"
    });
    renderApp();
    scrollAssistantChatToBottom();
    showToast("已从《" + syllabusName + "》拆出 4 项待发布实验草稿");
    return res;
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
        lastActiveNote: "已在学生端收到新作业，尚未开始"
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
    var attachments = (draft.attachments || []).filter(Boolean);
    var targetScope = draft.targetScope === "selected" ? "selected" : "all";
    var targetStudents = Array.isArray(draft.targetStudents) ? draft.targetStudents.slice() : [];
    var knowledgePointIds = Array.isArray(draft.knowledgePointIds) ? draft.knowledgePointIds.slice() : [];
    var syncSiblingIds = Array.isArray(draft.syncSiblingIds) ? draft.syncSiblingIds.slice() : [];

    if (!title) {
      showToast("请填写作业标题");
      return;
    }
    if (!asDraft && targetScope === "selected" && targetStudents.length === 0) {
      showToast("请至少勾选 1 名定向发布学生，或切换为「本班全部学生」");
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
      editAssign.attachments = attachments;
      editAssign.targetScope = targetScope;
      editAssign.targetStudents = targetStudents;
      editAssign.knowledgePointIds = knowledgePointIds;
      editAssign.description = plainDesc || editAssign.description || "请按作业正文要求在实验工作区完成并提交。";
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
          showToast("已保存草稿《" + title + "》（暂不推送给学生端）");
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
            : "已正式发布《" + title + "》，已同步至本班已加入学生端"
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
      description: plainDesc || "请按作业正文要求在实验工作区完成并提交。",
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
        ? "待发布草稿，正式发布开放后将同步至学生端。"
        : targetScope === "selected"
        ? "已向指定的 " + targetStudents.length + " 名学生定向推送强化作业。"
        : "新作业刚发布，已自动推送给本班已加入的 " + joinedCnt + " 名同学。",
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

    var sibDraftCount = 0;
    syncSiblingIds.forEach(function (sibId, sIdx) {
      var sibCourse = getCourse(sibId);
      if (!sibCourse || sibCourse.id === course.id) return;
      sibDraftCount += 1;
      state.assignments.unshift({
        id: "a_sib_" + Date.now() + "_" + (sIdx + 1),
        courseId: sibCourse.id,
        title: title,
        status: "draft",
        taGraded: false,
        teacherRubricText: newAssign.teacherRubricText,
        deadline: deadline,
        targetScope: "all",
        targetStudents: [],
        knowledgePointIds: knowledgePointIds.slice(),
        linkedCount: 0,
        draftCount: 0,
        submittedCount: 0,
        notStartedCount: 0,
        totalCount: sibCourse.studentCount || sibCourse.joinedCount || 35,
        linkedToStudentDsh: false,
        attachments: attachments.slice(),
        description: newAssign.description,
        descriptionMd: newAssign.descriptionMd,
        objectiveMetrics: deepClone(newAssign.objectiveMetrics),
        objectiveReportSummary: "由「" + getCourseClassName(course) + "」同步生成的待发布草稿，确认发布后才会推给本班学生。",
        topicClusters: [],
        behaviorDistribution: deepClone(newAssign.behaviorDistribution),
        teachingSuggestions: ["待发布开放后，系统将随学生提交自动生成学情诊断。"],
        starterFiles: deepClone(starterFiles),
        unsubmittedStudents: [],
        submissions: []
      });
    });

    state.editingAssignmentId = null;
    state.publishDraft = makeInitialPublishDraft(course);
    state.lastDraftedByAssistant = false;
    state.modal = null;
    state.teacherView = "course";
    state.courseSubTab = "assignments";
    renderApp();
    var sibSuffix = sibDraftCount > 0 ? "（并同步至 " + sibDraftCount + " 个同科目平行班草稿）" : "";
    showToast(
      (asDraft
        ? "已保存草稿《" + title + "》（暂不推送给学生端）"
        : targetScope === "selected"
        ? "已定向发布《" + title + "》给所选 " + targetStudents.length + " 名学生"
        : "已发布《" + title + "》，已同步至本班已加入的学生端") + sibSuffix
    );
  }

  function publishDraftAssignmentNow(assignId) {
    var assign = findAssignmentById(assignId);
    if (!assign) return;
    var course = getCourse(assign.courseId);
    assign.status = "evaluating";
    assign.linkedCount = Math.max(assign.linkedCount || 0, course.joinedCount || 0);
    assign.notStartedCount = Math.max(assign.notStartedCount || 0, course.joinedCount || 0);
    assign.objectiveReportSummary = "已开放发布，并自动推送给本班已加入的同学。";
    syncPublishedAssignmentToDsh(assign, course);
    renderApp();
    showToast("已正式发布《" + assign.title + "》，并推送至学生端");
  }

  function handleDeleteAssignment(assignId) {
    var targetAssign = findAssignmentById(assignId);
    if (!targetAssign) {
      state.modal = null;
      renderModalsOnly();
      return;
    }
    var targetTitle = targetAssign.title || "未命名作业";
    var targetCourseId = targetAssign.courseId;
    var targetCourse = getCourse(targetCourseId);

    state.assignments = state.assignments.filter(function (a) {
      return a.id !== assignId;
    });

    state.dshData.workspaces = (state.dshData.workspaces || []).filter(function (w) {
      return w.assignmentId !== assignId;
    });

    var currentWsExists = state.dshData.workspaces.some(function (w) {
      return w.key === state.dshWorkspaceKey;
    });
    if (!currentWsExists) {
      var fallbackWs =
        state.dshData.workspaces.find(function (w) {
          return w.courseId === targetCourseId && w.mode === "qa";
        }) ||
        state.dshData.workspaces.find(function (w) {
          return w.courseId === targetCourseId;
        }) ||
        (targetCourse && targetCourse.studentDshJoined ? ensureCourseQaWorkspace(targetCourse) : null) ||
        state.dshData.workspaces[0] ||
        null;
      if (fallbackWs) {
        state.dshWorkspaceKey = fallbackWs.key;
      } else {
        state.dshWorkspaceKey = "";
        state.dshShowLogin = true;
      }
    }

    var remainingInCourse = getCourseAssignments(targetCourseId);
    if (state.selectedAssignmentId === assignId) {
      state.selectedAssignmentId = remainingInCourse[0] ? remainingInCourse[0].id : "";
    }
    if (state.editingAssignmentId === assignId) {
      state.editingAssignmentId = null;
      state.returnToViewAfterEdit = "course";
      state.publishDraft = makeInitialPublishDraft(targetCourse);
    }
    if (state.regradedAssignmentId === assignId) {
      state.regradedAssignmentId = null;
      state.regradedStudentIds = [];
    }

    state.modal = null;
    if (state.teacherView === "assignment" || state.teacherView === "publish") {
      state.teacherView = "course";
      state.courseSubTab = "assignments";
    }
    renderApp();
    showToast("已删除作业「" + targetTitle + "」");
  }

  function handleJoinByCode(rawCode) {
    var code = (rawCode || "").trim().toUpperCase();
    if (!code) {
      showToast("请输入 6 位班级码（如 CS102B）");
      return;
    }

    var st = state.dshData.student;
    var matchedCourse = findCourseByClassCode(code);
    if (!matchedCourse) {
      showToast("未找到班级码 " + code + "（可试 CS102B、CL101A 或教师新建班级的班级码）");
      return;
    }
    var usedCode = getCourseClassCode(matchedCourse) || code;
    var clsName = getCourseClassName(matchedCourse);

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
        className: clsName,
        joinedAt: "刚刚",
        submittedTasksCount: 0
      });
    }
    if (!wasJoined) {
      matchedCourse.joinedCount = (matchedCourse.joinedCount || 0) + 1;
      matchedCourse.linkedStudentCount = matchedCourse.joinedCount;
    }

    var qaWs = ensureCourseQaWorkspace(matchedCourse);
    var cAssigns = getCourseAssignments(matchedCourse.id).filter(function (a) {
      if (a.status === "draft") return false;
      if (
        a.targetScope === "selected" &&
        Array.isArray(a.targetStudents) &&
        st &&
        st.studentNo &&
        a.targetStudents.indexOf(st.studentNo) === -1
      ) {
        return false;
      }
      return true;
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
    state.dshJoinOpen = false;
    state.dshWikiFileFilter = "all";
    renderApp();
    var clsHint = "（" + clsName + "）";
    if (cAssigns.length > 0) {
      showToast("已通过班级码 " + usedCode + clsHint + " 加入《" + getCourseSubject(matchedCourse) + "》（同步 " + cAssigns.length + " 项已发布作业）");
    } else {
      showToast("已通过班级码 " + usedCode + clsHint + " 加入《" + getCourseSubject(matchedCourse) + "》，老师发布作业后将自动同步");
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
        label: "版本 v1 对话",
        turns: []
      }
    ];
    ws.activeSessionId = firstSessId;
    ws.activeVersionId = "v1";
    ws.submittedVersionId = null;
    ws.versions = [
      {
        id: "v1",
        label: "版本 v1",
        note: "初始版本",
        createdAt: "刚刚",
        turns: [],
        codeFiles: deepClone(starterFiles),
        codeSnippet: (starterFiles[0] && starterFiles[0].content) || "",
        isSubmittedVersion: false
      }
    ];
    ws._syncedVerId = "v1";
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
          u.lastActiveNote = "已在实验工作区初始化文件并开启版本 v1（尚未提交）";
        }
      });
    }

    renderApp();
    showToast("已初始化工作区至 " + ws.workspacePath + "，进入 Session 1");
  }

  function pushDshTurn(ws, promptText, replyText, attachments, toolsUsed, insightTag, citedRefs, extraMeta) {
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
      citedKpIds: (extraMeta && extraMeta.citedKpIds) || [],
      isOutOfScope: !!(extraMeta && extraMeta.isOutOfScope),
      qaModeLabel: (extraMeta && extraMeta.qaModeLabel) || "",
      topicTag: insightTag || "课堂实时交互",
      tokens: cost
    });
    ws.tokensUsed = (ws.tokensUsed || 0) + cost;

    var st = state.dshData.student;
    st.extraTokenBalance = Math.max(0, (st.extraTokenBalance || 0) - cost);
    state.dshDraftAttach = false;
    state.dshDraftInput = "";
    if (ws.mode !== "qa") {
      saveCurrentVersionSnapshot(ws);
    }
  }

  function handleDshSubmit() {
    var ws = getActiveDshWorkspace();
    var assign = ws.assignmentId ? findAssignmentById(ws.assignmentId) : null;
    if (assign && assign.status === "closed") {
      showToast("本次作业已截止收交，当前为只读归档");
      return;
    }
    var curActiveVer = ensureWorkspaceVersions(ws);
    saveCurrentVersionSnapshot(ws);
    if (curActiveVer && Array.isArray(ws.versions)) {
      ws.versions.forEach(function (v) {
        v.isSubmittedVersion = v.id === curActiveVer.id;
      });
      ws.submittedVersionId = curActiveVer.id;
    }
    var noteEl = document.getElementById("dsh-inspector-summary");
    var summaryNote = noteEl ? noteEl.value.trim() : ws.summaryNote || "";
    ws.summaryNote = summaryNote;
    ws.submittedAt = "2026-12-08 刚刚 (学生端提交)";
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
              assistantReply: t.assistantReply,
              aiActionSummary: t.assistantReply.slice(0, 100) + (t.assistantReply.length > 100 ? "..." : ""),
              toolSummary: (t.toolsUsed || []).join(" · ") || ws.model,
              attachments: t.attachments || [],
              filesChanged: [],
              inputTokens: 950,
              outputTokens: 1000,
              citedRefs: t.citedRefs || [],
              topicTag: t.topicTag || "过程同步"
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
          objectiveTags: totalTurns > 0 ? ["实验实时同步提交", "多轮自主推进"] : ["0 对话直接提交"],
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
            repoUrl: "lab://hust/" + assign.courseId + "/" + assign.id + "/" + st.studentNo,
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
    var scopedRows = data.rows || [];
    var header = ["学号", "姓名", "班级"]
      .concat(
        closedAssigns.map(function (a, i) {
          return a.title.split("：")[0] || "作业" + (i + 1);
        })
      )
      .concat(["已截止缺交次数", "待定分项数", "已截止等权均分"]);
    var csvRows = scopedRows.map(function (r) {
      var cells = [r.studentNo, r.name, getCourseClassName(course)];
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
      a.download = (getCourseClassCode(course) || course.id) + "-gradebook.csv";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 1000);
    } catch (e) {}
    showToast("已导出「" + getCourseClassName(course) + "」作业成绩汇总 CSV（" + csvRows.length + " 人）");
  }

  function matchCourseWikiForQuestion(course, txt) {
    if (!course || !txt) return null;
    var kps = getCourseKnowledgePoints(course);
    if (kps.length === 0) return null;
    var qLower = String(txt).toLowerCase();
    if (/贪吃蛇|扫雷|俄罗斯方块|天气|预报|股票|基金|川菜|食谱|美食|旅游|小说|八卦|电影|游戏外挂|星座|彩票/.test(qLower)) {
      return null;
    }
    var best = null;
    var bestScore = 0;
    kps.forEach(function (kp) {
      var hay = ((kp.title || "") + " " + (kp.chapter || "") + " " + (kp.wikiSummary || "") + " " + (kp.sourceMaterial || "")).toLowerCase();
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
      if (/mac|clang|apple|linux|跨平台|编译|wsl|asan|泄漏/.test(qLower) && /mac|clang|linux|跨平台|编译|wsl|asan|泄漏/.test(hay)) score += 8;
      if (/json|外部|扩展|库|手写/.test(qLower) && /json|外部|扩展|库|手写/.test(hay)) score += 8;
      if (/stl|容器/.test(qLower) && /stl|容器/.test(hay)) score += 6;
      if (/delete|clear|析构|指针|悬空/.test(qLower) && /delete|clear|析构|指针|悬空/.test(hay)) score += 6;
      if (score > bestScore) {
        bestScore = score;
        best = kp;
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
        showToast("学生账号注册成功，已直接进入课内实验工作台");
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
      resetInlineReviewState();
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
      resetInlineReviewState();
      state.teacherView = "course";
      state.courseSubTab = "assignments";
      state.selectedKbFile = "all";
      state.activeTaSkill = "prep";
      state.evalBucket = "all";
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
      resetInlineReviewState();
      state.teacherView = "course";
      state.courseSubTab = "knowledge";
      state.selectedKbFile = "all";
      state.activeTaSkill = "qa";
      state.modal = null;
      renderApp();
      return;
    }

    if (action === "switch-course-subtab") {
      var nextSub = target.getAttribute("data-subtab") || "assignments";
      if (nextSub === "qa" || nextSub === "materials") nextSub = "knowledge";
      resetInlineReviewState();
      state.teacherView = "course";
      state.editingAssignmentId = null;
      state.modal = null;
      state.courseSubTab = nextSub;
      if (nextSub === "knowledge") state.activeTaSkill = "qa";
      else if (nextSub === "assignments") state.activeTaSkill = "prep";
      renderApp();
      return;
    }

    if (action === "select-kb-file") {
      state.selectedKbFile = target.getAttribute("data-file-name") || "all";
      renderApp();
      return;
    }

    if (action === "switch-ta-skill") {
      state.activeTaSkill = target.getAttribute("data-skill") || "prep";
      renderApp();
      return;
    }

    if (action === "ta-start-grading-collab") {
      var gcAssign = getSelectedAssignment();
      var gcCourse = gcAssign ? getCourse(gcAssign.courseId) : getCourse(state.selectedCourseId);
      startGradingCollab(gcAssign, gcCourse);
      return;
    }

    if (action === "ta-start-compose-collab") {
      startComposeCollab(getCourse(state.selectedCourseId), "ask");
      return;
    }

    if (action === "ta-execute-proposal") {
      var propId = target.getAttribute("data-proposal-id");
      executeAssistantProposal(getCourse(state.selectedCourseId), propId);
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
      var matchKpsMat = getCourseKnowledgePoints(draftCourse).filter(function (k) {
        return !matNamePick || k.sourceMaterial === matNamePick;
      });
      var matShortPick = matNamePick
        ? matNamePick.replace(/\.(pptx?|pdf|docx?|md|zip|cpp)$/i, "").replace(/^第\s*\d+\s*章[-·\s]*/, "").slice(0, 14)
        : cleanCourseTitle(draftCourse.name);
      startComposeCollab(draftCourse, "proposal", {
        nodeLabel: "课件出题",
        promptText: "请基于课件《" + (matNamePick || "最新课件") + "》拟一份实验作业方案卡供我确认。",
        materialName: matNamePick,
        kpIds: matchKpsMat.slice(0, 2).map(function (k) { return k.id; }),
        questionCount: 2,
        targetScope: "all",
        titlePrefix: "实验：" + matShortPick
      });
      return;
    }

    if (action === "ta-generate-assignment-draft") {
      var genCourse = getCourse(state.selectedCourseId);
      var genMats = (getCourseAssistant(genCourse).materials || []);
      startComposeCollab(genCourse, "proposal", {
        nodeLabel: "备课出题",
        promptText: "请依据本课教学资料拟一份实验作业方案卡供我确认。",
        materialName: genMats[0] ? genMats[0].name : ""
      });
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
          "，过程对话 " +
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
                label: "打开该生审阅",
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
      resetInlineReviewState();
      state.evalBucket = target.getAttribute("data-bucket") || "all";
      renderApp();
      return;
    }

    if (action === "assistant-import-syllabus") {
      var sylCourse = getCourse(state.selectedCourseId);
      startSyllabusCollab(sylCourse, null, {
        nodeLabel: "大纲拆解",
        promptText: "请读取《" + cleanCourseTitle(sylCourse.name) + "》教学大纲，先拟出整学期实验计划草案供我确认。"
      });
      return;
    }

    if (action === "edit-draft-assignment") {
      var edId = target.getAttribute("data-assignment-id");
      var edAssign = findAssignmentById(edId);
      if (!edAssign) return;
      state.selectedCourseId = edAssign.courseId;
      state.editingAssignmentId = edAssign.id;
      state.returnToViewAfterEdit = target.getAttribute("data-from") === "detail" ? "assignment" : "course";
      state.publishDraft = {
        title: edAssign.title || "",
        deadline: edAssign.deadline || "2026-12-26 23:59",
        descriptionMd: edAssign.descriptionMd || edAssign.description || "",
        mdPreviewMode: false,
        targetScope: edAssign.targetScope === "selected" ? "selected" : "all",
        targetStudents: Array.isArray(edAssign.targetStudents) ? edAssign.targetStudents.slice() : [],
        knowledgePointIds: Array.isArray(edAssign.knowledgePointIds) ? edAssign.knowledgePointIds.slice() : [],
        attachments: Array.isArray(edAssign.attachments) ? edAssign.attachments.slice() : [],
        syncSiblingIds: []
      };
      resetInlineReviewState();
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

    if (action === "open-delete-assignment-modal") {
      var delId = target.getAttribute("data-assignment-id") || (state.editingAssignmentId || state.selectedAssignmentId);
      if (!delId) return;
      state.modal = { type: "deleteAssignModal", assignmentId: delId };
      renderModalsOnly();
      return;
    }

    if (action === "confirm-delete-assignment") {
      if (state.modal && state.modal.type === "deleteAssignModal" && state.modal.assignmentId) {
        handleDeleteAssignment(state.modal.assignmentId);
      }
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
      state.reportCollapsed = false;
      state.detailQuickFilter = "all";
      state.topicFilter = "all";
      state.detailSearchQuery = "";
      openInlineStudentReview(mStuId);
      renderApp();
      return;
    }

    if (action === "export-course-gradebook-csv") {
      exportCourseGradebookCsv(getCourse(state.selectedCourseId));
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
              "已清空对话。您可从左侧工作区唤起批改沟通、组题协作或大纲拆解，我会先向您汇报核对并生成待确认方案卡。"
          }
        ];
        rstAst.collabState = { phase: "idle" };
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
      var cDraft = getCourse(state.selectedCourseId);
      var cDraftMats = (getCourseAssistant(cDraft).materials || []);
      startComposeCollab(cDraft, "proposal", {
        nodeLabel: "课件出题",
        promptText: "请结合本课最新课件为我拟一份新实验作业方案卡。",
        materialName: cDraftMats[0] ? cDraftMats[0].name : ""
      });
      return;
    }

    if (action === "assistant-jump-grading") {
      state.selectedCourseId = "c_cpp";
      state.selectedAssignmentId = "a_cpp_5";
      resetInlineReviewState();
      state.teacherView = "assignment";
      state.assignmentDetailTab = "grading";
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
              return buildAssistantStudentReviewReply(
                mentionedSub,
                targetAssign,
                cChat,
                promptText,
                state.teacherView === "assignment" && state.reviewingStudentId === mentionedSub.studentId
              );
            }
          }

          // 1a. Context-aware follow-up for the currently reviewing inline student (even without naming them)
          if (
            state.teacherView === "assignment" &&
            state.reviewingStudentId &&
            targetAssign &&
            !/^(?:确认执行|就按这个|直接批|立即执行|确认填入|确认生成)/.test(promptText) &&
            !/最高|不超过|封顶|放宽|重评|初评|全班|纯看代码|不参考.*对话|0\s*对话|零对话|均衡尺度|恢复常规|恢复默认|重置尺度|大纲|拆.*计划|出题|组题|道题|缺交|均分|成绩汇总/.test(
              promptText
            )
          ) {
            var ctxRow = buildUnifiedStudentRows(targetAssign).all.find(function (r) {
              return r.studentId === state.reviewingStudentId;
            });
            if (ctxRow && ctxRow.sub) {
              return buildAssistantStudentReviewReply(ctxRow.sub, targetAssign, cChat, promptText, true);
            }
            if (ctxRow && !ctxRow.sub) {
              return {
                replyText:
                  "当前正在审阅的 **" +
                  ctxRow.name +
                  "**（" +
                  ctxRow.studentNo +
                  "）尚未在学生端提交本次作业（状态：" +
                  ctxRow.statusLabel +
                  "），暂无提交源码与对话轮次可供剖析。"
              };
            }
          }

          var collabChat = getCourseCollabState(cChat);

          // 1b. Direct confirmation to execute latest unexecuted proposalCard
          if (/^(?:确认执行|就按这个|直接批|立即执行|确认填入|确认生成)/.test(promptText)) {
            var pendingCard = null;
            for (var mi = (astChat.teacherChat || []).length - 1; mi >= 0; mi--) {
              var mItem = astChat.teacherChat[mi];
              if (mItem && mItem.proposalCard && !mItem.proposalCard.executed) {
                pendingCard = mItem.proposalCard;
                break;
              }
            }
            if (pendingCard) {
              setTimeout(function () {
                executeAssistantProposal(cChat, pendingCard.id);
              }, 0);
              return {
                replyText: "收到，正在为您执行已对齐的方案卡「" + pendingCard.title + "」..."
              };
            }
          }

          // 2. Grading & regrade collaboration (never mutates assignment before proposal confirm)
          var hasGradingIntent =
            /最高|不超过|封顶|放宽|重评|初评|批改|未释放|内存泄漏|纯看代码|不参考.*对话|0\s*对话|零对话|均衡尺度|恢复常规|恢复默认|重置尺度|全局变量/.test(
              promptText
            );
          if (
            targetAssign &&
            (collabChat.phase === "grading_ask" || collabChat.phase === "grading_proposal" || hasGradingIntent)
          ) {
            return parseGradingCollabUpdate(targetAssign, cChat, promptText, collabChat);
          }

          // 2.5 Syllabus collaboration (never creates drafts before proposal confirm)
          var hasSyllabusIntent = /大纲|拆.*计划|实验计划/.test(promptText);
          var hasSyllabusAdjust =
            collabChat.phase === "syllabus_proposal" &&
            /合并|精简|压缩|课时紧|[234两三四]\s*[次项个实验]|内存|安全|边界|保留/.test(promptText);
          if (hasSyllabusIntent || hasSyllabusAdjust) {
            if (!collabChat.syllabusSpec) {
              var sylNameInit = cleanCourseTitle(cChat.name) + "-教学大纲与实验指导书.pdf";
              collabChat.syllabusSpec = { syllabusName: sylNameInit, count: 4, strictMemory: false };
            }
            return parseSyllabusCollabUpdate(cChat, promptText, collabChat);
          }

          // 2.8 Analytics collaboration follow-up
          if (collabChat.phase === "analytics_ask") {
            if (/提纲|讲评|10\s*分钟/.test(promptText)) {
              collabChat.phase = "idle";
              var wkAnalytics = getCourseKnowledgePoints(cChat).filter(function (kp) { return !!kp.isWeak; });
              return {
                replyText:
                  "已生成下节课 **10 分钟讲评提纲**：\n" +
                  (wkAnalytics
                    .slice(0, 3)
                    .map(function (kp, idx) {
                      return (idx + 1) + ". **[" + ((idx + 1) * 3) + " 分钟] " + kp.title + "**（掌握度 " + (kp.masteryPct || 0) + "% · 结合《" + (kp.sourceMaterial || "课件") + "》典型错例剖析）";
                    })
                    .join("\n") || "1. 空指针判空与资源释放典型错例回放"),
                actions: [
                  { label: "为薄弱生拟补练题方案", action: "compose-from-weak-kps", secondary: true }
                ]
              };
            }
            return parseComposeCollabUpdate(cChat, promptText, collabChat);
          }

          // 3. Compose / publish draft collaboration (never writes publishDraft before proposal confirm)
          var hasComposeIntent =
            /出题|组题|道题|禁用\s*STL|不用\s*STL|去掉递归|不要递归|降低难度|全班|定向|薄弱.*题|最新课件|补充.*要求|起草|草稿|强化/.test(
              promptText
            );
          if (collabChat.phase === "compose_ask" || collabChat.phase === "compose_proposal" || hasComposeIntent) {
            return parseComposeCollabUpdate(cChat, promptText, collabChat);
          }

          // 4. Analytics diagnosis shortcut
          if (/诊断.*薄弱|薄弱知识点.*诊断/.test(promptText)) {
            var anaKps = getCourseKnowledgePoints(cChat);
            var weakAnaKps = anaKps.filter(function (k) { return !!k.isWeak; });
            collabChat.phase = "analytics_ask";
            return {
              replyText:
                "已扫描《" +
                cleanCourseTitle(cChat.name) +
                "》**" +
                anaKps.length +
                " 个知识点**学情表现：\n" +
                (weakAnaKps.length > 0
                  ? weakAnaKps
                      .map(function (w) {
                        return "- **《" + w.title + "》**：掌握率 **" + (w.masteryPct || 0) + "%**（查看 " + (w.viewCount || 0) + " 次）";
                      })
                      .join("\n")
                  : "- 各知识点均达到良好掌握阈值。") +
                "\n\n请问需要为薄弱生拟一份定向补练方案卡，还是生成 10 分钟讲评提纲？"
            };
          }

          // 5. Wiki & classroom summary
          if (/提纲|讲评|卡点|答疑|知识/.test(promptText)) {
            var wikiKpsChat = getCourseKnowledgePoints(cChat);
            var weakChat = wikiKpsChat.filter(function (kp) { return !!kp.isWeak; });
            return {
              replyText:
                presetReply ||
                "已基于本课知识文件与学情记录整理下节课 10 分钟讲评重点：\n" +
                  (weakChat.slice(0, 3).map(function (kp, i) {
                    return (i + 1) + ". " + kp.title + "（掌握率 " + (kp.masteryPct || 0) + "% · 来源《" + (kp.sourceMaterial || "课件") + "》）";
                  }).join("\n") || "- 空链表判空与内存释放顺序"),
              actions: [
                { label: "打开课程知识库", action: "switch-course-subtab", attrs: { "data-subtab": "knowledge" }, secondary: true }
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
      syncAssignmentGradeToDsh(batchAssign);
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
      resetInlineReviewState();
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

    if (action === "set-joined-roster-filter") {
      state.joinedRosterFilter = target.getAttribute("data-filter") || "all";
      if (state.modal) renderModalsOnly();
      else renderApp();
      return;
    }

    if (action === "toggle-roster-import") {
      var boxInp = document.getElementById("roster-import-textarea");
      if (boxInp) state.rosterImportText = boxInp.value;
      state.showRosterImportBox = !state.showRosterImportBox;
      if (state.modal) renderModalsOnly();
      else renderApp();
      return;
    }

    if (action === "fill-sample-roster") {
      state.rosterImportText = "2025001122 陈思远\n2025001135 刘星宇";
      if (state.modal) renderModalsOnly();
      else renderApp();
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
      var defaultCls = getCourseClassName(rCourse) || "本班";
      var poolInfoImp = getCourseTokenPoolSummary(rCourse);
      var remPoolImp = poolInfoImp.remainingPool;
      var addedCnt = 0;
      lines.forEach(function (ln) {
        var parts = ln.split(/[\s,，\t]+/).filter(Boolean);
        if (parts.length < 2) return;
        var sNo = parts[0];
        var sName = parts[1];
        if (!existingNos[sNo]) {
          existingNos[sNo] = true;
          var allocImp = Math.min(poolInfoImp.perStudentStandard || 10000000, remPoolImp);
          remPoolImp = Math.max(0, remPoolImp - allocImp);
          rCourse.rosterWhitelist.push({
            studentNo: sNo,
            name: sName,
            className: defaultCls,
            source: "教务名单导入",
            allocatedTokens: allocImp,
            usedTokens: 0,
            claimStatus: "pending_claim"
          });
          addedCnt += 1;
        }
      });
      state.showRosterImportBox = false;
      state.rosterImportText = "";
      renderApp();
      showToast(
        addedCnt > 0
          ? "已导入 " + addedCnt + " 名学生至本班名单"
          : "所填学号均已在当前班级名单中"
      );
      return;
    }

    if (action === "set-analytics-submode") {
      var nextAnaMode = target.getAttribute("data-analytics-view") || target.getAttribute("data-mode") || "overall";
      if (["overall", "individual", "qa_logs"].indexOf(nextAnaMode) === -1) nextAnaMode = "overall";
      state.analyticsSubMode = nextAnaMode;
      renderApp();
      return;
    }

    if (action === "set-qa-log-filter") {
      var nextLogF = target.getAttribute("data-filter") || "all";
      state.qaLogFilter = ["all", "kb_gap", "high_freq"].indexOf(nextLogF) !== -1 ? nextLogF : "all";
      renderApp();
      return;
    }

    if (action === "open-qa-logs-from-kb") {
      state.teacherView = "course";
      state.courseSubTab = "analytics";
      state.analyticsSubMode = "qa_logs";
      renderApp();
      return;
    }

    if (action === "qa-jump-kb") {
      var jumpLogId = target.getAttribute("data-log-id");
      var jumpLogCourse = getCourse(state.selectedCourseId);
      var jumpLog = getCourseQaLogs(jumpLogCourse).find(function (l) {
        return l.id === jumpLogId;
      });
      state.kbSupplementHint = {
        courseId: jumpLogCourse ? jumpLogCourse.id : state.selectedCourseId,
        kpTitle: (jumpLog && jumpLog.knowledgePoint) || "课程难点",
        sourceDocTitle: (jumpLog && jumpLog.sourceDocTitle) || "课程讲义"
      };
      state.teacherView = "course";
      state.courseSubTab = "knowledge";
      renderApp();
      setTimeout(function () {
        var dz = document.getElementById("courseware-dropzone");
        if (dz && typeof dz.focus === "function") dz.focus();
      }, 30);
      showToast("已定位至课程知识库，可上传补充课件");
      return;
    }

    if (action === "qa-ask-ta-drill") {
      var drillLogId = target.getAttribute("data-log-id");
      var drillCourse = getCourse(state.selectedCourseId);
      var drillLog = getCourseQaLogs(drillCourse).find(function (l) {
        return l.id === drillLogId;
      });
      if (!drillCourse || !drillLog) return;
      var matchedKpsDrill = getCourseKnowledgePoints(drillCourse).filter(function (k) {
        return k.title === drillLog.knowledgePoint || (drillLog.knowledgePoint && k.title.indexOf(drillLog.knowledgePoint.slice(0, 6)) !== -1);
      });
      if (matchedKpsDrill.length === 0) {
        matchedKpsDrill = getCourseKnowledgePoints(drillCourse).slice(0, 1);
      }
      startComposeCollab(drillCourse, "proposal", {
        nodeLabel: "答疑卡点组题",
        promptText:
          "学生在助教答疑室频繁卡在「" +
          (drillLog.knowledgePoint || "课程难点") +
          "」（原问：" +
          String(drillLog.question || "").slice(0, 48) +
          "），请拟一套针对性强化练习方案卡。",
        kpIds: matchedKpsDrill.map(function (k) { return k.id; }),
        targetScope: "all",
        titlePrefix: "卡点强化：" + String(drillLog.knowledgePoint || "答疑难点").slice(0, 12)
      });
      return;
    }

    if (action === "roster-batch-allocate-token") {
      var batchTokCourse = getCourse(state.selectedCourseId);
      if (!batchTokCourse) return;
      var poolBatch = getCourseTokenPoolSummary(batchTokCourse);
      var rosterBatch = getCourseRosterRecords(batchTokCourse);
      if (rosterBatch.length === 0) {
        showToast("当前班级暂无学生名单");
        return;
      }
      var perHead = poolBatch.perStudentStandard || 10000000;
      if (rosterBatch.length * perHead > poolBatch.totalQuota) {
        perHead = Math.floor(poolBatch.totalQuota / rosterBatch.length);
      }
      rosterBatch.forEach(function (stu) {
        writeStudentTokenAllocation(batchTokCourse, stu.studentNo, Math.max(Number(stu.usedTokens) || 0, perHead));
      });
      renderApp();
      showToast("已按基准为本班 " + rosterBatch.length + " 名学生均衡分配 " + formatNumber(perHead) + " Token/人");
      return;
    }

    if (action === "roster-adjust-student-token") {
      var adjNo = target.getAttribute("data-student-no");
      if (!adjNo) return;
      state.modal = {
        type: "adjustTokenModal",
        courseId: state.selectedCourseId,
        studentNo: adjNo
      };
      renderModalsOnly();
      return;
    }

    if (action === "pick-token-preset") {
      var presetAmt = Number(target.getAttribute("data-amount")) || 10000000;
      if (state.modal && state.modal.type === "adjustTokenModal") {
        state.modal.draftAllocatedTokens = presetAmt;
        renderModalsOnly();
      }
      return;
    }

    if (action === "confirm-adjust-student-token") {
      if (!state.modal || state.modal.type !== "adjustTokenModal") return;
      var adjC = getCourse(state.modal.courseId || state.selectedCourseId);
      var adjNoC = state.modal.studentNo;
      var adjStuC = getCourseRosterRecords(adjC).find(function (r) {
        return r.studentNo === adjNoC;
      });
      if (!adjC || !adjStuC) return;
      var adjInpEl = document.getElementById("adjust-token-input");
      var rawAmt = Number(adjInpEl ? adjInpEl.value : state.modal.draftAllocatedTokens);
      if (isNaN(rawAmt) || rawAmt < 0) {
        showToast("请输入有效的 Token 分配数量");
        return;
      }
      var nextAllocVal = Math.round(rawAmt);
      var usedVal = Number(adjStuC.usedTokens) || 0;
      var poolC = getCourseTokenPoolSummary(adjC);
      var maxAllowedVal = poolC.remainingPool + (Number(adjStuC.allocatedTokens) || 0);
      if (nextAllocVal < usedVal) {
        showToast("分配额度不能低于该生已消耗额度（" + formatNumber(usedVal) + "）");
        return;
      }
      if (nextAllocVal > maxAllowedVal) {
        showToast("超出本班剩余可分配总池上限（最多可设 " + formatNumber(maxAllowedVal) + "）");
        return;
      }
      writeStudentTokenAllocation(adjC, adjNoC, nextAllocVal);
      state.modal = null;
      renderApp();
      showToast("已将「" + adjStuC.name + "」的课内分配额度调整为 " + formatNumber(nextAllocVal) + " Token");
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
      startAnalyticsCollab(getCourse(state.selectedCourseId));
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
      startComposeCollab(kpCourse, "proposal", {
        nodeLabel: "知识点组题",
        promptText: "请围绕知识点「" + kpObj.title + "」拟一套专题巩固实验方案卡。",
        kpIds: [kpObj.id],
        targetScope: "all",
        titlePrefix: "专题训练：" + kpObj.title.slice(0, 14)
      });
      return;
    }

    if (action === "compose-from-weak-kps") {
      var wkCourse = getCourse(state.selectedCourseId);
      var wkList = getCourseKnowledgePoints(wkCourse).filter(function (k) {
        return !!k.isWeak;
      });
      if (wkList.length === 0) wkList = getCourseKnowledgePoints(wkCourse).slice(0, 2);
      startComposeCollab(wkCourse, "proposal", {
        nodeLabel: "薄弱点组题",
        promptText:
          "请针对本班薄弱知识点「" +
          wkList.map(function (k) { return k.title; }).slice(0, 2).join("、") +
          "」拟一套巩固练习方案卡。",
        kpIds: wkList.map(function (k) { return k.id; }),
        targetScope: "all",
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
      state.modal = null;
      startComposeCollab(tCourse, "proposal", {
        nodeLabel: "定向补练",
        promptText: "请针对 " + stuAnalyticsRow.name + " 的薄弱知识点拟一套定向强化练习方案卡。",
        kpIds: stuWeakKps.map(function (k) { return k.id; }),
        targetScope: "selected",
        targetStudents: [stuAnalyticsRow.studentNo],
        studentName: stuAnalyticsRow.name,
        titlePrefix: "定向强化（" + stuAnalyticsRow.name + "）"
      });
      return;
    }

    if (action === "select-weak-target-students") {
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
      resetInlineReviewState();
      state.teacherView = "assignment";
      state.assignmentDetailTab = "grading";
      state.activeTaSkill = "grading";
      state.evalBucket = "all";
      state.reportCollapsed = false;
      state.detailQuickFilter = "all";
      state.topicFilter = "all";
      state.detailSearchQuery = "";
      state.modal = null;
      var cbEnterAssign = getCourseCollabState(getCourse(state.selectedCourseId));
      if (cbEnterAssign && cbEnterAssign.assignmentId !== state.selectedAssignmentId && (cbEnterAssign.phase === "grading_ask" || cbEnterAssign.phase === "grading_proposal")) {
        cbEnterAssign.phase = "idle";
      }
      renderApp();
      return;
    }

    if (action === "switch-assignment-tab") {
      var nextAssignTab = target.getAttribute("data-tab") === "report" ? "report" : "grading";
      state.assignmentDetailTab = nextAssignTab;
      if (nextAssignTab === "report") {
        resetInlineReviewState();
      }
      renderApp();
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
      startGradingCollab(closeAssign, getCourse(closeAssign.courseId), {
        toastText: "已截止收缴，请先与右侧助教确认批改尺度"
      });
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
      resetInlineReviewState();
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

    if (action === "open-assignment-spec-modal") {
      var specAid = target.getAttribute("data-assignment-id") || state.selectedAssignmentId;
      if (!specAid) return;
      state.modal = { type: "assignSpecModal", assignmentId: specAid };
      renderModalsOnly();
      return;
    }

    if (action === "export-csv" || action === "export-assignment-csv") {
      exportAssignmentCsv();
      return;
    }

    if (action === "open-detail-modal") {
      var sid = target.getAttribute("data-student-id");
      if (!sid) return;
      openInlineStudentReview(sid);
      renderApp();
      return;
    }

    if (action === "exit-student-review") {
      resetInlineReviewState();
      renderApp();
      return;
    }

    if (action === "toggle-review-scope") {
      var nextScopeArg = target.getAttribute("data-scope");
      var nextOnlyNeeds =
        nextScopeArg === "needs_review"
          ? true
          : nextScopeArg === "all"
          ? false
          : !state.reviewOnlyNeedsReview;
      var scopeAssign = getSelectedAssignment();
      var scopeCourse = scopeAssign ? getCourse(scopeAssign.courseId) : getCourse(state.selectedCourseId);
      state.reviewOnlyNeedsReview = nextOnlyNeeds;
      if (scopeAssign && nextOnlyNeeds) {
        var scopeCtx = getInlineReviewNavContext(scopeAssign, scopeCourse, state.reviewingStudentId);
        if (scopeCtx.needsReviewRows.length === 0) {
          state.reviewOnlyNeedsReview = false;
          showToast("当前作业暂无标记为需复核的学生");
        } else {
          var stillInNeeds = scopeCtx.needsReviewRows.some(function (r) {
            return r.studentId === state.reviewingStudentId;
          });
          if (!stillInNeeds) {
            openInlineStudentReview(scopeCtx.needsReviewRows[0].studentId, { preserveScope: true });
          }
        }
      }
      renderApp();
      return;
    }

    if (action === "toggle-manual-grade") {
      state.manualGradeExpanded = !state.manualGradeExpanded;
      renderApp();
      return;
    }

    if (action === "review-prev-student" || action === "review-next-student") {
      var navAssign = getSelectedAssignment();
      var navCourse = navAssign ? getCourse(navAssign.courseId) : getCourse(state.selectedCourseId);
      if (!navAssign || !state.reviewingStudentId) return;
      var navInfo = getInlineReviewNavContext(navAssign, navCourse, state.reviewingStudentId);
      var navDest = action === "review-prev-student" ? navInfo.prevRow : navInfo.nextRow;
      if (navDest) {
        openInlineStudentReview(navDest.studentId, { preserveScope: true });
        renderApp();
      }
      return;
    }

    if (action === "review-switch-raw-tab") {
      var nextRawTab = target.getAttribute("data-raw-tab") === "turns" ? "turns" : "code";
      state.reviewRawTab = nextRawTab;
      renderApp();
      return;
    }

    if (action === "review-select-file") {
      var fIdxNext = Number(target.getAttribute("data-file-idx")) || 0;
      state.reviewFileIdx = fIdxNext;
      renderApp();
      return;
    }

    if (action === "jump-review-evidence") {
      var evType = target.getAttribute("data-ev-type");
      var evAssign = getSelectedAssignment();
      var evRow =
        evAssign && state.reviewingStudentId
          ? buildUnifiedStudentRows(evAssign).all.find(function (r) {
              return r.studentId === state.reviewingStudentId;
            })
          : null;
      var evSub = evRow && evRow.sub;
      if (evType === "code") {
        var evFilePath = target.getAttribute("data-file-path") || "";
        var evStartLine = Math.max(1, Number(target.getAttribute("data-start-line")) || 1);
        var evEndLine = Math.max(evStartLine, Number(target.getAttribute("data-end-line")) || evStartLine);
        var evFiles = (evSub && evSub.artifacts && evSub.artifacts.files) || [];
        var matchFileIdx = evFiles.findIndex(function (f) {
          return f.path === evFilePath;
        });
        state.reviewRawTab = "code";
        state.reviewFileIdx = matchFileIdx >= 0 ? matchFileIdx : 0;
        state.reviewHighlightLines = {
          filePath: matchFileIdx >= 0 ? evFilePath : (evFiles[0] && evFiles[0].path) || evFilePath,
          start: evStartLine,
          end: evEndLine
        };
        state.reviewHighlightTurnId = null;
        renderApp();
        scrollInlineEvidenceIntoView("code", evStartLine, null);
      } else if (evType === "turn") {
        var evTurnId = Number(target.getAttribute("data-turn-id"));
        if (!isNaN(evTurnId)) {
          state.reviewRawTab = "turns";
          state.reviewHighlightTurnId = evTurnId;
          state.reviewHighlightLines = null;
          renderApp();
          scrollInlineEvidenceIntoView("turn", null, evTurnId);
        }
      }
      return;
    }

    if (action === "ta-grade-single-student") {
      var singleSid = target.getAttribute("data-student-id");
      var assignSingle = getSelectedAssignment();
      var courseSingle = assignSingle ? getCourse(assignSingle.courseId) : getCourse(state.selectedCourseId);
      var subSingle =
        assignSingle &&
        (assignSingle.submissions || []).find(function (s) {
          return s.studentId === singleSid;
        });
      if (!subSingle) return;
      if (subSingle.gradedStatus === "graded") {
        showToast("「" + subSingle.name + "」已锁定最终分，请先进入审阅定分查看");
        return;
      }

      var rubricSingle = String(assignSingle.teacherRubricText || "").trim();
      var singleAssess = evaluateSubmissionByTeacherRubric(subSingle, rubricSingle, assignSingle, courseSingle);
      subSingle.learningAssessment = singleAssess;
      subSingle.taEvaluated = true;

      var suggScoreVal =
        singleAssess && singleAssess.suggestedScore !== undefined && singleAssess.suggestedScore !== null
          ? Math.round(singleAssess.suggestedScore)
          : 80;
      var evAnchorsSingle = getStudentEvidenceAnchors(subSingle, assignSingle, courseSingle);
      var codeAnc = evAnchorsSingle.find(function (a) {
        return a.type === "code";
      });
      var turnAnc = evAnchorsSingle.find(function (a) {
        return a.type === "turn";
      });
      var statsSingle = subSingle.objectiveStats || {};
      var turnsSingle =
        (subSingle.sessions || []).reduce(function (acc, sess) {
          return acc + ((sess.turns && sess.turns.length) || 0);
        }, 0) ||
        statsSingle.turnsCount ||
        0;
      var filesSingle = (subSingle.artifacts && subSingle.artifacts.files) || [];
      var astSingle = courseSingle ? getCourseAssistant(courseSingle) : null;
      if (astSingle) {
        astSingle.teacherChat.push({
          role: "teacher",
          time: "刚刚",
          nodeLabel: "单生批改",
          text:
            "请单独批改「" +
            subSingle.name +
            "（" +
            (subSingle.studentNo || "") +
            "）」的《" +
            assignSingle.title +
            "》提交并给出依据与建议分。"
        });
        var evidenceBullets = [
          "- **AI 建议分：** **" +
            suggScoreVal +
            " 分**" +
            (singleAssess && singleAssess.needsTeacherReview ? "（标为**需老师复核**）" : "（逻辑清晰，可直接采纳）"),
          "- **源码核查：** " +
            (codeAnc
              ? "`" + codeAnc.filePath + ":" + codeAnc.startLine + "-" + codeAnc.endLine + "`（" + (codeAnc.note || "核心片段") + "）"
              : "共提交 " + filesSingle.length + " 个文件（" + ((filesSingle[0] && filesSingle[0].path) || "源码文件") + "）"),
          "- **过程对话：** " +
            (turnsSingle > 0
              ? (turnAnc ? turnAnc.label + "（" + (turnAnc.note || "关键追问") + "），" : "") +
                "共 " +
                turnsSingle +
                " 轮过程对话"
              : "0 轮实验过程对话（直接提交源码）"),
          "- **评分依据：** " +
            ((singleAssess && (singleAssess.scoreReason || singleAssess.summary)) || "按当前作业评分尺度完成评估")
        ];
        if (singleAssess && singleAssess.suggestedComment) {
          evidenceBullets.push("- **建议评语：** " + singleAssess.suggestedComment);
        }
        astSingle.teacherChat.push({
          role: "assistant",
          time: "刚刚",
          text:
            "已完成 **" +
            subSingle.name +
            "**（" +
            (subSingle.studentNo || "") +
            "）的单生批改（不影响班级其余未批同学）：\n" +
            evidenceBullets.join("\n"),
          actions: [
            {
              label: "采纳 " + suggScoreVal + " 分并锁定",
              action: "adopt-suggested-score",
              attrs: { "data-student-id": subSingle.studentId }
            },
            {
              label: "查看源码与定分 →",
              action: "open-detail-modal",
              attrs: { "data-student-id": subSingle.studentId },
              secondary: true
            }
          ]
        });
      }
      renderApp();
      focusCourseAssistantPanel(false);
      showToast("助教已完成「" + subSingle.name + "」的单生批改（建议 " + suggScoreVal + " 分）");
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
      syncAssignmentGradeToDsh(assignAdopt);
      var adoptInfoAfter = getAssignmentLifecycleInfo(assignAdopt);
      renderApp();
      showToast(
        adoptInfoAfter.stage === "completed"
          ? "✓ 本次作业已全部完成定分，状态已更新为「已批完」"
          : "已确认定分 " + subAdopt.name + "（" + adoptedScore + " 分，已归入作业成绩汇总）"
      );
      return;
    }

    if (action === "inline-save-grade" || action === "inline-save-grade-next") {
      var curAssign = getSelectedAssignment();
      var curCourse = curAssign ? getCourse(curAssign.courseId) : getCourse(state.selectedCourseId);
      var curSub =
        curAssign && state.reviewingStudentId
          ? (curAssign.submissions || []).find(function (s) {
              return s.studentId === state.reviewingStudentId;
            })
          : null;
      if (!curSub) return;
      var sInp = document.getElementById("inline-grade-score");
      var cInp = document.getElementById("inline-grade-note");
      var parsed = Number(sInp ? sInp.value : "");
      if (!sInp || sInp.value.trim() === "" || isNaN(parsed) || parsed < 0 || parsed > 100) {
        showToast("请输入 0~100 之间的有效分数");
        if (sInp) sInp.focus();
        return;
      }
      curSub.teacherGrade = Math.round(parsed);
      curSub.teacherComment = cInp ? cInp.value.trim() : "";
      curSub.gradedStatus = "graded";
      syncAssignmentGradeToDsh(curAssign);
      var gradeInfoAfter = getAssignmentLifecycleInfo(curAssign);

      if (action === "inline-save-grade-next") {
        var nextCtx = getInlineReviewNavContext(curAssign, curCourse, curSub.studentId);
        var nextTargetRow =
          nextCtx.navList.find(function (r, idx) {
            return idx > nextCtx.curIdx && !!r.sub && r.sub.gradedStatus !== "graded";
          }) ||
          (!state.reviewOnlyNeedsReview && nextCtx.nextRow && nextCtx.nextRow.sub ? nextCtx.nextRow : null) ||
          nextCtx.navList.find(function (r) {
            return r.studentId !== curSub.studentId && !!r.sub && r.sub.gradedStatus !== "graded";
          }) ||
          null;

        if (nextTargetRow) {
          openInlineStudentReview(nextTargetRow.studentId, { preserveScope: true });
          renderApp();
          showToast(
            gradeInfoAfter.stage === "completed"
              ? "✓ 本次作业已全部完成定分，状态已更新为「已批完」"
              : "已锁定 " + curSub.name + "（" + curSub.teacherGrade + " 分），已切至下一位：" + nextTargetRow.name
          );
        } else {
          resetInlineReviewState();
          renderApp();
          showToast(
            gradeInfoAfter.stage === "completed"
              ? "✓ 本次作业已全部完成定分，状态已更新为「已批完」"
              : "已锁定 " + curSub.name + "（" + curSub.teacherGrade + " 分），已完成当前范围全部学生审阅"
          );
        }
        return;
      }

      renderApp();
      showToast(
        gradeInfoAfter.stage === "completed"
          ? "✓ 本次作业已全部完成定分，状态已更新为「已批完」"
          : "已锁定 " + curSub.name + "（" + curSub.teacherGrade + " 分，已记入教师端成绩册）"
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
      showToast("已通过校园邮箱登录，同步可用余额 " + formatNumber(state.dshData.student.extraTokenBalance) + " Token");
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
        showToast("已领取 +10,000 Token 学习激励！");
      }
      return;
    }

    if (action === "simulate-extra-topup") {
      state.dshData.student.extraTokenBalance += 500000;
      state.modal = null;
      renderApp();
      showToast("已在平台认领 +500,000 Token，可用余额已更新");
      return;
    }

    if (action === "dsh-toggle-join") {
      state.dshJoinOpen = !state.dshJoinOpen;
      renderApp();
      if (state.dshJoinOpen) {
        setTimeout(function () {
          var jInp = document.getElementById("dsh-join-input");
          if (jInp) jInp.focus();
        }, 20);
      }
      return;
    }

    function renderKeepDshChatScroll() {
      var chatBefore = document.getElementById("dsh-chat-stream");
      var savedChatTop = chatBefore ? chatBefore.scrollTop : 0;
      renderApp();
      var chatAfter = document.getElementById("dsh-chat-stream");
      if (chatAfter && savedChatTop > 0) {
        chatAfter.scrollTop = savedChatTop;
      }
    }

    if (action === "dsh-filter-wiki-file") {
      state.dshWikiFileFilter = target.getAttribute("data-file-name") || "all";
      renderKeepDshChatScroll();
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

    if (action === "dsh-toggle-class-group") {
      var toggleCid = target.getAttribute("data-course-id");
      if (!toggleCid) return;
      if (!state.dshCollapsedCourseIds) state.dshCollapsedCourseIds = {};
      state.dshCollapsedCourseIds[toggleCid] = !state.dshCollapsedCourseIds[toggleCid];
      renderApp();
      return;
    }

    if (action === "dsh-select-ws") {
      state.dshShowLogin = false;
      state.dshWorkspaceKey = target.getAttribute("data-ws-key");
      state.dshCodeFileIdx = 0;
      state.dshDraftAttach = false;
      state.dshDraftInput = "";
      state.dshWikiFileFilter = "all";
      state.dshHighlightedKpId = null;
      renderApp();
      return;
    }

    if (action === "dsh-pull-template") {
      handlePullTemplate();
      return;
    }

    if (action === "dsh-switch-version") {
      var targetVerId = target.getAttribute("data-version-id");
      var wsVer = getActiveDshWorkspace();
      if (!wsVer || wsVer.mode === "qa" || !targetVerId) return;
      ensureWorkspaceVersions(wsVer);
      saveCurrentVersionSnapshot(wsVer);
      var nextVerObj = (wsVer.versions || []).find(function (v) {
        return v.id === targetVerId;
      });
      if (!nextVerObj) return;
      syncWorkspaceToVersionObj(wsVer, nextVerObj);
      state.dshCodeFileIdx = 0;
      renderApp();
      showToast("已切换至 " + (nextVerObj.label || ("版本 " + nextVerObj.id)));
      return;
    }

    if (action === "dsh-create-version") {
      var wsNewVer = getActiveDshWorkspace();
      if (!wsNewVer || wsNewVer.mode === "qa") return;
      var assignNewVer = wsNewVer.assignmentId ? findAssignmentById(wsNewVer.assignmentId) : null;
      var fgNewVer = getStudentFinalGradeForWorkspace(wsNewVer, assignNewVer, state.dshData.student);
      if ((assignNewVer && assignNewVer.status === "closed") || (fgNewVer && fgNewVer.isGraded)) {
        showToast("当前作业已截止或已锁定最终分，无法新建版本");
        return;
      }
      ensureWorkspaceVersions(wsNewVer);
      saveCurrentVersionSnapshot(wsNewVer);
      var nextVerNum = (wsNewVer.versions ? wsNewVer.versions.length : 0) + 1;
      var nextVerId = "v" + nextVerNum;
      var starterClone =
        assignNewVer && assignNewVer.starterFiles && assignNewVer.starterFiles.length
          ? deepClone(assignNewVer.starterFiles)
          : [
              {
                path: wsNewVer.courseId === "c_se" ? "app/main.py" : "src/main.cpp",
                lines: 12,
                changeStat: "初始骨架",
                language: wsNewVer.courseId === "c_se" ? "python" : "cpp",
                content: "// 已重置为起始骨架文件，请在版本 " + nextVerId + " 中重新实现"
              }
            ];
      var newVerObj = {
        id: nextVerId,
        label: "版本 " + nextVerId,
        note: "新建干净上下文",
        createdAt: "刚刚",
        createdNotice: "已开启版本 " + nextVerId + " 干净上下文，与旧版本对话隔离，可重新拆解思路。",
        turns: [],
        codeFiles: starterClone,
        codeSnippet: (starterClone[0] && starterClone[0].content) || "",
        isSubmittedVersion: false
      };
      wsNewVer.versions.push(newVerObj);
      syncWorkspaceToVersionObj(wsNewVer, newVerObj);
      wsNewVer.lifecycleStatus = "in_progress";
      wsNewVer.badge = "进行中";
      state.dshCodeFileIdx = 0;
      renderApp();
      showToast("已新建并切至版本 " + nextVerId);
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
      var rAssign = rWs && rWs.assignmentId ? findAssignmentById(rWs.assignmentId) : null;
      if (rAssign && rAssign.status === "closed") {
        showToast("本次作业已截止收交，当前为只读归档");
        return;
      }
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

    if (action === "dsh-set-qa-mode") {
      var qaWsMode = getActiveDshWorkspace();
      if (!qaWsMode || qaWsMode.mode !== "qa") return;
      var nextQaMode = target.getAttribute("data-qa-mode") === "direct" ? "direct" : "guided";
      qaWsMode.studentQaMode = nextQaMode;
      renderKeepDshChatScroll();
      showToast(nextQaMode === "direct" ? "已切换为「直接解答」（给出讲义精讲与参考示例）" : "已切换为「启发引导」（先给线索引导思考）");
      return;
    }

    if (action === "dsh-reset-qa-thread") {
      var qaWsReset = getActiveDshWorkspace();
      if (!qaWsReset || qaWsReset.mode !== "qa") return;
      var resetSess =
        (qaWsReset.sessions || []).find(function (s) {
          return s.sessionId === qaWsReset.activeSessionId;
        }) || (qaWsReset.sessions && qaWsReset.sessions[0]);
      if (resetSess) {
        resetSess.turns = [];
      }
      state.dshHighlightedKpId = "";
      state.dshDraftInput = "";
      renderApp();
      showToast("已开启新提问");
      return;
    }

    if (action === "dsh-ask-about-kp") {
      var kpIdAsk = target.getAttribute("data-kp-id");
      var qaWsAsk = getActiveDshWorkspace();
      if (!kpIdAsk || !qaWsAsk || qaWsAsk.mode !== "qa") return;
      var askCourse = qaWsAsk.courseId ? getCourse(qaWsAsk.courseId) : null;
      if (!askCourse) return;
      var askKp = getCourseKnowledgePoints(askCourse).find(function (k) {
        return k.id === kpIdAsk;
      });
      if (!askKp) return;
      var askPrompt = "助教你好，请结合讲义帮我讲讲《" + askKp.title + "》的核心要点与容易踩坑的地方";
      var askRes = buildDshQaReply(askCourse, qaWsAsk, askPrompt, askKp);
      pushDshTurn(
        qaWsAsk,
        askPrompt,
        askRes.reply,
        [],
        [qaWsAsk.model],
        "课程答疑",
        askRes.citedRefs,
        { citedKpIds: askRes.citedKpIds, isOutOfScope: !!askRes.isOutOfScope, qaModeLabel: askRes.qaModeLabel }
      );
      recordStudentQaLog(askCourse, qaWsAsk, askPrompt, askRes);
      state.dshHighlightedKpId = askKp.id;
      renderApp();
      var streamAsk = document.getElementById("dsh-chat-stream");
      if (streamAsk) streamAsk.scrollTop = streamAsk.scrollHeight;
      return;
    }

    if (action === "dsh-jump-wiki" || action === "dsh-view-wiki") {
      var kpIdJump = target.getAttribute("data-kp-id");
      var qaWsJump = getActiveDshWorkspace();
      var jumpCourse = qaWsJump && qaWsJump.courseId ? getCourse(qaWsJump.courseId) : null;
      if (!kpIdJump || !jumpCourse) return;
      var jumpKp = getCourseKnowledgePoints(jumpCourse).find(function (k) {
        return k.id === kpIdJump;
      });
      if (!jumpKp) return;
      jumpKp.wikiViews = (jumpKp.wikiViews || 0) + 1;
      jumpKp.viewCount = (jumpKp.viewCount || 0) + 1;
      var stJump = (state.dshData && state.dshData.student) || (state.platformMeta && state.platformMeta.currentStudent);
      if (stJump && stJump.studentNo) {
        if (!jumpKp.extraViewsByNo) jumpKp.extraViewsByNo = {};
        jumpKp.extraViewsByNo[stJump.studentNo] = (jumpKp.extraViewsByNo[stJump.studentNo] || 0) + 1;
      }
      state.dshHighlightedKpId = jumpKp.id;
      if (action === "dsh-jump-wiki") {
        state.dshWikiFileFilter = "all";
      }
      renderKeepDshChatScroll();
      setTimeout(function () {
        var cardEl = document.getElementById("dsh-wiki-kp-" + jumpKp.id);
        if (cardEl && typeof cardEl.scrollIntoView === "function") {
          cardEl.scrollIntoView({ block: "center", behavior: "smooth" });
        }
      }, 30);
      if (action === "dsh-view-wiki") {
        showToast("已查阅《" + jumpKp.title + "》（已同步至教师端学情统计）");
      }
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
      if (ws.mode === "qa") {
        var qaChipRes = buildDshQaReply(chipCourse, ws, chip.prompt);
        pushDshTurn(
          ws,
          chip.prompt,
          qaChipRes.reply,
          chip.attachments || [],
          [ws.model],
          "课程答疑",
          qaChipRes.citedRefs,
          { citedKpIds: qaChipRes.citedKpIds, isOutOfScope: qaChipRes.isOutOfScope, qaModeLabel: qaChipRes.qaModeLabel }
        );
        recordStudentQaLog(chipCourse, ws, chip.prompt, qaChipRes);
        renderApp();
        var streamQa = document.getElementById("dsh-chat-stream");
        if (streamQa) streamQa.scrollTop = streamQa.scrollHeight;
        return;
      }
      var chipAst = chipCourse ? getCourseAssistant(chipCourse) : null;
      var chipRefs = chip.citedRefs || [];
      if (chipRefs.length === 0 && chipAst) {
        var cMat = chipAst.materials && chipAst.materials[0] ? chipAst.materials[0].name : "课程讲义课件";
        var cKp = chipAst.knowledgePoints && chipAst.knowledgePoints[0] ? chipAst.knowledgePoints[0].title : "核心知识点";
        chipRefs = [cMat, "二级知识点：" + cKp];
      }
      pushDshTurn(ws, chip.prompt, chip.mockReply, chip.attachments, [ws.model], "课堂交互", chipRefs);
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
          ? "老师，请问本次实验是否允许用外部扩展库或改用 WSL2 跑 ASan 测试？"
          : "如果边界条件为空输入或单节点，函数指针和返回值应该怎么处理？";
      }
      var sendCourse = activeWs.courseId ? getCourse(activeWs.courseId) : null;
      var sendAst = sendCourse ? getCourseAssistant(sendCourse) : null;
      var matRef = sendAst && sendAst.materials && sendAst.materials[0] ? sendAst.materials[0].name : "课程核心课件.pptx";
      var kpRef = sendAst && sendAst.knowledgePoints && sendAst.knowledgePoints[0] ? sendAst.knowledgePoints[0].title : "核心边界控制";

      var reply = "";
      var sendRefs = [];
      var qaMeta = null;
      if (isQaTurn) {
        var qaRes = buildDshQaReply(sendCourse, activeWs, txt);
        reply = qaRes.reply;
        sendRefs = qaRes.citedRefs;
        qaMeta = { citedKpIds: qaRes.citedKpIds, isOutOfScope: qaRes.isOutOfScope, qaModeLabel: qaRes.qaModeLabel };
        recordStudentQaLog(sendCourse, activeWs, txt, qaRes);
      } else if (activeWs.courseId === "c_se") {
        reply =
          "[" +
          activeWs.model +
          "] 建议按高并发冲突、事务回滚与重放幂等三类边界构造验证用例，并配合压测脚本核对数据库最终状态。";
        sendRefs = [matRef, "二级知识点：" + kpRef];
      } else {
        reply =
          "[" +
          activeWs.model +
          "] 结合《" +
          matRef +
          "》建议先校验空输入、单元素及尾节点等边界条件：释放或修改节点前先暂存后继引用，随后跑一组最小边界用例验证无泄漏。";
        sendRefs = [matRef, "二级知识点：" + kpRef];
      }

      var atts = state.dshDraftAttach ? ["GDB_stack_trace.png"] : [];
      pushDshTurn(activeWs, txt, reply, atts, [activeWs.model], isQaTurn ? "课程答疑" : "课堂交互", sendRefs, qaMeta);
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
      state.reportCollapsed = false;
      if (wsCur.courseId) state.selectedCourseId = wsCur.courseId;
      if (wsCur.assignmentId) state.selectedAssignmentId = wsCur.assignmentId;
      var stId = state.dshData.student.id;
      openInlineStudentReview(stId);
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

    if (action === "change-assignment") {
      state.selectedAssignmentId = e.target.value;
      resetInlineReviewState();
      state.modal = null;
      state.evalBucket = "all";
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

    if (action === "dsh-change-model") {
      var ws = getActiveDshWorkspace();
      ws.model = e.target.value;
      showToast("已切换协作模型为：" + ws.model);
      renderApp();
      return;
    }

    if (action === "dsh-select-submit-version") {
      var wsSubSel = getActiveDshWorkspace();
      var nextSubVerId = e.target.value;
      if (!wsSubSel || wsSubSel.mode === "qa" || !nextSubVerId) return;
      ensureWorkspaceVersions(wsSubSel);
      saveCurrentVersionSnapshot(wsSubSel);
      var foundSubVer = (wsSubSel.versions || []).find(function (v) {
        return v.id === nextSubVerId;
      });
      if (foundSubVer) {
        syncWorkspaceToVersionObj(wsSubSel, foundSubVer);
        state.dshCodeFileIdx = 0;
        renderApp();
      }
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
      } else if (e.target.id === "dsh-sim-input" && !e.shiftKey) {
        e.preventDefault();
        var sendBtnDsh = document.querySelector('[data-action="dsh-send-turn"]');
        if (sendBtnDsh) sendBtnDsh.click();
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
      } else if (e.target.id === "gradebook-search-input") {
        e.preventDefault();
        state.gradebookSearch = e.target.value;
        renderApp();
      } else if (e.target.id === "analytics-search-input") {
        e.preventDefault();
        state.analyticsSearch = e.target.value;
        renderApp();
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
