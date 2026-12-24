import { describe, it, expect } from 'vitest';
import {
  orderForRound, computeDeadline, isInPause, findNextTurn,
  decideAutoAction, validateManualPick, tallyBids, normalizeName, nextActiveTime, activeMs,
} from '../src/logic.js';

const jst = (s) => Date.parse(s + '+09:00');
const pause = { enabled: true, start: '00:00', end: '06:00' };

describe('指名順（NPB方式）', () => {
  const base = ['A', 'B', 'C'];
  it('1位入札あり: 2巡目昇順・3巡目降順', () => {
    expect(orderForRound(base, 2, true)).toEqual(['A', 'B', 'C']);
    expect(orderForRound(base, 3, true)).toEqual(['C', 'B', 'A']);
    expect(orderForRound(base, 4, true)).toEqual(['A', 'B', 'C']);
  });
  it('1位入札なし: 1巡目昇順・2巡目降順', () => {
    expect(orderForRound(base, 1, false)).toEqual(['A', 'B', 'C']);
    expect(orderForRound(base, 2, false)).toEqual(['C', 'B', 'A']);
  });
});

describe('夜間停止と締切', () => {
  it('停止判定', () => {
    expect(isInPause(jst('2026-12-15T00:30:00'), pause)).toBe(true);
    expect(isInPause(jst('2026-12-15T06:00:00'), pause)).toBe(false);
    expect(isInPause(jst('2026-12-15T23:59:00'), pause)).toBe(false);
  });
  it('停止なしなら単純加算', () => {
    expect(computeDeadline(jst('2026-12-15T21:00:00'), 60, { enabled: false })).toBe(jst('2026-12-15T22:00:00'));
  });
  it('停止をまたぐと6時間後ろにずれる', () => {
    expect(computeDeadline(jst('2026-12-15T21:00:00'), 24 * 60, pause)).toBe(jst('2026-12-17T09:00:00'));
  });
  it('停止中に開始したら停止明けから数える', () => {
    expect(computeDeadline(jst('2026-12-15T02:00:00'), 60, pause)).toBe(jst('2026-12-15T07:00:00'));
  });
  it('停止直前で終わる', () => {
    expect(computeDeadline(jst('2026-12-15T23:00:00'), 60, pause)).toBe(jst('2026-12-16T00:00:00'));
  });
  it('日をまたぐ停止帯（22:00-07:00）', () => {
    const p = { enabled: true, start: '22:00', end: '07:00' };
    expect(computeDeadline(jst('2026-12-15T21:00:00'), 120, p)).toBe(jst('2026-12-16T08:00:00'));
    expect(nextActiveTime(jst('2026-12-15T23:00:00'), p)).toBe(jst('2026-12-16T07:00:00'));
  });
});

describe('手番の進行', () => {
  const base = ['A', 'B', 'C'];
  const s = { has_first_round_bid: 1, max_rounds: null };
  it('1位入札後は2巡目のAから', () => {
    expect(findNextTurn(s, base, { round: 2, pos: -1 }, new Set(), () => false)).toEqual({ round: 2, pos: 0, teamId: 'A' });
  });
  it('巡目の切替でスネーク', () => {
    expect(findNextTurn(s, base, { round: 2, pos: 2 }, new Set(), () => false)).toEqual({ round: 3, pos: 0, teamId: 'C' });
  });
  it('選択終了チームは飛ばす', () => {
    expect(findNextTurn(s, base, { round: 2, pos: 0 }, new Set(['B']), () => false)).toEqual({ round: 2, pos: 2, teamId: 'C' });
  });
  it('全チーム終了でnull', () => {
    expect(findNextTurn(s, base, { round: 2, pos: 0 }, new Set(base), () => false)).toBeNull();
  });
  it('上限巡目でnull', () => {
    expect(findNextTurn({ ...s, max_rounds: 2 }, base, { round: 2, pos: 2 }, new Set(), () => false)).toBeNull();
  });
});

describe('時間切れの自動処理', () => {
  const rules = { countsLimit: true, limit: 70, capApplies: true, cap: 1000, autoMode: 'queue_then_pass' };
  it('70人到達ならパス＋終了', () => {
    expect(decideAutoAction([], { shihakaCount: 70, salaryUsed: 0 }, rules)).toEqual({ action: 'pass_limit' });
  });
  it('指名済み・キャップ超過を飛ばして次点', () => {
    const q = [
      { season_player_id: 1, salary: 10, drafted: true },
      { season_player_id: 2, salary: 900, drafted: false },
      { season_player_id: 3, salary: 50, drafted: false },
    ];
    expect(decideAutoAction(q, { shihakaCount: 10, salaryUsed: 200 }, rules)).toEqual({ action: 'pick', season_player_id: 3 });
  });
  it('候補が尽きたらパス', () => {
    expect(decideAutoAction([{ season_player_id: 1, drafted: true }], { shihakaCount: 1, salaryUsed: 0 }, rules)).toEqual({ action: 'pass' });
  });
  it('常にパス設定', () => {
    expect(decideAutoAction([{ season_player_id: 1 }], { shihakaCount: 1, salaryUsed: 0 }, { ...rules, autoMode: 'pass' })).toEqual({ action: 'pass' });
  });
});

describe('手動指名チェック', () => {
  const rules = { pool: 'redistribution', roster_class: 'shihaka', countsLimit: true, limit: 70, capApplies: true, cap: 1000 };
  const p = { pool: 'redistribution', roster_class: 'shihaka', salary: 100, drafted: false };
  it('OK', () => expect(validateManualPick(p, { shihakaCount: 0, salaryUsed: 0 }, rules)).toBeNull());
  it('指名済み', () => expect(validateManualPick({ ...p, drafted: true }, { shihakaCount: 0, salaryUsed: 0 }, rules)).toMatch('既に'));
  it('キャップ超過', () => expect(validateManualPick(p, { shihakaCount: 0, salaryUsed: 950 }, rules)).toMatch('キャップ'));
  it('70人超過', () => expect(validateManualPick(p, { shihakaCount: 70, salaryUsed: 0 }, rules)).toMatch('70'));
  it('対象外（再分配/新加入が違う）', () => expect(validateManualPick({ ...p, pool: 'newcomer' }, { shihakaCount: 0, salaryUsed: 0 }, rules)).toMatch('できない'));
  it('支配下・育成のどちらも指名できる', () => expect(validateManualPick({ ...p, roster_class: 'ikusei' }, { shihakaCount: 0, salaryUsed: 0 }, rules)).toBeNull());
});

describe('1位入札集計・名寄せ', () => {
  it('単独と競合', () => {
    const r = tallyBids([
      { season_team_id: 1, season_player_id: 10 },
      { season_team_id: 2, season_player_id: 10 },
      { season_team_id: 3, season_player_id: 11 },
    ]);
    expect(r.decided).toEqual([{ teamId: 3, playerId: 11 }]);
    expect(r.contested).toEqual([{ playerId: 10, teamIds: [1, 2] }]);
  });
  it('表記ゆれ', () => {
    expect(normalizeName('笠原 祥太郎')).toBe(normalizeName('笠原祥太郎'));
    expect(normalizeName('髙橋宏斗')).toBe(normalizeName('高橋宏斗'));
    expect(normalizeName('R.マルティネス')).toBe(normalizeName('Ｒ．マルティネス'));
  });
});

describe('activeMs', () => {
  const pause = { enabled: true, start: '00:00', end: '06:00' };
  const at = (s) => Date.parse(`${s}+09:00`);
  it('進行停止の時間を除いて数える', () => {
    expect(activeMs(at('2026-12-24T23:00:00'), at('2026-12-25T07:00:00'), pause)).toBe(2 * 3600000);
  });
});
