"""選手データ取得スクリプト（毎年、年俸更改前に実行する）

使い方:
  pip install requests beautifulsoup4
  python fetch_players.py            # 現在の年度（baseball-data.comの現行ページ）
  python fetch_players.py --year 26  # 過去年度ページ（/26/player/...）から取得

出力: players_import.csv  → 管理画面の「選手データ取込」でアップロード
取得元: baseball-data.com（プロ野球データFreak） 12球団の選手一覧
  - 年俸は「現行ページ」が2026年分のままのうちに取得すること（更改が進むと翌年分に書き換わる）
  - 育成選手は /player/<球団>/b.html の一覧と照合して判定
ファーム新球団（ハヤテ・オイシックス）はこのサイトに無いため、extra_players.csv があれば結合する。
"""
import argparse, csv, re, sys, time
import requests
from bs4 import BeautifulSoup

BASE = "https://baseball-data.com"
TEAMS = {"g": "読売ジャイアンツ", "t": "阪神タイガース", "c": "広島東洋カープ", "d": "中日ドラゴンズ",
         "yb": "横浜DeNAベイスターズ", "s": "東京ヤクルトスワローズ", "h": "福岡ソフトバンクホークス",
         "f": "北海道日本ハムファイターズ", "e": "東北楽天ゴールデンイーグルス", "l": "埼玉西武ライオンズ",
         "m": "千葉ロッテマリーンズ", "bs": "オリックス・バファローズ"}
FIELDS = ["name", "name_kana", "birth_date", "npb_id", "npb_team_code", "roster_class", "pool", "status", "position",
          "pitcher_role", "salary", "newcomer_type", "uniform_no", "throws", "bats", "note"]
HEAD = {"User-Agent": "Mozilla/5.0 (KBS-draft data prep; contact: circle admin)"}


def parse_table(html):
    soup = BeautifulSoup(html, "html.parser")
    t = soup.find("table", id="tbl") or soup.find("table", class_="players")
    if not t:
        return []
    rows = t.find_all("tr")
    head = [c.get_text(strip=True) for c in rows[0].find_all(["th", "td"])]
    out = []
    for r in rows[1:]:
        cells = [c.get_text(strip=True) for c in r.find_all("td")]
        if len(cells) < len(head):
            continue
        out.append(dict(zip(head, cells)))
    return out


def salary_of(s):
    s = re.sub(r"[,万円\s]", "", s or "")
    return int(s) if s.isdigit() else 0


def side(v):
    return {"右": "右", "左": "左", "両": "両"}.get(v, "")


def fetch(url):
    r = requests.get(url, headers=HEAD, timeout=30)
    r.encoding = "utf-8"
    if r.status_code != 200:
        raise RuntimeError(f"{url} -> HTTP {r.status_code}")
    return r.text


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--year", help="過去年度ページ（例: 26）。省略で現行ページ")
    ap.add_argument("--out", default="players_import.csv")
    a = ap.parse_args()
    prefix = f"{BASE}/{a.year}" if a.year else BASE
    rows_out, problems = [], []
    for code, name in TEAMS.items():
        allp = parse_table(fetch(f"{prefix}/player/{code}/"))
        ikusei = parse_table(fetch(f"{prefix}/player/{code}/b.html"))
        ik_keys = {(p["選手名"], p["生年月日"]) for p in ikusei}
        print(f"{name}: 全{len(allp)}名 / 育成{len(ikusei)}名")
        if not allp:
            problems.append(f"{name}: 選手が取得できませんでした")
        for p in allp:
            is_ik = (p["選手名"], p["生年月日"]) in ik_keys
            bt = p.get("投打", "")
            rows_out.append({
                "name": p["選手名"].replace("　", " ").strip(),
                "birth_date": p["生年月日"].replace("/", "-"),
                "npb_team_code": code,
                "roster_class": "育成" if is_ik else "支配下",
                "pool": "再分配", "status": "現役",
                "position": p["守備"], "salary": salary_of(p.get("年俸(推定)")),
                "uniform_no": p["No."], "throws": side(bt[:1]), "bats": side(bt[1:2]),
            })
        time.sleep(1.5)
    try:
        with open("extra_players.csv", encoding="utf-8-sig") as f:
            extra = list(csv.DictReader(f))
        print(f"extra_players.csv: {len(extra)}名を追加")
        rows_out.extend(extra)
    except FileNotFoundError:
        print("extra_players.csv なし（ファーム新球団・新人・外国人は別途追加してください）")
    with open(a.out, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows_out)
    zero = sum(1 for r in rows_out if r["roster_class"] == "支配下" and not r.get("salary"))
    print(f"\n完了: {len(rows_out)}名 → {a.out}（支配下で年俸0: {zero}名）")
    for p in problems:
        print("要確認:", p)
        sys.exit(1)


if __name__ == "__main__":
    main()
