import React, { useEffect, useRef, useState } from 'react';
import { npbStyle } from '../api.js';

const TEAMS = { g: '巨人', t: '阪神', c: '広島', d: '中日', s: 'ヤクルト', db: 'DeNA', h: 'ソフトバンク', f: '日本ハム', e: '楽天', m: 'ロッテ', b: 'オリックス', l: '西武' };

/**
 * 指名候補リスト。並べ替えは「つかんでドラッグ」「↑↓」「先頭へ／末尾へ」「順位を数字で指定」のどれでもできる。
 * 変更はそのつど保存し、保存に失敗したら元の並びに戻す。直前の変更は「元に戻す」で戻せる。
 * 候補が読み込めていない間は編集できない（空の状態で上書きして消してしまわないため）。
 */
export default function QueueList({ queue, byId, loaded, onSave }) {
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
    <div className="row qhead"><span>{queue.length}人</span>
      <button className="sub" disabled={!prev} onClick={undo}>直前の変更を元に戻す</button></div>
    {err && <p className="err">{err}</p>}
    {!queue.length && <p className="muted">候補がありません。上の選手一覧の「候補に追加」で登録します。</p>}
    <ol className="qol" ref={listRef}>
      {items.map((id, i) => { const p = byId[id]; const idx = queue.indexOf(id); const dragging = drag && queue[drag.from] === id; return (
        <li key={id} data-qi={i} className={`qitem${dragging ? ' dragging' : ''}${p?.drafted_by ? ' gone' : ''}`}>
          <span className="qgrip" title="ドラッグで並べ替え" onPointerDown={(e) => down(e, idx)}>⠿</span>
          <span className="qno">{i + 1}</span>
          <span className="qname"><b>{p?.name || id}</b> <small>{p ? `${p.position || ''}${p.role ? `/${p.role}` : ''}` : ''}</small></span>
          <span className="qteam" style={p ? npbStyle(p.npb_team_code) : {}}>{p ? (TEAMS[p.npb_team_code] || '') : ''}</span>
          {p?.drafted_by && <span className="qgone">指名済（自動指名では飛ばされます）</span>}
          <span className="qbtns">
            <button className="sub" title="先頭へ" disabled={!idx} onClick={() => move(idx, 0)}>⤒</button>
            <button className="sub" title="1つ上へ" disabled={!idx} onClick={() => move(idx, idx - 1)}>↑</button>
            <button className="sub" title="1つ下へ" disabled={idx === queue.length - 1} onClick={() => move(idx, idx + 1)}>↓</button>
            <button className="sub" title="末尾へ" disabled={idx === queue.length - 1} onClick={() => move(idx, queue.length - 1)}>⤓</button>
            <select className="qjump" value="" title="順位を指定して移動" onChange={(e) => { if (e.target.value) move(idx, Number(e.target.value) - 1); }}>
              <option value="">順位…</option>{queue.map((_, k) => <option key={k} value={k + 1} disabled={k === idx}>{k + 1}位へ</option>)}</select>
            <button className="sub" onClick={() => remove(id)}>削除</button>
          </span>
        </li>); })}
    </ol>
  </div>);
}
