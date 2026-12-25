import { useEffect, useMemo, useRef, useState } from 'react'

// 관리자 "견적 만들기" (2026-12-25 준 요청)
// - 카톡·전화 등 앱 밖으로 온 문의도 앱 장비 목록에서 골라 담아 바로 견적서를 뽑음
// - 할인율은 음향 장비(스피커·DJ 장비·마이크·콘솔·조명 등)에만 적용. 인건비·스텝·설치/철수·퀵비·기타에는 적용 안 함
// - 부가세(10%)는 할인 뒤 금액(공급가액)에 붙임
// - 공급자 정보와 저장한 견적은 이 기기(브라우저)에만 저장 (서버 저장 없음)

const LS_SUPPLIER = 'quote_supplier_v1'
const LS_CURRENT = 'quote_current_v1'
const LS_SAVED = 'quote_saved_v1'
const VAT_RATE = 0.1

const won = n => `${Math.round(Number(n) || 0).toLocaleString('ko-KR')}원`
const num = n => Math.round(Number(n) || 0).toLocaleString('ko-KR')
const kstNow = () => new Date(Date.now() + 9 * 3600 * 1000)
const kstToday = () => kstNow().toISOString().slice(0, 10)
const uid = () => Math.random().toString(36).slice(2, 9)

// 시작일~종료일 → 총 일수 (당일 = 1일)
export function quoteDays(s, e) {
  if (!s) return 1
  const a = new Date(s), b = new Date(e || s)
  if (isNaN(a) || isNaN(b)) return 1
  const d = Math.round((b - a) / 86400000) + 1
  return d > 0 ? d : 1
}

// 금액 → 한글 (예: 1,234,000 → 일백이십삼만사천)
function koreanAmount(n) {
  n = Math.floor(Math.abs(Number(n) || 0))
  if (!n) return '영'
  const digits = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구']
  const small = ['', '십', '백', '천']
  const big = ['', '만', '억', '조']
  let out = '', i = 0
  while (n > 0) {
    const chunk = n % 10000
    if (chunk) {
      let s = ''
      String(chunk).padStart(4, '0').split('').forEach((c, j) => {
        const d = +c
        if (d) s += digits[d] + small[3 - j]
      })
      out = s + big[i] + out
    }
    n = Math.floor(n / 10000); i++
  }
  return out
}

// 인건비·기타 빠른 추가 (금액은 앱 예약 화면 기준, 준님 확인값)
export const SERVICE_PRESETS = [
  { name: '음향 오퍼레이터', price: 500000, perDay: true, unit: '명' },
  { name: '스텝', price: 200000, perDay: true, unit: '명' },
  { name: '설치 / 철수', price: 200000, perDay: false, unit: '식' },
  { name: '퀵 운송비 (서울 왕복)', price: 80000, perDay: false, unit: '회' },
  { name: '기타', price: 0, perDay: false, unit: '식' },
]
// 같이 나가야 하는 인건비 (패키지를 담으면 자동으로 한 줄 추가, 지울 수 있음)
const AUTO_SERVICES = {
  'DJ FULL SET': { name: 'DJ FULL SET 스텝 2명 · 설치/철수', price: 400000, perDay: false, unit: '식' },
}

const emptyQuote = () => ({
  id: uid(),
  no: (() => { const t = kstNow().toISOString(); return `EX-${t.slice(2, 4)}${t.slice(5, 7)}${t.slice(8, 10)}-${t.slice(11, 13)}${t.slice(14, 16)}` })(),
  date: kstToday(),
  client: { company: '', name: '', phone: '', eventName: '', venue: '', area: '', startDate: '', endDate: '' },
  lines: [],         // { id, kind: 'gear'|'service', name, price, qty, days(null=행사 일수), perDay, unit }
  discount: 0,       // 장비 할인율 (%)
  note: '',
  source: '',        // 불러온 문의 설명
})

// 상호 기본값 (준, 2026-12-25)
const DEFAULT_COMPANY = 'EXTENDED STUDIO(익스텐디드 스튜디오)'
const OLD_DEFAULT_COMPANY = '익스텐디드 스튜디오 (EXTENDED STUDIO)'
const DEFAULT_SUPPLIER = { company: DEFAULT_COMPANY, ceo: '', bizNo: '', address: '', phone: '', email: '', bank: '' }

function loadJson(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v ?? fallback } catch { return fallback }
}
function saveJson(key, v) { try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* 저장 공간 부족 등은 무시 */ } }

// 합계 계산 (화면·견적서 공통)
export function calcQuote(q, withAddons = x => x) {
  const days = quoteDays(q.client.startDate, q.client.endDate)
  const dOf = l => (l.perDay ? (Number(l.days) > 0 ? Number(l.days) : days) : 1)
  const ownGear = q.lines.filter(l => l.kind === 'gear')
  // 8340A 전용 앰프 같은 필수 동반 장비를 붙임 (부모 줄의 일수를 따라감)
  const ownIds = new Set(ownGear.map(l => l.id))
  const gear = withAddons(ownGear).map(l => l.requiredBy && !ownIds.has(l.id)
    ? { id: `addon-${l.name}`, name: l.name, price: l.price || 0, qty: l.qty, requiredBy: l.requiredBy, kind: 'gear', perDay: true, unit: '대', days: ownGear.find(p => p.name === l.requiredBy)?.days ?? null, locked: true }
    : l.requiredBy ? { ...l, locked: true } : l)
  const services = q.lines.filter(l => l.kind === 'service')
  const amt = l => (Number(l.price) || 0) * (Number(l.qty) || 0) * dOf(l)
  const gearSum = gear.reduce((s, l) => s + amt(l), 0)
  const rate = Math.min(100, Math.max(0, Number(q.discount) || 0))
  const discountAmount = Math.round(gearSum * rate / 100)
  const gearNet = gearSum - discountAmount
  const serviceSum = services.reduce((s, l) => s + amt(l), 0)
  const supply = gearNet + serviceSum
  const vat = Math.round(supply * VAT_RATE)
  return { days, dOf, amt, gear, services, gearSum, rate, discountAmount, gearNet, serviceSum, supply, vat, total: supply + vat }
}

// 문의(예약 신청 문서) → 견적 초안
export function quoteFromRequest(r, { operatorFee = 500000, staffFee = 200000 } = {}) {
  const q = emptyQuote()
  const qd = r.quote || {}
  q.client = {
    company: qd.company || '',
    name: qd.name || r.name || '',
    phone: r.phone || '',
    eventName: qd.eventName || r.type || '',
    venue: qd.venue || r.venue || '',
    area: qd.area || r.area || '',
    startDate: qd.startDate || r.startDate || r.date || '',
    endDate: qd.endDate || r.endDate || r.startDate || r.date || '',
  }
  q.source = `${r.kind === 'quote' ? '행사 견적 문의' : '예약 문의'} · ${r.name || ''}`
  const lines = []
  if (Array.isArray(r.items) && r.items.length) {
    r.items.filter(i => !i.requiredBy).forEach(i => lines.push({ id: uid(), kind: 'gear', name: i.name, price: i.price || 0, qty: i.qty || 1, days: null, perDay: true, unit: '대' }))
  } else if (r.kind !== 'quote' && Array.isArray(r.gear)) {
    r.gear.forEach(g => lines.push({ id: uid(), kind: 'gear', name: g, price: 0, qty: r.qty?.[g] || 1, days: null, perDay: true, unit: '대' }))
  }
  if (r.rehearsalFee > 0) lines.push({ id: uid(), kind: 'gear', name: `리허설${r.rehearsalDate ? ` (${r.rehearsalDate})` : ''}`, price: r.rehearsalFee, qty: 1, days: null, perDay: false, unit: '회' })
  if (r.operatorFee > 0 || r.operator === 'yes') lines.push({ id: uid(), kind: 'service', name: '음향 오퍼레이터', price: operatorFee, qty: 1, days: null, perDay: true, unit: '명' })
  if (r.serviceBundleFee > 0) lines.push({ id: uid(), kind: 'service', name: 'DJ FULL SET 스텝 2명 · 설치/철수', price: r.serviceBundleFee, qty: 1, days: null, perDay: false, unit: '식' })
  if (r.installFee > 0) lines.push({ id: uid(), kind: 'service', name: '설치 / 철수', price: r.installFee, qty: 1, days: null, perDay: false, unit: '식' })
  const extraStaff = (Number(r.staffCount) || 0) - (r.serviceBundleFee > 0 ? (Number(r.staffRequired) || 0) : 0)
  if (r.staffFee > 0 && extraStaff > 0) lines.push({ id: uid(), kind: 'service', name: '스텝', price: staffFee, qty: extraStaff, days: null, perDay: true, unit: '명' })
  q.lines = lines
  q.discount = r.discountRate > 0 ? Math.round(r.discountRate * 100) : 0
  return q
}

// ─── 견적서 (A4 한 장 모양, 794px 폭) ─────────────────────
const C = { ink: '#111111', sub: '#555555', line: '#d9d9d6', soft: '#f4f4f3', accent: '#d0021b' }
export function QuoteSheet({ q, supplier, calc }) {
  const c = calc
  const cl = q.client
  const period = cl.startDate ? `${cl.startDate}${cl.endDate && cl.endDate !== cl.startDate ? ` ~ ${cl.endDate}` : ''} (${c.days}일)` : ''
  const th = { padding: '7px 6px', borderBottom: `1.5px solid ${C.ink}`, fontSize: 11, fontWeight: 700, textAlign: 'center', whiteSpace: 'nowrap' }
  const td = { padding: '7px 6px', borderBottom: `1px solid ${C.line}`, fontSize: 11.5, verticalAlign: 'top' }
  const r = { textAlign: 'right', whiteSpace: 'nowrap' }
  const ctr = { textAlign: 'center', whiteSpace: 'nowrap' }
  const info = (label, v) => v ? <div style={{ display: 'flex', gap: 8, fontSize: 12, lineHeight: 1.75 }}><span style={{ width: 64, color: C.sub, flexShrink: 0 }}>{label}</span><span style={{ fontWeight: 500 }}>{v}</span></div> : null
  let no = 0
  const row = (l) => (
    <tr key={l.id}>
      <td style={{ ...td, ...ctr, color: C.sub }}>{++no}</td>
      <td style={td}>{l.name}{l.locked ? <span style={{ color: C.sub, fontSize: 10 }}> (필수 동반)</span> : null}</td>
      <td style={{ ...td, ...r }}>{num(l.price)}</td>
      <td style={{ ...td, ...ctr }}>{l.qty}{l.unit ? ` ${l.unit}` : ''}</td>
      <td style={{ ...td, ...ctr }}>{l.perDay ? `${c.dOf(l)}일` : '-'}</td>
      <td style={{ ...td, ...r, fontWeight: 600 }}>{num(c.amt(l))}</td>
    </tr>
  )
  const sumRow = (label, v, opt = {}) => (
    <tr>
      <td colSpan={5} style={{ ...td, textAlign: 'right', color: opt.color || C.sub, fontWeight: opt.bold ? 700 : 500, background: opt.bg }}>{label}</td>
      <td style={{ ...td, ...r, color: opt.color || C.ink, fontWeight: 700, background: opt.bg }}>{v}</td>
    </tr>
  )
  const sup = supplier || {}
  return (
    <div style={{ width: 794, minHeight: 1123, background: '#fff', color: C.ink, padding: '52px 52px 40px', boxSizing: 'border-box', fontFamily: "'Pretendard', 'Noto Sans KR', 'Apple SD Gothic Neo', sans-serif" }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: `3px solid ${C.ink}`, paddingBottom: 14 }}>
        <div>
          <div style={{ fontSize: 34, fontWeight: 800, letterSpacing: '.5em' }}>견적서</div>
          <div style={{ fontSize: 11, letterSpacing: '.3em', color: C.sub, marginTop: 4 }}>QUOTATION</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <img src="/brand/logo-black.png" alt="EXTENDED STUDIO" crossOrigin="anonymous" style={{ height: 30, display: 'block', marginLeft: 'auto', marginBottom: 8 }} onError={e => { e.currentTarget.style.display = 'none' }} />
          <div style={{ fontSize: 11, color: C.sub }}>견적번호 {q.no}</div>
          <div style={{ fontSize: 11, color: C.sub }}>견적일 {q.date}</div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 24, marginTop: 20 }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 8 }}>{cl.company || cl.name || '고객'} <span style={{ fontSize: 13, fontWeight: 500 }}>귀하</span></div>
          {info('담당자', cl.company ? cl.name : '')}
          {info('연락처', cl.phone)}
          {info('행사명', cl.eventName)}
          {info('행사 일정', period)}
          {info('장소', cl.venue)}
          {info('공연장 평수', cl.area)}
        </div>
        <div style={{ width: 300, border: `1px solid ${C.line}`, borderRadius: 4, padding: '10px 14px', background: C.soft }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: C.sub, letterSpacing: '.2em', marginBottom: 4 }}>공급자</div>
          {info('상호', sup.company)}
          {info('대표자', sup.ceo)}
          {info('사업자번호', sup.bizNo)}
          {info('주소', sup.address)}
          {info('연락처', sup.phone)}
          {info('이메일', sup.email)}
        </div>
      </div>

      <div style={{ marginTop: 20, border: `2px solid ${C.ink}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px' }}>
        <div style={{ fontSize: 12.5, fontWeight: 600 }}>합계 금액 <span style={{ color: C.sub, fontWeight: 400 }}>(부가세 포함)</span>
          <div style={{ fontSize: 11, color: C.sub, fontWeight: 400, marginTop: 3 }}>일금 {koreanAmount(c.total)}원정</div>
        </div>
        <div style={{ fontSize: 24, fontWeight: 800 }}>₩ {num(c.total)}</div>
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 20 }}>
        <colgroup><col style={{ width: 34 }} /><col /><col style={{ width: 92 }} /><col style={{ width: 62 }} /><col style={{ width: 52 }} /><col style={{ width: 104 }} /></colgroup>
        <thead><tr><th style={th}>No</th><th style={{ ...th, textAlign: 'left' }}>품목</th><th style={th}>단가</th><th style={th}>수량</th><th style={th}>일수</th><th style={th}>금액</th></tr></thead>
        <tbody>
          {c.gear.length > 0 && <tr><td colSpan={6} style={{ ...td, fontWeight: 700, background: C.soft, fontSize: 11 }}>음향 장비</td></tr>}
          {c.gear.map(row)}
          {c.gear.length > 0 && sumRow('장비 소계', num(c.gearSum))}
          {c.gear.length > 0 && c.rate > 0 && sumRow(`장비 할인 (${c.rate}%)`, `- ${num(c.discountAmount)}`, { color: C.accent })}
          {c.services.length > 0 && <tr><td colSpan={6} style={{ ...td, fontWeight: 700, background: C.soft, fontSize: 11 }}>인건비 · 운송 · 기타</td></tr>}
          {c.services.map(row)}
          {c.services.length > 0 && sumRow('인건비 · 기타 소계', num(c.serviceSum))}
        </tbody>
      </table>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
        <table style={{ borderCollapse: 'collapse', width: 300 }}>
          <tbody>
            {[
              ['공급가액', num(c.supply)],
              ['부가세 (10%)', num(c.vat)],
            ].map(([k, v]) => <tr key={k}><td style={{ padding: '5px 8px', fontSize: 12, color: C.sub }}>{k}</td><td style={{ padding: '5px 8px', fontSize: 12, textAlign: 'right', fontWeight: 600 }}>{v}</td></tr>)}
            <tr><td style={{ padding: '8px', fontSize: 13, fontWeight: 800, borderTop: `1.5px solid ${C.ink}` }}>총 합계</td><td style={{ padding: '8px', fontSize: 15, textAlign: 'right', fontWeight: 800, borderTop: `1.5px solid ${C.ink}` }}>{won(c.total)}</td></tr>
          </tbody>
        </table>
      </div>

      <div style={{ marginTop: 22, fontSize: 11.5, color: C.sub, lineHeight: 1.75 }}>
        <div style={{ fontWeight: 700, color: C.ink, marginBottom: 2 }}>비고</div>
        {c.rate > 0 && <div>· 할인은 음향 장비 금액에만 적용되며, 인건비 · 설치/철수 · 운송비 · 기타 항목에는 적용되지 않습니다.</div>}
        <div>· 부가세는 할인 후 공급가액에 10%가 더해집니다.</div>
        {sup.bank && <div>· 입금 계좌: {sup.bank}</div>}
        {String(q.note || '').split('\n').filter(s => s.trim()).map((s, i) => <div key={i}>· {s.replace(/^[·\-•]\s*/, '')}</div>)}
      </div>

      <div style={{ marginTop: 36, paddingTop: 12, borderTop: `1px solid ${C.line}`, fontSize: 10, color: C.sub, display: 'flex', justifyContent: 'space-between' }}>
        <span>EXTENDED STUDIO · Sound Equipment Rental & Event Production</span>
        <span>{sup.phone || ''}</span>
      </div>
    </div>
  )
}

// ─── 파일 만들기 (화면 밖에 원래 크기로 그린 견적서를 찍음) ──────
async function sheetCanvas(el) {
  const { default: html2canvas } = await import('html2canvas')
  return html2canvas(el, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false, windowWidth: 900 })
}
async function shareOrDownload(blob, filename) {
  const file = new File([blob], filename, { type: blob.type })
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename })
      return 'shared'
    }
  } catch (e) { if (e?.name === 'AbortError') return 'cancelled' }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
  return 'downloaded'
}
async function makePdf(el) {
  const canvas = await sheetCanvas(el)
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' })
  const pageW = 210, pageH = 297
  const pagePx = Math.floor(canvas.width * pageH / pageW)
  for (let y = 0, page = 0; y < canvas.height; y += pagePx, page++) {
    const h = Math.min(pagePx, canvas.height - y)
    const part = document.createElement('canvas')
    part.width = canvas.width; part.height = h
    const ctx = part.getContext('2d')
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, part.width, h)
    ctx.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h)
    if (page > 0) pdf.addPage()
    pdf.addImage(part.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, pageW, h * pageW / canvas.width)
  }
  return pdf.output('blob')
}

// 미리보기 예시 (카톡 문의를 받아 만든다고 치고)
function demoQuote(groups) {
  const price = n => groups.flatMap(g => g.items).find(i => i.name === n)?.price || 0
  const q = emptyQuote()
  q.client = { company: '무신사', name: '김담당', phone: '010-1234-5678', eventName: '성수 팝업 오픈 파티', venue: '성수동 OO홀', area: '약 80평', startDate: '2027-01-15', endDate: '2027-01-16' }
  const g = (name, qty) => ({ id: uid(), kind: 'gear', name, price: price(name), qty, days: null, perDay: true, unit: '대' })
  q.lines = [g('JBL 8340A', 4), g('Pioneer CDJ-3000', 2), g('Sennheiser EW-D 835', 2),
    { id: uid(), kind: 'gear', name: '조명 무빙헤드 (직접 입력 예시)', price: 50000, qty: 4, days: null, perDay: true, unit: '대', custom: true },
    { id: uid(), kind: 'service', name: '음향 오퍼레이터', price: 500000, qty: 1, days: null, perDay: true, unit: '명' },
    { id: uid(), kind: 'service', name: '설치 / 철수', price: 200000, qty: 1, days: null, perDay: false, unit: '식' },
    { id: uid(), kind: 'service', name: '퀵 운송비 (서울 왕복)', price: 80000, qty: 1, days: null, perDay: false, unit: '회' }]
  q.discount = 30
  q.source = '미리보기 예시'
  return q
}

// ─── 편집 화면 ──────────────────────────────────────────
const box = { background: '#fff', border: '1px solid #e4e4e2', borderRadius: 10, padding: 16, marginBottom: 14 }
const h3 = { fontSize: 13, fontWeight: 800, letterSpacing: '.04em', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }
const inp = { width: '100%', boxSizing: 'border-box', padding: '9px 10px', border: '1px solid #e4e4e2', borderRadius: 6, fontSize: 14, fontFamily: 'inherit', background: '#fff', color: '#111' }
const lab = { fontSize: 11, color: '#555', display: 'block', marginBottom: 4 }
const chip = on => ({ padding: '6px 11px', borderRadius: 16, border: `1px solid ${on ? '#111' : '#e4e4e2'}`, background: on ? '#111' : '#fff', color: on ? '#fff' : '#333', fontSize: 12, cursor: 'pointer', fontWeight: 600, fontFamily: 'inherit' })
const smallBtn = { padding: '6px 10px', border: '1px solid #e4e4e2', background: '#fff', borderRadius: 6, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', color: '#111' }

export default function QuoteBuilder({ groups = [], withAddons, seed, onSeedUsed, demo = false }) {
  const [q, setQ] = useState(() => demo ? demoQuote(groups) : (loadJson(LS_CURRENT, null) || emptyQuote()))
  const [supplier, setSupplier] = useState(() => {
    const saved = loadJson(LS_SUPPLIER, {})
    // 예전 기본 상호가 그대로 저장돼 있으면 새 기본 상호로 바꿈 (직접 고친 상호는 그대로 둠)
    if (!saved.company || saved.company === OLD_DEFAULT_COMPANY) saved.company = DEFAULT_COMPANY
    return { ...DEFAULT_SUPPLIER, ...saved }
  })
  const [saved, setSaved] = useState(() => loadJson(LS_SAVED, []))
  const [showSupplier, setShowSupplier] = useState(false)
  const [showSaved, setShowSaved] = useState(false)
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState('')
  const [madeImg, setMadeImg] = useState('')
  const [msg, setMsg] = useState('')
  const [search, setSearch] = useState('')
  const [group, setGroup] = useState('')
  const sheetRef = useRef(null)

  // 문의에서 "견적서 만들기"로 넘어온 경우
  useEffect(() => {
    if (!seed) return
    setQ(seed)
    onSeedUsed && onSeedUsed()
    setMsg(`불러옴: ${seed.source || '문의'}`)
  }, [seed])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { saveJson(LS_CURRENT, q) }, [q])
  useEffect(() => { saveJson(LS_SUPPLIER, supplier) }, [supplier])
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(''), 3500); return () => clearTimeout(t) }, [msg])

  const calc = useMemo(() => calcQuote(q, withAddons), [q, withAddons])
  const setClient = (k, v) => setQ(x => ({ ...x, client: { ...x.client, [k]: v } }))
  const setLine = (id, patch) => setQ(x => ({ ...x, lines: x.lines.map(l => l.id === id ? { ...l, ...patch } : l) }))
  const removeLine = id => setQ(x => ({ ...x, lines: x.lines.filter(l => l.id !== id) }))
  const addGear = item => setQ(x => {
    const hit = x.lines.find(l => l.kind === 'gear' && l.name === item.name)
    let lines = hit
      ? x.lines.map(l => l === hit ? { ...l, qty: (Number(l.qty) || 0) + 1 } : l)
      : [...x.lines, { id: uid(), kind: 'gear', name: item.name, price: item.price || 0, qty: 1, days: null, perDay: true, unit: '대' }]
    const auto = AUTO_SERVICES[item.name]
    if (auto && !lines.some(l => l.kind === 'service' && l.name === auto.name)) lines = [...lines, { id: uid(), kind: 'service', qty: 1, days: null, ...auto }]
    return { ...x, lines }
  })
  const addCustomGear = () => setQ(x => ({ ...x, lines: [...x.lines, { id: uid(), kind: 'gear', name: '', price: 0, qty: 1, days: null, perDay: true, unit: '대', custom: true }] }))
  const addService = p => setQ(x => ({ ...x, lines: [...x.lines, { id: uid(), kind: 'service', name: p.name === '기타' ? '' : p.name, price: p.price, qty: 1, days: null, perDay: p.perDay, unit: p.unit, custom: p.name === '기타' }] }))

  const newQuote = () => {
    if (q.lines.length && !confirm('지금 견적을 비우고 새로 시작할까요? (저장 안 한 내용은 사라져요)')) return
    setQ(emptyQuote())
  }
  const saveQuote = (silent) => {
    const label = q.client.company || q.client.name || '이름 없음'
    const item = { id: q.id, savedAt: new Date().toISOString(), label, total: calc.total, q }
    const next = [item, ...saved.filter(s => s.id !== q.id)].slice(0, 30)
    setSaved(next); saveJson(LS_SAVED, next)
    if (!silent) setMsg('이 기기에 저장했어요')
  }
  const fileBase = () => `견적서_${(q.client.company || q.client.name || '고객').replace(/[\\/:*?"<>|]/g, '')}_${q.date}`
  const exportFile = async (type) => {
    if (!sheetRef.current) return
    setBusy(type)
    try {
      saveQuote(true)
      let blob
      if (type === 'pdf') blob = await makePdf(sheetRef.current)
      else {
        const canvas = await sheetCanvas(sheetRef.current)
        blob = await new Promise(ok => canvas.toBlob(ok, 'image/png'))
        if (demo) setMadeImg(canvas.toDataURL('image/png'))
      }
      const res = await shareOrDownload(blob, `${fileBase()}.${type === 'pdf' ? 'pdf' : 'png'}`)
      if (res !== 'cancelled') setMsg(res === 'shared' ? '공유 창을 열었어요' : '파일을 내려받았어요')
    } catch (e) {
      console.error(e)
      alert('파일 만들기 실패: ' + (e?.message || ''))
    } finally { setBusy('') }
  }

  // 장비 목록 (검색·분류)
  const catalog = useMemo(() => {
    const s = search.trim().toLowerCase()
    return groups
      .filter(g => !group || g.label === group)
      .map(g => ({ ...g, items: g.items.filter(i => !s || i.name.toLowerCase().includes(s)) }))
      .filter(g => g.items.length)
  }, [groups, group, search])

  const lineRow = (l) => {
    const locked = l.locked
    return (
      <div key={l.id} style={{ borderBottom: '1px solid #f0f0ee', padding: '10px 0' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {l.custom
            ? <input style={{ ...inp, flex: 1, padding: '7px 9px' }} value={l.name} placeholder={l.kind === 'gear' ? '장비 이름 (예: 조명 무빙헤드)' : '항목 이름'} onChange={e => setLine(l.id, { name: e.target.value })} />
            : <div style={{ flex: 1, fontSize: 13, fontWeight: 600 }}>{l.name}{locked && <span style={{ color: '#d0021b', fontSize: 11, fontWeight: 700 }}> · {l.requiredBy} 필수 동반</span>}</div>}
          {!locked && <button onClick={() => removeLine(l.id)} style={{ ...smallBtn, color: '#ef4444', borderColor: '#fecaca' }} aria-label="빼기">✕</button>}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1.4fr .8fr .8fr 1.2fr', gap: 6, marginTop: 6, alignItems: 'end' }}>
          <div><span style={lab}>단가(원)</span><input style={{ ...inp, padding: '7px 8px' }} inputMode="numeric" disabled={locked} value={l.price ? num(l.price) : ''} placeholder="0" onChange={e => setLine(l.id, { price: Number(e.target.value.replace(/[^\d]/g, '')) || 0 })} /></div>
          <div><span style={lab}>수량</span><input style={{ ...inp, padding: '7px 8px' }} inputMode="numeric" disabled={locked} value={l.qty} onChange={e => setLine(l.id, { qty: Number(e.target.value.replace(/[^\d]/g, '')) || 0 })} /></div>
          <div><span style={lab}>{l.perDay ? '일수' : '단위'}</span>
            {l.perDay
              ? <input style={{ ...inp, padding: '7px 8px' }} inputMode="numeric" disabled={locked} value={l.days ?? ''} placeholder={String(calc.days)} onChange={e => { const v = e.target.value.replace(/[^\d]/g, ''); setLine(l.id, { days: v ? Number(v) : null }) }} />
              : <div style={{ fontSize: 12, color: '#555', padding: '8px 2px' }}>1{l.unit || '식'}</div>}
          </div>
          <div style={{ textAlign: 'right', fontSize: 13, fontWeight: 700, paddingBottom: 8 }}>{won(calc.amt(l))}</div>
        </div>
        {l.kind === 'service' && !locked && (
          <label style={{ fontSize: 11, color: '#555', display: 'inline-flex', gap: 5, alignItems: 'center', marginTop: 4 }}>
            <input type="checkbox" checked={!!l.perDay} onChange={e => setLine(l.id, { perDay: e.target.checked })} /> 일당 (일수 곱하기)
          </label>
        )}
      </div>
    )
  }

  return (
    <div>
      {msg && <div style={{ position: 'sticky', top: 8, zIndex: 5, background: '#111', color: '#fff', padding: '9px 14px', borderRadius: 8, fontSize: 13, marginBottom: 10 }}>{msg}</div>}
      {demo && <div style={{ ...box, background: '#fff8e1', borderColor: '#f5d77a', fontSize: 12 }}>미리보기 예시 화면이에요. 실제 앱에서는 관리자 로그인 뒤 "🧾 견적 만들기" 탭에 있어요.</div>}

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        <button style={smallBtn} onClick={newQuote}>＋ 새 견적</button>
        <button style={smallBtn} onClick={() => saveQuote(false)}>💾 저장</button>
        <button style={smallBtn} onClick={() => setShowSaved(v => !v)}>📂 저장한 견적 {saved.length ? `(${saved.length})` : ''}</button>
        <button style={smallBtn} onClick={() => setShowSupplier(v => !v)}>🏢 공급자 정보</button>
      </div>
      {q.source && <div style={{ fontSize: 12, color: '#555', marginBottom: 10 }}>📥 {q.source}에서 불러온 견적이에요. 금액은 확인하고 고쳐 주세요.</div>}

      {showSaved && (
        <div style={box}>
          <div style={h3}>저장한 견적 <span style={{ fontWeight: 400, fontSize: 11, color: '#777' }}>· 이 기기에만 저장돼요 (최근 30개)</span></div>
          {saved.length === 0 && <div style={{ fontSize: 12, color: '#777' }}>아직 없어요</div>}
          {saved.map(s => (
            <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0', borderBottom: '1px solid #f0f0ee' }}>
              <div style={{ flex: 1, fontSize: 13 }}><b>{s.label}</b> <span style={{ color: '#777', fontSize: 11 }}>{s.q?.no} · {won(s.total)}</span></div>
              <button style={smallBtn} onClick={() => { setQ(s.q); setShowSaved(false); setMsg(`${s.label} 견적을 열었어요`) }}>열기</button>
              <button style={{ ...smallBtn, color: '#ef4444' }} onClick={() => { if (!confirm(`${s.label} 견적을 목록에서 지울까요?`)) return; const n = saved.filter(x => x.id !== s.id); setSaved(n); saveJson(LS_SAVED, n) }}>지우기</button>
            </div>
          ))}
        </div>
      )}

      {showSupplier && (
        <div style={box}>
          <div style={h3}>공급자 정보 <span style={{ fontWeight: 400, fontSize: 11, color: '#777' }}>· 한 번 적으면 이 기기에 저장돼요</span></div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px,1fr))', gap: 10 }}>
            {[['company', '상호'], ['ceo', '대표자'], ['bizNo', '사업자등록번호'], ['phone', '연락처'], ['email', '이메일'], ['address', '주소'], ['bank', '입금 계좌 (비고에 표시)']].map(([k, t]) => (
              <div key={k}><span style={lab}>{t}</span><input style={inp} value={supplier[k] || ''} onChange={e => setSupplier(s => ({ ...s, [k]: e.target.value }))} /></div>
            ))}
          </div>
        </div>
      )}

      <div style={box}>
        <div style={h3}>고객 · 행사</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px,1fr))', gap: 10 }}>
          <div><span style={lab}>회사 / 브랜드</span><input style={inp} value={q.client.company} onChange={e => setClient('company', e.target.value)} /></div>
          <div><span style={lab}>담당자</span><input style={inp} value={q.client.name} onChange={e => setClient('name', e.target.value)} /></div>
          <div><span style={lab}>연락처</span><input style={inp} type="tel" value={q.client.phone} onChange={e => setClient('phone', e.target.value)} /></div>
          <div><span style={lab}>행사명</span><input style={inp} value={q.client.eventName} onChange={e => setClient('eventName', e.target.value)} /></div>
          <div><span style={lab}>장소</span><input style={inp} value={q.client.venue} onChange={e => setClient('venue', e.target.value)} /></div>
          <div><span style={lab}>공연장 대략 평수</span><input style={inp} value={q.client.area} placeholder="예: 약 100평" onChange={e => setClient('area', e.target.value)} /></div>
          <div><span style={lab}>시작일</span><input style={inp} type="date" value={q.client.startDate} onChange={e => { const v = e.target.value; setQ(x => ({ ...x, client: { ...x.client, startDate: v, endDate: (!x.client.endDate || x.client.endDate < v) ? v : x.client.endDate } })) }} /></div>
          <div><span style={lab}>종료일</span><input style={inp} type="date" value={q.client.endDate} min={q.client.startDate || undefined} onChange={e => setClient('endDate', e.target.value)} /></div>
        </div>
        <div style={{ fontSize: 12, color: '#555', marginTop: 8 }}>행사 일수 <b>{calc.days}일</b> · 장비와 일당 항목에 이 일수가 들어가요 (줄마다 바꿀 수 있어요)</div>
      </div>

      <div style={box}>
        <div style={h3}>음향 장비 담기 <span style={{ fontWeight: 400, fontSize: 11, color: '#777' }}>· 할인 대상</span></div>
        <input style={{ ...inp, marginBottom: 8 }} value={search} placeholder="장비 이름 찾기 (예: 8340, CDJ)" onChange={e => setSearch(e.target.value)} />
        <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 6, marginBottom: 6 }}>
          <button style={chip(!group)} onClick={() => setGroup('')}>전체</button>
          {groups.map(g => <button key={g.label} style={{ ...chip(group === g.label), whiteSpace: 'nowrap' }} onClick={() => setGroup(group === g.label ? '' : g.label)}>{g.label}</button>)}
        </div>
        <div style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid #f0f0ee', borderRadius: 8 }}>
          {catalog.map(g => (
            <div key={g.label}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#777', padding: '8px 10px 4px', background: '#fafaf9', position: 'sticky', top: 0 }}>{g.label}</div>
              {g.items.map(i => {
                const inQ = q.lines.find(l => l.kind === 'gear' && l.name === i.name)
                return (
                  <button key={i.name} onClick={() => addGear(i)} style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 8, padding: '8px 10px', border: 'none', borderTop: '1px solid #f4f4f3', background: inQ ? '#f4f4f3' : '#fff', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', color: '#111' }}>
                    {i.img ? <img src={i.img} alt="" loading="lazy" style={{ width: 30, height: 30, objectFit: 'contain', flexShrink: 0 }} onError={e => { e.currentTarget.style.visibility = 'hidden' }} /> : <span style={{ width: 30 }} />}
                    <span style={{ flex: 1, fontSize: 13 }}>{i.name}</span>
                    <span style={{ fontSize: 12, color: '#555' }}>{i.price ? won(i.price) : '가격 없음'}</span>
                    <span style={{ fontSize: 12, fontWeight: 800, minWidth: 40, textAlign: 'right' }}>{inQ ? `✓ ${inQ.qty}` : '＋'}</span>
                  </button>
                )
              })}
            </div>
          ))}
          {catalog.length === 0 && <div style={{ padding: 14, fontSize: 12, color: '#777' }}>찾는 장비가 없어요. 아래 "직접 입력"으로 넣어 주세요.</div>}
        </div>
        <button style={{ ...smallBtn, marginTop: 8 }} onClick={addCustomGear}>＋ 장비 직접 입력 (조명 등 목록에 없는 것)</button>
        <div style={{ marginTop: 6 }}>
          {calc.gear.length === 0 && <div style={{ fontSize: 12, color: '#777', padding: '8px 0' }}>담은 장비가 없어요</div>}
          {calc.gear.map(lineRow)}
        </div>
      </div>

      <div style={box}>
        <div style={h3}>인건비 · 운송 · 기타 <span style={{ fontWeight: 400, fontSize: 11, color: '#777' }}>· 할인 안 됨</span></div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {SERVICE_PRESETS.map(p => <button key={p.name} style={chip(false)} onClick={() => addService(p)}>＋ {p.name}{p.price ? ` ${num(p.price)}${p.perDay ? '/일' : ''}` : ''}</button>)}
        </div>
        <div style={{ marginTop: 6 }}>
          {calc.services.length === 0 && <div style={{ fontSize: 12, color: '#777', padding: '8px 0' }}>아직 없어요</div>}
          {calc.services.map(lineRow)}
        </div>
      </div>

      <div style={box}>
        <div style={h3}>장비 할인율</div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <input style={{ ...inp, width: 90 }} inputMode="decimal" value={q.discount || ''} placeholder="0" onChange={e => setQ(x => ({ ...x, discount: Math.min(100, Number(e.target.value.replace(/[^\d.]/g, '')) || 0) }))} />
          <span style={{ fontSize: 14, fontWeight: 700 }}>%</span>
          {[0, 10, 20, 30, 50].map(v => <button key={v} style={chip(Number(q.discount) === v)} onClick={() => setQ(x => ({ ...x, discount: v }))}>{v ? `${v}%` : '없음'}</button>)}
        </div>
        <div style={{ fontSize: 12, color: '#555', marginTop: 8 }}>음향 장비 금액에만 적용돼요. 인건비 · 설치/철수 · 퀵비 · 기타는 그대로예요.</div>
      </div>

      <div style={box}>
        <div style={h3}>비고 <span style={{ fontWeight: 400, fontSize: 11, color: '#777' }}>· 견적서 아래에 한 줄씩 들어가요</span></div>
        <textarea style={{ ...inp, minHeight: 70, resize: 'vertical' }} value={q.note} placeholder="예: 견적 유효기간 2주 / 리허설 별도 협의" onChange={e => setQ(x => ({ ...x, note: e.target.value }))} />
      </div>

      <div style={box}>
        <div style={h3}>합계</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 3, fontSize: 13 }}>
          <span style={{ color: '#555' }}>장비 소계</span><span>{won(calc.gearSum)}</span>
          {calc.rate > 0 && <><span style={{ color: '#d0021b' }}>장비 할인 {calc.rate}%</span><span style={{ color: '#d0021b' }}>- {won(calc.discountAmount)}</span></>}
          <span style={{ color: '#555' }}>인건비 · 기타</span><span>{won(calc.serviceSum)}</span>
          <span style={{ color: '#555' }}>공급가액</span><span>{won(calc.supply)}</span>
          <span style={{ color: '#555' }}>부가세 10%</span><span>{won(calc.vat)}</span>
          <b style={{ fontSize: 15 }}>총 합계</b><b style={{ fontSize: 15 }}>{won(calc.total)}</b>
        </div>
      </div>

      {/* 아래에 붙어 있는 짧은 바: 총액 + 견적서 버튼 */}
      <div style={{ position: 'sticky', bottom: 8, zIndex: 4, background: '#fff', border: '1px solid #111', borderRadius: 10, padding: '10px 12px', boxShadow: '0 6px 24px rgba(0,0,0,.12)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: 13 }}>
          <span style={{ color: '#555' }}>총 합계 <span style={{ fontSize: 11 }}>(VAT 포함{calc.rate > 0 ? ` · 장비 ${calc.rate}% 할인` : ''})</span></span>
          <b style={{ fontSize: 16 }}>{won(calc.total)}</b>
        </div>
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          <button onClick={() => setPreview(true)} style={{ ...smallBtn, flex: 1, padding: '10px', fontWeight: 700 }}>견적서 보기</button>
          <button disabled={!!busy} onClick={() => exportFile('pdf')} style={{ ...smallBtn, flex: 1, padding: '10px', fontWeight: 700, background: '#111', color: '#fff', borderColor: '#111' }}>{busy === 'pdf' ? '만드는 중…' : 'PDF 저장'}</button>
          <button disabled={!!busy} onClick={() => exportFile('png')} style={{ ...smallBtn, flex: 1, padding: '10px', fontWeight: 700 }}>{busy === 'png' ? '만드는 중…' : '이미지 저장'}</button>
        </div>
      </div>

      {/* 미리보기 주소에서만: 방금 만든 이미지를 화면에 띄워 확인 */}
      {demo && madeImg && <SheetPreview onClose={() => setMadeImg('')}><img src={madeImg} alt="만든 견적서 이미지" style={{ width: 794, display: 'block' }} /></SheetPreview>}

      {preview && <SheetPreview onClose={() => setPreview(false)}><QuoteSheet q={q} supplier={supplier} calc={calc} /></SheetPreview>}

      {/* 파일용: 화면 밖에 원래 크기(794px)로 그려 둠 */}
      <div aria-hidden="true" style={{ position: 'fixed', left: -10000, top: 0, pointerEvents: 'none' }}>
        <div ref={sheetRef}><QuoteSheet q={q} supplier={supplier} calc={calc} /></div>
      </div>
    </div>
  )
}

// 견적서 미리보기: 화면 폭에 맞춰 줄여서 보여 줌
function SheetPreview({ children, onClose }) {
  const [scale, setScale] = useState(1)
  useEffect(() => {
    const fit = () => setScale(Math.min(1, (window.innerWidth - 24) / 794))
    fit(); window.addEventListener('resize', fit)
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('resize', fit); document.body.style.overflow = '' }
  }, [])
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.6)', zIndex: 10000, overflow: 'auto', padding: '56px 12px 24px' }}>
      <button onClick={onClose} style={{ position: 'fixed', top: 12, right: 12, zIndex: 10001, background: '#fff', border: 'none', borderRadius: 20, padding: '8px 14px', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>닫기 ✕</button>
      <div onClick={e => e.stopPropagation()} style={{ width: 794 * scale, height: 'auto', margin: '0 auto' }}>
        <div style={{ width: 794, transform: `scale(${scale})`, transformOrigin: 'top left', boxShadow: '0 10px 40px rgba(0,0,0,.4)' }}>{children}</div>
      </div>
    </div>
  )
}
