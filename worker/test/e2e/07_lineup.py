# スタメン・投手陣APIの確認（ローカル専用。空のDBで実行）
import requests, json
B = 'http://localhost:8789'
def call(m, u, tok=None, body=None):
    h = {'content-type': 'application/json'}
    if tok: h['Authorization'] = 'Bearer ' + tok
    r = requests.request(m, B + u, headers=h, data=json.dumps(body) if body is not None else None)
    try: return r.status_code, r.json()
    except Exception: return r.status_code, r.text
ok = True
def check(n, c, i=''):
    global ok; print(('PASS ' if c else 'FAIL ') + n, '' if c else i); ok &= bool(c)
A = call('POST', '/api/login', body={'admin': True, 'pin': '9999'})[1]['token']
adm = lambda m, u, b=None: call(m, '/api/admin' + u, A, b)
adm('POST', '/seasons', {'year': 2026})
adm('PUT', '/seasons/1', {'night_pause_enabled': 0})
for i in range(1, 13): adm('PUT', f'/teams/{i}', {'pin': f'11{i+10}'})
rows = []
for i in range(12): rows.append(dict(name=f'野{i:02d}', roster_class='支配下', pool='再分配', status='現役', position='捕手' if i == 0 else '内野手', salary='100', npb_team_code='g'))
for i in range(12): rows.append(dict(name=f'投{i:02d}', roster_class='支配下', pool='再分配', status='現役', position='投手', salary='100', npb_team_code='g'))
adm('POST', '/import/players/commit', {'season_id': 1, 'rows': rows})
by = {p['name']: p['id'] for p in call('GET', '/api/players')[1]}
tok = {i: call('POST', '/api/login', body={'teamId': i, 'pin': f'11{i+10}'})[1]['token'] for i in range(1, 13)}
s1 = call('GET', '/api/state')[1]['sessions'][0]['id']
for sid in [s1]: adm('PUT', f'/sessions/{sid}/order', {'teamIds': list(range(1, 13)), 'applyAll': False})
adm('POST', f'/sessions/{s1}/start', {})
# チーム1は 野00(捕手)、チーム2は 野01、…。1巡目入札
for i in range(1, 13): call('POST', f'/api/sessions/{s1}/bid', tok[i], {'season_player_id': by[f'野{i-1:02d}']})
adm('POST', f'/sessions/{s1}/bids/close', {})
# 2巡目: チーム1が投手を指名
print(call('POST', f'/api/sessions/{s1}/pick', tok[1], {'season_player_id': by['投00']})[0])
put = lambda team, items: call('PUT', '/api/lineup', tok[team], {'items': items})
r = put(1, [{'slot': 'B1', 'season_player_id': by['野00'], 'pos': '捕'}, {'slot': 'SP1', 'season_player_id': by['投00']}]); check('正しい編成を保存', r[0] == 200, r)
g = [x for x in call('GET', '/api/lineups')[1] if x['season_team_id'] == 1]
check('取得できる', {x['slot'] for x in g} == {'B1', 'SP1'} and [x for x in g if x['slot'] == 'B1'][0]['pos'] == '捕', g)
check('他チームの選手は不可', put(1, [{'slot': 'B1', 'season_player_id': by['野05'], 'pos': '捕'}])[0] != 200)
check('投手を打順に入れられない', put(1, [{'slot': 'B2', 'season_player_id': by['投00'], 'pos': '一'}])[0] != 200)
check('野手を投手枠に入れられない', put(1, [{'slot': 'SP2', 'season_player_id': by['野00']}])[0] != 200)
check('同じ選手の重複不可', put(1, [{'slot': 'B1', 'season_player_id': by['野00'], 'pos': '捕'}, {'slot': 'B2', 'season_player_id': by['野00'], 'pos': '一'}])[0] != 200)
r = put(1, [{'slot': 'BE1', 'season_player_id': by['野00']}]); check('ベンチ入りに野手を入れられる', r[0] == 200, r)
check('ベンチ入りは守備位置なしで保存', [x for x in call('GET', '/api/lineups')[1] if x['slot'] == 'BE1'][0]['pos'] is None)
r = put(1, [{'slot': 'BE1', 'season_player_id': by['野00'], 'pos': '代打'}]); check('ベンチ入りの区分(代打)を保存', r[0] == 200, r)
check('ベンチ入りの区分が取得できる', [x for x in call('GET', '/api/lineups')[1] if x['slot'] == 'BE1'][0]['pos'] == '代打')
check('ベンチ入りに不正な区分は不可', put(1, [{'slot': 'BE1', 'season_player_id': by['野00'], 'pos': '遊'}])[0] != 200)
check('投手はベンチ入り不可', put(1, [{'slot': 'BE2', 'season_player_id': by['投00']}])[0] != 200)
check('打順とベンチの重複不可', put(1, [{'slot': 'B1', 'season_player_id': by['野00']}, {'slot': 'BE1', 'season_player_id': by['野00']}])[0] != 200)
check('守備位置なしでも保存できる', put(1, [{'slot': 'B1', 'season_player_id': by['野00']}])[0] == 200)
check('不正な枠は不可', put(1, [{'slot': 'X1', 'season_player_id': by['野00'], 'pos': '捕'}])[0] != 200)
check('失敗しても保存済みは残る', len([x for x in call('GET', '/api/lineups')[1] if x['season_team_id'] == 1]) == 1)
check('未ログインは不可', call('PUT', '/api/lineup', None, {'items': []})[0] == 401)
r = put(1, []); check('空で全消去', r[0] == 200 and not [x for x in call('GET', '/api/lineups')[1] if x['season_team_id'] == 1])
print('ALL PASS' if ok else 'SOME FAIL')
