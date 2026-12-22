import React, { useEffect, useRef, useState } from 'react';
import { npbStyle } from '../api.js';

const TEAMS = { g: '巨人', t: '阪神', c: '広島', d: '中日', s: 'ヤクルト', db: 'DeNA', h: 'ソフトバンク', f: '日本ハム', e: '楽天', m: 'ロッテ', b: 'オリックス', l: '西武' };

/**
 * 指名候補リスト。並べ替えは「つかんでドラッグ」「↑↓」「順位の数字を選んで移動」のどれでもできる。
 * 変更はそのつど保存し、保存に失敗したら元の並びに戻す。直前の変更は「元に戻す」で戻せる。
 * 候補が読み込めていない間は編集できない（空の状態で上書きして消してしまわないため）。
 */
export default function QueueList({ queue, byId, loaded, onSave, pickLabel, onPick }) {
  const [drag, setDrag] = useState(null); // { from, order }
  const [prev, setPrev] = useState(null); // 元に戻す用
  const [err, setErr] = useState('');
  const listRef = useRef(null);
  const items = drag ? drag.order : queue;

  const commit = async (next) => {
    if (!loaded) return;
    const before = queue;
    if (next.length === before.length && next.every((x, i) => x === before[i])) return;
    try { await onSave(next); setPrev(before); setErr(''); }
    catch (e) { setErr(`保存できませんでした（元の並びのままです）: ${e.message}`); }
  };
  const move = (i, to) => {
    if (to < 0 || to >= queue.length || to === i) return;
    const a = [...queue]; const [x] = a.splice(i, 1); a.splice(to, 0, x); commit(a);
  };
  const remove = (id) => commit(queue.filter((x) => x !== id));
  const undo = async () => { if (!prev) return; const p = prev; try { await onSave(p); setPrev(queue); setErr(''); } catch (e) { setErr(`元に戻せませんでした: ${e.message}`); } };

  // つかんでドラッグ（マウス・タッチ共通）
  const down = (e, i) => {
    if (!loaded) return;
    e.preventDefault();
    setDrag({ from: i, order: [...queue] });
  };
  const dragRef = useRef(null); dragRef.current = drag;
  const queueRef = useRef(queue); queueRef.current = queue;
  const commitRef = useRef(commit); commitRef.current = commit;
  useEffect(() => { // ドラッグ中だけ、画面全体でポインターの動きを追う（行が入れ替わっても途切れない）
    if (!drag) return undefined;
    const onMove = (e) => {
      const d = dragRef.current; if (!d) return;
      const rows = [...(listRef.current?.querySelectorAll('[data-qi]') || [])];
      if (!rows.length) return;
      let target = rows.findIndex((r) => { const bb = r.getBoundingClientRect(); return e.clientY < bb.top + bb.height / 2; });
      if (target < 0) target = rows.length - 1;
      const moving = queueRef.current[d.from];
      const cur = d.order.indexOf(moving);
      if (target !== cur) { const a = [...d.order]; const [x] = a.splice(cur, 1); a.splice(target, 0, x); setDrag({ ...d, order: a }); }
    };
    const onUp = () => { const d = dragRef.current; setDrag(null); if (d) commitRef.current(d.order); };
    window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp); window.addEventListener('pointercancel', onUp);
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp); };
  }, [!!drag]);

  if (!loaded) return <p className="muted">候補リストを読み込み中…（読み込めるまで編集できません）</p>;
  return (<div className="qlist">
    <div className="qhead"><span><b>{queue.length}人</b>　⠿でドラッグ／順位の数字で移動</span>
      <button className="sub" disabled={!prev} onClick={undo}>元に戻す</button></div>
    {err && <p className="err">{err}</p>}
    {!queue.length && <p className="muted">候補がありません。選手一覧の「候補に追加」で登録します。</p>}
    <ol className="qol" ref={listRef}>
      {items.map((id, i) => { const p = byId[id]; const idx = queue.indexOf(id); const dragging = drag && queue[drag.from] === id; return (
        <li key={id} data-qi={i} className={`qitem${dragging ? ' dragging' : ''}${p?.drafted_by ? ' gone' : ''}`}>
          <span className="qgrip" title="ドラッグで並べ替え" onPointerDown={(e) => down(e, idx)}>⠿</span>
          <select className="qno" value={i + 1} aria-label={`${p?.name || id}の順位`} onChange={(e) => move(idx, Number(e.target.value) - 1)}>
            {queue.map((_, k) => <option key={k} value={k + 1}>{k + 1}</option>)}</select>
          <span className="qname"><b>{p?.name || id}</b>
            {p && <small>{p.position}{p.role ? `/${p.role}` : ''}</small>}
            {p && TEAMS[p.npb_team_code] && <span className="qteam" style={npbStyle(p.npb_team_code)}>{TEAMS[p.npb_team_code]}</span>}
            {p?.drafted_by && <span className="qgone" title="自動指名では飛ばされます">指名済</span>}</span>
          {pickLabel && <button className="qpick" disabled={!p || !!p.drafted_by} onClick={() => onPick(p)}>{pickLabel}</button>}
          <button className="sub qb" aria-label="1つ上へ" disabled={!idx} onClick={() => move(idx, idx - 1)}>↑</button>
          <button className="sub qb" aria-label="1つ下へ" disabled={idx === queue.length - 1} onClick={() => move(idx, idx + 1)}>↓</button>
          <button className="sub qb qdel" aria-label={`${p?.name || id}を候補から削除`} onClick={() => remove(id)}>✕</button>
        </li>); })}
    </ol>
  </div>);
}
