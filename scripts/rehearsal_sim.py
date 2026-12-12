#!/usr/bin/env python3
"""リハーサル用シーズンで、セッション①の2巡目までの指名をシミュレーションする。

1巡目: 4球団が同じ1人（年俸最上位の選手）に入札して競合し、残り8球団はバラバラの選手に入札する。
       抽選は無作為に当選チームを決める。入札締切の後、ライブ画面で結果発表が流れる。
2巡目: 手番のチームが、未指名の選手のうち年俸が高い順に1人ずつ指名する。

使い方:
  ADMIN_PIN=管理者PIN python3 scripts/rehearsal_sim.py https://redistribution-draft.kyodaiyakyu.workers.dev
オプション:
  --keep       既存のリハーサル用シーズンを削除せず、そのまま使う（セッション①が未開始のときだけ動く）
  --wait N     入札締切のあと、ライブの結果発表を待つ秒数（既定 110）
  --seed N     乱数の種（同じ結果を再現したいとき）
リハーサル用シーズン（年9001）に対してだけ書き込み、本番シーズンは変更しない。
注意: 既存のリハーサル用シーズンは削除して作り直す（--keep 指定時を除く）。
"""
import os, sys, json, time, random, argparse, urllib.request, urllib.error

ap = argparse.ArgumentParser()
ap.add_argument('base'); ap.add_argument('--keep', action='store_true')
ap.add_argument('--wait', type=int, default=110); ap.add_argument('--seed', type=int, default=None)
a = ap.parse_args()
B = a.base.rstrip('/')
random.seed(a.seed)

def call(m, u, tok=None, body=None):
    h = {'content-type': 'application/json'}
    if tok: h['Authorization'] = 'Bearer ' + tok
    req = urllib.request.Request(B + u, method=m, headers=h, data=json.dumps(body).encode() if body is not None else None)
    try:
        with urllib.request.urlopen(req) as r: return json.loads(r.read() or b'null')
    except urllib.error.HTTPError as e:
        raise SystemExit(f'{m} {u} -> {e.code} {e.read().decode()[:200]}')

pin = os.environ.get('ADMIN_PIN')
if not pin: sys.exit('環境変数 ADMIN_PIN に管理者PINを設定してください')
A = call('POST', '/api/login', body={'admin': True, 'pin': pin})['token']
adm = lambda m, u, b=None: call(m, '/api/admin' + u, A, b)

seasons = call('GET', '/api/seasons')
reh = next((s for s in seasons if s.get('status') == 'rehearsal'), None)
if reh and not a.keep:
    print('既存のリハーサル用シーズンを削除します…'); adm('DELETE', f"/rehearsal/{reh['id']}"); reh = None
if not reh:
    print('リハーサル用シーズンを作成します（全チーム共通PIN 0000）…')
    reh = adm('POST', '/rehearsal', {'pin': '0000'})
rid = reh['id']
state = lambda: call('GET', f'/api/state?season={rid}')
st = state()
teams = {t['id']: t for t in st['teams']}
tid = list(teams)
tok = {i: call('POST', '/api/login', body={'teamId': i, 'pin': '0000'})['token'] for i in tid}
s1 = st['sessions'][0]
if s1['status'] != 'pending': sys.exit('セッション①が開始前ではありません。--keep なしで実行してください')
sid = s1['id']

players = [p for p in call('GET', f'/api/players?season={rid}') if p['pool'] == s1['pool'] and not p['drafted_by']]
players.sort(key=lambda p: -(p['salary'] or 0))
if len(players) < 30: sys.exit('指名できる選手が足りません')
star = players[0]
rivals = random.sample(tid, 4)                       # 競合する4球団
others = [t for t in tid if t not in rivals]
others_pick = players[1:1 + len(others)]             # 残り8球団はバラバラ
print(f"競合: {star['name']} ← " + '・'.join(teams[t]['name'] for t in rivals))

print('セッション①を開始します…'); adm('POST', f'/sessions/{sid}/start', {})
for t in rivals: call('POST', f'/api/sessions/{sid}/bid', tok[t], {'season_player_id': star['id']})
for t, p in zip(others, others_pick): call('POST', f'/api/sessions/{sid}/bid', tok[t], {'season_player_id': p['id']})
print('全チームの入札が完了。ライブ画面（リハーサル）を開いてから Enter を押すと入札を締め切ります。')
if sys.stdin.isatty(): input()
print('入札を締め切ります'); r = adm('POST', f'/sessions/{sid}/bids/close', {})
print(f"  単独 {len(r['decided'])}チーム / 競合 {len(r['contested'])}件")
print(f'結果発表を待ちます（{a.wait}秒）…'); time.sleep(a.wait)
winner = random.choice(rivals)
adm('POST', f'/sessions/{sid}/bids/resolve', {'season_player_id': star['id'], 'winner_team_id': winner})
print(f"抽選の結果: {teams[winner]['name']} が {star['name']} を獲得")

# 2巡目: 手番のチームが年俸の高い順に指名
taken = {star['id'], *[p['id'] for p in others_pick]}
pool = [p for p in players if p['id'] not in taken]
for n in range(12):
    for _ in range(60):
        cur = next(x for x in state()['sessions'] if x['id'] == sid)
        if cur['status'] == 'active' and cur['current_round'] == 2 and cur['current_team_id']: break
        time.sleep(1)
    else: sys.exit('2巡目の手番が回ってきません')
    t = cur['current_team_id']; p = pool.pop(0)
    call('POST', f'/api/sessions/{sid}/pick', tok[t], {'season_player_id': p['id']})
    print(f"  2巡目 {n + 1}/12: {teams[t]['name']} → {p['name']}")
    time.sleep(1)
print('完了。ライブ画面・指名表で確認してください。終わったら管理画面でリハーサルを削除してください。')
