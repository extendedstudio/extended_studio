import { useEffect, useMemo, useState } from 'react'
import { auth } from './firebase'

// 문의 보관함 (관리자 화면 탭)
// - 손님이 앱 폼으로 보낸 신청 내용(장비 예약·행사 견적·인력 섭외)만, 처음 들어온 글 그대로 모아 보여 줌
// - 예약 목록에서 고치거나 지워도 여기 내용은 남음 (서버 /api/inquiries 가 따로 복사해 둠)
// - 여기서는 지우기·고치기 없음. 엑셀(CSV)로 내려받기 가능

const KINDS = [
  { key: 'all', label: '전체' },
  { key: 'equipment', label: '장비 예약' },
  { key: 'quote', label: '행사 견적' },
  { key: 'agency', label: '인력 섭외' },
]
const KIND_COLOR = { equipment: '#2563eb', quote: '#ea580c', agency: '#7c3aed' }

const kst = iso => {
  if (!iso) return ''
  const t = new Date(new Date(iso).getTime() + 9 * 3600 * 1000)
  if (isNaN(t)) return ''
  const p = n => String(n).padStart(2, '0')
  return `${t.getUTCFullYear()}.${p(t.getUTCMonth() + 1)}.${p(t.getUTCDate())} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}`
}

// 미리보기 주소(deploy-preview)에서만 ?archiveDemo=1 로 예시 목록을 볼 수 있음 (실제 앱 주소에서는 꺼짐)
export const ARCHIVE_DEMO = (() => {
  try { return location.hostname.includes('deploy-preview') && new URLSearchParams(location.search).has('archiveDemo') } catch { return false }
})()
const DEMO_ITEMS = [
  { id: 'requests_d1', kind: 'quote', label: '행사 견적 문의', name: '김담당', company: '무신사', phone: '010-1234-5678', createdAt: '2026-12-20T07:12:00Z', eventDate: '2027-01-15 ~ 2027-01-16', inList: true,
    text: '회사: 무신사\n담당자: 김담당\n연락처: 010-1234-5678\n이메일: test@example.com\n행사명: 성수 팝업 오픈 파티\n행사 유형: 브랜드 팝업\n날짜: 2027-01-15 ~ 2027-01-16\n장소: 성수동\n공연장 대략 평수: 약 80평\n실내/야외: 실내\n예상 인원: 200명\n예산: 300만 원\n필요한 것: 스피커, DJ 장비, 마이크\n메모: 오프닝 때 MC 마이크 2개 필요해요' },
  { id: 'requests_d2', kind: 'equipment', label: '장비 예약 문의', name: '홍길동', company: '', phone: '010-9876-5432', createdAt: '2026-12-19T13:40:00Z', eventDate: '2026-12-24 ~ 2026-12-25', total: 590000, inList: false,
    text: '이름: 홍길동\n연락처: 010-9876-5432\n대여 기간: 2026-12-24 ~ 2026-12-25 (2일)\n행사 유형: 파티\n장비:\n- JBL 8340A ×2 (100,000원)\n- Pioneer CDJ-3000 ×2 (150,000원)\n- DJM-A9 (150,000원)\n추가 서비스: 설치·철수 200,000원\n합계: 590,000원 (VAT 별도)\n메모: 크리스마스 홈파티입니다' },
  { id: 'agency_requests_d3', kind: 'agency', label: '인력 섭외 문의', name: '이실장', company: '콜리컴퍼니', phone: '010-5555-1234', createdAt: '2026-12-18T02:05:00Z', eventDate: '2027-02-03 10:00~18:00', inList: true,
    text: '회사: 콜리컴퍼니\n담당자: 이실장\n연락처: 010-5555-1234\n행사 유형: 시상식\n일시: 2027-02-03 10:00~18:00\n장소: 여의도\n필요 인력: 의전 도우미 4명, 진행 요원 2명 (총 6명)\n복장: 블랙 정장' },
]

const csvCell = v => `"${String(v ?? '').replace(/"/g, '""')}"`
function downloadCsv(items) {
  const head = ['접수 일시', '종류', '이름', '회사', '연락처', '이메일', '행사 날짜', '합계(원)', '신청 내용', '예약 목록에 있음']
  const rows = items.map(x => [kst(x.createdAt), x.label, x.name, x.company, x.phone, x.email, x.eventDate, x.total || '', x.text, x.inList ? 'O' : 'X'])
  const csv = '\ufeff' + [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  const t = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)
  a.href = url; a.download = `익스텐디드 문의 보관함 ${t}.csv`
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export default function InquiryArchive({ demo = false }) {
  const [items, setItems] = useState(null)
  const [err, setErr] = useState(null)
  const [loading, setLoading] = useState(true)
  const [kind, setKind] = useState('all')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(null)
  const [copied, setCopied] = useState(null)

  const load = async () => {
    setLoading(true); setErr(null)
    if (demo) { setItems(DEMO_ITEMS); setLoading(false); return }
    try {
      const token = await auth.currentUser?.getIdToken()
      const r = await fetch('/api/inquiries', { headers: { Authorization: `Bearer ${token || ''}` } })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || `오류 (${r.status})`)
      setItems(j.items || [])
    } catch (e) {
      setErr(e.message)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { load() }, [])

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (items || []).filter(x => (kind === 'all' || x.kind === kind) &&
      (!s || [x.name, x.company, x.phone, x.text].some(v => String(v || '').toLowerCase().includes(s))))
  }, [items, kind, q])

  const copy = async x => {
    try { await navigator.clipboard.writeText(x.text); setCopied(x.id); setTimeout(() => setCopied(null), 1500) } catch { alert('복사하지 못했어요') }
  }

  const btn = { padding: '8px 14px', fontSize: 12, fontWeight: 700, borderRadius: 8, cursor: 'pointer', border: '1px solid #e4e4e2', background: '#fff', color: '#111', fontFamily: 'inherit' }

  return (
    <div style={{ marginTop: 8 }}>
      <div style={{ fontSize: 12, color: '#6f6f6f', lineHeight: 1.6, marginBottom: 12 }}>
        손님이 앱에서 보낸 신청 내용만 처음 들어온 그대로 모아 둔 곳이에요. 예약 목록에서 고치거나 지워도 여기는 그대로 남아요.
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        {KINDS.map(k => {
          const n = k.key === 'all' ? (items || []).length : (items || []).filter(x => x.kind === k.key).length
          return (
            <button key={k.key} onClick={() => setKind(k.key)} style={{ ...btn, background: kind === k.key ? '#111' : '#fff', color: kind === k.key ? '#fff' : '#555', borderColor: kind === k.key ? '#111' : '#e4e4e2' }}>
              {k.label} {n}
            </button>
          )
        })}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="이름·연락처·내용 검색"
          style={{ flex: '1 1 180px', minWidth: 0, padding: '10px 12px', fontSize: 14, borderRadius: 8, border: '1px solid #e4e4e2', fontFamily: 'inherit', outline: 'none' }} />
        <button onClick={() => downloadCsv(shown)} disabled={!shown.length} style={{ ...btn, opacity: shown.length ? 1 : 0.4 }}>⬇ 엑셀로 내려받기</button>
        <button onClick={load} style={btn}>↻ 새로고침</button>
      </div>

      {loading ? (
        <div style={{ color: '#6f6f6f', textAlign: 'center', padding: 50 }}>불러오는 중...</div>
      ) : err ? (
        <div style={{ border: '1px solid #ef4444', borderRadius: 8, padding: 18, fontSize: 13 }}>
          <b>⚠ 보관함을 불러오지 못했어요</b>
          <div style={{ marginTop: 6, wordBreak: 'break-word' }}>{err}</div>
        </div>
      ) : shown.length === 0 ? (
        <div style={{ color: '#6f6f6f', textAlign: 'center', padding: 50 }}>{(items || []).length ? '찾는 문의가 없어요' : '아직 보관된 문의가 없어요'}</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {shown.map(x => {
            const isOpen = open === x.id
            return (
              <div key={x.id} onClick={() => setOpen(isOpen ? null : x.id)}
                style={{ background: '#fff', border: `1px solid ${isOpen ? '#111' : '#eeeeec'}`, borderRadius: 12, padding: '14px 16px', cursor: 'pointer' }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 12, color: '#6f6f6f' }}>
                  <span style={{ background: KIND_COLOR[x.kind] || '#666', color: '#fff', borderRadius: 4, padding: '2px 7px', fontWeight: 700, fontSize: 11 }}>{x.label}</span>
                  <span>접수 {kst(x.createdAt)}</span>
                  {!x.inList && <span style={{ color: '#b45309' }}>· 예약 목록에서는 지워짐</span>}
                </div>
                <div style={{ marginTop: 6, fontSize: 15, fontWeight: 700, color: '#111' }}>
                  {x.company ? `${x.company} · ` : ''}{x.name || '(이름 없음)'}
                  {x.phone && <a href={`tel:${x.phone}`} onClick={e => e.stopPropagation()} style={{ marginLeft: 8, fontWeight: 400, fontSize: 13, color: '#2563eb', textDecoration: 'none' }}>{x.phone}</a>}
                </div>
                {x.eventDate && <div style={{ fontSize: 13, color: '#333', marginTop: 2 }}>📅 {x.eventDate}{x.total > 0 ? ` · ${x.total.toLocaleString('ko-KR')}원` : ''}</div>}
                <div style={{ marginTop: 8, fontSize: 13, color: '#1a1a1a', whiteSpace: 'pre-wrap', lineHeight: 1.6, ...(isOpen ? {} : { display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }) }}>{x.text}</div>
                {isOpen ? (
                  <div style={{ marginTop: 10 }}>
                    <button onClick={e => { e.stopPropagation(); copy(x) }} style={btn}>{copied === x.id ? '✓ 복사됨' : '📋 신청 내용 복사'}</button>
                  </div>
                ) : (
                  <div style={{ fontSize: 11, color: '#9a9a9a', marginTop: 6 }}>눌러서 전체 보기</div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
