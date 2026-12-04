import requests, json, sys
B='http://localhost:8789'
def call(m,u,tok=None,body=None):
    h={'content-type':'application/json'}
    if tok:h['Authorization']='Bearer '+tok
    r=requests.request(m,B+u,headers=h,data=json.dumps(body) if body is not None else None)
    try:return r.status_code,r.json()
    except:return r.status_code,r.text
ok=True
def check(name,cond,info=''):
    global ok
    print(('PASS ' if cond else 'FAIL ')+name,'' if cond else info)
    ok&=bool(cond)
A=call('POST','/api/login',body={'admin':True,'pin':'9999'})[1]['token']
adm=lambda m,u,b=None:call(m,'/api/admin'+u,A,b)
adm('POST','/seasons',{'year':2026})
adm('PUT','/seasons/1',{'shihaka_limit':4,'salary_cap':3000,'night_pause_enabled':0})
for i in range(1,13): adm('PUT',f'/teams/{i}',{'pin':f'11{i+10}'})
rows=[]
for i in range(60): rows.append(dict(name=f'再支{i:02d}',roster_class='支配下',pool='再分配',status='現役',position='投手',salary=str(100+ (i%10)*100),npb_team_code='g'))
for i in range(40): rows.append(dict(name=f'安{i:02d}',roster_class='支配下',pool='再分配',status='現役',position='投手',salary='100',npb_team_code='g'))
for i in range(30): rows.append(dict(name=f'再育{i:02d}',roster_class='育成',pool='再分配',status='現役',position='捕手',salary='0',npb_team_code='g'))
for i in range(30): rows.append(dict(name=f'新支{i:02d}',roster_class='支配下',pool='新加入',status='現役',position='内野手',salary='0',npb_team_code='g'))
for i in range(20): rows.append(dict(name=f'新育{i:02d}',roster_class='育成',pool='新加入',status='現役',position='外野手',salary='0',npb_team_code='g'))
print(adm('POST','/import/players/commit',{'season_id':1,'rows':rows})[1])
players=call('GET','/api/players')[1]
byname={p['name']:p['id'] for p in players}
tok={i:call('POST','/api/login',body={'teamId':i,'pin':f'11{i+10}'})[1]['token'] for i in range(1,13)}
st=call('GET','/api/state')[1]; S={s['kind']:s['id'] for s in st['sessions']}
for sid in S.values(): adm('PUT',f'/sessions/{sid}',{'time_limit_min':60})
for sid in S.values(): adm('PUT',f'/sessions/{sid}/order',{'teamIds':list(range(1,13)),'applyAll':False})
s1=S['redistribution_shihaka']
print(adm('POST',f'/sessions/{s1}/start',{}))
# 入札: 各チームが別の選手（再支00..11）
for i in range(1,13): 
    r=call('POST',f'/api/sessions/{s1}/bid',tok[i],{'season_player_id':byname[f'再支{i-1:02d}']}); 
check('bid ok',r[0]==200,r)
r=call('POST',f'/api/sessions/{s1}/bid',tok[1],{'season_player_id':byname['新支00']}); check('新加入は①で入札不可',r[0]!=200,r)
r=call('POST',f'/api/sessions/{s1}/bid',tok[1],{'season_player_id':byname['再育00']}); check('育成は①で入札不可',r[0]!=200,r)
r=adm('POST',f'/sessions/{s1}/bids/close',{}); print(r)
s=call('GET','/api/state')[1]['sessions'][0]; check('round2 active order1',s['status']=='active' and s['current_round']==2 and s['current_team_id']==1,s)
# 手番外/新人/育成の指名
r=call('POST',f'/api/sessions/{s1}/pick',tok[2],{'season_player_id':byname['再支20']}); check('手番外拒否',r[0]!=200,r)
r=call('POST',f'/api/sessions/{s1}/pick',tok[1],{'season_player_id':byname['新支01']}); check('新人は①で指名不可',r[0]!=200,r)
r=call('POST',f'/api/sessions/{s1}/pick',tok[1],{'season_player_id':byname['再育01']}); check('育成は①で指名不可',r[0]!=200,r)
# キャップ: 3000。チーム1の入札選手=再支00(100万)。高額(再支09=1000)を3人で超過させたい
stt=call('GET','/api/state')[1]['stats']; print('team1 stats',stt['1'])
hi=[byname[f'再支{n:02d}'] for n in (19,29,39,49,59)]  # 各1000
# team1が1000を2回(合計 100+1000+1000=2100) → 3回目で超過(3100)
seq=[]
def pick(team,pid): return call('POST',f'/api/sessions/{s1}/pick',tok[team],{'season_player_id':pid})
print('t1',pick(1,hi[0]))
# 残り全員が手番を消化するまで、各チームは安い選手(再支00以外の安い)を指名
cheap=[byname[f'安{n:02d}'] for n in range(40)]
ci=0
def cur(): return call('GET','/api/state')[1]['sessions'][0]
for step in range(11):
    s=cur(); t=s['current_team_id']; r=pick(t,cheap[ci]); ci+=1
check('2巡目終了→3巡目は逆順(12番から)',cur()['current_round']==3 and cur()['current_team_id']==12,cur())
r=pick(12,hi[1]); print('t12 hi',r)
r=pick(11,hi[2]); print('t11 hi',r)
print(call('GET','/api/state')[1]['stats']['12'])
open('/tmp/t/state','w').write(json.dumps({'S':S,'byname':byname}))
print('OK' if ok else 'SOME FAIL')
