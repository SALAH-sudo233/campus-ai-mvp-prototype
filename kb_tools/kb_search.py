#!/usr/bin/env python3
"""workspace 内的课件检索工具（DSH agent 按需调用）。

用法：kb-search --index <path> --app-root <path> "<查询>" [top_k]
只读 workspace 内的本地索引文件（.kb-index.json），不访问业务数据库。
这样 DSH agent 的沙箱 shell 完全自洽：既不依赖主进程 env，也接触不到业务库。
输出：JSON 到 stdout，每条命中含 text + 固化来源（title/source_path/chunk_index）。
无命中时返回空 hits，agent 据此按提示词做超纲拒答/降级。
"""
import json
import sys
from pathlib import Path


def _parse(argv):
    index_path = None
    app_root = None
    rest = []
    i = 0
    while i < len(argv):
        if argv[i] == "--index" and i + 1 < len(argv):
            index_path = argv[i + 1]; i += 2
        elif argv[i] == "--app-root" and i + 1 < len(argv):
            app_root = argv[i + 1]; i += 2
        else:
            rest.append(argv[i]); i += 1
    return index_path, app_root, rest


def main() -> int:
    index_path, app_root, rest = _parse(sys.argv[1:])
    if not rest:
        print(json.dumps({"error": "usage: kb-search <query> [top_k]", "hits": []},
                         ensure_ascii=False))
        return 2
    query = rest[0]
    top_k = int(rest[1]) if len(rest) > 1 else 5
    if app_root:
        sys.path.insert(0, app_root)
    import rag_service  # noqa: E402

    if not index_path or not Path(index_path).is_file():
        print(json.dumps({"error": "knowledge base unavailable", "hits": []},
                         ensure_ascii=False))
        return 0
    index = json.loads(Path(index_path).read_text(encoding="utf-8"))
    hits = rag_service.search_index(index, query, top_k=top_k)
    print(json.dumps({"query": query, "scope": index.get("scope"), "hits": hits},
                     ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
