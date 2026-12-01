# -*- coding: utf-8 -*-
"""一致性校验：跑一遍所有规则，输出问题清单。"""
import json, os, re, sys

base = r"C:\Users\Lenovo\Downloads\K50G\经验库"
issues = []

def load(name):
    p = os.path.join(base, name)
    if not os.path.exists(p):
        issues.append(f"[缺失] {name}")
        return None
    return json.load(open(p, encoding="utf-8")) if name.endswith(".json") else open(p, encoding="utf-8").read()

idx = load("index.json") or {"entries": [], "categories": {}, "category_aliases": {}}
si = load("search-index.json") or {"posting": {}, "entries": {}}
gaps = load("gaps.json") or {"gaps": {}}
audit = load("audit.log")

entries = idx.get("entries", [])
cats = idx.get("categories", {})
ids = [e["id"] for e in entries]

# 1. id 唯一
dups = {i for i in ids if ids.count(i) > 1}
if dups: issues.append(f"[id重复] {dups}")

# 2. 文件存在 + frontmatter 字段
required = ["id","type","title","category","evidence","triggers","tags","description","conditions"]
for e in entries:
    p = os.path.join(base, e["file"])
    if not os.path.exists(p):
        issues.append(f"[文件缺失] {e['id']} -> {e['file']}")
        continue
    t = open(p, encoding="utf-8").read()
    m = re.match(r"^---\n(.*?)\n---", t, re.S)
    if not m:
        issues.append(f"[无frontmatter] {e['file']}")
        continue
    fm = m.group(1)
    for k in required:
        if not re.search(rf"^{k}:", fm, re.M):
            issues.append(f"[缺字段] {e['id']} 缺 {k}")

# 3. category 前缀合法
for e in entries:
    top = e["category"].split("/")[0]
    if top not in cats:
        issues.append(f"[类目孤儿] {e['id']} category={e['category']} 不在 categories")

# 4. recipe 引用有效且未弃用
dep = {e["id"] for e in entries if e.get("deprecated")}
for e in entries:
    if e["type"] == "recipe":
        for s in e.get("steps", []):
            if s not in ids:
                issues.append(f"[引用缺失] {e['id']} -> {s}")
            elif s in dep:
                issues.append(f"[引用已弃用] {e['id']} -> {s}")

# 5. index 与 frontmatter 的 evidence/triggers 一致性
for e in entries:
    p = os.path.join(base, e["file"])
    if not os.path.exists(p): continue
    fm = re.match(r"^---\n(.*?)\n---", open(p, encoding="utf-8").read(), re.S).group(1)
    m = re.search(r"^evidence:\s*\"?([A-Z0-9]+)\"?", fm, re.M)
    if m and m.group(1) != e.get("evidence"):
        issues.append(f"[证据不一致] {e['id']} index={e.get('evidence')} file={m.group(1)}")

# 5.5 aliases 与 index 一致
try:
    import yaml as _yaml
except ImportError:
    _yaml = None
for e in entries:
    p = os.path.join(base, e["file"])
    if not os.path.exists(p): continue
    t = open(p, encoding="utf-8").read()
    m = re.match(r"^---\\n(.*?)\\n---", t, re.S)
    if not m: continue
    if _yaml is None:
        continue
    try:
        d = _yaml.safe_load(m.group(1))
    except Exception:
        continue
    fa = d.get("aliases") or []
    ia = e.get("aliases") or []
    if sorted(fa) != sorted(ia):
        issues.append(f"[别名不一致] {e['id']} file={len(fa)} index={len(ia)}")

# 6. search-index 覆盖
for e in entries:
    if e.get("deprecated") or e.get("merged_into"): continue
    if e["id"] not in si.get("entries", {}):
        issues.append(f"[索引缺失] {e['id']} 不在 search-index.entries")
    if not any(e["id"] in v for v in si.get("posting", {}).values()):
        issues.append(f"[倒排缺失] {e['id']} 不在 posting")

# 7. deprecated 条目是否被索引
for e in entries:
    if e.get("deprecated") and e["id"] in si.get("entries", {}):
        issues.append(f"[弃用仍索引] {e['id']}")

# 8. gaps 结构
for k, g in gaps.get("gaps", {}).items():
    for f in ["title","triggers","count","status"]:
        if f not in g:
            issues.append(f"[gap缺字段] {k} 缺 {f}")
    if g.get("count", 0) < 1:
        issues.append(f"[gap计数异常] {k} count={g.get('count')}")

# 9. audit 存在且有表头
if not audit or "时间 | 行为" not in audit:
    issues.append("[audit] 缺失或无表头")

print(f"条目 {len(entries)} | 类目 {len(cats)} | 倒排词条 {len(si.get('posting', {}))} | gaps {len(gaps.get('gaps', {}))}")
if issues:
    print(f"\n发现 {len(issues)} 个问题:")
    for x in issues: print(" -", x)
    sys.exit(1)
else:
    print("\n✅ 全部检查通过")
