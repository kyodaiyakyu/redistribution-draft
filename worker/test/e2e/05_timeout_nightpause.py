# 時間切れ(Cron)と夜間停止の確認（ローカル専用）。
# `npx wrangler dev --port 8789 --test-scheduled` で起動し、/cdn-cgi/handler/scheduled でCronを手動実行する。
# 締切は wrangler d1 execute --local で過去に書き換える。
import requests, json, subprocess, datetime
B = 'http://localhost:8789'


def call(m, u, tok=None, body=None):
    h = {'content-type': 'application/json'}
    if tok: h['Authorization'] = 'Bearer ' + tok
    r = requests.request(m, B + u, headers=h, data=json.dumps(body) if body is not None else None)
    try: return r.status_code, r.json()
    except Exception: return r.status_code, r.text


def sql(q):
    return subprocess.run(['npx', 'wrangler', 'd1', 'execute', 'kbs-draft', '--local', '--command', q], capture_output=True, text=True).stdout


ok = True
def check(n, c, i=''):
    global ok
    print(('PASS ' if c else 'FAIL ') + n, '' if c else i)
    ok &= bool(c)


def z(dt): return dt.strftime('%Y-%m-%dT%H:%M:%S.000Z')
utc = datetime.datetime.utcnow

A = call('POST', '/api/login', body={'admin': True, 'pin': '9999'})[1]['token']
adm = lambda m, u, b=None: call(m, '/api/admin' + u, A, b)
adm('POST', '/seasons', {'year': 2026})
adm('PUT', '/seasons/1', {'shihaka_limit': 70, 'salary_cap': 430000, 'night_pause_enabled': 0, 'reminder_before_min': 0})
for i in range(1, 13): adm('PUT', f'/teams/{i}', {'pin': f'11{i+10}'})
rows = [dict(name=f'再支{i:02d}', roster_class='支配下', pool='再分配', status='現役', position='投手', salary='100', npb_team_code='g') for i in range(40)]
adm('POST', '/import/players/commit', {'season_id': 1, 'rows': rows})
byname = {p['name']: p['id'] for p in call('GET', '/api/players')[1]}
tok = {i: call('POST', '/api/login', body={'teamId': i, 'pin': f'11{i+10}'})[1]['token'] for i in range(1, 13)}
S = {s['kind']: s['id'] for s in call('GET', '/api/state')[1]['sessions']}
s1 = S['redistribution_shihaka']
for sid in S.values():
    adm('PUT', f'/sessions/{sid}', {'time_limit_min': 60})
    adm('PUT', f'/sessions/{sid}/order', {'teamIds': list(range(1, 13)), 'applyAll': False})
adm('POST', f'/sessions/{s1}/start', {})
for i in range(1, 13): call('POST', f'/api/sessions/{s1}/bid', tok[i], {'season_player_id': byname[f'再支{i-1:02d}']})
adm('POST', f'/sessions/{s1}/bids/close', {})
cur = lambda: call('GET', '/api/state')[1]['sessions'][0]
s = cur(); check('2巡目 チーム1の手番', s['current_round'] == 2 and s['current_team_id'] == 1, s)

# 1) 候補なしで時間切れ → パスして次へ
sql(f"UPDATE draft_sessions SET deadline_at='{z(utc()-datetime.timedelta(minutes=1))}' WHERE id={s1}")
print('cron', requests.get(B + '/cdn-cgi/handler/scheduled').status_code)
s = cur(); check('時間切れ(候補なし)でパス→チーム2へ', s['current_team_id'] == 2, s)

# 2) 締切が未来なら動かない
sql(f"UPDATE draft_sessions SET deadline_at='{z(utc()+datetime.timedelta(minutes=30))}' WHERE id={s1}")
requests.get(B + '/cdn-cgi/handler/scheduled'); s = cur(); check('未来の締切では進まない', s['current_team_id'] == 2, s)

# 3) 候補リストがあれば自動指名
r = call('PUT', f'/api/sessions/{s1}/queue', tok[2], [byname['再支20'], byname['再支21']])
print('queue', r[0], str(r[1])[:100])
sql(f"UPDATE draft_sessions SET deadline_at='{z(utc()-datetime.timedelta(minutes=1))}' WHERE id={s1}")
requests.get(B + '/cdn-cgi/handler/scheduled'); s = cur()
check('候補から自動指名→チーム3へ', s['current_team_id'] == 3, s)
picks = call('GET', '/api/picks')[1]
txt = json.dumps(picks, ensure_ascii=False)
check('再支20 が指名済み', '再支20' in txt, txt[:200])

# 4) 夜間停止: 現在を夜間帯にして手動指名 → 次手番の締切が夜間明け以降になる
now = utc() + datetime.timedelta(hours=9)
st = (now - datetime.timedelta(hours=1)).strftime('%H:%M'); en = (now + datetime.timedelta(hours=2)).strftime('%H:%M')
adm('PUT', '/seasons/1', {'night_pause_enabled': 1, 'night_pause_start': st, 'night_pause_end': en})
r = call('POST', f'/api/sessions/{s1}/pick', tok[3], {'season_player_id': byname['再支22']})
print('pick', r[0])
s = cur()
dl = datetime.datetime.strptime(s['deadline_at'].replace('Z', '').split('.')[0], '%Y-%m-%dT%H:%M:%S') + datetime.timedelta(hours=9)
print('次手番の締切(JST)', dl, '/ 夜間明け', en, '/ 現在', now.strftime('%H:%M'))
check('夜間帯の手番は夜間明け+60分以降', dl >= now + datetime.timedelta(hours=2, minutes=59), dl)
print('ALL PASS' if ok else 'SOME FAIL')
