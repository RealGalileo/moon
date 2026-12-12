"""PROTOTYPE — throwaway. Builds index.html from content/quotes.csv + template.html.

Run:  python3 prototypes/qianli-ui/build.py && open prototypes/qianli-ui/index.html
"""
import csv, json, pathlib, opencc

here = pathlib.Path(__file__).parent
root = here.parent.parent
cc = opencc.OpenCC("s2tw")

rows = []
for r in csv.DictReader(open(root / "content/quotes.csv", encoding="utf-8")):
    L = lambda k: {"hans": r[f"{k}_zh_hans"], "hant": r[f"{k}_zh_hant"], "en": r[f"{k}_en"]}
    rows.append(dict(id=r["id"], orig=r["quote_original"], ol=r["original_lang"], q=L("quote"), a=L("author"),
                     w=L("work"), ctx=L("context"), ctxo=r["context_original"], y=r["year"], src=r["source"], sit=L("situation"),
                     st=r["situation_tags"].split("|"), et=r["emotion_tags"].split("|"), tone=r["tone"]))

# Keyword -> tag map (prototype stand-in for the LLM situation extractor). Traditional forms added via OpenCC.
kw = json.loads((here / "keywords.json").read_text(encoding="utf-8"))
for section in ("tags", "emotions"):
    for tag, words in kw[section].items():
        kw[section][tag] = sorted(set(words + [cc.convert(w) for w in words]))
kw["crisis"] = sorted(set(kw["crisis"] + [cc.convert(w) for w in kw["crisis"]]))
tag_hant = {t: cc.convert(t) for t in list(kw["tags"]) + list(kw["emotions"]) + ["慰藉", "激励", "释然", "同喜"]}

html = (here / "template.html").read_text(encoding="utf-8")
data = json.dumps(dict(entries=rows, kw=kw, tagHant=tag_hant), ensure_ascii=False).replace("</", "<\\/")
(here / "index.html").write_text(html.replace("__DATA__", data), encoding="utf-8")
print(f"index.html built with {len(rows)} entries")
