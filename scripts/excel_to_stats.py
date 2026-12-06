"""会誌用Excel（NPB 1軍成績）→ 成績取込用JSON

使い方:
  pip install openpyxl
  python excel_to_stats.py 会誌用2026.xlsx --year 2026     # 出力: stats_import.json
管理画面の「成績データ取込」で stats_import.json をアップロードする（取り込むのは1軍成績のみ）。

読み取り元（非表示シートも含む。ピボットの pitcher / batter は使わない）:
  打者: standard b（基本成績・球団T）, advanced b（wOBA・wRC+）, value b（WAR）
  投手: standard（基本成績）, advanced（球団T・FIP・xFIP）, value（WAR）
  ※ピボットは名前で足し算するため、移籍選手の打率・防御率などの率が足し算されて壊れる。そのため使わない。

移籍選手（同じ名前が複数球団に出る選手）は合算する。
  - 回数・個数（試合・打席・安打・投球回・WARなど）は足す
  - 打率・出塁率・長打率・防御率は、足した回数から計算し直す
  - wOBA・wRC+・FIP・xFIP は、打席数／投球回で加重平均する
  - 所属球団は、打席数（投手は投球回）が多い方の球団にする
"""
import argparse, json, re, sys
from collections import OrderedDict, defaultdict
import openpyxl

# Excelの球団略号 → このシステムの球団コード
TEAM = {"G": "g", "T": "t", "DB": "yb", "C": "c", "D": "d", "S": "s", "H": "h", "F": "f", "B": "bs", "E": "e", "L": "l", "M": "m"}


def clean_name(n):
    """合算の判定に使う名前（頭文字つきのまま。同じ姓の別人を混ぜないため）"""
    return re.sub(r"[\s　]+", " ", str(n).strip())


def out_name(n):
    """出力する名前。外国人選手の頭文字（「Ａ・カナリオ」「B・ダルベック」）は外す。NPB公式の登録名は頭文字なし"""
    return re.sub(r"^[A-Za-zＡ-Ｚａ-ｚ]・", "", n)


def num(v):
    if isinstance(v, (int, float)):
        return float(v)
    try:
        return float(str(v).replace(",", ""))
    except (TypeError, ValueError):
        return None  # '-' など


def n0(v):
    x = num(v)
    return 0.0 if x is None else x


def read_blocks(ws):
    """ヘッダー行（'Player'を含む行）が繰り返される表を、{列名: 値}の行に直す"""
    out, head = [], None
    for row in ws.iter_rows(values_only=True):
        if row and "Player" in row:
            head = list(row)
            continue
        if not head or not row:
            continue
        name = row[head.index("Player")] if len(row) > head.index("Player") else None
        if not isinstance(name, str) or not name.strip():
            continue
        d = {}
        for i, h in enumerate(head):
            if h is not None and i < len(row) and str(h) not in d:
                d[str(h)] = row[i]
        out.append(d)
    return out


def fmt_rate(x, nd=3):
    s = f"{x:.{nd}f}"
    return s[1:] if s.startswith("0.") else s


def outs_to_ip(o):
    return f"{o // 3}" if o % 3 == 0 else f"{o // 3}.{o % 3}"


def wavg(pairs):
    """(値, 重み) の加重平均。値が無い分は除く"""
    pp = [(v, w) for v, w in pairs if v is not None and w > 0]
    tw = sum(w for _, w in pp)
    return sum(v * w for v, w in pp) / tw if tw else None


# ---------- 打者 ----------
BAT_SUM = [("G", "試合"), ("PA", "打席"), ("AB", "打数"), ("R", "得点"), ("H", "安打"), ("2B", "二塁打"), ("3B", "三塁打"), ("HR", "本塁打"),
           ("RBI", "打点"), ("SB", "盗塁"), ("CS", "盗塁刺"), ("SH", "犠打"), ("SF", "犠飛"), ("BB", "四球"), ("IBB", "故意四"),
           ("HBP", "死球"), ("SO", "三振"), ("GDP", "併殺打")]


def build_batters(wb):
    std = read_blocks(wb["standard b"])
    adv = {(clean_name(r["Player"]), r["T"]): r for r in read_blocks(wb["advanced b"])}
    val = {(clean_name(r["Player"]), r["T"]): r for r in read_blocks(wb["value b"])}
    by = OrderedDict()
    for r in std:
        by.setdefault(clean_name(r["Player"]), []).append(r)
    rows, merged, problems = [], [], []
    for name, parts in by.items():
        teams = [p["T"] for p in parts]
        if len(set(teams)) < len(teams):
            problems.append(f"打者 {name}: 同じ球団に同名の行が複数あります（同姓同名の別人の可能性）")
        agg = {k: sum(n0(p.get(k)) for p in parts) for k, _ in BAT_SUM}
        agg["1B"] = sum(n0(p.get("1B")) for p in parts)
        ab, h = agg["AB"], agg["H"]
        tb = agg["1B"] + 2 * agg["2B"] + 3 * agg["3B"] + 4 * agg["HR"]
        den = ab + agg["BB"] + agg["HBP"] + agg["SF"]
        d = {jp: int(agg[k]) for k, jp in BAT_SUM}
        d["打率"] = fmt_rate(h / ab) if ab else ".000"
        d["出塁率"] = fmt_rate((h + agg["BB"] + agg["HBP"]) / den) if den else ".000"
        d["長打率"] = fmt_rate(tb / ab) if ab else ".000"
        d["塁打"] = int(tb)
        keyed = [(p["T"], n0(p.get("PA"))) for p in parts]
        woba = wavg([(num(adv.get((name, t), {}).get("wOBA")), pa) for t, pa in keyed])
        wrc = wavg([(num(adv.get((name, t), {}).get("wRC+")), pa) for t, pa in keyed])
        war = [num(val.get((name, t), {}).get("WAR")) for t, _ in keyed]
        if woba is not None: d["wOBA"] = fmt_rate(woba)
        if wrc is not None: d["wRC+"] = round(wrc)
        if any(w is not None for w in war): d["WAR"] = round(sum(w or 0 for w in war), 1)
        main = max(parts, key=lambda p: n0(p.get("PA")))["T"]
        if main not in TEAM:
            problems.append(f"打者 {name}: 未知の球団略号 {main}")
            continue
        rows.append({"name": out_name(name), "team_code": TEAM[main], "level": "first", "kind": "batting", "data": d})
        if len(parts) > 1:
            merged.append(f"{name}（{'+'.join(teams)}）打席{int(agg['PA'])} 打率{d['打率']}")
    return rows, merged, problems


# ---------- 投手 ----------
PIT_SUM = [("W", "勝利"), ("L", "敗北"), ("G", "登板"), ("GS", "先発"), ("CG", "完投"), ("ShO", "完封"), ("SV", "セーブ"), ("HLD", "ホールド"),
           ("TBF", "打者"), ("H", "安打"), ("R", "失点"), ("ER", "自責点"), ("HR", "本塁打"), ("BB", "四球"), ("IBB", "故意四"),
           ("HBP", "死球"), ("WP", "暴投"), ("BK", "ボーク"), ("SO", "三振")]


def build_pitchers(wb):
    std = read_blocks(wb["standard"])
    # standard には球団が無い。advanced / value と（名前, 投球回）で突き合わせて球団を知る
    adv = defaultdict(list)
    for r in read_blocks(wb["advanced"]):
        adv[(clean_name(r["Player"]), round(n0(r["IP"]) * 3))].append(r)
    val = defaultdict(list)
    for r in read_blocks(wb["value"]):
        val[(clean_name(r["Player"]), round(n0(r["IP"]) * 3))].append(r)
    by = OrderedDict()
    problems = []
    for r in std:
        name = clean_name(r["Player"])
        outs = round(n0(r["IP"]) * 3)
        a = adv.get((name, outs), [])
        if len(a) != 1:
            problems.append(f"投手 {name}: 球団を特定できません（投球回{outs/3:.1f}の一致が{len(a)}件）")
            continue
        r = dict(r); r["_T"] = a[0]["T"]; r["_outs"] = outs; r["_adv"] = a[0]
        v = val.get((name, outs), [])
        r["_war"] = num(v[0].get("WAR")) if len(v) == 1 else None
        by.setdefault(name, []).append(r)
    rows, merged = [], []
    for name, parts in by.items():
        teams = [p["_T"] for p in parts]
        if len(set(teams)) < len(teams):
            problems.append(f"投手 {name}: 同じ球団に同名の行が複数あります（同姓同名の別人の可能性）")
        outs = sum(p["_outs"] for p in parts)
        agg = {k: sum(n0(p.get(k)) for p in parts) for k, _ in PIT_SUM}
        d = {jp: int(agg[k]) for k, jp in PIT_SUM}
        d["投球回"] = outs_to_ip(outs)
        d["防御率"] = f"{agg['ER'] * 27 / outs:.2f}" if outs else "-"
        dec = agg["W"] + agg["L"]
        d["勝率"] = fmt_rate(agg["W"] / dec) if dec else "-"
        fip = wavg([(num(p["_adv"].get("FIP")), p["_outs"]) for p in parts])
        xfip = wavg([(num(p["_adv"].get("xFIP")), p["_outs"]) for p in parts])
        if fip is not None: d["FIP"] = f"{fip:.2f}"
        if xfip is not None: d["xFIP"] = f"{xfip:.2f}"
        wars = [p["_war"] for p in parts]
        if any(w is not None for w in wars): d["WAR"] = round(sum(w or 0 for w in wars), 1)
        main = max(parts, key=lambda p: p["_outs"])["_T"]
        if main not in TEAM:
            problems.append(f"投手 {name}: 未知の球団略号 {main}")
            continue
        rows.append({"name": out_name(name), "team_code": TEAM[main], "level": "first", "kind": "pitching", "data": d})
        if len(parts) > 1:
            merged.append(f"{name}（{'+'.join(teams)}）投球回{d['投球回']} 防御率{d['防御率']}")
    return rows, merged, problems


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("xlsx")
    ap.add_argument("--year", type=int, required=True)
    ap.add_argument("--out", default="stats_import.json")
    a = ap.parse_args()
    wb = openpyxl.load_workbook(a.xlsx, data_only=True, read_only=True)
    b, bm, bp = build_batters(wb)
    p, pm, pp = build_pitchers(wb)
    rows = b + p
    seen = {}
    extra = []
    for r in rows:
        k = (r["name"], r["kind"], r["team_code"])
        if k in seen:
            extra.append(f"{r['name']}（{r['team_code']}）: 頭文字を外すと同じ名前・同じ球団の選手が2人になります。取込側でどちらかに混ざる可能性があります")
        seen[k] = 1
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump({"year": a.year, "rows": rows}, f, ensure_ascii=False)
    print(f"打者 {len(b)}名 / 投手 {len(p)}名 → {a.out}")
    print("移籍で合算した選手:", *(bm + pm), sep="\n  ")
    for x in bp + pp + extra:
        print("要確認:", x)
    if bp + pp:
        sys.exit(1)


if __name__ == "__main__":
    main()
