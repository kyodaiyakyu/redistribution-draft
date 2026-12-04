import React, { useEffect, useState } from 'react';
import { pushStatus, enablePush, disablePush, sendTestPush, isIos } from '../push.js';

// この端末にスマホ・PCの通知を出す設定（手番が来たとき・締切が近いとき）
export default function PushSettings() {
  const [st, setSt] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => pushStatus().then(setSt);
  useEffect(() => { refresh(); }, []);
  const act = async (fn, ok) => {
    setBusy(true); setMsg(null);
    try { const r = await fn(); setMsg({ ok: true, text: typeof ok === 'function' ? ok(r) : ok }); } catch (e) { setMsg({ ok: false, text: e.message }); }
    setBusy(false); refresh();
  };
  const text = {
    unsupported: 'このブラウザは通知に対応していません。Chrome・Edge・Safari（iPhoneはホーム画面に追加したもの）をお使いください。',
    need_install: 'iPhoneでは、Safariの共有ボタンから「ホーム画面に追加」して、ホーム画面のアイコンから開くと、ここで通知をオンにできます（iOS 16.4以降）。',
    denied: '通知がブロックされています。端末またはブラウザの設定で、このサイトの通知を許可してください。',
    off: '手番が来たときと、締切が近づいたときに、この端末へ通知します。',
    on: 'この端末への通知はオンです。手番が来たとき・締切が近づいたときに届きます。',
  }[st] || '';
  return (<div className="card">
    <div className="row"><b>この端末への通知</b>
      {st === 'off' && <button disabled={busy} onClick={() => act(enablePush, '通知をオンにしました')}>通知をオンにする</button>}
      {st === 'on' && <>
        <button className="sub" disabled={busy} onClick={() => act(sendTestPush, (r) => (r.sent > 0 ? 'テスト通知を送りました。数秒以内に届きます' : r.total ? 'テスト通知を送れませんでした。通知をいったんオフにして、もう一度オンにしてください' : '登録が見つかりません。もう一度オンにしてください'))}>テスト通知</button>
        <button className="sub" disabled={busy} onClick={() => act(disablePush, '通知をオフにしました')}>オフにする</button></>}</div>
    <p style={{ margin: '6px 0 0', fontSize: 13 }}>{text}</p>
    {st === 'off' && isIos() && <p style={{ margin: '4px 0 0', fontSize: 12 }}>iPhoneは、画面ロック中も通知が届きます。ホーム画面のアイコンから開いた状態でオンにしてください。</p>}
    {msg && <p className={msg.ok ? 'ok' : 'err'} style={{ margin: '6px 0 0', fontWeight: msg.ok ? 400 : 700 }}>{msg.text}</p>}
  </div>);
}
