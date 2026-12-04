# リハーサル用シーズンの作成・動作・削除・通知抑止の確認（ローカル専用。空のDBで実行、--test-scheduled 付きで起動）
import requests, json, subprocess, datetime
B = 'http://localhost:8789'
def call(m, u, tok=None, body=None):
    h = {'content-type': 'application/json'}
    if tok: h['Authorization'] = 'Bearer ' + tok
    r = requests.request(m, B + u, headers=h, data=json.dumps(body) if body is not None else None)
    try: return r.status_code, r.json()
    except Exception: return r.status_code, r.text
def sql(q): return subprocess.run(['npx', 'wrangler', 'd1', 'execute', 'kbs-draft', '--local', '--json', '--command', q], capture_output=True, text=True).stdout
ok = True
def check(n, c, i=''):
    global ok; print(('PASS ' if c else 'FAIL ') + n, '' if c else i); ok &= bool(c)
A = call('POST', '/api/login', body={'admin': True, 'pin': '9999'})[1]['token']
adm = lambda m, u, b=None: call(m, '/api/admin' + u, A, b)
adm('POST', '/seasons', {'year': 2026})
adm('PUT', '/seasons/1', {'shihaka_limit': 70, 'salary_cap': 430000})
for i in range(1, 13): adm('PUT', f'/teams/{i}', {'pin': f'11{i+10}'})
rows = [dict(name=f'再支{i:02d}', roster_class='支配下', pool='再分配', status='現役', position='投手', salary='100', npb_team_code='g') for i in range(30)]
adm('POST', '/import/players/commit', {'season_id': 1, 'rows': rows})
r = adm('POST', '/rehearsal', {'pin': '0000'}); print(r)
rid = r[1]['id']
check('作成できる', r[0] == 200 and r[1]['year'] == 9001)
check('2つ目は作れない', adm('POST', '/rehearsal', {})[0] != 200)
st = call('GET', '/api/state')[1]; check('通常の/api/stateは本番(2026)のまま', st['season']['year'] == 2026, st['season'])
rs = call('GET', f'/api/state?season={rid}')[1]; check('?season=でリハーサルが見える', rs['season']['year'] == 9001 and len(rs['teams']) == 12 and len(rs['sessions']) == 4 and rs['sessions'][0]['time_limit_min'] == 1, rs['season'])
pl = call('GET', f'/api/players?season={rid}')[1]; check('選手がコピーされ未指名', len(pl) == 30 and not any(p.get('drafted_by') for p in pl), len(pl))
check('本番の選手一覧は30のまま', len(call('GET', '/api/players')[1]) == 30)
tok = {t['id']: call('POST', '/api/login', body={'teamId': t['id'], 'pin': '0000'})[1].get('token') for t in rs['teams']}
check('共通PINでログインできる', all(tok.values()))
s1 = rs['sessions'][0]['id']
by = {p['name']: p['id'] for p in pl}
print(adm('POST', f'/sessions/{s1}/start', {}))
for i, t in enumerate(rs['teams']): call('POST', f'/api/sessions/{s1}/bid', tok[t['id']], {'season_player_id': by[f'再支{i:02d}']})
print(adm('POST', f'/sessions/{s1}/bids/close', {}))
cur = lambda: call('GET', f'/api/state?season={rid}')[1]['sessions'][0]
check('2巡目に進む', cur()['current_round'] == 2, cur())
# 本番側に指名が混ざらない
check('本番の指名は0件', len(call('GET', '/api/picks')[1]) == 0)
# 通知は skipped
out = sql("SELECT status, COUNT(*) c FROM notification_logs GROUP BY status")
print(out[:300]); check('リハーサルの通知はskipped', '"skipped"' in out and '"pending"' not in out, out[:300])
# 時間切れ
past = (datetime.datetime.now(datetime.UTC) - datetime.timedelta(minutes=1)).strftime('%Y-%m-%dT%H:%M:%S.000Z')
sql(f"UPDATE draft_sessions SET deadline_at='{past}' WHERE id={s1}")
requests.get(B + '/cdn-cgi/handler/scheduled'); check('時間切れでパスして次へ', cur()['current_team_id'] == rs['teams'][1]['id'], cur())
# 本番シーズン作成APIの prev がリハーサルを参照しない／削除
print(adm('DELETE', f'/rehearsal/{rid}'))
check('削除後にシーズンは本番のみ', [x['year'] for x in call('GET', '/api/seasons')[1]] == [2026])
check('本番の選手・チームは無傷', len(call('GET', '/api/players')[1]) == 30 and len(call('GET', '/api/state')[1]['teams']) == 12)
check('本番は削除不可', adm('DELETE', '/rehearsal/1')[0] != 200)
print('ALL PASS' if ok else 'SOME FAIL')
