# 代理指名の確認（ローカル専用。空のDBで実行）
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
# 準備部分でチーム1が2巡目を指名済み → 2巡目の手番はチーム2
q = lambda team, ids: call('PUT', f'/api/sessions/{s1}/queue', tok[team], ids)
st = call('GET', '/api/state')[1]['sessions'][0]
check('2巡目・チーム2の手番', st['current_round'] == 2 and st['current_team_id'] == 2, st)
q(2, [by['投01'], by['投02'], by['投03']])
px = lambda actor, target: call('GET', f'/api/sessions/{s1}/proxy/{target}', tok[actor])
r = px(3, 2)
check('手番中チームの候補1人だけ返る', r[0] == 200 and r[1]['state'] == 'ready' and r[1]['candidate']['id'] == by['投01'] and 'queue' not in r[1], r)
r = px(3, 4)
check('手番でないチームは候補を返さない', r[1]['state'] == 'not_turn' and r[1]['candidate'] is None, r)
check('自チームは対象外', px(3, 3)[0] == 400)
check('未ログインは不可', call('GET', f'/api/sessions/{s1}/proxy/2')[0] == 401)
pn = lambda actor, target, sp: call('POST', f'/api/sessions/{s1}/proxy-nominate', tok[actor], {'team_id': target, 'season_player_id': sp})
check('候補と違う選手は不可', pn(3, 2, by['投02'])[0] == 409)
check('自チームの代理は不可', pn(2, 2, by['投01'])[0] == 400)
check('手番でないチームは不可', pn(3, 4, by['投01'])[0] == 409)
q(2, [by['野05'], by['投02']])  # 野05は1巡目で他チームが確定済み → 飛ばされて投02
r = px(3, 2)
check('指名済みは飛ばして次点を表示', r[1]['state'] == 'ready' and r[1]['candidate']['id'] == by['投02'], r)
r = pn(3, 2, by['投02'])
check('代理指名できる', r[0] == 200, r)
pk = [x for x in call('GET', '/api/picks')[1] if x['round'] == 2]
check('チーム2の指名として記録', any(x['season_team_id'] == 2 and x['season_player_id'] == by['投02'] and x['method'] == 'manual' for x in pk), pk)
st = call('GET', '/api/state')[1]['sessions'][0]
check('次の手番へ進む', st['current_team_id'] == 3, st)
check('手番が終わったチームは再指名不可', pn(4, 2, by['投03'])[0] == 409)
q(3, [])
r = px(4, 3); check('候補リストが空', r[1]['state'] == 'empty' and r[1]['candidate'] is None, r)
print('ALL PASS' if ok else 'SOME FAIL')
