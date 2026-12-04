exec(open('/tmp/t/scen2.py').read().split("print('now'")[0])
def undrafted():
    return sorted([p for p in call('GET','/api/players')[1] if not p['drafted_by'] and p['pool']=='redistribution' and p['roster_class']=='shihaka'],key=lambda p:p['salary'])
# キャップ超過の拒否テスト (team2の現在額に対し)
t=cur()['current_team_id']; used=stats(t)['salaryUsed']; print('team',t,'used',used)
adm('PUT','/seasons/1',{'salary_cap':used+50})
import itertools
all_p=[p for p in call('GET','/api/players')[1] if not p['drafted_by'] and p['pool']=='redistribution' and p['roster_class']=='shihaka']
print('undrafted',len(all_p),sorted(set(p['salary'] for p in all_p)))
big=max(all_p,key=lambda p:p['salary'])
r=call('POST',f'/api/sessions/{s1}/pick',tok[t],{'season_player_id':big['id']}); check('キャップ超過は拒否',r[0]!=200 and 'キャップ' in json.dumps(r[1],ensure_ascii=False),r)
adm('PUT','/seasons/1',{'salary_cap':430000})
while cur()['status']=='active' and cur()['current_round']==4:
    t=cur()['current_team_id']; p=undrafted()[0]
    r=call('POST',f'/api/sessions/{s1}/pick',tok[t],{'season_player_id':p['id']})
    if r[0]!=200: print('err',t,r); break
s=cur(); print('after',s['status'],s['current_round'],s['current_team_id'])
check('全員4人到達で①が完了',s['status']=='completed',s)
print({t:stats(t)['shihakaCount'] for t in range(1,13)})
st=call('GET','/api/state')[1]['sessions']; print([(x['label'],x['status']) for x in st])
print('OK' if ok else 'SOME FAIL')
