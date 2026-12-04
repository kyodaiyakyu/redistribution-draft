# 稼働監視・手番やり直し・Webプッシュ登録の確認（ローカル専用。空のDBで実行。wrangler dev --test-scheduled が必要）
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
import subprocess, time
def d1(sql):
    r = subprocess.run(['npx', 'wrangler', 'd1', 'execute', 'kbs-draft', '--local', '--json', '--command', sql], capture_output=True, text=True, cwd='../..' if False else None)
    try: return json.loads(r.stdout)[0]['results']
    except Exception: return r.stdout + r.stderr
def cron(): return requests.get(B + '/cdn-cgi/handler/scheduled').status_code
H = lambda m, u, b=None: call(m, '/api/admin' + u, A, b)

# ---- 稼働監視 ----
h = H('GET', '/health')[1]
check('Cron実行前は「停止の可能性」', h['stale'] is True and h['cron_last_at'] is None, h)
check('Cron実行', cron() == 200); time.sleep(2)
h = H('GET', '/health')[1]
check('Cron実行後は正常', h['stale'] is False and h['cron_ok'] is True and h['cron_age_sec'] < 30, h)
d1("UPDATE app_kv SET value = json_set(value, '$.at', 1000) WHERE key = 'cron_heartbeat'")
h = H('GET', '/health')[1]
check('古い記録は停止扱い', h['stale'] is True, h)
cron(); time.sleep(2)
n = d1("SELECT COUNT(*) AS c FROM notification_logs WHERE kind = 'ops'")
check('停止していた旨の通知が積まれる', isinstance(n, list) and n[0]['c'] == 1, n)
check('健康に戻る', H('GET', '/health')[1]['stale'] is False)
check('管理者以外はhealth不可', call('GET', '/api/admin/health')[0] == 401)

# ---- 手番やり直し ----
pk = call('GET', '/api/picks')[1]
bidpick = [x for x in pk if x['method'] == 'bid'][0]
r2 = [x for x in pk if x['round'] == 2][0]
st = call('GET', '/api/state')[1]
check('pickVersionがある', bool(st.get('pickVersion')), st.keys())
check('入札の結果はやり直し不可', H('POST', f"/picks/{bidpick['id']}/redo", {})[0] == 400)
# チーム2も指名して、チーム1が最新でなくなる状態を作る
call('POST', f'/api/sessions/{s1}/pick', tok[2], {'season_player_id': by['投01']})
stMid = call('GET', '/api/state')[1]
check('指名すると版が変わる', stMid['pickVersion'] != st['pickVersion'])
check('最新でない指名はやり直し不可', H('POST', f"/picks/{r2['id']}/redo", {})[0] == 400)
r3 = [x for x in call('GET', '/api/picks')[1] if x['round'] == 2 and x['season_team_id'] == 2][0]
r = H('POST', f"/picks/{r3['id']}/redo", {})
check('最新の指名はやり直せる', r[0] == 200, r)
st2 = call('GET', '/api/state')[1]; s = st2['sessions'][0]
check('手番がチーム2に戻る', s['current_team_id'] == 2 and s['current_round'] == 2 and s['status'] == 'active', s)
check('取り消した選手は再び指名できる', all(x['season_player_id'] != by['投01'] for x in call('GET', '/api/picks')[1]))
check('やり直すと版が変わる(画面が取り直す)', st2['pickVersion'] != stMid['pickVersion'])
cnt = d1("SELECT COUNT(*) AS c FROM notification_logs WHERE dedupe_key LIKE 'redo:%'")
check('やり直しの通知が積まれる', cnt[0]['c'] == 1, cnt)
r = call('POST', f'/api/sessions/{s1}/pick', tok[2], {'season_player_id': by['投02']})
check('同じ手番で別の選手を指名できる', r[0] == 200, r)
c = d1("SELECT COUNT(*) AS c FROM notification_logs WHERE dedupe_key = 'pick:%d:2:2'" % s1)
check('やり直し後の指名通知が握りつぶされない', c[0]['c'] == 1, c)

# ---- Webプッシュ ----
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import serialization
import base64, os
b64u = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=').decode()
key = ec.generate_private_key(ec.SECP256R1())
p256 = b64u(key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint))
auth = b64u(os.urandom(16))
ep = 'https://fcm.googleapis.com/fcm/send/test-endpoint-1'
k = call('GET', '/api/push/key')
check('公開鍵が取れる(65バイト)', k[0] == 200 and len(base64.urlsafe_b64decode(k[1]['publicKey'] + '==')) == 65, k)
k2 = call('GET', '/api/push/key')
check('公開鍵は毎回同じ', k2[1]['publicKey'] == k[1]['publicKey'])
sub = lambda team, body: call('POST', '/api/push/subscribe', tok[team], body)
check('未ログインは登録不可', call('POST', '/api/push/subscribe', None, {'endpoint': ep, 'keys': {'p256dh': p256, 'auth': auth}})[0] == 401)
check('許可外のホストは拒否(SSRF対策)', sub(2, {'endpoint': 'https://example.com/x', 'keys': {'p256dh': p256, 'auth': auth}})[0] == 400)
check('httpは拒否', sub(2, {'endpoint': 'http://fcm.googleapis.com/x', 'keys': {'p256dh': p256, 'auth': auth}})[0] == 400)
check('鍵が不正なら拒否', sub(2, {'endpoint': ep, 'keys': {'p256dh': 'AAAA', 'auth': auth}})[0] == 400)
check('登録できる', sub(2, {'endpoint': ep, 'keys': {'p256dh': p256, 'auth': auth}})[0] == 200)
m = call('GET', '/api/push/mine', tok[2])
check('登録した端末が一覧に出る', m[1]['endpoints'] == [ep], m)
check('他チームの一覧には出ない', call('GET', '/api/push/mine', tok[3])[1]['endpoints'] == [])
t = call('POST', '/api/push/test', tok[2], {})
check('テスト送信が処理される(送信先は到達不可でも落ちない)', t[0] == 200 and t[1]['total'] == 1, t)
# 手番通知がプッシュ対象になり、印が付く（二重送信防止）
cron(); time.sleep(2)
pushed = d1("SELECT COUNT(*) AS c FROM notification_logs WHERE kind = 'turn' AND json_extract(payload, '$.pushed') = 1")
check('手番通知に送信済みの印が付く', pushed[0]['c'] >= 1, pushed)
# 他チームの購読を同じendpointで登録し直すと、持ち主が移る
check('同じ端末を別チームで登録し直せる', sub(3, {'endpoint': ep, 'keys': {'p256dh': p256, 'auth': auth}})[0] == 200 and call('GET', '/api/push/mine', tok[2])[1]['endpoints'] == [])
check('解除できる', call('POST', '/api/push/unsubscribe', tok[3], {'endpoint': ep})[0] == 200 and call('GET', '/api/push/mine', tok[3])[1]['endpoints'] == [])
print('ALL PASS' if ok else 'SOME FAIL')
