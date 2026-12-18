import { useEffect, useMemo, useState } from 'react'
import { db, auth, onAuthStateChanged } from './firebase'
import { collection, onSnapshot } from 'firebase/firestore'

// 관리자 새 문의 알림 (앱 안 상단 메시지)
// - 관리자로 로그인된 기기에서만 동작 (손님은 로그인하지 않으므로 아무것도 읽지 않고 아무것도 안 보임)
// - 새로 들어온 예약·견적·에이전시 문의를 내용과 함께 화면 위쪽에 띄움, '확인'을 누르면 사라짐
// - '읽음' 기준: 이 기기에서 확인을 눌렀거나 항목을 눌러 열어 본 것. 기기마다 따로 기억함 (localStorage)
// - 처음 켜질 때 이미 있던 문의는 읽음으로 치고 시작 (지난 문의가 한꺼번에 뜨지 않게)
// - 관리자가 직접 넣은 일정(manual), 취소된 건은 알림 대상이 아님
// - 앱이 열려 있는 동안 새 문의가 오면 실시간으로 바로 뜸 (Firestore 실시간 구독)

const storeKey = uid => `admin_inbox_seen_v1_${uid}`
const loadSeen = uid => {
  try { return JSON.parse(localStorage.getItem(storeKey(uid)) || 'null') || {} } catch { return {} }
}
const saveSeen = (uid, seen) => {
  try { localStorage.setItem(storeKey(uid), JSON.stringify(seen)) } catch { /* 저장 불가 환경 무시 */ }
}

function labelOf(item) {
  if (item.col === 'agency') return '인력 섭외 문의'
  const r = item.data
  if (r.kind === 'quote') return '행사 견적 문의'
  if ((r.channel || 'app') === 'naver') return '네이버 예약'
  return '장비 예약 문의'
}

function summaryOf(item) {
  const r = item.data
  if (item.col === 'agency') {
    const who = r.company ? `${r.company} · ${r.name || ''}` : (r.name || '')
    const date = [r.startDate, r.startTime && `${r.startTime}${r.endTime ? `~${r.endTime}` : ''}`].filter(Boolean).join(' ')
    const lines = [(r.roleSummary || []).join(', '), r.eventType, r.note].filter(Boolean)
    return { who, date, phone: r.phone, text: lines.join(' / ') }
  }
  const start = r.startDate || r.date || ''
  const date = [start, r.endDate && r.endDate !== start ? `~ ${r.endDate}` : '', r.startTime ? `${r.startTime}${r.endTime ? `~${r.endTime}` : ''}` : ''].filter(Boolean).join(' ')
  const gear = Array.isArray(r.gear) ? r.gear.slice(0, 4).join(', ') + (r.gear.length > 4 ? ` 외 ${r.gear.length - 4}개` : '') : ''
  const lines = [r.type, gear, r.note].filter(Boolean)
  return { who: r.name || '', date, phone: r.phone, text: lines.join(' / ') }
}

// 미리보기 주소(deploy-preview)에서만 ?inboxDemo=1 로 예시 알림을 볼 수 있음 (실제 앱 주소에서는 꺼짐)
const DEMO = (() => {
  try { return location.hostname.includes('deploy-preview') && new URLSearchParams(location.search).has('inboxDemo') } catch { return false }
})()
const now = Date.now()
const DEMO_REQ = [
  { id: 'd1', col: 'req', data: { kind: 'quote', name: '무신사 · 김담당', phone: '010-1234-5678', startDate: '2027-01-15', endDate: '2027-01-16', type: '브랜드 팝업', gear: ['스피커', 'DJ 장비'], note: '행사명: 성수 팝업 오픈 파티\n장소: 성수동\n예상 인원: 200명', status: '신청', createdAt: new Date(now - 60000).toISOString() } },
  { id: 'd2', col: 'req', data: { name: '홍길동', phone: '010-9876-5432', startDate: '2026-12-24', endDate: '2026-12-25', type: '파티', gear: ['JBL 8340A', 'Pioneer CDJ-3000', 'DJM-A9'], status: '신청', createdAt: new Date(now - 3600000).toISOString() } },
]
const DEMO_AG = [
  { id: 'a1', col: 'agency', data: { company: '콜리컴퍼니', name: '이실장', phone: '010-5555-1234', startDate: '2027-02-03', startTime: '10:00', endTime: '18:00', roleSummary: ['의전 도우미 4명', '진행 요원 2명'], eventType: '시상식', status: '문의', createdAt: new Date(now - 7200000).toISOString() } },
]

export default function AdminInbox({ onOpen }) {
  const [user, setUser] = useState(DEMO ? { uid: 'demo' } : null)
  const [reqDocs, setReqDocs] = useState(null)    // null = 아직 못 읽음 / 권한 없음
  const [agencyDocs, setAgencyDocs] = useState(null)
  const [seen, setSeen] = useState({})

  useEffect(() => DEMO ? undefined : onAuthStateChanged(auth, u => setUser(u || null)), [])

  useEffect(() => {
    if (!DEMO) return
    setSeen({ req: [], agency: [] })
    setReqDocs(DEMO_REQ.slice(1)); setAgencyDocs(DEMO_AG)
    // 실시간 도착 흉내: 5초 뒤 견적 문의 1건 추가
    const t = setTimeout(() => setReqDocs(DEMO_REQ), 5000)
    return () => clearTimeout(t)
  }, [])

  useEffect(() => {
    if (DEMO) return
    if (!user) { setReqDocs(null); setAgencyDocs(null); return }
    setSeen(loadSeen(user.uid))
    const u1 = onSnapshot(collection(db, 'requests'),
      snap => setReqDocs(snap.docs.map(d => ({ id: d.id, col: 'req', data: d.data() }))),
      () => setReqDocs(null)) // 권한 없음(에이전시 전용 계정) → 예약 알림 없음
    const u2 = onSnapshot(collection(db, 'agency_requests'),
      snap => setAgencyDocs(snap.docs.map(d => ({ id: d.id, col: 'agency', data: d.data() }))),
      () => setAgencyDocs(null))
    return () => { u1(); u2() }
  }, [user])

  // 처음 켜질 때: 이미 있던 문의는 모두 읽음으로 기록
  useEffect(() => {
    if (!user) return
    let changed = false
    const next = { ...seen }
    if (reqDocs && !next.req) { next.req = reqDocs.map(x => x.id); changed = true }
    if (agencyDocs && !next.agency) { next.agency = agencyDocs.map(x => x.id); changed = true }
    if (changed) { setSeen(next); if (!DEMO) saveSeen(user.uid, next) }
  }, [user, reqDocs, agencyDocs, seen])

  const unseen = useMemo(() => {
    const out = []
    const reqSeen = new Set(seen.req || [])
    const agSeen = new Set(seen.agency || [])
    if (reqDocs && seen.req) for (const x of reqDocs) {
      if (reqSeen.has(x.id) || x.data.manual || x.data.status === '취소') continue
      out.push(x)
    }
    if (agencyDocs && seen.agency) for (const x of agencyDocs) {
      if (agSeen.has(x.id) || x.data.status === '취소') continue
      out.push(x)
    }
    return out.sort((a, b) => new Date(b.data.createdAt || 0) - new Date(a.data.createdAt || 0))
  }, [reqDocs, agencyDocs, seen])

  const markSeen = items => {
    if (!user || !items.length) return
    const next = { ...seen, req: [...(seen.req || [])], agency: [...(seen.agency || [])] }
    for (const x of items) next[x.col].push(x.id)
    // 지워진 문의 ID는 정리 (저장 공간 유지)
    if (reqDocs) { const live = new Set(reqDocs.map(x => x.id)); next.req = next.req.filter(id => live.has(id)) }
    if (agencyDocs) { const live = new Set(agencyDocs.map(x => x.id)); next.agency = next.agency.filter(id => live.has(id)) }
    setSeen(next); if (!DEMO) saveSeen(user.uid, next)
  }

  if (!user || unseen.length === 0) return null

  const shown = unseen.slice(0, 4)
  const more = unseen.length - shown.length
  return (
    <div role="alert" style={{ position: 'fixed', top: 'calc(env(safe-area-inset-top, 0px) + 10px)', left: 0, right: 0, zIndex: 10050, display: 'flex', justifyContent: 'center', padding: '0 10px', pointerEvents: 'none' }}>
      <div style={{ width: '100%', maxWidth: 520, background: '#111', color: '#fff', borderRadius: 14, boxShadow: '0 10px 34px rgba(0,0,0,.35)', padding: '14px 14px 12px', pointerEvents: 'auto', fontFamily: "'Noto Sans KR', sans-serif", maxHeight: '80vh', overflow: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <span style={{ fontSize: 18 }}>🔔</span>
          <b style={{ fontSize: 15 }}>새 문의 {unseen.length}건</b>
        </div>
        {shown.map(x => {
          const s = summaryOf(x)
          return (
            <button key={x.col + x.id} onClick={() => { markSeen([x]); if (!DEMO) onOpen?.(x.col, x.id) }}
              style={{ display: 'block', width: '100%', textAlign: 'left', background: 'rgba(255,255,255,.08)', border: 'none', borderRadius: 10, padding: '10px 12px', marginBottom: 8, color: '#fff', cursor: 'pointer', fontFamily: 'inherit' }}>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
                <span style={{ fontSize: 11, background: '#fff', color: '#111', borderRadius: 4, padding: '1px 6px', fontWeight: 700 }}>{labelOf(x)}</span>
                <b>{s.who || '(이름 없음)'}</b>
                {s.date && <span style={{ color: '#cfcfcf' }}>· {s.date}</span>}
              </div>
              {s.phone && <div style={{ fontSize: 12, color: '#cfcfcf', marginTop: 3 }}>📞 {s.phone}</div>}
              {s.text && <div style={{ fontSize: 12, color: '#e6e6e6', marginTop: 3, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', whiteSpace: 'pre-wrap' }}>{s.text}</div>}
              <div style={{ fontSize: 11, color: '#9a9a9a', marginTop: 4 }}>눌러서 자세히 보기 →</div>
            </button>
          )
        })}
        {more > 0 && <div style={{ fontSize: 12, color: '#cfcfcf', margin: '2px 2px 8px' }}>외 {more}건 더 있어요</div>}
        <button onClick={() => markSeen(unseen)}
          style={{ width: '100%', background: '#fff', color: '#111', border: 'none', borderRadius: 10, padding: '11px', fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
          확인
        </button>
      </div>
    </div>
  )
}
