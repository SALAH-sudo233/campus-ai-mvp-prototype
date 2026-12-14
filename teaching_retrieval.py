"""Route authorized course QA only. Never persist or send a student's workspace."""
import re

from rag_service import _tokens


_CROSS = re.compile(r"跨(?:课件|讲义|章节|文档)|(?:两|多|不同|各)(?:份|篇|个|本)?(?:讲义|课件|文档|章节|资料)")
_SPLIT = re.compile(r"[，,；;？?。\n]|同时|以及|并且|然后|还要|又该|又要|并(?=在|用|让|防|去|保|限|且|减|将|使|排|给|说明)")
_ASK = re.compile(r"如何|什么|为何|为什么|怎样|怎么|哪|是否|能否|多少|几种|何时|多久|还能|吗|避免|防止|保证|保住|比较|区别|解释|指出|说明")


def reason(query, hits, rows):
    """Don't pay for a second search on a same-topic follow-up.

    Look across *all* sections in the first source before treating a term
    as missing. An alternative must actually mention a missing query term.
    """
    if not hits:
        return "empty"
    if len({hit["doc_id"] for hit in hits}) > 1:
        return "diverse"
    first = hits[0]["doc_id"]
    if not any(row["doc_id"] != first for row in rows):
        return "one_document"
    if _CROSS.search(query):
        return "explicit"
    if sum(bool(_ASK.search(part)) for part in _SPLIT.split(query) if len(part.strip()) >= 4) < 2:
        return "simple"
    missing = set(_tokens(_ASK.sub(" ", query)))
    for row in rows:
        if row["doc_id"] == first:
            missing.difference_update(_tokens(row["text"]))
    # Single CJK characters and incidental matches on function words are weak
    # evidence. Accept an exact identifier, a heading match or two text terms.
    missing = {word for word in missing if len(word) > 1}
    if missing:
        for row in rows:
            if row["doc_id"] == first:
                continue
            heading = row["title"] + " " + (row["section"] or "")
            shared = missing.intersection(_tokens(row["text"]))
            if (missing.intersection(_tokens(heading)) or len(shared) >= 2
                    or any(word.isascii() for word in shared)):
                return "compound"
    return "covered"


def merge(hits, rows, selected, limit):
    """Keep the RAG lead, add distinct documents, then refill with RAG."""
    if not hits or not selected or limit < 2:
        return hits
    available = {r["chunk_id"]: r for r in rows}
    result = hits[:1]
    seen = {hits[0]["doc_id"]}
    for chunk in selected:
        row = available.get(chunk)
        if row is None or row["doc_id"] in seen:
            continue
        seen.add(row["doc_id"])
        # IDs alone come from the scorer. Use the current authorized text only.
        result.append({k: v for k, v in row.items()
                       if k not in ("embedding", "embedding_dim", "embedding_model")})
        if len(result) == limit:
            break
    return (result + hits[1:])[:limit]
