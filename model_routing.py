"""多模型路由：借用团队派工规约的抽象（purpose → tier → model + 回退链）。

业务层只声明用途（purpose），路由表决定落到哪个模型。换模型只改配置，不改业务代码。
原型用内置默认表；生产可改为落库的 model_routes 表（schema 见 migrate.py 注释）。

落点：DSH 模型由 profile 的 cordis.patch.yml 配置，apply_profile_model 按 purpose
覆写 agent-default-model.model，不依赖命令行 --model（DSH CLI 不支持该 flag）。
"""
from __future__ import annotations

import os
import re
from pathlib import Path

# 稳定中间层：purpose → tier。tier 是语义档位，和团队规约一致。
PURPOSE_TIER = {
    "problem_gen": "high",   # 组卷出题：影响面大，用强模型
    "assignment": "mid",     # 作业对话：常规实现档
    "qa_answer": "mid",      # 问答回答模式
    "qa_guide": "mid",       # 问答引导模式
    "grade_judge": "mid",    # 判分
    "embedding": "low",      # 向量嵌入
}

# tier → 模型 + 回退链。原型内网关当前只放行 v4.1-flash，故同档回退到它；
# 生产放开多模型后在此扩展（或改为读 model_routes 表）。
TIER_MODELS = {
    "high": ["deepseek/deepseek-v4.1-flash"],
    "mid": ["deepseek/deepseek-v4.1-flash"],
    "low": ["deepseek/deepseek-v4.1-flash"],
}

# 嵌入模型名：原型用本地确定性伪嵌入占位；网关 embedding 就绪后改这里或配置化。
EMBEDDING_MODEL = os.environ.get("CAMPUS_EMBEDDING_MODEL", "qwen3.7-text-embedding-flash")

DEFAULT_MODEL = "deepseek/deepseek-v4.1-flash"


def tier_for(purpose: str) -> str:
    return PURPOSE_TIER.get(purpose, "mid")


def route(purpose: str) -> dict:
    """返回某用途的路由决策：primary 模型 + 回退链 + 档位。"""
    tier = tier_for(purpose)
    models = TIER_MODELS.get(tier) or [DEFAULT_MODEL]
    return {"purpose": purpose, "tier": tier,
            "model": models[0], "fallbacks": list(models[1:])}


def model_for(purpose: str) -> str:
    return route(purpose)["model"]


def apply_profile_model(profile_home: Path, purpose: str) -> str:
    """按 purpose 覆写 DSH profile 的 agent-default-model.model。

    直接文本替换 cordis.patch.yml 里 `model: <...>` 行（agent-default-model 节），
    保持与 runner profile 结构一致。返回最终选用的模型名。
    """
    model = model_for(purpose)
    patch = profile_home / "profiles" / "headless" / "cordis.patch.yml"
    if not patch.is_file():
        return model
    text = patch.read_text(encoding="utf-8")
    # 只替换 agent-default-model 节里的 `    model: ...`（4 空格缩进、provider 之后那行）。
    lines = text.splitlines()
    in_default = False
    for i, line in enumerate(lines):
        if "agent-default-model" in line:
            in_default = True
        elif in_default and re.match(r"^\s{4}model:\s", line):
            lines[i] = re.sub(r"(model:\s*).*", r"\g<1>" + model, line)
            break
    patch.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return model
