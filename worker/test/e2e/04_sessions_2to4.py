exec(open('/tmp/t/scen2.py').read().split("print('now'")[0])
s2,s3,s4=S['redistribution_ikusei'],S['newcomer_shihaka'],S['newcomer_ikusei']
pl=lambda: call('GET','/api/players')[1]
def und(pool,cls): return [p for p in pl() if not p['drafted_by'] and p['pool']==pool and p['roster_class']==cls]
def sess(sid): return [x for x in call('GET','/api/state')[1]['sessions'] if x['id']==sid][0]
pickS=lambda sid,t,pid: call('POST',f'/api/sessions/{sid}/pick',tok[t],{'season_player_id':pid})
print(adm('POST',f'/sessions/{s2}/start',{}))
s=sess(s2); check('②は入札なしで1巡目から昇順開始',s['status']=='active' and s['current_round']==1 and s['current_team_id']==1,s)
r=pickS(s2,1,und('redistribution','shihaka')[0]['id']); check('②で支配下は指名不可',r[0]!=200,r)
r=pickS(s2,1,und('newcomer','ikusei')[0]['id']); check('②で新人育成は指名不可',r[0]!=200,r)
order=[]
for i in range(12):
    s=sess(s2); t=s['current_team_id']; order.append(t); r=pickS(s2,t,und('redistribution','ikusei')[0]['id']); assert r[0]==200,r
check('1巡目は昇順',order==list(range(1,13)),order)
s=sess(s2); check('2巡目は逆順で12番から',s['current_round']==2 and s['current_team_id']==12,s)
# 全チーム選択終了(育成は無制限なので手動で終了)
for i in range(12):
    s=sess(s2)
    if s['status']!='active': break
    t=s['current_team_id']; r=call('POST',f'/api/sessions/{s2}/finish',tok[t]); assert r[0]==200,r
s=sess(s2); check('②は全員選択終了で完了',s['status']=='completed',s)
# ③ 新加入支配下: 上限を6に
adm('PUT','/seasons/1',{'shihaka_limit':6})
print(adm('POST',f'/sessions/{s3}/start',{}))
s=sess(s3); print('③',s['status'],s['current_round'])
newp=[p for p in und('newcomer','shihaka')]
for i in range(1,13): r=call('POST',f'/api/sessions/{s3}/bid',tok[i],{'season_player_id':newp[(i-1)//2]['id']}); assert r[0]==200,r   # 2チームずつ競合
r=call('POST',f'/api/sessions/{s3}/bid',tok[1],{'season_player_id':und('redistribution','shihaka')[0]['id']}); check('③で再分配選手は入札不可',r[0]!=200,r)
r=adm('POST',f'/sessions/{s3}/bids/close',{}); print('close',len(r[1]['contested']),'contested', len(r[1]['decided']),'decided')
for c in r[1]['contested']:
    w=c['teamIds'][0]; rr=adm('POST',f'/sessions/{s3}/bids/resolve',{'season_player_id':c['playerId'],'winner_team_id':w}); assert rr[0]==200,rr
s=sess(s3); print('after lottery',s['status'])
r=adm('POST',f'/sessions/{s3}/bids/open',{}); print('reopen',r)
needing=call('GET',f'/api/sessions/{s3}/bids')[1]['needing']; print('needing',needing)
newp=und('newcomer','shihaka')
for k,t in enumerate(needing): rr=call('POST',f'/api/sessions/{s3}/bid',tok[t],{'season_player_id':newp[k]['id']}); assert rr[0]==200,rr
r=adm('POST',f'/sessions/{s3}/bids/close',{}); print('close2',r[1])
for c in r[1].get('contested',[]):
    adm('POST',f'/sessions/{s3}/bids/resolve',{'season_player_id':c['playerId'],'winner_team_id':c['teamIds'][0]})
s=sess(s3); print('③ now',s['status'],s['current_round'],s['current_team_id'])
check('③の1位入札後は2巡目から昇順',s['status']=='active' and s['current_round']==2 and s['current_team_id']==1,s)
print({t:stats(t)['shihakaCount'] for t in range(1,13)})
# 2巡目: 6人到達(4+bid1+1)で全員終了のはず
for i in range(12):
    s=sess(s3)
    if s['status']!='active' or s['current_round']!=2: break
    t=s['current_team_id']; r=pickS(s3,t,und('newcomer','shihaka')[0]['id']); assert r[0]==200,r
s=sess(s3); check('③: 全員が上限6人に到達して完了',s['status']=='completed',s)
print({t:stats(t)['shihakaCount'] for t in range(1,13)})
print(adm('POST',f'/sessions/{s4}/start',{}))
s=sess(s4); check('④は1巡目昇順で開始',s['status']=='active' and s['current_team_id']==1,s)
print('OK' if ok else 'SOME FAIL')
