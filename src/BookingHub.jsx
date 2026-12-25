// 통합 예약 관리 — 채널 표시, 빠른 등록, 캘린더, 결제(계좌이체·PayPal) 관리
import { useState, useEffect, useRef } from 'react'
import { db, auth } from './firebase'
import { collection, addDoc, doc, updateDoc, deleteDoc, serverTimestamp, writeBatch, query, where, getDocs } from 'firebase/firestore'
import { PAYMENT_CONFIG, CHANNELS, PAY_METHODS, PAY_STATUS, CATEGORIES } from './paymentConfig.js'

const won = n => (Number(n) || 0).toLocaleString('ko-KR') + '원'
const pad = n => String(n).padStart(2, '0')
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

// 종류: 저장된 값이 없으면 이름·메모로 추정 (스피커/렌탈/행사/파티/촬영/임직원 → 스피커 렌탈, 레슨/레코딩/대관/수업·네이버 예약 → 스튜디오)
export function categoryOf(r) {
  const saved = CATEGORIES.find(c => c.key === r.category)
  if (saved) return saved
  const t = `${r.name || ''} ${r.type || ''} ${r.note || ''}`
  const key = /스피커|speaker|라인어레이|렌탈|rental|행사|파티|촬영|페스티벌|임직원/i.test(t) ? 'speaker'
    : /레슨|레코딩|대관|수업|연습|recording/i.test(t) || r.channel === 'naver' ? 'studio' : 'etc'
  return CATEGORIES.find(c => c.key === key)
}
export function CategoryBadge({ r }) {
  const c = categoryOf(r)
  return <span style={{ background: c.color, color: '#fff', borderRadius: 20, padding: '2px 8px', fontSize: 10, fontWeight: 700, whiteSpace: 'nowrap', opacity: r.category ? 1 : 0.7 }} title={r.category ? '' : '자동 추정 — 수정 창에서 바꿀 수 있습니다'}>{c.icon} {c.label}</span>
}

export const channelOf = r => CHANNELS.find(c => c.key === (r.channel || 'app')) || CHANNELS[0]

// 캘린더 막대 색: 스피커 렌탈은 경로와 상관없이 진한 파랑으로 통일하고, 왼쪽 굵은 줄로 들어온 경로(카톡·네이버 등)를 표시
const SPEAKER_BAR = '#1d4ed8'
const barStyle = r => categoryOf(r).key === 'speaker'
  ? { background: SPEAKER_BAR, boxShadow: `inset 4px 0 0 ${channelOf(r).color}`, paddingLeft: 7, fontWeight: 700 }
  : { background: channelOf(r).color }

const todayYmd = () => { const d = new Date(Date.now() + 9 * 3600 * 1000); return d.toISOString().slice(0, 10) }
// 네이버 말고 다른 경로로 들어온, 아직 지나지 않은 예약 → 네이버 예약 캘린더에서 막아야 함
// 행사 견적 문의(kind: 'quote')는 확정 예약이 아니므로 제외
export const needsNaverBlock = r => (r.channel || 'app') !== 'naver' && r.kind !== 'quote' && r.status !== '취소' && !r.naverBlocked
  && (r.endDate || r.startDate || r.date || '') >= todayYmd()

export function ChannelBadge({ r }) {
  const c = channelOf(r)
  return (
    <>
      <CategoryBadge r={r} />
      <span style={{ border: `1px solid ${c.color}`, color: c.color, borderRadius: 20, padding: '2px 8px', fontSize: 10, fontWeight: 700, whiteSpace: 'nowrap' }}>
        {c.label}{r.source === 'naver-mail' ? ' 메일' : ''}
      </span>
      {needsNaverBlock(r) && <span title="네이버 예약 캘린더에서 이 시간을 막아야 합니다" style={{ border: '1px dashed #03c75a', color: '#03c75a', borderRadius: 20, padding: '2px 8px', fontSize: 10, fontWeight: 700, whiteSpace: 'nowrap' }}>🔒 네이버 막기</span>}
            {r.seriesId && <span style={{ border: '1px solid #555', color: '#555', borderRadius: 20, padding: '2px 8px', fontSize: 10, fontWeight: 700, whiteSpace: 'nowrap' }}>🔁 {seriesLabel(r)}</span>}
      {r.needsReview && <span style={{ background: '#f59e0b', color: '#fff', borderRadius: 20, padding: '2px 8px', fontSize: 10, fontWeight: 700, whiteSpace: 'nowrap' }}>⚠ 확인 필요</span>}
    </>
  )
}

// ─── 네이버 메일 가져오기 · 캘린더 구독 링크 ───────────────
async function callApi(path, body, method) {
  const token = await auth.currentUser?.getIdToken()
  const r = await fetch(path, { method: method || 'POST', headers: { Authorization: `Bearer ${token || ''}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json().catch(() => ({ error: `서버 응답 오류 (HTTP ${r.status}) — 이 주소에서는 서버 기능이 없을 수 있습니다 (Vercel 배포에서만 동작)` }))
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)
  return j
}

export function SyncTools() {
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  // 관리자 화면을 열 때 최근 7일 네이버 메일 자동 확인 (기기당 10분에 한 번)
  useEffect(() => {
    let last = 0
    try { last = Number(localStorage.getItem('naver_auto_import') || 0) } catch { /* 저장소 없음 */ }
    if (Date.now() - last < 10 * 60 * 1000) return
    try { localStorage.setItem('naver_auto_import', String(Date.now())) } catch { /* 무시 */ }
    callApi('/api/naver-import?days=7').then(j => {
      if (j.created || j.cancelled || j.updated) setMsg(`네이버 메일 자동 확인 — 새 예약 ${j.created} · 취소 ${j.cancelled} · 변경 ${j.updated}`)
    }).catch(() => { /* 조용히 실패 (버튼으로 다시 시도 가능) */ })
  }, [])
  const importMail = async (days = 60) => {
    setBusy('mail'); setMsg(days > 60 ? `네이버 메일 ${days}일치를 읽는 중... (최대 1분)` : '')
    try {
      const j = await callApi(`/api/naver-import?days=${days}`)
      setMsg(`네이버 메일 ${j.days}일치 확인 — 예약 메일 ${j.matched}건 · 새로 등록 ${j.created} · 취소 반영 ${j.cancelled} · 변경 ${j.updated} · 이미 있음 ${j.skipped}${j.review ? ` · ⚠ 확인 필요 ${j.review}` : ''}${j.errors?.length ? `\n오류: ${j.errors.join(' / ')}` : ''}`)
    } catch (e) { setMsg('가져오기 실패: ' + e.message) } finally { setBusy('') }
  }
  const getLink = async () => {
    setBusy('cal'); setMsg('')
    try {
      const j = await callApi('/api/calendar?link=1')
      const ok = await copyText(j.url)
      setMsg(`캘린더 구독 링크${ok ? '를 복사했습니다' : ''}:\n${j.url}\n\n아이폰: 설정 → 캘린더 → 계정 → 계정 추가 → 기타 → 구독 캘린더 추가에 붙여넣기\n구글 캘린더(PC): 다른 캘린더 + → URL로 추가\n⚠ 이 링크를 아는 사람은 예약 일정·이름을 볼 수 있으니 공유하지 마세요.`)
    } catch (e) { setMsg('링크 받기 실패: ' + e.message) } finally { setBusy('') }
  }
  const getCronLink = async () => {
    setBusy('cron'); setMsg('')
    try {
      const j = await callApi('/api/naver-import?cronlink=1')
      const ok = await copyText(j.url)
      setMsg(`자동 확인 링크${ok ? '를 복사했습니다' : ''}:\n${j.url}\n\n무료 서비스 cron-job.org 에 가입 → Create cronjob → URL에 붙여넣기 → 실행 간격 15분 → 저장\n그러면 15분마다 네이버 메일을 확인하고, 새 예약·취소가 있으면 텔레그램·앱 알림이 옵니다.\n⚠ 이 링크는 공유하지 마세요.`)
    } catch (e) { setMsg('링크 받기 실패: ' + e.message) } finally { setBusy('') }
  }
  const addAdmin = async () => {
    const email = (prompt('관리자로 추가할 이메일 (이 사람은 예약·결제·연락처를 모두 보고 수정할 수 있습니다)') || '').trim()
    if (!email) return
    setBusy('admin'); setMsg('')
    try {
      const pv = await callApi('/api/admin-users', { action: 'preview', email })
      if (pv.already) {
        if (!confirm(`${email} 은(는) 이미 보안 규칙에 있습니다. 로그인 계정 확인과 비밀번호 설정 링크만 만들까요?`)) return
      } else if (!pv.found) {
        setMsg('보안 규칙에서 관리자 이메일 목록을 찾지 못해 자동으로 추가할 수 없습니다. Firebase 콘솔에서 규칙을 직접 고쳐야 합니다.\n\n현재 규칙:\n' + pv.before)
        return
      } else {
        const changed = pv.after.split('\n').filter((l, i) => l !== pv.before.split('\n')[i]).join('\n')
        if (!confirm(`Firestore 보안 규칙에 ${email} 을(를) 관리자로 추가합니다.\n\n바뀌는 줄:\n${changed}\n\n진행할까요?`)) return
      }
      const j = await callApi('/api/admin-users', { action: 'apply', email })
      const ok = await copyText(j.resetLink)
      setMsg(`✓ ${email} 관리자 등록 완료${j.created ? ' (새 로그인 계정 생성)' : ''}${j.rulesChanged ? ' · 보안 규칙 반영' : ''}\n\n비밀번호 설정 링크${ok ? '를 복사했습니다' : ''} — 실장님께 카톡으로 보내주세요:\n${j.resetLink}\n\n실장님: 링크에서 비밀번호 정하기 → extended-studio.vercel.app/?page=admin 에서 이메일·비밀번호로 로그인 → 🔔 알림 활성화\n⚠ 링크는 일정 시간이 지나면 만료됩니다. 만료되면 이 버튼을 다시 누르세요.`)
    } catch (e) { setMsg('관리자 추가 실패: ' + e.message) } finally { setBusy('') }
  }
  const addTelegram = async () => {
    const chatId = (prompt('텔레그램 알림을 받을 사람의 채팅 ID (숫자)\n※ 그 사람이 먼저 우리 알림봇에서 [시작]을 눌러야 합니다') || '').trim()
    if (!chatId) return
    setBusy('tg'); setMsg('')
    try {
      const j = await callApi('/api/admin-users', { action: 'telegram-add', chatId })
      setMsg(j.test === 'ok' ? `✓ 텔레그램 받는 사람 추가 (${j.added}) — 확인 메시지를 보냈습니다. 받으셨는지 확인하세요.`
        : `텔레그램 받는 사람은 추가했지만 확인 메시지 전송 실패: ${j.test || '봇 설정 없음'}\n→ 그 사람이 알림봇에서 [시작]을 눌렀는지 확인한 뒤 다시 추가해 보세요.`)
    } catch (e) { setMsg('추가 실패: ' + e.message) } finally { setBusy('') }
  }
  const b = { padding: '7px 12px', fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: 'pointer', border: '1px solid #03c75a', background: 'transparent', color: '#03c75a' }
  return (
    <>
      <button style={b} disabled={!!busy} onClick={() => importMail(60)}>{busy === 'mail' ? '가져오는 중...' : '📥 네이버 메일 가져오기'}</button>
      <button style={{ ...b, borderStyle: 'dashed' }} disabled={!!busy} onClick={() => confirm('BOOKING 메일함의 1년치 네이버 예약 메일을 모두 읽어옵니다. 이미 등록된 예약은 건너뜁니다.\n진행할까요?') && importMail(365)}>1년치 전체</button>
      <button style={{ ...b, borderColor: '#229ED9', color: '#229ED9' }} disabled={!!busy} onClick={addTelegram}>{busy === 'tg' ? '...' : '📨 텔레그램 받는 사람'}</button>
      <button style={{ ...b, borderColor: '#555', color: '#555' }} disabled={!!busy} onClick={addAdmin}>{busy === 'admin' ? '...' : '👤 관리자 추가'}</button>
      <button style={{ ...b, borderColor: '#555', color: '#555' }} disabled={!!busy} onClick={getCronLink}>{busy === 'cron' ? '...' : '⏱ 자동 확인 링크'}</button>
      <button style={{ ...b, borderColor: '#111', color: '#111' }} disabled={!!busy} onClick={getLink}>{busy === 'cal' ? '...' : '📆 캘린더 구독 링크'}</button>
      {msg && <div style={{ flexBasis: '100%', fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-all', padding: '10px 12px', background: '#f4f4f3', border: '1px solid #e4e4e2', borderRadius: 6 }}>{msg}</div>}
    </>
  )
}

// ─── 일정 수정 (메일에서 잘못 읽은 값 고치기) ───────────────
export function EditPanel({ r, defaultOpen = false, onSaved, withMaterials = false }) {
  const [open, setOpen] = useState(defaultOpen || !!r.needsReview)
  const [scope, setScope] = useState('one') // 'one' | 'after' | 'all'
  const [mk, setMk] = useState({ on: false, weekdays: [dowOf(r.startDate || r.date || ymd(new Date()))], weeks: 12 })
  const [busyRep, setBusyRep] = useState(false)
  // 이 일정을 매주 반복으로 만들기 / 반복 늘리기: 이 일정을 그대로 복사해 다음 주들에 추가
  const makeRepeat = async () => {
    const start = r.startDate || r.date
    if (!start) return alert('날짜가 없는 일정은 반복할 수 없습니다')
    setBusyRep(true)
    try {
      let seriesId = r.seriesId, seriesRule = r.seriesRule, from = start, existing = new Set([start])
      if (seriesId) {
        // 반복 늘리기: 이 묶음의 마지막 날짜 다음부터
        const snap = await getDocs(query(collection(db, 'requests'), where('seriesId', '==', seriesId)))
        snap.docs.forEach(d => existing.add(d.data().startDate))
        from = addDays([...existing].sort().pop(), 1)
        seriesRule = { ...(seriesRule || {}), weekdays: mk.weekdays }
      } else {
        seriesId = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
        seriesRule = { freq: 'weekly', weekdays: mk.weekdays, weeks: mk.weeks }
      }
      const dates = weeklyDates(from, mk.weekdays.length ? mk.weekdays : [dowOf(start)], mk.weeks).filter(d => !existing.has(d))
      if (!dates.length) { alert('추가할 날짜가 없습니다. 요일·기간을 확인해주세요'); return }
      if (!confirm(`"${r.name}" 일정을 ${seriesLabel({ seriesRule })}로 ${dates.length}회 추가합니다.\n${dates[0]} ~ ${dates[dates.length - 1]}\n진행할까요?`)) return
      const { id, ref, paidAt, reminded3h, serverTime, createdAt, mailExcerpt, mailSubject, bookingNo, source, naverBlocked, naverBlockedAt, ...base } = r
      for (let i = 0; i < dates.length; i += 400) {
        const batch = writeBatch(db)
        if (i === 0 && !r.seriesId) batch.update(doc(db, 'requests', r.id), { seriesId, seriesRule })
        for (const ds of dates.slice(i, i + 400)) {
          batch.set(doc(collection(db, 'requests')), {
            ...base, seriesId, seriesRule, date: ds, startDate: ds, endDate: ds,
            paymentStatus: base.paymentStatus === '입금확인' ? '미입금' : (base.paymentStatus || ''),
            status: base.status === '취소' ? '확정' : (base.status || '확정'),
            channel: base.channel === 'naver' ? 'phone' : (base.channel || 'app'),
            manual: true, createdAt: new Date().toISOString(), serverTime: serverTimestamp(),
          })
        }
        await batch.commit()
      }
      notifyNew({ name: `${r.name} (${seriesLabel({ seriesRule })} · ${dates.length}회 추가)`, date: `${dates[0]} ~ ${dates[dates.length - 1]}${r.startTime ? ` ${r.startTime}` : ''}`, note: r.note || '' })
      setMk(m => ({ ...m, on: false }))
      alert(`${dates.length}회 추가했습니다`)
    } catch (e) { alert('반복 추가 실패: ' + (e?.message || '')) } finally { setBusyRep(false) }
  }
  const [f, setF] = useState({ mapUrl: r.mapUrl || '', links: (r.links || []).join('\n'), category: categoryOf(r).key, channel: r.channel || 'app', name: r.name || '', phone: r.phone || '', startDate: r.startDate || r.date || '', endDate: r.endDate || '', startTime: r.startTime || '', endTime: r.endTime || '', note: r.note || '' })
  const set = (k, v) => setF(p => ({ ...p, [k]: v }))
  const save = async () => {
    if (!f.startDate) return alert('날짜를 입력해주세요')
    try {
      if (f.endDate && f.endDate < f.startDate) return alert('종료일이 시작일보다 빠릅니다')
      const g = { ...f, mapUrl: f.mapUrl.trim(), links: f.links.split(/\s*\n\s*/).map(x => x.trim()).filter(Boolean) }
      const changes = editChanges(r, g)
      // 날짜·시간이 바뀌면 '3시간 전 알림'을 새 시간 기준으로 다시 보내도록 표시를 지움
      const timeMoved = changes.some(c => c.time)
      if (timeMoved) g.reminded3h = null
      if (r.seriesId && scope !== 'one') {
        // 반복분: 날짜는 각자 유지, 나머지(종류·채널·이름·연락처·시간·메모·지도·링크)만 맞춤
        const { startDate, endDate, ...rest } = g
        const docs = await seriesFrom(r, scope)
        if (!confirm(`반복 일정 ${docs.length}건에 같은 내용을 적용합니다 (날짜는 그대로). 진행할까요?`)) return
        const batch = writeBatch(db)
        docs.forEach(d => batch.update(d.ref, d.id === r.id ? { ...g, date: g.startDate, endDate: g.endDate || g.startDate, needsReview: false } : rest))
        await batch.commit()
        if (changes.length) notifyEdit(r, g, changes, docs.length)
      } else {
        await updateDoc(doc(db, 'requests', r.id), { ...g, date: g.startDate, endDate: g.endDate || g.startDate, needsReview: false })
        if (changes.length) notifyEdit(r, g, changes, 1)
      }
      setOpen(false)
      onSaved && onSaved()
    } catch (e) { alert('저장 실패: ' + (e?.message || '')) }
  }
  const inp = { background: '#f4f4f3', border: '1px solid #e4e4e2', borderRadius: 6, padding: '7px 8px', fontSize: 13, fontFamily: 'inherit', width: '100%', boxSizing: 'border-box', minWidth: 0, marginTop: 2 }
  const lab2 = { fontSize: 11, color: '#555', display: 'block' }
  const editBtn = <button onClick={e => { e.stopPropagation(); setOpen(true) }} style={{ border: '1px solid #111', background: '#fff', color: '#111', borderRadius: 20, fontSize: 12, fontWeight: 700, cursor: 'pointer', padding: '6px 14px', marginBottom: 12 }}>✏️ 날짜·내용 수정</button>
  // 닫혀 있을 때도 자료(지도·링크·사진·PDF)는 보이게
  if (!open) return withMaterials ? <>{editBtn}<Materials r={r} /></> : editBtn
  return (
    <div onClick={e => e.stopPropagation()} style={{ border: '1px dashed #f59e0b', borderRadius: 8, padding: 12, marginBottom: 14 }}>
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>✏️ 날짜·내용 수정</div>
      {r.needsReview && <div style={{ fontSize: 12, color: '#b45309', marginBottom: 8 }}>⚠ 메일에서 일부 값을 읽지 못했습니다. 아래 메일 내용을 보고 고친 뒤 저장하세요.</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(120px, 100%), 1fr))', gap: 8 }}>
        <label style={lab2}>종류<select style={inp} value={f.category} onChange={e => set('category', e.target.value)}>{CATEGORIES.map(c => <option key={c.key} value={c.key}>{c.icon} {c.label}</option>)}</select></label>
        <label style={lab2}>채널<select style={inp} value={f.channel} onChange={e => set('channel', e.target.value)}>{CHANNELS.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
        <label style={lab2}>이름<input style={inp} placeholder="이름" value={f.name} onChange={e => set('name', e.target.value)} /></label>
        <label style={lab2}>연락처<input style={inp} placeholder="연락처" value={f.phone} onChange={e => set('phone', e.target.value)} /></label>
        <label style={lab2}>시작일<input style={inp} type="date" value={f.startDate} onChange={e => set('startDate', e.target.value)} /></label>
        <label style={lab2}>종료일<input style={inp} type="date" value={f.endDate} onChange={e => set('endDate', e.target.value)} /></label>
        <label style={lab2}>시작 시간<TimeSelect style={inp} value={f.startTime} onChange={v => set('startTime', v)} /></label>
        <label style={lab2}>종료 시간<TimeSelect style={inp} value={f.endTime} onChange={v => set('endTime', v)} after={f.startTime} /></label>
      </div>
      <label style={{ ...lab2, marginTop: 8 }}>메모<textarea style={{ ...inp, minHeight: 50 }} value={f.note} onChange={e => set('note', e.target.value)} /></label>
      <label style={{ ...lab2, marginTop: 8 }}>📍 지도 링크 (구글·네이버 지도 주소 붙여넣기)<input style={inp} placeholder="https://maps.app.goo.gl/…" value={f.mapUrl} onChange={e => set('mapUrl', e.target.value)} /></label>
      <label style={{ ...lab2, marginTop: 8 }}>🔗 링크 (영상·자료·드라이브 — 한 줄에 하나)<textarea style={{ ...inp, minHeight: 50 }} placeholder={'https://youtu.be/…\nhttps://drive.google.com/…'} value={f.links} onChange={e => set('links', e.target.value)} /></label>
      {withMaterials && <Materials r={r} inline />}
      {r.mailExcerpt && <details style={{ marginTop: 8 }}><summary style={{ fontSize: 12, cursor: 'pointer' }}>원본 메일 보기 — {r.mailSubject}</summary><pre style={{ fontSize: 11, whiteSpace: 'pre-wrap', maxHeight: 240, overflow: 'auto', background: '#fafafa', padding: 8 }}>{r.mailExcerpt}</pre></details>}
      <div style={{ marginTop: 10, padding: '10px 12px', border: '1px solid #e4e4e2', borderRadius: 8, background: mk.on ? '#f6f7ff' : '#fff' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
          <input type="checkbox" checked={mk.on} onChange={e => setMk(m => ({ ...m, on: e.target.checked }))} style={{ width: 16, height: 16 }} />
          🔁 {r.seriesId ? '반복 더 늘리기' : '매주 반복으로 만들기'}
        </label>
        {mk.on && <>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '8px 0' }}>
            {WEEK.map((w, d) => {
              const on = mk.weekdays.includes(d)
              return <button key={d} onClick={() => setMk(m => ({ ...m, weekdays: on ? m.weekdays.filter(x => x !== d) : [...m.weekdays, d] }))}
                style={{ width: 36, height: 36, borderRadius: 18, border: `1px solid ${on ? '#111' : '#ddd'}`, background: on ? '#111' : '#fff', color: on ? '#fff' : d === 0 ? '#ef4444' : '#333', fontWeight: 700, cursor: 'pointer' }}>{w}</button>
            })}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
            <select value={mk.weeks} onChange={e => setMk(m => ({ ...m, weeks: Number(e.target.value) }))} style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #ddd', fontFamily: 'inherit' }}>
              {[4, 8, 12, 16, 24, 52].map(w => <option key={w} value={w}>{w}주</option>)}
            </select>
            <button onClick={makeRepeat} disabled={busyRep} style={{ padding: '7px 14px', borderRadius: 6, border: 'none', background: '#111', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>{busyRep ? '추가 중…' : r.seriesId ? '반복 추가' : '반복 만들기'}</button>
          </div>
          <div style={{ fontSize: 11, color: '#9a9a9a', marginTop: 6 }}>{r.seriesId ? '지금 반복의 마지막 날 다음 주부터 추가됩니다.' : '이 일정을 기준으로 다음 회차들을 만듭니다 (시간·이름·메모·지도·링크 복사, 결제는 미입금으로).'} 먼저 위 내용을 저장한 뒤 누르세요.</div>
        </>}
      </div>
      {r.seriesId && <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 13, marginTop: 10, padding: '8px 10px', background: '#f6f7ff', borderRadius: 8 }}>
        <span style={{ fontWeight: 700 }}>🔁 저장 범위</span>
        {[['one', '이 일정만'], ['after', '이 일정부터 이후 전체'], ['all', '반복 전체']].map(([k, l]) => (
          <label key={k} style={{ cursor: 'pointer' }}><input type="radio" checked={scope === k} onChange={() => setScope(k)} /> {l}</label>
        ))}
        <span style={{ color: '#9a9a9a', fontSize: 11, width: '100%' }}>여러 건에 적용할 때 날짜는 각자 그대로 두고 시간·이름·메모 등만 바뀝니다</span>
      </div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <button className="btn-gold" style={{ padding: '8px 16px', fontSize: 12 }} onClick={save}>저장</button>
        <button onClick={() => setOpen(false)} style={{ padding: '8px 16px', fontSize: 12, border: '1px solid #e4e4e2', background: 'transparent', borderRadius: 6, cursor: 'pointer' }}>닫기</button>
      </div>
    </div>
  )
}

export function PayBadge({ r }) {
  if (!r.paymentStatus) return null
  const color = r.paymentStatus === '입금확인' ? '#22c55e' : r.paymentStatus === '환불' ? '#8b5cf6' : '#ef4444'
  return (
    <span style={{ background: color, color: '#fff', borderRadius: 20, padding: '2px 8px', fontSize: 10, fontWeight: 700, whiteSpace: 'nowrap' }}>
      {r.paymentStatus}{r.paymentMethod ? ` · ${r.paymentMethod}` : ''}
    </span>
  )
}

// 새 일정 알림 (텔레그램·앱 푸시) — 실패해도 등록에는 영향 없음
// 수정 전/후 비교: 날짜·시간·메모·이름·연락처가 바뀐 것만 골라냄
const EDIT_FIELDS = [
  { k: 'startDate', label: '시작일', time: true }, { k: 'endDate', label: '종료일', time: true },
  { k: 'startTime', label: '시작 시간', time: true }, { k: 'endTime', label: '종료 시간', time: true },
  { k: 'note', label: '메모' }, { k: 'name', label: '이름' }, { k: 'phone', label: '연락처' },
]
function editChanges(r, g) {
  const before = { ...r, startDate: r.startDate || r.date || '', endDate: r.endDate || r.startDate || r.date || '' }
  const after = { ...g, endDate: g.endDate || g.startDate }
  return EDIT_FIELDS.filter(x => String(before[x.k] || '').trim() !== String(after[x.k] || '').trim())
    .map(x => ({ ...x, from: String(before[x.k] || '').trim(), to: String(after[x.k] || '').trim() }))
}
function notifyEdit(r, g, changes, count) {
  const cut = v => (v ? (v.length > 80 ? v.slice(0, 80) + '…' : v) : '(없음)')
  const lines = changes.map(c => `${c.label}: ${cut(c.from)} → ${cut(c.to)}`)
  const end = g.endDate || g.startDate
  const when = `${g.startDate}${end !== g.startDate ? `~${end}` : ''}${g.startTime ? ` ${g.startTime}${g.endTime ? `~${g.endTime}` : ''}` : ''}`
  notifyNew({
    kind: 'edit',
    name: `${g.name || r.name}${count > 1 ? ` (반복 ${count}건)` : ''}`,
    date: when,
    note: lines.join('\n'),
    dateChanged: changes.some(c => c.time) && r.channel !== 'naver',
  })
}
function notifyNew(payload) {
  try { fetch('/api/notify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'manual', ...payload }) }).catch(() => {}) } catch { /* 무시 */ }
}

// 시간 선택: 30분 단위 목록 (오전/오후 표시). 기존 값이 30분 단위가 아니어도 목록에 넣어 보존
const SLOTS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)
const timeLabel24 = t => { const [h, m] = t.split(':').map(Number); return `${h < 12 ? '오전' : '오후'} ${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')}` }
export function TimeSelect({ value, onChange, style, after }) {
  const opts = value && !SLOTS.includes(value) ? [...SLOTS, value].sort() : SLOTS
  return (
    <select style={style} value={value || ''} onChange={e => onChange(e.target.value)}>
      <option value="">시간 없음</option>
      {opts.map(t => <option key={t} value={t}>{timeLabel24(t)}</option>)}
    </select>
  )
}

// ─── 일정 겹침 판정 ─────────────────────────────────────
const startOf = r => r.startDate || r.date || ''
const endOf = r => r.endDate || startOf(r)
const toMin = t => { if (!t || !/^\d{1,2}:\d{2}/.test(t)) return null; const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0) }

export function overlaps(a, b) {
  const as = startOf(a), ae = endOf(a), bs = startOf(b), be = endOf(b)
  if (!as || !bs) return false
  if (as > be || bs > ae) return false
  // 둘 다 같은 하루짜리이고 시간이 있으면 시간까지 비교 (스튜디오 시간 예약)
  if (as === ae && bs === be && as === bs) {
    const a1 = toMin(a.startTime), b1 = toMin(b.startTime)
    // 종료 시간이 없거나 시작보다 이르면(자정 넘김) 시작 + 1시간 / 자정까지로 봄
    const end = (st, en) => { const e = toMin(en); return e === null ? st + 60 : e <= st ? 24 * 60 : e }
    if (a1 !== null && b1 !== null) return a1 < end(b1, b.endTime) && b1 < end(a1, a.endTime)
  }
  return true
}

const active = r => r.status !== '취소'
// 겹침은 같은 종류끼리만 (스튜디오 예약 ↔ 스튜디오 예약). 외부 렌탈은 스튜디오 시간과 겹쳐도 문제 아님
const sameKind = (a, b) => categoryOf(a).key === categoryOf(b).key
export const conflictsOf = (r, list) => list.filter(x => x.id !== r.id && active(x) && active(r) && sameKind(r, x) && overlaps(r, x))

const timeLabel = r => (r.startTime ? ` ${r.startTime}${r.endTime ? `~${r.endTime}` : ''}` : '')

// ─── 반복 일정 ─────────────────────────────────────────
const WEEK = ['일', '월', '화', '수', '목', '금', '토']
const dowOf = ds => new Date(`${ds}T00:00:00`).getDay()
const addDays = (ds, n) => { const d = new Date(`${ds}T00:00:00`); d.setDate(d.getDate() + n); return ymd(d) }
// 시작일부터 weeks주 동안, 고른 요일마다 날짜 목록 (시작일 이전은 제외)
export function weeklyDates(startDate, weekdays, weeks) {
  const base = addDays(startDate, -dowOf(startDate)) // 그 주 일요일
  const out = []
  for (let w = 0; w < weeks; w++) for (const d of [...weekdays].sort()) {
    const ds = addDays(base, w * 7 + d)
    if (ds >= startDate) out.push(ds)
  }
  return out
}
// 같은 반복 묶음 중 이 일정과 그 이후 일정 (반복 수정·삭제용)
async function seriesAll(r) {
  const snap = await getDocs(query(collection(db, 'requests'), where('seriesId', '==', r.seriesId)))
  return snap.docs
}
async function seriesFrom(r, scope = 'after') {
  const docs = await seriesAll(r)
  return scope === 'all' ? docs : docs.filter(d => (d.data().startDate || '') >= (r.startDate || r.date || ''))
}
export const seriesLabel = r => r.seriesRule ? `매주 ${(r.seriesRule.weekdays || []).map(d => WEEK[d]).join('·')}` : '반복'

// ─── 빠른 등록 (네이버·DM·카톡·전화로 들어온 예약) ──────────
export function QuickAdd({ requests, onClose }) {
  const today = ymd(new Date())
  const [f, setF] = useState({ category: 'speaker', channel: 'kakao', name: '', phone: '', startDate: today, endDate: '', startTime: '', endTime: '', note: '', amount: '', paymentMethod: '계좌이체', paymentStatus: '미입금' })
  const [saving, setSaving] = useState(false)
  const [rep, setRep] = useState({ on: false, weekdays: [dowOf(today)], weeks: 12 })
  const [extra, setExtra] = useState({ mapUrl: '', links: '', photos: [] })
  const set = (k, v) => setF(p => ({ ...p, [k]: v }))
  const draft = { ...f, endDate: f.endDate || f.startDate }
  const repDates = rep.on ? weeklyDates(f.startDate, rep.weekdays.length ? rep.weekdays : [dowOf(f.startDate)], rep.weeks) : [f.startDate]
  const clashes = rep.on
    ? repDates.flatMap(ds => conflictsOf({ ...f, startDate: ds, endDate: ds, id: '__new' }, requests))
    : conflictsOf({ ...draft, id: '__new' }, requests)

  const save = async () => {
    if (!f.name.trim()) return alert('이름을 입력해주세요')
    if (!f.startDate) return alert('날짜를 선택해주세요')
    if (f.endDate && f.endDate < f.startDate) return alert('종료일이 시작일보다 빠릅니다')
    if (clashes.length && !confirm(`같은 시간대에 예약 ${clashes.length}건이 있습니다.\n그래도 등록할까요?`)) return
    setSaving(true)
    try {
      const amount = Number(String(f.amount).replace(/[^0-9]/g, '')) || 0
      const extraFields = { mapUrl: extra.mapUrl.trim(), links: extra.links.split(/\s*\n\s*/).map(x => x.trim()).filter(Boolean) }
      const uploadPhotos = async requestId => {
        for (const file of extra.photos) {
          try {
            if (!file.type.startsWith('image/')) { await uploadPdf(requestId, file); continue }
            const dataUrl = await shrinkImage(file); await callApi('/api/attachments', { requestId, name: file.name, dataUrl, thumb: await makeThumb(dataUrl) })
          }
          catch (err) { alert(`사진 ${file.name} 올리기 실패: ${err.message}\n일정은 저장됐으니 일정을 열어 다시 올려주세요.`) }
        }
      }
      if (rep.on) {
        if (!repDates.length) { setSaving(false); return alert('반복 날짜가 없습니다. 요일을 확인해주세요') }
        const seriesId = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
        let firstId = null
        const seriesRule = { freq: 'weekly', weekdays: rep.weekdays.length ? rep.weekdays : [dowOf(f.startDate)], weeks: rep.weeks }
        for (let i = 0; i < repDates.length; i += 400) {
          const batch = writeBatch(db)
          for (const ds of repDates.slice(i, i + 400)) {
            const nref = doc(collection(db, 'requests'))
            if (!firstId) firstId = nref.id
            batch.set(nref, {
              ...extraFields,
              channel: f.channel, category: f.category, name: f.name.trim(), phone: f.phone.trim(),
              date: ds, startDate: ds, endDate: ds, startTime: f.startTime, endTime: f.endTime, note: f.note.trim(), gear: [],
              finalPrice: amount, confirmedAmount: amount, paymentMethod: f.paymentMethod, paymentStatus: f.paymentStatus,
              status: '확정', createdAt: new Date().toISOString(), serverTime: serverTimestamp(), manual: true, seriesId, seriesRule,
            })
          }
          await batch.commit()
        }
        if (firstId && extra.photos.length) await uploadPhotos(firstId)
        notifyNew({ name: `${f.name.trim()} (${seriesLabel({ seriesRule })} · ${repDates.length}회)`, date: `${repDates[0]} ~ ${repDates[repDates.length - 1]}${f.startTime ? ` ${f.startTime}${f.endTime ? `~${f.endTime}` : ''}` : ''}`, note: f.note.trim() })
        onClose()
        return
      }
      const ref = await addDoc(collection(db, 'requests'), {
        ...extraFields,
        channel: f.channel,
        category: f.category,
        name: f.name.trim(),
        phone: f.phone.trim(),
        date: f.startDate,
        startDate: f.startDate,
        endDate: draft.endDate,
        startTime: f.startTime,
        endTime: f.endTime,
        note: f.note.trim(),
        gear: [],
        finalPrice: amount,
        confirmedAmount: amount,
        paymentMethod: f.paymentMethod,
        paymentStatus: f.paymentStatus,
        ...(f.paymentStatus === '입금확인' ? { paidAt: new Date().toISOString() } : {}),
        status: '확정',
        createdAt: new Date().toISOString(),
        serverTime: serverTimestamp(),
        manual: true,
      })
      if (extra.photos.length) await uploadPhotos(ref.id)
      const ch = CHANNELS.find(c => c.key === f.channel)
      notifyNew({ name: `${f.name.trim()} (${ch?.label || f.channel})`, date: `${f.startDate}${draft.endDate !== f.startDate ? `~${draft.endDate}` : ''}${f.startTime ? ` ${f.startTime}${f.endTime ? `~${f.endTime}` : ''}` : ''}`, note: f.note.trim(), ...(f.channel === 'naver' ? { kind: 'naver' } : {}) })
      onClose()
    } catch (e) {
      alert('등록 실패: ' + (e?.message || ''))
    } finally { setSaving(false) }
  }

  const inp = { width: '100%', boxSizing: 'border-box', minWidth: 0, background: '#f4f4f3', border: '1px solid #e4e4e2', borderRadius: 8, padding: '10px 12px', fontSize: 14, fontFamily: 'inherit', color: '#111' }
  const lab = { fontSize: 11, color: '#555', marginBottom: 4, display: 'block' }

  return (
    <div style={{ border: '1px solid var(--accent)', borderRadius: 12, padding: 20, marginBottom: 20, background: '#fff' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <b style={{ fontSize: 15 }}>＋ 빠른 등록</b>
        <button onClick={onClose} style={{ background: 'none', border: 'none', fontSize: 18, cursor: 'pointer', color: '#555' }}>✕</button>
      </div>
      <div style={{ fontSize: 11, color: '#555', marginBottom: 6 }}>종류</div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {CATEGORIES.map(c => (
          <button key={c.key} onClick={() => set('category', c.key)} style={{ border: `1px solid ${c.color}`, borderRadius: 20, padding: '8px 14px', fontSize: 13, fontWeight: 700, cursor: 'pointer', background: f.category === c.key ? c.color : 'transparent', color: f.category === c.key ? '#fff' : c.color }}>{c.icon} {c.label}</button>
        ))}
      </div>
      <div style={{ fontSize: 11, color: '#555', marginBottom: 6 }}>들어온 경로</div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
        {CHANNELS.map(c => (
          <button key={c.key} onClick={() => setF(p => ({ ...p, channel: c.key, paymentMethod: c.key === 'naver' ? '네이버페이' : p.paymentMethod === '네이버페이' ? '계좌이체' : p.paymentMethod, paymentStatus: c.key === 'naver' ? '입금확인' : p.paymentStatus }))}
            style={{ border: `1px solid ${c.color}`, borderRadius: 20, padding: '6px 14px', fontSize: 12, fontWeight: 700, cursor: 'pointer', background: f.channel === c.key ? c.color : 'transparent', color: f.channel === c.key ? '#fff' : c.color }}>
            {c.label}
          </button>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(140px, 100%), 1fr))', gap: 10 }}>
        <div style={{ minWidth: 0 }}><label style={lab}>이름 *</label><input style={inp} value={f.name} onChange={e => set('name', e.target.value)} /></div>
        <div style={{ minWidth: 0 }}><label style={lab}>연락처 / 인스타 ID</label><input style={inp} value={f.phone} onChange={e => set('phone', e.target.value)} /></div>
        <div style={{ minWidth: 0 }}><label style={lab}>시작일 *</label><input type="date" style={inp} value={f.startDate} onChange={e => set('startDate', e.target.value)} /></div>
        <div style={{ minWidth: 0 }}><label style={lab}>종료일 (하루면 비워두기)</label><input type="date" style={inp} value={f.endDate} onChange={e => set('endDate', e.target.value)} /></div>
        <div style={{ minWidth: 0 }}><label style={lab}>시작 시간 (스튜디오)</label><TimeSelect style={inp} value={f.startTime} onChange={v => set('startTime', v)} /></div>
        <div style={{ minWidth: 0 }}><label style={lab}>종료 시간</label><TimeSelect style={inp} value={f.endTime} onChange={v => set('endTime', v)} after={f.startTime} /></div>
        <div style={{ minWidth: 0 }}><label style={lab}>금액 (원)</label><input inputMode="numeric" style={inp} value={f.amount} onChange={e => set('amount', e.target.value)} placeholder="0" /></div>
        <div style={{ minWidth: 0 }}><label style={lab}>결제수단</label>
          <select style={inp} value={f.paymentMethod} onChange={e => set('paymentMethod', e.target.value)}>{PAY_METHODS.map(m => <option key={m}>{m}</option>)}</select></div>
        <div style={{ minWidth: 0 }}><label style={lab}>입금 상태</label>
          <select style={inp} value={f.paymentStatus} onChange={e => set('paymentStatus', e.target.value)}>{PAY_STATUS.map(m => <option key={m}>{m}</option>)}</select></div>
      </div>
      <div style={{ marginTop: 12, padding: 12, border: '1px solid #e4e4e2', borderRadius: 10, background: rep.on ? '#f6f7ff' : '#fff' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 700, cursor: 'pointer' }}>
          <input type="checkbox" checked={rep.on} onChange={e => setRep(r => ({ ...r, on: e.target.checked, weekdays: r.weekdays.length ? r.weekdays : [dowOf(f.startDate)] }))} style={{ width: 18, height: 18 }} />
          🔁 매주 반복
        </label>
        {rep.on && <>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '10px 0' }}>
            {WEEK.map((w, d) => {
              const on = rep.weekdays.includes(d)
              return <button key={d} onClick={() => setRep(r => ({ ...r, weekdays: on ? r.weekdays.filter(x => x !== d) : [...r.weekdays, d] }))}
                style={{ width: 40, height: 40, borderRadius: 20, border: `1px solid ${on ? '#111' : '#ddd'}`, background: on ? '#111' : '#fff', color: on ? '#fff' : d === 0 ? '#ef4444' : '#333', fontWeight: 700, cursor: 'pointer' }}>{w}</button>
            })}
          </div>
          <label style={{ fontSize: 13 }}>기간&nbsp;
            <select value={rep.weeks} onChange={e => setRep(r => ({ ...r, weeks: Number(e.target.value) }))} style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #ddd', fontFamily: 'inherit' }}>
              {[4, 8, 12, 16, 24, 52].map(w => <option key={w} value={w}>{w}주 ({w >= 52 ? '1년' : `약 ${Math.round(w / 4.3)}개월`})</option>)}
            </select>
          </label>
          <div style={{ fontSize: 12, color: '#555', marginTop: 8 }}>
            총 <b>{repDates.length}회</b> 등록 · {repDates[0] || '-'} ~ {repDates[repDates.length - 1] || '-'}
            <div style={{ color: '#9a9a9a' }}>하루짜리 일정만 반복됩니다 (종료일은 무시). 나중에 수정·삭제할 때 '이후 반복 전체'를 고를 수 있습니다.</div>
          </div>
        </>}
      </div>
      <div style={{ marginTop: 10 }}><label style={lab}>내용 (장비·용도·메모)</label>
        <textarea style={{ ...inp, minHeight: 60 }} value={f.note} onChange={e => set('note', e.target.value)} /></div>
      <div style={{ marginTop: 10, padding: 12, border: '1px solid #e4e4e2', borderRadius: 10 }}>
        <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>📎 행사 자료 (선택)</div>
        <label style={lab}>📍 지도 링크 (구글·네이버 지도 공유 주소)</label>
        <input style={inp} placeholder="https://maps.app.goo.gl/…" value={extra.mapUrl} onChange={e => setExtra(x => ({ ...x, mapUrl: e.target.value }))} />
        <label style={{ ...lab, marginTop: 8 }}>🔗 링크 (영상·드라이브 자료 — 한 줄에 하나)</label>
        <textarea style={{ ...inp, minHeight: 50 }} placeholder={'https://youtu.be/…\nhttps://drive.google.com/…'} value={extra.links} onChange={e => setExtra(x => ({ ...x, links: e.target.value }))} />
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}>
          {extra.photos.map((file, k) => (
            <div key={k} style={{ position: 'relative' }}>
              {file.type.startsWith('image/') ? <img src={URL.createObjectURL(file)} alt="" style={{ width: 60, height: 60, objectFit: 'cover', borderRadius: 8, border: '1px solid #eee' }} />
                : <div title={file.name} style={{ width: 60, height: 60, borderRadius: 8, border: '1px solid #eee', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontSize: 10, color: '#555', overflow: 'hidden', textAlign: 'center' }}><span style={{ fontSize: 20 }}>📄</span>{file.name.slice(0, 8)}</div>}
              <button onClick={() => setExtra(x => ({ ...x, photos: x.photos.filter((_, n) => n !== k) }))} style={{ position: 'absolute', top: -6, right: -6, width: 20, height: 20, borderRadius: 10, border: 'none', background: '#111', color: '#fff', fontSize: 11, cursor: 'pointer' }}>✕</button>
            </div>
          ))}
          <label style={{ width: 60, height: 60, borderRadius: 8, border: '1px dashed #bbb', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', fontSize: 11, color: '#555', cursor: 'pointer' }}>
            <span style={{ fontSize: 18 }}>＋</span>사진·PDF
            <input type="file" accept="image/*,application/pdf,.pdf" multiple style={{ display: 'none' }} onChange={e => { const fs = [...(e.target.files || [])].filter(x => x.type.startsWith('image/') || x.type === 'application/pdf' || /\.pdf$/i.test(x.name)); e.target.value = ''; setExtra(x => ({ ...x, photos: [...x.photos, ...fs] })) }} />
          </label>
        </div>
        {rep.on && extra.photos.length > 0 && <div style={{ fontSize: 11, color: '#9a9a9a', marginTop: 6 }}>반복 일정이면 사진·PDF는 첫 회차에만 붙습니다 (지도·링크는 모든 회차)</div>}
      </div>
      {clashes.length > 0 && (
        <div style={{ marginTop: 12, padding: '10px 12px', borderRadius: 8, background: '#fff4f4', border: '1px solid #ef4444', fontSize: 12, color: '#b91c1c' }}>
          ⚠ 같은 시간대 예약 {clashes.length}건: {clashes.slice(0, 4).map(c => `${(c.startDate || '').slice(5)} ${c.name}(${channelOf(c).label}${timeLabel(c)})`).join(', ')}{clashes.length > 4 ? ' …' : ''}
        </div>
      )}
      <button className="btn-gold" disabled={saving} onClick={save} style={{ marginTop: 14, width: '100%', padding: 12 }}>
        {saving ? '저장 중...' : rep.on ? `${repDates.length}회 반복 등록` : '등록'}
      </button>
    </div>
  )
}

// ─── 월간 캘린더 ────────────────────────────────────────
export function CalendarView({ requests, onPick }) {
  const now = new Date()
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() })
  const todayStr = ymd(now)
  const [sel, setSel] = useState(todayStr)
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 640)
  useEffect(() => {
    const f = () => setNarrow(window.innerWidth < 640)
    window.addEventListener('resize', f); return () => window.removeEventListener('resize', f)
  }, [])
  const agendaRef = useRef(null)
  const first = new Date(ym.y, ym.m, 1)
  const daysIn = new Date(ym.y, ym.m + 1, 0).getDate()
  const cells = [...Array(first.getDay()).fill(null), ...Array.from({ length: daysIn }, (_, i) => i + 1)]
  const list = requests.filter(active)
  const move = d => setYm(({ y, m }) => { const t = new Date(y, m + d, 1); return { y: t.getFullYear(), m: t.getMonth() } })
  const itemsOn = ds => list.filter(r => startOf(r) && startOf(r) <= ds && ds <= endOf(r))
    .sort((a, b) => String(a.startTime || '99').localeCompare(String(b.startTime || '99')))
  const pick = ds => {
    setSel(ds)
    if (narrow) setTimeout(() => agendaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }
  const selItems = itemsOn(sel)
  const selDate = new Date(`${sel}T00:00:00`)
  const W = ['일', '월', '화', '수', '목', '금', '토']

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16, marginBottom: 12 }}>
        <button onClick={() => move(-1)} style={navBtn}>‹</button>
        <b style={{ fontSize: 16, minWidth: 110, textAlign: 'center' }}>{ym.y}년 {ym.m + 1}월</b>
        <button onClick={() => move(1)} style={navBtn}>›</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: narrow ? 2 : 4 }}>
        {W.map((d, i) => (
          <div key={d} style={{ textAlign: 'center', fontSize: 11, color: i === 0 ? '#ef4444' : '#555', padding: 4 }}>{d}</div>
        ))}
        {cells.map((day, i) => {
          if (!day) return <div key={`e${i}`} />
          const ds = `${ym.y}-${pad(ym.m + 1)}-${pad(day)}`
          const items = itemsOn(ds)
          const clash = items.some(r => conflictsOf(r, items).length > 0)
          const isSel = ds === sel
          const max = narrow ? 3 : 3
          return (
            <div key={ds} onClick={() => pick(ds)} style={{ minHeight: narrow ? 62 : 78, minWidth: 0, cursor: 'pointer', border: `${isSel ? 2 : 1}px solid ${isSel ? '#111' : clash ? '#ef4444' : ds === todayStr ? 'var(--accent)' : '#e4e4e2'}`, borderRadius: 6, padding: narrow ? 2 : 4, background: clash ? '#fff4f4' : '#fff', overflow: 'hidden' }}>
              <div style={{ fontSize: 11, fontWeight: ds === todayStr || isSel ? 800 : 500, marginBottom: 2, color: new Date(`${ds}T00:00:00`).getDay() === 0 ? '#ef4444' : '#111' }}>{day}{clash && ' ⚠'}</div>
              {items.slice(0, max).map(r => (
                <div key={r.id} title={`${r.name}${timeLabel(r)}`}
                  style={{ fontSize: narrow ? 9 : 10, lineHeight: 1.3, padding: narrow ? '1px 2px' : '2px 4px', marginBottom: 2, borderRadius: 3, color: '#fff', ...barStyle(r), whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: narrow ? 'clip' : 'ellipsis', opacity: r.paymentStatus === '미입금' ? 0.55 : 1 }}>
                  {categoryOf(r).key === 'speaker' ? '🔊' : ''}{narrow ? r.name : `${r.startTime ? `${r.startTime} ` : ''}${r.name}`}
                </div>
              ))}
              {items.length > max && <div style={{ fontSize: 10, color: '#555' }}>+{items.length - max}</div>}
            </div>
          )
        })}
      </div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 10, fontSize: 11, color: '#555' }}>
        {CHANNELS.map(c => <span key={c.key}><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: c.color, marginRight: 4, verticalAlign: -1 }} />{c.label}</span>)}
        <span style={{ fontWeight: 700, color: SPEAKER_BAR }}><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: SPEAKER_BAR, marginRight: 4, verticalAlign: -1 }} />🔊 스피커 렌탈 (왼쪽 줄 = 들어온 경로)</span>
        <span>흐린 색 = 미입금 · 빨간 칸 = 시간 겹침</span>
      </div>

      {/* 선택한 날짜의 일정 목록 */}
      <div ref={agendaRef} style={{ marginTop: 18, scrollMarginTop: 80 }}>
        <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 10 }}>
          {selDate.getMonth() + 1}월 {selDate.getDate()}일 ({W[selDate.getDay()]}) <span style={{ color: '#555', fontWeight: 500, fontSize: 13 }}>· {selItems.length}건</span>
        </div>
        {selItems.length === 0 && <div style={{ fontSize: 13, color: '#9a9a9a', padding: '18px 0', textAlign: 'center', border: '1px dashed #e4e4e2', borderRadius: 10 }}>이 날은 일정이 없습니다</div>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {selItems.map(r => {
            const c = channelOf(r)
            const clashes = conflictsOf(r, selItems)
            const multi = endOf(r) !== startOf(r)
            return (
              <div key={r.id} onClick={() => onPick(r)} style={{ display: 'flex', gap: 12, padding: '12px 14px', border: '1px solid #e4e4e2', borderLeft: `4px solid ${c.color}`, borderRadius: 10, cursor: 'pointer', background: '#fff' }}>
                <div style={{ minWidth: 64, fontSize: 13, fontWeight: 800, color: '#111', lineHeight: 1.4 }}>
                  {r.startTime ? timeLabel24(r.startTime) : '종일'}
                  {r.endTime && <div style={{ fontSize: 11, fontWeight: 500, color: '#555' }}>~ {timeLabel24(r.endTime)}</div>}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4, wordBreak: 'break-word' }}>{r.name}</div>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: r.note || multi || clashes.length ? 4 : 0 }}>
                    <ChannelBadge r={r} /><PayBadge r={r} />
                    <span style={{ border: '1px solid #e4e4e2', borderRadius: 20, padding: '2px 8px', fontSize: 10, fontWeight: 700, color: '#555' }}>{r.status || '신청'}</span>
                  </div>
                  {multi && <div style={{ fontSize: 12, color: '#555' }}>📅 {startOf(r)} ~ {endOf(r)}</div>}
                  {r.note && <div style={{ fontSize: 12, color: '#555', wordBreak: 'break-word' }}>{r.note}</div>}
                  {(r.mapUrl || (r.links || []).length > 0) && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                    {r.mapUrl && <a href={r.mapUrl} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} style={{ fontSize: 12, fontWeight: 700, color: '#ea4335', border: '1px solid #ea4335', borderRadius: 20, padding: '4px 10px' }}>📍 지도 열기</a>}
                    {(r.links || []).map((u, k) => <a key={k} href={u} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} style={{ fontSize: 12, fontWeight: 700, color: '#2563eb', border: '1px solid #2563eb', borderRadius: 20, padding: '4px 10px', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{linkIcon(u)} {linkName(u)}</a>)}
                  </div>}
                  {(r.photoThumbs || []).length > 0 && <AgendaPhotos r={r} />}
                  {(r.pdfs || []).length > 0 && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                    {r.pdfs.map(f => <button key={f.id} onClick={e => { e.stopPropagation(); openPdf(f.id, f.name) }} style={{ fontSize: 12, fontWeight: 700, color: '#b91c1c', border: '1px solid #b91c1c', background: '#fff', borderRadius: 20, padding: '4px 10px', cursor: 'pointer', maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>📄 {f.name}</button>)}
                  </div>}
                  {r.finalPrice > 0 && <div style={{ fontSize: 12, color: '#555' }}>{won(r.confirmedAmount || r.finalPrice)}</div>}
                  {clashes.length > 0 && <div style={{ fontSize: 12, color: '#b91c1c' }}>⚠ 시간 겹침: {clashes.map(x => x.name).join(', ')}</div>}
                </div>
                <div style={{ alignSelf: 'center', color: '#9a9a9a', fontSize: 18 }}>›</div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
const navBtn = { background: 'transparent', border: '1px solid #e4e4e2', borderRadius: 6, padding: '4px 12px', cursor: 'pointer', fontSize: 16 }

// ─── 결제 관리 + 안내 메시지 복사 ───────────────────────
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true } catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select()
    let ok = false; try { ok = document.execCommand('copy') } catch { ok = false }
    ta.remove(); return ok
  }
}

const fmtDeadline = (hours, en) => {
  const d = new Date(Date.now() + hours * 3600 * 1000)
  return en
    ? d.toLocaleString('en-US', { timeZone: 'Asia/Seoul', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' (KST)'
    : d.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' })
}

export function paypalLink() {
  return (PAYMENT_CONFIG.paypalLink || '').trim()
}

export function buildPaymentMessage(r, { lang, amount, usd }) {
  const C = PAYMENT_CONFIG
  const s = startOf(r), e = endOf(r)
  const when = `${s}${e && e !== s ? ` ~ ${e}` : ''}${timeLabel(r)}`
  const hasBank = C.bank && C.account
  if (lang === 'en') {
    const pp = paypalLink()
    const usdText = Number(usd) > 0 ? `${usd} USD` : 'the USD amount above'
    return [
      '[EXTENDED STUDIO] Booking payment',
      `- Name: ${r.name}`,
      `- Date: ${when}`,
      `- Amount: ${Number(usd) > 0 ? `${usd} USD` : ''}${amount ? `${Number(usd) > 0 ? ' / ' : ''}${Number(amount).toLocaleString('en-US')} KRW` : ''}`,
      pp ? `- Card (Visa/Master) or PayPal: ${pp}\n  → Enter ${usdText} and write your name + booking date in the note` : null,
      hasBank ? `- Korean bank transfer (KRW): ${C.bankEn || C.bank} ${C.account}${C.holder ? ` (${C.holder})` : ''}` : null,
      `- Please pay by ${fmtDeadline(C.depositHours, true)}`,
      '',
      'Your booking is confirmed once payment is received. Please send us your name after paying. Thank you!',
    ].filter(x => x !== null).join('\n')
  }
  return [
    `[EXTENDED STUDIO] ${r.name}님 예약 결제 안내`,
    `- 일정: ${when}`,
    `- 금액: ${won(amount)}`,
    hasBank ? `- 계좌이체: ${C.bank} ${C.account}${C.holder ? ` (예금주 ${C.holder})` : ''}` : '- 계좌이체: (계좌 정보 미설정)',
    `- 입금 기한: ${fmtDeadline(C.depositHours, false)}까지`,
    '',
    '입금 확인 후 예약이 확정됩니다. 입금하신 뒤 성함을 남겨주세요. 감사합니다!',
  ].join('\n')
}

export function PaymentPanel({ r }) {
  const [amount, setAmount] = useState(r.confirmedAmount ?? r.finalPrice ?? 0)
  const [usd, setUsd] = useState(r.usdAmount || '')
  const [msg, setMsg] = useState('')
  const save = async patch => {
    try { await updateDoc(doc(db, 'requests', r.id), patch) } catch (e) { alert('저장 실패: ' + (e?.message || '')) }
  }
  const saveAmounts = () => save({ confirmedAmount: Number(String(amount).replace(/[^0-9]/g, '')) || 0, usdAmount: Number(usd) || 0 })
  const copy = async lang => {
    await saveAmounts()
    const text = buildPaymentMessage(r, { lang, amount: Number(String(amount).replace(/[^0-9]/g, '')) || 0, usd })
    const ok = await copyText(text)
    if (!r.paymentStatus) save({ paymentStatus: '미입금', paymentMethod: lang === 'en' && paypalLink() ? 'PayPal' : '계좌이체', paymentRequestedAt: new Date().toISOString() })
    setMsg(ok ? `${lang === 'en' ? '영문' : '한글'} 결제 안내를 복사했습니다. 카톡·DM에 붙여넣으세요.` : '복사 실패 — 아래 내용을 직접 선택해 복사하세요:\n\n' + text)
  }
  const btn = (on, color = 'var(--accent)') => ({ border: `1px solid ${on ? color : '#e4e4e2'}`, borderRadius: 20, padding: '5px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer', background: on ? color : 'transparent', color: on ? '#fff' : '#555' })
  const inp = { width: 130, background: '#f4f4f3', border: '1px solid #e4e4e2', borderRadius: 6, padding: '7px 10px', fontSize: 13, fontFamily: 'inherit' }
  const missing = [!PAYMENT_CONFIG.account && '계좌', !paypalLink() && 'PayPal 링크'].filter(Boolean)

  return (
    <div onClick={e => e.stopPropagation()} style={{ borderTop: '1px dashed #e4e4e2', paddingTop: 14, marginBottom: 14 }}>
      <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 10 }}>💳 결제</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        <label style={{ fontSize: 12 }}>확정 금액 <input style={inp} inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value)} onBlur={saveAmounts} /> 원</label>
        <label style={{ fontSize: 12 }}>PayPal 금액 <input style={{ ...inp, width: 90 }} inputMode="decimal" value={usd} onChange={e => setUsd(e.target.value)} onBlur={saveAmounts} placeholder="0" /> USD</label>
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
        {PAY_METHODS.map(m => <button key={m} style={btn(r.paymentMethod === m, '#111')} onClick={() => save({ paymentMethod: m })}>{m}</button>)}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        {PAY_STATUS.map(s => (
          <button key={s} style={btn(r.paymentStatus === s, s === '입금확인' ? '#22c55e' : s === '환불' ? '#8b5cf6' : '#ef4444')}
            onClick={() => save({ paymentStatus: s, ...(s === '입금확인' ? { paidAt: new Date().toISOString(), status: '확정' } : {}) })}>
            {s === '입금확인' ? '✓ 입금확인 (→ 확정)' : s}
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button style={btn(false)} onClick={() => copy('ko')}>📋 결제 안내 복사 (한글·계좌)</button>
        <button style={btn(false)} onClick={() => copy('en')}>📋 Payment info (English·PayPal)</button>
        {paypalLink() && <a href={paypalLink()} target="_blank" rel="noreferrer" style={{ fontSize: 11, alignSelf: 'center', color: '#555' }}>PayPal 링크 열기</a>}
      </div>
      {missing.length > 0 && <div style={{ fontSize: 11, color: '#b45309', marginTop: 8 }}>⚠ {missing.join('·')} 정보가 비어 있습니다 (src/paymentConfig.js)</div>}
      {r.paidAt && <div style={{ fontSize: 11, color: '#555', marginTop: 8 }}>입금확인 {new Date(r.paidAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}</div>}
      {msg && <div style={{ fontSize: 12, marginTop: 8, whiteSpace: 'pre-wrap', color: '#111' }}>{msg}</div>}
    </div>
  )
}


// ─── 일괄 등록 (타임트리 등에서 옮겨오기) ───────────────────
// 한 줄에 하나:  2026-12-12~2026-12-14 14:00~18:00 브랜드 행사 / 메모
//   날짜 형식: 2026-12-12, 2026.12.12, 12/12(올해) · 종료일·시간은 생략 가능 · '/' 뒤는 메모
const pad2 = n => String(n).padStart(2, '0')
function normDate(tok, year) {
  let m = tok.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})\.?$/)
  if (m) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`
  m = tok.match(/^(\d{1,2})[/.](\d{1,2})\.?$/)
  if (m) return `${year}-${pad2(m[1])}-${pad2(m[2])}`
  return ''
}
export function parseBulkLine(line, year = new Date().getFullYear()) {
  const raw = line.trim()
  if (!raw) return null
  const [main, ...memo] = raw.split(' / ')
  const toks = main.trim().split(/\s+/)
  const dr = (toks.shift() || '').split('~')
  const startDate = normDate(dr[0] || '', year)
  let endDate = dr[1] ? normDate(dr[1], startDate.slice(0, 4) || year) : ''
  if (!endDate && dr[1] && /^\d{1,2}$/.test(dr[1])) endDate = startDate.slice(0, 8) + pad2(dr[1]) // 12-12~14
  if (endDate && endDate < startDate && dr[1] && !/^\d{4}/.test(dr[1])) endDate = `${Number(endDate.slice(0, 4)) + 1}${endDate.slice(4)}` // 12/31~1/1 → 다음 해
  let startTime = '', endTime = ''
  if (toks[0] && /^\d{1,2}:\d{2}(~\d{1,2}:\d{2})?$/.test(toks[0])) {
    const [a, b] = toks.shift().split('~')
    startTime = a.padStart(5, '0'); endTime = b ? b.padStart(5, '0') : ''
  }
  const name = toks.join(' ').trim()
  const ok = !!startDate && !!name && (!endDate || endDate >= startDate)
  return { raw, ok, startDate, endDate: endDate || startDate, startTime, endTime, name, note: memo.join(' / ').trim() }
}

// 같은 날 시간이 겹치는 기존 예약(취소 제외) 찾기 — 시간 없는 줄은 비교하지 않음
function existingClash(r, requests) {
  if (!r.ok || !r.startTime) return null
  return (requests || []).find(x => x.status !== '취소' && (x.startDate || x.date) === r.startDate && x.startTime && overlaps({ ...r, id: '__bulk' }, x)) || null
}

export function BulkAdd({ onClose, requests = [] }) {
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState('')
  const [keep, setKeep] = useState({}) // 겹쳐도 넣을 줄 (raw → true)
  const rows = text.split('\n').map(l => parseBulkLine(l)).filter(Boolean).map(r => ({ ...r, clash: existingClash(r, requests) }))
  const good = rows.filter(r => r.ok && (!r.clash || keep[r.raw]))
  const save = async () => {
    if (!good.length) return
    if (!confirm(`${good.length}건을 '타임트리' 채널로 등록합니다. 진행할까요?`)) return
    setSaving(true)
    try {
      for (let i = 0; i < good.length; i += 400) {
        const batch = writeBatch(db)
        for (const r of good.slice(i, i + 400)) {
          batch.set(doc(collection(db, 'requests')), {
            channel: 'timetree', manual: true, name: r.name, phone: '', gear: [],
            date: r.startDate, startDate: r.startDate, endDate: r.endDate, startTime: r.startTime, endTime: r.endTime,
            note: r.note, status: '확정', createdAt: new Date().toISOString(), serverTime: serverTimestamp(),
          })
        }
        await batch.commit()
      }
      notifyNew({ name: `일괄 등록 ${good.length}건`, date: `${good[0].startDate} ~ ${good[good.length - 1].startDate}`, note: good.slice(0, 6).map(r => `${r.startDate.slice(5)} ${r.name}`).join(' / ') + (good.length > 6 ? ` 외 ${good.length - 6}건` : '') })
      setDone(`${good.length}건 등록 완료`); setText('')
    } catch (e) { alert('등록 실패: ' + (e?.message || '')) } finally { setSaving(false) }
  }
  return (
    <div style={{ border: '1px solid #2f9e8f', borderRadius: 12, padding: 20, marginBottom: 20, background: '#fff' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <b style={{ fontSize: 15 }}>⇪ 일괄 등록 (타임트리 옮기기)</b>
        <button onClick={onClose} style={{ background: 'none', border: 'none', fontSize: 18, cursor: 'pointer', color: '#555' }}>✕</button>
      </div>
      <div style={{ fontSize: 12, color: '#555', lineHeight: 1.7, marginBottom: 8 }}>
        한 줄에 하나씩 · 예) <code>2026-12-12~2026-12-14 브랜드 행사 / 라인어레이</code> · <code>12/20 18:00~23:00 연말 파티</code>
      </div>
      <textarea value={text} onChange={e => { setText(e.target.value); setDone('') }} placeholder="여기에 붙여넣기"
        style={{ width: '100%', minHeight: 140, background: '#f4f4f3', border: '1px solid #e4e4e2', borderRadius: 8, padding: 10, fontSize: 13, fontFamily: 'monospace' }} />
      {rows.length > 0 && (
        <div style={{ marginTop: 10, maxHeight: 220, overflow: 'auto', fontSize: 12, border: '1px solid #eee', borderRadius: 8 }}>
          {rows.map((r, i) => (
            <div key={i} style={{ padding: '6px 10px', borderBottom: '1px solid #f2f2f2', color: r.ok ? '#111' : '#b91c1c' }}>
              {!r.ok ? `✕ 날짜를 읽지 못함: ${r.raw}` : r.clash && !keep[r.raw] ? (
                <span style={{ color: '#9a9a9a' }}>⊘ 제외 — 이미 있는 예약과 겹침: {r.clash.name} ({channelOf(r.clash).label}{r.clash.startTime ? ` ${r.clash.startTime}` : ''}) · {r.startDate} {r.startTime} {r.name}
                  <button onClick={() => setKeep(k => ({ ...k, [r.raw]: true }))} style={{ marginLeft: 8, fontSize: 11, border: '1px solid #ccc', background: 'transparent', borderRadius: 4, cursor: 'pointer' }}>그래도 넣기</button></span>
              ) : `✓ ${r.startDate}${r.endDate !== r.startDate ? ` ~ ${r.endDate}` : ''}${r.startTime ? ` ${r.startTime}${r.endTime ? `~${r.endTime}` : ''}` : ''} · ${r.name}${r.note ? ` (${r.note})` : ''}`}
            </div>
          ))}
        </div>
      )}
      <button className="btn-gold" disabled={saving || !good.length} onClick={save} style={{ marginTop: 12, width: '100%', padding: 12 }}>
        {saving ? '등록 중...' : `${good.length}건 등록`}
      </button>
      {rows.some(r => r.clash && !keep[r.raw]) && <div style={{ marginTop: 8, fontSize: 12, color: '#555' }}>겹치는 {rows.filter(r => r.clash && !keep[r.raw]).length}건은 자동으로 뺐습니다 (네이버 예약 등으로 이미 등록됨)</div>}
      {done && <div style={{ marginTop: 8, fontSize: 12, color: '#22c55e' }}>{done}</div>}
    </div>
  )
}


// ─── 네이버 예약 캘린더에서 막기 (자동 연동 불가 → 바로가기 + 완료 체크) ───────
export function NaverBlock({ r }) {
  if ((r.channel || 'app') === 'naver' || r.status === '취소') return null
  const toggle = async () => {
    try { await updateDoc(doc(db, 'requests', r.id), { naverBlocked: !r.naverBlocked, naverBlockedAt: new Date().toISOString() }) }
    catch (e) { alert('저장 실패: ' + (e?.message || '')) }
  }
  return (
    <div onClick={e => e.stopPropagation()} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 12, marginBottom: 12, padding: '8px 10px', border: '1px dashed #03c75a', borderRadius: 8 }}>
      <span>🔒 네이버 예약 캘린더</span>
      <a href={PAYMENT_CONFIG.naverCalendarUrl} target="_blank" rel="noreferrer" style={{ color: '#03c75a', fontWeight: 700 }}>열기 →</a>
      <span style={{ color: '#555' }}>{(r.startDate || r.date)}{r.endDate && r.endDate !== r.startDate ? `~${r.endDate}` : ''}{r.startTime ? ` ${r.startTime}${r.endTime ? `~${r.endTime}` : ''}` : ''}</span>
      <div style={{ flex: 1 }} />
      <button onClick={toggle} style={{ border: `1px solid ${r.naverBlocked ? '#22c55e' : '#ccc'}`, background: r.naverBlocked ? '#22c55e' : 'transparent', color: r.naverBlocked ? '#fff' : '#555', borderRadius: 20, padding: '4px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
        {r.naverBlocked ? '✓ 막음' : '막았으면 체크'}
      </button>
    </div>
  )
}


// ─── 예약 상세 창 (캘린더에서 누르면 열림: 수정·결제·네이버 막기·삭제) ─────────
export function BookingModal({ r, onClose, onQuote }) {
  if (!r) return null
  const del = async (scope = 'one') => {
    try {
      if (scope !== 'one') {
        const docs = await seriesFrom(r, scope)
        if (!confirm(`"${r.name}" 반복 일정 ${scope === 'all' ? '전체' : `중 ${r.startDate} 이후`} ${docs.length}건을 모두 삭제할까요?\n되돌릴 수 없습니다.`)) return
        const batch = writeBatch(db); docs.forEach(d => batch.delete(d.ref)); await batch.commit()
      } else {
        if (!confirm(`"${r.name}" (${r.startDate || r.date}) 일정을 삭제할까요?\n되돌릴 수 없습니다.`)) return
        await deleteDoc(doc(db, 'requests', r.id))
      }
      onClose()
    } catch (e) { alert('삭제 실패: ' + (e?.message || '')) }
  }
  const setStatus = async st => { try { await updateDoc(doc(db, 'requests', r.id), { status: st }) } catch (e) { alert('저장 실패: ' + (e?.message || '')) } }
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 1000, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ background: '#fff', width: '100%', maxWidth: 640, maxHeight: '88vh', overflow: 'auto', borderRadius: '16px 16px 0 0', padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
          <b style={{ fontSize: 17 }}>{r.name}</b>
          <ChannelBadge r={r} /><PayBadge r={r} />
          <div style={{ flex: 1 }} />
          <button onClick={onClose} style={{ background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', color: '#555' }}>✕</button>
        </div>
        <div style={{ fontSize: 13, color: '#333', marginBottom: 12 }}>
          📅 {(r.startDate || r.date)}{r.endDate && r.endDate !== (r.startDate || r.date) ? ` ~ ${r.endDate}` : ''}{r.startTime ? ` ${r.startTime}${r.endTime ? `~${r.endTime}` : ''}` : ''}
          {r.phone && <> · 📞 {r.phone}</>}
          {r.area && !r.quote && <div style={{ marginTop: 4 }}>📐 공연장 대략 평수: {r.area}</div>}
          {r.note && <div style={{ marginTop: 4, color: '#555', whiteSpace: 'pre-wrap' }}>메모: {linkify(r.note)}</div>}
        </div>
        {r.seriesId && <SeriesInfo r={r} />}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
          {['신청', '확인중', '확정', '취소'].map(st => (
            <button key={st} onClick={() => setStatus(st)} style={{ border: `1px solid ${r.status === st ? '#111' : '#e4e4e2'}`, background: r.status === st ? '#111' : 'transparent', color: r.status === st ? '#fff' : '#555', borderRadius: 20, padding: '5px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>{st}</button>
          ))}
        </div>
        <EditPanel key={`m-${r.id}-${r.startDate}-${r.startTime}`} r={r} defaultOpen withMaterials />
        <NaverBlock r={r} />
        <PaymentPanel key={`p-${r.id}`} r={r} />
        {onQuote && <button onClick={() => onQuote(r)} style={{ width: '100%', border: '1px solid #111', background: '#111', color: '#fff', borderRadius: 8, padding: '10px 14px', fontSize: 13, fontWeight: 700, cursor: 'pointer', marginBottom: 12 }}>🧾 이 문의로 견적서 만들기</button>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button onClick={() => del('one')} style={{ border: '1px solid #ef4444', color: '#ef4444', background: 'transparent', borderRadius: 20, padding: '6px 14px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>🗑 {r.seriesId ? '이 날만 삭제' : '삭제'}</button>
          {r.seriesId && <button onClick={() => del('after')} style={{ border: '1px solid #ef4444', color: '#ef4444', background: '#fff4f4', borderRadius: 20, padding: '6px 14px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>🗑 이 날부터 이후 전체</button>}
          {r.seriesId && <button onClick={() => del('all')} style={{ border: '1px solid #ef4444', color: '#fff', background: '#ef4444', borderRadius: 20, padding: '6px 14px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>🗑 반복 전체 삭제</button>}
        </div>
      </div>
    </div>
  )
}


// ─── 행사 자료: 지도·링크·사진 ────────────────────────────
const linkify = text => String(text || '').split(/(https?:\/\/[^\s]+)/g).map((part, i) =>
  /^https?:\/\//.test(part) ? <a key={i} href={part} target="_blank" rel="noreferrer" style={{ color: '#2563eb', wordBreak: 'break-all' }}>{part}</a> : part)
export { linkify }

const linkName = u => { try { const h = new URL(u).hostname.replace(/^www\./, ''); return /youtu/.test(h) ? '유튜브' : /drive\.google|docs\.google/.test(h) ? '구글 드라이브' : /instagram/.test(h) ? '인스타그램' : /naver/.test(h) ? '네이버' : h } catch { return '링크' } }
const linkIcon = u => /youtu\.?be|vimeo|instagram\.com\/reel|tiktok/.test(u) ? '🎬' : /drive\.google|docs\.google|dropbox|notion/.test(u) ? '📁' : '🔗'

// 사진을 브라우저에서 줄여서 JPEG로 (긴 변 1600px, 900KB 이하가 될 때까지 화질 낮춤)
async function shrinkImage(file) {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale)
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
  for (const q of [0.85, 0.75, 0.6, 0.45]) {
    const url = c.toDataURL('image/jpeg', q)
    if (url.length < 900 * 1024 * 1.33) return url
  }
  throw new Error('사진을 충분히 줄이지 못했습니다')
}

async function makeThumb(src) {
  const img = typeof src === 'string' ? await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src }) : await createImageBitmap(src)
  const w = img.width || img.naturalWidth, h = img.height || img.naturalHeight
  const scale = 200 / Math.max(w, h)
  const c = document.createElement('canvas'); c.width = Math.round(w * scale); c.height = Math.round(h * scale)
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.7)
}

// ─── PDF: 조각으로 올리고, 열 때 다시 합침 ──────────────────
const PDF_CHUNK = 600 * 1024
const fmtSize = n => n >= 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`
const toB64 = buf => { let bin = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(bin) }
export async function uploadPdf(requestId, file, onProgress) {
  if (file.size > 50 * 1024 * 1024) throw new Error(`${file.name}: PDF는 50MB까지 올릴 수 있습니다`)
  const chunks = Math.ceil(file.size / PDF_CHUNK)
  const { id } = await callApi('/api/attachments', { action: 'pdf-init', requestId, name: file.name, size: file.size, chunks })
  for (let i = 0; i < chunks; i++) {
    const buf = await file.slice(i * PDF_CHUNK, (i + 1) * PDF_CHUNK).arrayBuffer()
    await callApi('/api/attachments', { action: 'pdf-chunk', id, index: i, data: toB64(buf) })
    onProgress && onProgress((i + 1) / chunks)
  }
  await callApi('/api/attachments', { action: 'pdf-done', id })
  return id
}
export async function openPdf(id, name) {
  // 팝업 차단을 피하려고 누르는 순간 새 창을 먼저 열고, 다 받으면 주소를 넣음
  const w = window.open('', '_blank')
  if (w) w.document.write('<p style="font-family:sans-serif;padding:20px">PDF 불러오는 중…</p>')
  try {
    const first = await callApi(`/api/attachments?file=${encodeURIComponent(id)}&chunk=0`, undefined, 'GET')
    const parts = [first.data]
    for (let i = 1; i < first.chunks; i++) parts.push((await callApi(`/api/attachments?file=${encodeURIComponent(id)}&chunk=${i}`, undefined, 'GET')).data)
    const bytes = parts.map(b => Uint8Array.from(atob(b), c => c.charCodeAt(0)))
    const url = URL.createObjectURL(new Blob(bytes, { type: 'application/pdf' }))
    if (w) w.location.href = url
    else { const a = document.createElement('a'); a.href = url; a.download = name || 'file.pdf'; a.click() }
  } catch (e) { if (w) w.close(); alert('PDF 열기 실패: ' + e.message) }
}

export function Materials({ r, inline = false }) {
  const [files, setFiles] = useState(null)
  const [busy, setBusy] = useState(false)
  const [prog, setProg] = useState('')
  const [view, setView] = useState(null)
  const load = async () => {
    try {
      const j = await callApi(`/api/attachments?requestId=${encodeURIComponent(r.id)}`, undefined, 'GET'); setFiles(j.files || [])
      const have = new Set((r.photoThumbs || []).map(x => x.id))
      for (const f of (j.files || []).filter(f => !have.has(f.id)).slice(0, 4)) {
        try { await callApi('/api/attachments', { requestId: r.id, id: f.id, thumb: await makeThumb(f.dataUrl) }, 'PATCH') } catch { /* 미리보기 실패는 무시 */ }
      }
    }
    catch (e) { setFiles([]); console.warn(e) }
  }
  useEffect(() => { load() }, [r.id])
  const upload = async e => {
    const list = [...(e.target.files || [])]; e.target.value = ''
    if (!list.length) return
    setBusy(true)
    try {
      for (const file of list) {
        if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
          await uploadPdf(r.id, file, p => setProg(`${file.name} ${Math.round(p * 100)}%`)); setProg(''); continue
        }
        if (!file.type.startsWith('image/')) { alert(`${file.name}: 사진·PDF만 올릴 수 있습니다. 영상은 링크로 넣어주세요.`); continue }
        const dataUrl = await shrinkImage(file)
        await callApi('/api/attachments', { requestId: r.id, name: file.name, dataUrl, thumb: await makeThumb(dataUrl) })
      }
      await load()
    } catch (err) { alert('사진 올리기 실패: ' + err.message) } finally { setBusy(false) }
  }
  const rename = async f => {
    const name = (prompt('새 파일 이름', f.name) || '').trim()
    if (!name || name === f.name) return
    try { await callApi('/api/attachments', { action: 'rename', id: f.id, name: /\.pdf$/i.test(name) || f.kind !== 'pdf' ? name : `${name}.pdf` }, 'PATCH'); await load() }
    catch (err) { alert('이름 바꾸기 실패: ' + err.message) }
  }
  // PDF 교체: 새 파일을 먼저 올리고, 다 올라가면 예전 파일 삭제 (중간에 실패해도 예전 파일은 남음)
  const replace = async (f, e) => {
    const file = (e.target.files || [])[0]; e.target.value = ''
    if (!file) return
    if (!confirm(`"${f.name}"을(를) "${file.name}"(으)로 교체할까요?`)) return
    setBusy(true)
    try {
      await uploadPdf(r.id, file, p => setProg(`${file.name} ${Math.round(p * 100)}%`))
      await callApi(`/api/attachments?id=${encodeURIComponent(f.id)}`, undefined, 'DELETE')
      setProg(''); await load()
    } catch (err) { setProg(''); alert('교체 실패: ' + err.message) } finally { setBusy(false) }
  }
  const remove = async id => {
    if (!confirm('이 파일을 삭제할까요?')) return
    try { await callApi(`/api/attachments?id=${encodeURIComponent(id)}`, undefined, 'DELETE'); setView(null); await load() } catch (err) { alert('삭제 실패: ' + err.message) }
  }
  return (
    <div onClick={e => e.stopPropagation()} style={inline ? { marginTop: 8 } : { borderTop: '1px dashed #e4e4e2', paddingTop: 12, marginBottom: 14 }}>
      {inline
        ? <div style={{ fontSize: 11, color: '#555', marginBottom: 4 }}>📎 사진·PDF <span style={{ color: '#9a9a9a' }}>(올리면 바로 저장됩니다)</span></div>
        : <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>📎 행사 자료</div>}
      {!inline && r.mapUrl && <a href={r.mapUrl} target="_blank" rel="noreferrer" style={{ display: 'inline-block', marginBottom: 8, padding: '6px 12px', border: '1px solid #ea4335', color: '#ea4335', borderRadius: 20, fontSize: 12, fontWeight: 700 }}>📍 지도 열기</a>}
      {!inline && (r.links || []).length > 0 && <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8 }}>
        {r.links.map((u, i) => <a key={i} href={u} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: '#2563eb', wordBreak: 'break-all' }}>{linkIcon(u)} {u}</a>)}
      </div>}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {(files || []).filter(f => f.kind !== 'pdf').map(f => (
          <img key={f.id} src={f.dataUrl} alt={f.name} onClick={() => setView(f)} style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 8, cursor: 'pointer', border: '1px solid #eee' }} />
        ))}
        <label style={{ width: 72, height: 72, borderRadius: 8, border: '1px dashed #bbb', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', fontSize: 11, color: '#555', cursor: busy ? 'wait' : 'pointer', textAlign: 'center' }}>
          {busy ? '올리는 중…' : <><span style={{ fontSize: 20 }}>＋</span>사진·PDF</>}
          <input type="file" accept="image/*,application/pdf,.pdf" multiple onChange={upload} disabled={busy} style={{ display: 'none' }} />
        </label>
      </div>
      {prog && <div style={{ fontSize: 11, color: '#555', marginTop: 6 }}>📄 올리는 중: {prog}</div>}
      {(files || []).filter(f => f.kind === 'pdf').length > 0 && <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
        {files.filter(f => f.kind === 'pdf').map(f => (
          <div key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, padding: '8px 10px', border: '1px solid #e4e4e2', borderRadius: 8 }}>
            <span style={{ fontSize: 18 }}>📄</span>
            <span onClick={() => openPdf(f.id, f.name)} style={{ flex: 1, minWidth: 0, color: '#2563eb', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
            <span style={{ color: '#9a9a9a' }}>{fmtSize(f.size || 0)}</span>
            <button onClick={() => rename(f)} style={{ border: 'none', background: 'none', color: '#555', cursor: 'pointer', fontSize: 12 }}>이름</button>
            <label style={{ color: '#555', cursor: busy ? 'wait' : 'pointer', fontSize: 12 }}>교체
              <input type="file" accept="application/pdf,.pdf" style={{ display: 'none' }} disabled={busy} onChange={e => replace(f, e)} />
            </label>
            <button onClick={() => remove(f.id)} style={{ border: 'none', background: 'none', color: '#ef4444', cursor: 'pointer', fontSize: 12 }}>삭제</button>
          </div>
        ))}
      </div>}
      {(files || []).some(f => f.kind === 'pdf') && <div style={{ fontSize: 11, color: '#9a9a9a', marginTop: 4 }}>📄 PDF는 일정이 끝난 다음 날 자동으로 지워집니다 (사진은 남음)</div>}
      {files === null && <div style={{ fontSize: 11, color: '#9a9a9a', marginTop: 6 }}>사진 불러오는 중…</div>}
      {!inline && !r.mapUrl && !(r.links || []).length && <div style={{ fontSize: 11, color: '#9a9a9a', marginTop: 6 }}>지도·영상·자료 링크는 위 ✏️ 수정에서 넣을 수 있습니다</div>}
      {view && (
        <div onClick={() => setView(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.85)', zIndex: 1100, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <img src={view.dataUrl} alt={view.name} style={{ maxWidth: '100%', maxHeight: '80vh', borderRadius: 8 }} />
          <div style={{ display: 'flex', gap: 10, marginTop: 12 }} onClick={e => e.stopPropagation()}>
            <a href={view.dataUrl} download={view.name || 'photo.jpg'} style={{ color: '#fff', border: '1px solid #fff', borderRadius: 20, padding: '6px 14px', fontSize: 12 }}>저장</a>
            <button onClick={() => remove(view.id)} style={{ color: '#fff', background: '#ef4444', border: 'none', borderRadius: 20, padding: '6px 14px', fontSize: 12, cursor: 'pointer' }}>삭제</button>
            <button onClick={() => setView(null)} style={{ color: '#fff', background: 'transparent', border: '1px solid #fff', borderRadius: 20, padding: '6px 14px', fontSize: 12, cursor: 'pointer' }}>닫기</button>
          </div>
        </div>
      )}
    </div>
  )
}


// 반복 묶음 정보 (몇 회, 기간)
function SeriesInfo({ r }) {
  const [info, setInfo] = useState(null)
  useEffect(() => {
    let live = true
    seriesAll(r).then(docs => {
      if (!live) return
      const ds = docs.map(d => d.data()).filter(x => x.status !== '취소').map(x => x.startDate).sort()
      const idx = ds.indexOf(r.startDate) + 1
      setInfo({ n: ds.length, first: ds[0], last: ds[ds.length - 1], idx })
    }).catch(() => setInfo(null))
    return () => { live = false }
  }, [r.id, r.seriesId])
  return (
    <div style={{ fontSize: 12, padding: '8px 12px', background: '#f6f7ff', borderRadius: 8, marginBottom: 12 }}>
      🔁 <b>{seriesLabel(r)}</b> 반복 {info ? <>· 총 {info.n}회 ({info.first} ~ {info.last}){info.idx > 0 && <> · 이번이 {info.idx}회차</>}</> : '…'}
      <div style={{ color: '#555', marginTop: 2 }}>아래 ✏️ 수정에서 '반복 전체'를 고르면 한 번에 바뀌고, 맨 아래에서 한 번에 삭제할 수 있습니다.</div>
    </div>
  )
}


// 목록 카드의 사진 미리보기 — 누르면 상세 창을 거치지 않고 바로 크게 보기 (좌우로 넘기기)
function AgendaPhotos({ r }) {
  const [files, setFiles] = useState(null)
  const [idx, setIdx] = useState(-1)
  const open = async (e, startId) => {
    e.stopPropagation()
    let list = files
    if (!list) {
      setIdx(0)
      try { list = (await callApi(`/api/attachments?requestId=${encodeURIComponent(r.id)}`, undefined, 'GET')).files || [] } catch { list = [] }
      setFiles(list)
    }
    const i = list.findIndex(f => f.id === startId)
    setIdx(i >= 0 ? i : 0)
  }
  const close = e => { e && e.stopPropagation(); setIdx(-1) }
  const go = (e, d) => { e.stopPropagation(); setIdx(i => (i + d + files.length) % files.length) }
  const cur = files && idx >= 0 ? files[idx] : null
  const btn = { background: 'rgba(255,255,255,.15)', color: '#fff', border: 'none', borderRadius: 24, width: 44, height: 44, fontSize: 22, cursor: 'pointer' }
  return (
    <>
      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        {r.photoThumbs.map(p => <img key={p.id} src={p.t} alt="" onClick={e => open(e, p.id)} style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 8, border: '1px solid #eee', cursor: 'zoom-in' }} />)}
        {r.photoCount > r.photoThumbs.length && <div onClick={e => open(e, null)} style={{ width: 64, height: 64, borderRadius: 8, background: '#f4f4f3', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, color: '#555', cursor: 'zoom-in' }}>+{r.photoCount - r.photoThumbs.length}</div>}
      </div>
      {idx >= 0 && (
        <div onClick={close} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.9)', zIndex: 1200, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 16, cursor: 'default' }}>
          {!cur ? <div style={{ color: '#fff' }}>사진 불러오는 중…</div> : <>
            <img src={cur.dataUrl} alt={cur.name} onClick={e => e.stopPropagation()} style={{ maxWidth: '100%', maxHeight: '78vh', borderRadius: 8 }} />
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 14 }} onClick={e => e.stopPropagation()}>
              {files.length > 1 && <button style={btn} onClick={e => go(e, -1)}>‹</button>}
              <span style={{ color: '#fff', fontSize: 13 }}>{r.name} · {idx + 1}/{files.length}</span>
              {files.length > 1 && <button style={btn} onClick={e => go(e, 1)}>›</button>}
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 10 }} onClick={e => e.stopPropagation()}>
              <a href={cur.dataUrl} download={cur.name || 'photo.jpg'} style={{ color: '#fff', border: '1px solid #fff', borderRadius: 20, padding: '6px 14px', fontSize: 12 }}>저장</a>
              <button onClick={close} style={{ color: '#fff', background: 'transparent', border: '1px solid #fff', borderRadius: 20, padding: '6px 14px', fontSize: 12, cursor: 'pointer' }}>닫기</button>
            </div>
          </>}
        </div>
      )}
    </>
  )
}
