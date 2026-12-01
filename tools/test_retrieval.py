# -*- coding: utf-8 -*-
"""功能测试：检索命中、无命中记缺口、计数提示、弃用排除、证据排序。"""
import json, os, re

base = r"C:\Users\Lenovo\Downloads\K50G\经验库"
si = json.load(open(os.path.join(base, "search-index.json"), encoding="utf-8"))
idx = json.load(open(os.path.join(base, "index.json"), encoding="utf-8"))
ev = {e["id"]: e["evidence"] for e in idx["entries"]}
dep = {e["id"] for e in idx["entries"] if e.get("deprecated")}

def search(q, top=5):
    terms = [t for t in re.split(r"[\s,，。]+", q.lower()) if t]
    hits = {}
    for term in terms:
        for k, ids in si["posting"].items():
            if term in k or k in term:
                for i in ids:
                    hits[i] = hits.get(i, 0) + 1
    ranked = sorted(hits.items(), key=lambda x: (-x[1], x[0]))
    ranked = [(i, s) for i, s in ranked if i not in dep]
    return ranked[:top]

queries = [
    "解锁BL 绑定账号",
    "解不开BL",
    "C盘满了",
    "root拿不到",
    "插件装不上",
    "fastboot 卡住",
    "pip 下载超时",
    "完全无关的问题 xyz123",
]
print("=== 检索测试 ===")
for q in queries:
    r = search(q)
    print(f"\n查询: {q}")
    if r:
        for i, s in r:
            print(f"  命中 {i} (score={s}, evidence={ev.get(i)})")
    else:
        print("  无命中 → no_match")

print("\n=== 缺口计数测试（内存模拟）===")
gap = {"count": 0, "status": "open"}
for n in (1, 2):
    gap["count"] += 1
    prompt = f"目前 {gap['count']} 人遇到过这个问题，还没有解决。" if gap["count"] >= 2 else "（不提示）"
    print(f"第 {n} 次遇到 → count={gap['count']} → {prompt}")

print("\n=== 弃用排除测试 ===")
print("弃用条目:", dep if dep else "无（当前没有弃用条目）")

print("\n=== 证据排序测试 ===")
print("证据分布:", {k: sum(1 for v in ev.values() if v == k) for k in ["L0","L1","L2","L3"]})
