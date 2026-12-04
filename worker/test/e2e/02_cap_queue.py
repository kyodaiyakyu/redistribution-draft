exec(open('/tmp/t/scen.py').read().split("A=call('POST'")[0])
import json
A=call('POST','/api/login',body={'admin':True,'pin':'9999'})[1]['token']
adm=lambda m,u,b=None:call(m,'/api/admin'+u,A,b)
d=json.load(open('/tmp/t/state')); S=d['S']; byname=d['byname']
tok={i:call('POST','/api/login',body={'teamId':i,'pin':f'11{i+10}'})[1]['token'] for i in range(1,13)}
s1=S['redistribution_shihaka']
cur=lambda: call('GET','/api/state')[1]['sessions'][0]
stats=lambda t: call('GET','/api/state')[1]['stats'][str(t)]
pick=lambda t,p: call('POST',f'/api/sessions/{s1}/pick',tok[t],{'season_player_id':byname[p]})
print('now',cur()['current_round'],cur()['current_team_id'])
# 3巡目の残りを安い選手で消化 (現在 team10 → 1)
c=11
while cur()['current_round']==3:
    t=cur()['current_team_id']; r=pick(t,f'安{c:02d}'); c+=1
    assert r[0]==200,r
print('round4 start',cur()['current_round'],cur()['current_team_id'],stats(1),stats(12))
check('4巡目は昇順(1番から)',cur()['current_team_id']==1)
# キャップを1500に変更してテスト: team1は 100+1000+100=1200
adm('PUT','/seasons/1',{'salary_cap':1500})
r=pick(1,'再支29'); check('キャップ超過の指名は拒否',r[0]!=200 and 'キャップ' in json.dumps(r[1],ensure_ascii=False),r)
# team1 候補: 高額→安い。時間切れで安いほうが選ばれるか
hi=byname['再支39']; ch=byname['安30']
print(call('PUT',f'/api/sessions/{s1}/queue',tok[1],[hi,ch]))
r=adm('POST',f'/sessions/{s1}/force-timeout',{}); print('timeout',r)
pks=call('GET','/api/picks')[1]
last=[p for p in pks if p['session_id']==s1 and p['round']==4 and p['season_team_id']==1]
check('キャップ超過候補をスキップして次点を自動指名',last and last[0]['player_name']=='安30' and last[0]['method']=='auto_queue',last)
check('team1は4人で終了→次はteam2',cur()['current_team_id']==2,cur())
# 4人到達チームは自動終了: 4巡目を全員消化
c=31
while cur()['status']=='active' and cur()['current_round']==4:
    t=cur()['current_team_id']; r=pick(t,f'安{c:02d}'); 
    if r[0]!=200: print('pick err',t,r); break
    c+=1
s=cur(); print('after round4',s['status'],s['current_round'],s['current_team_id'])
check('全員4人到達で①完了',s['status']=='completed',s)
print([ (t,stats(t)) for t in (1,2,12)])
print('OK' if ok else 'SOME FAIL')
