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


# ---------- Excelの追加項目（打席数・投球回で加重平均するもの以外は足し算） ----------
# 打者 / 投手それぞれで、元の表にある項目をそのまま英語名で入れる（基本成績は上で日本語名で入れ済み）
BAT_SKIP = {"T", "#", "Player", "PA", "AVG", "OBP", "SLG", "OPS", "POS"}  # 重複・計算するもの
PIT_SKIP = {"T", "#", "Player", "IP", "POS"}
BAT_SUMKEYS = {"UBR", "wSB", "wRC", "wRAA", "wFA", "wFT", "wSL", "wCT", "wCB", "wCH", "wSF", "wSI", "wSP", "Batting", "Base Running",
               "Fielding", "Positional", "Offense", "Defense", "Replacement", "RAR", "WAR", "Inn", "ARM", "DPR", "RngR", "rSB", "rBlk", "ErrR", "UZR"}
PIT_SUMKEYS = {"RS", "Strikes", "Balls", "Pitches", "SP IP", "RP IP", "SP RAR", "RP RAR", "WAR", "WAR v1"}
RENAME_PIT = {"AVG": "被打率"}


INT_KEYS = {"wRC+", "RA-", "FIP-", "xFIP-"}


def extra_value(key, v, pct_scale=True):
    """'-' は空、%の項目は百分率（0.219→21.9）、他は小数3桁まで"""
    x = num(v)
    if x is None:
        return None
    if key in INT_KEYS:
        return round(x)
    if pct_scale and key.endswith("%"):
        return round(x * 100, 1)
    return round(x, 3) if abs(x) < 1000 else round(x, 1)


def merge_extra(parts, skip, sumkeys, weight_of):
    """parts: [dict(列名→値)]。足す項目は足し、それ以外は weight_of(part) で加重平均する"""
    keys = []
    for p in parts:
        for k in p:
            if k not in skip and k not in keys:
                keys.append(k)
    out = {}
    for k in keys:
        vals = [(num(p.get(k)), weight_of(p)) for p in parts]
        vals = [(v, w) for v, w in vals if v is not None]
        if not vals:
            continue
        if k in sumkeys:
            tot = sum(v for v, _ in vals)
            out[k] = extra_value(k, tot, pct_scale=False)
        else:
            m = wavg(vals) if len(vals) > 1 else vals[0][0]
            if m is None:
                m = sum(v for v, _ in vals) / len(vals)
            out[k] = extra_value(k, m)
    return out


# ---------- 打者 ----------
BAT_SUM = [("G", "試合"), ("PA", "打席"), ("AB", "打数"), ("R", "得点"), ("H", "安打"), ("2B", "二塁打"), ("3B", "三塁打"), ("HR", "本塁打"),
           ("RBI", "打点"), ("SB", "盗塁"), ("CS", "盗塁刺"), ("SH", "犠打"), ("SF", "犠飛"), ("BB", "四球"), ("IBB", "故意四"),
           ("HBP", "死球"), ("SO", "三振"), ("GDP", "併殺打")]


def build_batters(wb):
    std = read_blocks(wb["standard b"])
    others = [{(clean_name(r["Player"]), r["T"]): r for r in read_blocks(wb[n])} for n in ("advanced b", "pitchvalue b", "discipline b", "value b", "Sheet17")]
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
        main = max(parts, key=lambda p: n0(p.get("PA")))["T"]
        # Excelの追加項目（各シートを（名前, 球団）で突き合わせ、移籍選手は合算）
        mix = []
        for t, pa in keyed:
            row = {}
            for o in others:
                row.update({k: v for k, v in o.get((name, t), {}).items()})
            row["_w"] = pa
            mix.append(row)
        for k, v in merge_extra(mix, BAT_SKIP | {"_w"}, BAT_SUMKEYS, lambda p: p["_w"]).items():
            d[k] = v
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
    others = []
    for n in ("advanced", "battedball", "pitchtype", "value"):
        dd = defaultdict(list)
        for r in read_blocks(wb[n]):
            dd[(clean_name(r["Player"]), round(n0(r["IP"]) * 3))].append(r)
        others.append(dd)
    by = OrderedDict()
    problems = []
    for r in std:
        name = clean_name(r["Player"])
        outs = round(n0(r["IP"]) * 3)
        a = adv.get((name, outs), [])
        if len(a) != 1:
            problems.append(f"投手 {name}: 球団を特定できません（投球回{outs/3:.1f}の一致が{len(a)}件）")
            continue
        r = dict(r); r["_T"] = a[0]["T"]; r["_outs"] = outs
        ex = {}
        for dd in others:
            v = dd.get((name, outs), [])
            if len(v) == 1:
                ex.update(v[0])
        r["_ex"] = ex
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
        mix = []
        for p in parts:
            row = {RENAME_PIT.get(k, k): v for k, v in p["_ex"].items()}
            row["_w"] = p["_outs"]
            mix.append(row)
        for k, v in merge_extra(mix, PIT_SKIP | {"_w"}, PIT_SUMKEYS, lambda p: p["_w"]).items():
            d[k] = v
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
