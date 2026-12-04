"""シーズン成績取得スクリプト（NPB公式 個人成績・球団別ページ）

使い方:
  pip install requests beautifulsoup4
  python fetch_stats.py --year 2026     # 出力: stats_import.json
管理画面の「成績データ取込」でstats_import.jsonをアップロードする。

取得元: https://npb.jp/bis/<年>/stats/idb1_<球団>.html（1軍打撃） idp1_（1軍投手） idb2_/idp2_（ファーム）
  - 12球団 + ファーム新球団（オイシックス=a, ハヤテ=v）。レギュラーシーズン成績。
  - 複数球団に在籍した選手は成績を合算（率は再計算）。
"""
import argparse, json, re, sys, time
from collections import OrderedDict
import requests
from bs4 import BeautifulSoup

BASE = "https://npb.jp/bis"
# NPB公式のURLコード → このシステムの球団コード
NPB_TEAMS = {"g": "g", "t": "t", "db": "yb", "c": "c", "d": "d", "s": "s", "h": "h", "f": "f", "b": "bs", "e": "e", "l": "l", "m": "m"}
FARM_ONLY = {"a": "a", "v": "v"}
HEAD = {"User-Agent": "Mozilla/5.0 (KBS-draft data prep)"}
BAT_COUNT = ["試合", "打席", "打数", "得点", "安打", "二塁打", "三塁打", "本塁打", "塁打", "打点", "盗塁", "盗塁刺", "犠打", "犠飛", "四球", "故意四", "死球", "三振", "併殺打"]
PIT_COUNT = ["登板", "勝利", "敗北", "セーブ", "ホールド", "ＨＰ", "完投", "完封勝", "無四球", "打者", "安打", "本塁打", "四球", "故意四", "死球", "三振", "暴投", "ボーク", "失点", "自責点"]


def clean_name(n):
    n = re.sub(r"^[＊\*＋\+]", "", n.strip())
    return re.sub(r"[\s　]+", " ", n).strip()


def parse(html):
    soup = BeautifulSoup(html, "html.parser")
    t = soup.find("table", class_="tablefix2") or soup.find("table")
    if not t:
        return []
    rows = t.find_all("tr")
    head = [c.get_text(strip=True) for c in rows[0].find_all(["th", "td"])]
    out = []
    for r in rows[1:]:
        cells = [c.get_text(strip=True) for c in r.find_all("td")]
        if len(cells) != len(head) or not cells[0]:
            continue
        d = dict(zip(head, cells))
        d["選手"] = clean_name(d["選手"])
        out.append(d)
    return out


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def ip_to_outs(s):
    s = str(s)
    if "." in s:
        a, b = s.split(".", 1)
        return int(a or 0) * 3 + int(b or 0)
    return int(num(s)) * 3


def outs_to_ip(o):
    return f"{o // 3}" if o % 3 == 0 else f"{o // 3}.{o % 3}"


def merge_bat(a, b):
    m = {k: int(num(a.get(k)) + num(b.get(k))) for k in BAT_COUNT}
    ab, h, tb = m["打数"], m["安打"], m["塁打"]
    pa_den = ab + m["四球"] + m["死球"] + m["犠飛"]
    m["打率"] = f"{h / ab:.3f}".lstrip("0") if ab else ".000"
    m["長打率"] = f"{tb / ab:.3f}".lstrip("0") if ab else ".000"
    m["出塁率"] = f"{(h + m['四球'] + m['死球']) / pa_den:.3f}".lstrip("0") if pa_den else ".000"
    return m


def merge_pit(a, b):
    m = {k: int(num(a.get(k)) + num(b.get(k))) for k in PIT_COUNT}
    outs = ip_to_outs(a.get("投球回")) + ip_to_outs(b.get("投球回"))
    m["投球回"] = outs_to_ip(outs)
    m["防御率"] = f"{m['自責点'] * 27 / outs:.2f}" if outs else "-"
    dec = m["勝利"] + m["敗北"]
    m["勝率"] = f"{m['勝利'] / dec:.3f}".lstrip("0") if dec else "-"
    return m


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--year", type=int, required=True)
    ap.add_argument("--out", default="stats_import.json")
    a = ap.parse_args()
    acc = OrderedDict()  # (name, level, kind) -> {team, data}
    problems = []
    jobs = []
    for npb, mine in NPB_TEAMS.items():
        for lv, ln in ((1, "first"), (2, "farm")):
            jobs += [(npb, mine, lv, ln, "b", "batting"), (npb, mine, lv, ln, "p", "pitching")]
    for npb, mine in FARM_ONLY.items():
        jobs += [(npb, mine, 2, "farm", "b", "batting"), (npb, mine, 2, "farm", "p", "pitching")]
    for npb, mine, lv, ln, kc, kind in jobs:
        url = f"{BASE}/{a.year}/stats/id{kc}{lv}_{npb}.html"
        r = requests.get(url, headers=HEAD, timeout=30)
        r.encoding = "utf-8"
        if r.status_code != 200:
            problems.append(f"{url} -> HTTP {r.status_code}")
            continue
        rows = parse(r.text)
        print(f"{ln:5} {kind:8} {mine:3} {len(rows)}名")
        for d in rows:
            key = (d["選手"], ln, kind)
            data = {k: v for k, v in d.items() if k != "選手"}
            if key in acc:
                merge = merge_bat if kind == "batting" else merge_pit
                acc[key]["data"] = merge(acc[key]["data"], data)
                acc[key]["team"] = mine
            else:
                acc[key] = {"team": mine, "data": data}
        time.sleep(1.0)
    rows = [{"name": k[0], "team_code": v["team"], "level": k[1], "kind": k[2], "data": v["data"]} for k, v in acc.items()]
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump({"year": a.year, "rows": rows}, f, ensure_ascii=False)
    print(f"\n完了: {len(rows)}件 → {a.out}")
    for p in problems:
        print("要確認:", p)
    if problems:
        sys.exit(1)


if __name__ == "__main__":
    main()
