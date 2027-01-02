import { useEffect, useMemo, useRef, useState } from 'react'
import { auth } from './firebase'
import data from './data.json'

const DJ_GEAR_NAMES = new Set((data.dj_gear || []).map(g => g.name))  // 현직 DJ 할인 대상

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
  discountLabel: '', // 할인 이름 (예: 콜리 → '콜리 D.C 30%')
  payment: '',       // 결제방법
  roundDown: true,   // 총합계 만 원 미만 절사
  note: '',
  source: '',        // 불러온 문의 설명
})

// 상호 기본값 (준, 2026-12-25)
const DEFAULT_COMPANY = 'EXTENDED STUDIO(익스텐디드 스튜디오)'
const OLD_DEFAULT_COMPANY = '익스텐디드 스튜디오 (EXTENDED STUDIO)'
const DEFAULT_SUPPLIER = { company: DEFAULT_COMPANY, ceo: '', manager: '', bizNo: '', address: '', phone: '', email: '', bank: '' }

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
  const supplyRaw = gearNet + serviceSum
  // 총합계(부가세 전)는 만 원 미만을 떼고, 뗀 금액에 부가세를 붙임 (준, 2026-12-25). 끄면 그대로
  const cut = q.roundDown === false ? 0 : supplyRaw % 10000
  const supply = supplyRaw - cut
  const vat = Math.round(supply * VAT_RATE)
  return { days, dOf, amt, gear, services, gearSum, rate, discountAmount, gearNet, serviceSum, supplyRaw, cut, supply, vat, total: supply + vat }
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
  // 현직 DJ 할인은 DJ 장비에만 → 전체 할인 대신 해당 줄 단가를 낮추고 비고에 표시
  if (r.discountRate > 0 && String(r.discountLabel || '').startsWith('현직 DJ')) {
    const keep = 1 - r.discountRate
    q.lines = q.lines.map(l => l.kind === 'gear' && DJ_GEAR_NAMES.has(l.name)
      ? { ...l, price: Math.round(l.price * keep), note: `현직 DJ ${q.discount}%` } : l)
    q.discount = 0
  }
  return q
}

// ─── 견적서 (준님 ESTIMATE 엑셀 양식에 맞춤, 794px 폭) ─────────
// 위: 일련번호·공급처·공급건명·공급날짜·장소·결제방법·공급가액(한글) | 공급자 정보
// 아래: 음향장비(+DISCOUNT, SUB TOTAL) / ETC.(할인 없음, SUB TOTAL) / TOTAL DISCOUNT / 총합계·V.A.T 포함
const C = { ink: '#111111', sub: '#444444', line: '#9a9a9a', head: '#9c9c9c', band: '#d6d6d6', red: '#e00000', link: '#1a4fd8' }
export function QuoteSheet({ q, supplier, calc }) {
  const c = calc
  const cl = q.client
  const sup = supplier || {}
  const b = `1px solid ${C.line}`
  const cell = { border: b, padding: '4px 6px', fontSize: 11, verticalAlign: 'middle' }
  const lab = { ...cell, fontWeight: 700, fontSize: 10, textAlign: 'center', whiteSpace: 'nowrap' }
  const val = { ...cell, textAlign: 'center' }
  const num_ = { ...cell, textAlign: 'right', whiteSpace: 'nowrap' }
  const ctr = { ...cell, textAlign: 'center', whiteSpace: 'nowrap' }
  const dateText = cl.startDate
    ? (() => {
      const f = d => { const [y, m, dd] = d.split('-').map(Number); return `${y}년 ${m}월 ${dd}일` }
      return cl.endDate && cl.endDate !== cl.startDate ? `${f(cl.startDate)} ~ ${f(cl.endDate)}` : f(cl.startDate)
    })()
    : ''
  const venue = [cl.venue, cl.area && `(${cl.area})`].filter(Boolean).join(' ')
  const clientName = cl.company ? `${cl.company}${cl.name ? ` · ${cl.name}` : ''}` : cl.name
  const gearRows = Math.max(c.gear.length, 6)
  const etcRows = Math.max(c.services.length, 4)
  // 한 줄의 칸들 (빈 줄이면 빈 칸). 구분 칸은 줄마다 붙이지 않고 첫 줄에서 rowSpan으로 묶음
  const cells = l => l ? [
    <td key="n" style={val}>{l.name}</td>,
    <td key="q" style={ctr}>{l.qty}</td>,
    <td key="d" style={ctr}>{l.perDay ? c.dOf(l) : 1}</td>,
    <td key="p" style={num_}>{num(l.price)}</td>,
    <td key="a" style={num_}>{num(c.amt(l))}</td>,
    <td key="m" style={{ ...ctr, fontSize: 10, color: C.sub }}>{l.locked ? '필수 동반' : (l.note || '')}</td>,
  ] : ['n', 'q', 'd', 'p', 'a', 'm'].map(k => <td key={k} style={{ ...cell, height: 17 }} />)
  const band = (label, mid, amount, color) => (
    <tr>
      <td style={{ ...lab, background: C.band }}>{label}</td>
      <td style={{ ...cell, background: C.band }} />
      <td style={{ ...cell, background: C.band }} />
      <td style={{ ...ctr, fontWeight: 600 }}>{mid}</td>
      <td style={{ ...num_, fontWeight: 700, color: color || C.ink }}>{amount}</td>
      <td style={cell} />
    </tr>
  )
  const gearLines = Array.from({ length: gearRows }, (_, i) => c.gear[i])
  const etcLines = Array.from({ length: etcRows }, (_, i) => c.services[i])
  const discountName = (q.discountLabel || '').trim()
  return (
    <div style={{ width: 794, minHeight: 1123, background: '#fff', color: C.ink, padding: '40px 34px', boxSizing: 'border-box', fontFamily: "'Pretendard', 'Noto Sans KR', 'Apple SD Gothic Neo', sans-serif" }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
        <colgroup><col style={{ width: 92 }} /><col /><col style={{ width: 92 }} /><col style={{ width: 250 }} /></colgroup>
        <tbody>
          <tr><td colSpan={4} style={{ ...cell, textAlign: 'center', fontSize: 22, fontWeight: 800, padding: '10px 0', letterSpacing: '.02em' }}>ESTIMATE</td></tr>
          <tr><td style={lab}>일련번호</td><td style={val}>{q.no}</td><td style={lab}>공급자</td><td style={{ ...val, fontSize: 12 }}>{sup.company}</td></tr>
          <tr><td style={lab}>공급처</td><td style={{ ...val, fontSize: 12 }}>{clientName}</td><td style={lab}>공급자 주소</td><td style={val}>{sup.address}</td></tr>
          <tr><td style={lab}>연락처</td><td style={val}>{cl.phone}</td><td style={lab}>대표자명</td><td style={val}>{sup.ceo}</td></tr>
          <tr><td style={lab}>공급건명</td><td style={val}>{cl.eventName}</td><td style={lab}>담당자</td><td style={val}>{sup.manager}</td></tr>
          <tr><td style={lab}>공급날짜</td><td style={val}>{dateText}</td><td style={lab}>사업자번호</td><td style={val}>{sup.bizNo}</td></tr>
          <tr><td style={lab}>장 소</td><td style={val}>{venue}</td><td style={lab}>전화번호</td><td style={val}>{sup.phone}</td></tr>
          <tr><td style={lab}>결제방법</td><td style={val}>{q.payment}</td><td style={lab}>입금계좌</td><td style={{ ...val, fontWeight: 700 }}>{sup.bank}</td></tr>
          <tr><td style={lab}>견적일</td><td style={val}>{q.date}</td><td style={lab}>E-MAIL & TAX</td><td style={{ ...val, color: C.link, textDecoration: sup.email ? 'underline' : 'none' }}>{sup.email}</td></tr>
          <tr><td style={lab}>공급가액</td><td style={{ ...val, fontWeight: 600 }}>{koreanAmount(c.total)}원정</td><td style={lab}>원정 (₩)</td><td style={{ ...val, fontWeight: 700 }}>₩ {num(c.total)} (V.A.T 포함)</td></tr>
        </tbody>
      </table>

      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', marginTop: 14 }}>
        <colgroup><col style={{ width: 62 }} /><col /><col style={{ width: 48 }} /><col style={{ width: 48 }} /><col style={{ width: 92 }} /><col style={{ width: 104 }} /><col style={{ width: 70 }} /></colgroup>
        <thead>
          <tr>{['구분', '품목', '갯수', '회차', '단가', '공급가', '비고'].map(h => <th key={h} style={{ ...lab, background: C.head, color: '#111' }}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {gearLines.map((l, i) => (
            <tr key={l ? l.id : `g${i}`}>
              {i === 0 && <td rowSpan={gearRows + 2} style={{ ...ctr, fontSize: 13, fontWeight: 600 }}>음향장비</td>}
              {cells(l)}
            </tr>
          ))}
          {band('DISCOUNT', c.rate > 0 ? `${discountName ? `${discountName} ` : ''}D.C ${c.rate}%` : '', c.rate > 0 ? `-${num(c.discountAmount)}` : '', C.red)}
          {band('SUB TOTAL', '', num(c.gearNet))}
          {etcLines.map((l, i) => (
            <tr key={l ? l.id : `s${i}`}>
              {i === 0 && <td rowSpan={etcRows + 2} style={{ ...ctr, fontSize: 12, fontWeight: 700 }}>ETC.</td>}
              {cells(l)}
            </tr>
          ))}
          {band('DISCOUNT', '', '')}
          {band('SUB TOTAL', '', num(c.serviceSum))}
          <tr><td style={cell} /><td style={{ ...lab, background: '#7c7c7c', color: '#111' }}>TOTAL DISCOUNT</td><td colSpan={3} style={{ ...ctr, color: C.red }}>{(c.discountAmount + c.cut) ? `-${num(c.discountAmount + c.cut)}` : ''}</td><td style={cell} /><td style={cell} /></tr>
          <tr>
            <td style={cell} /><td style={cell} /><td style={cell} /><td style={cell} />
            <td style={{ ...ctr, fontSize: 10 }}>총합계:</td>
            <td style={{ ...num_, fontWeight: 700 }}>{num(c.supply)}</td>
            <td style={{ ...ctr, fontSize: 9.5, fontWeight: 700, whiteSpace: 'normal', lineHeight: 1.3 }}>₩ {num(c.total)}<br />(V.A.T 포함)</td>
          </tr>
        </tbody>
      </table>

      <div style={{ marginTop: 14, fontSize: 10.5, color: C.sub, lineHeight: 1.7 }}>
        {c.rate > 0 && <div>· 할인은 음향장비 금액에만 적용되며, ETC.(인건비 · 설치/철수 · 운송비 등)에는 적용되지 않습니다.</div>}
        {c.cut > 0 && <div>· 총합계는 만 원 미만({num(c.cut)}원)을 절사한 금액입니다. TOTAL DISCOUNT에 장비 할인과 함께 들어 있습니다.</div>}
        <div>· 총합계에 부가세 10%를 더한 금액이 최종 금액입니다.</div>
        {String(q.note || '').split('\n').filter(s => s.trim()).map((s, i) => <div key={i}>· {s.replace(/^[·\-•]\s*/, '')}</div>)}
      </div>
    </div>
  )
}

// ─── 파일 만들기 (화면 밖에 원래 크기로 그린 견적서를 찍음) ──────
async function sheetCanvas(el) {
  const { default: html2canvas } = await import('html2canvas')
  return html2canvas(el, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false, windowWidth: 900 })
}
// 폰·태블릿이면 공유 창(카톡 보내기 등), 컴퓨터면 파일로 저장 (준, 2026-12-25)
const isMobileDevice = () => {
  try {
    if (navigator.userAgentData && typeof navigator.userAgentData.mobile === 'boolean') return navigator.userAgentData.mobile
    const ua = navigator.userAgent || ''
    if (/Android|iPhone|iPod/i.test(ua)) return true
    // 아이패드는 맥처럼 보일 수 있어서 터치 여부로 구분
    if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return true
    return false
  } catch { return false }
}
// 컴퓨터 + 크롬·엣지 + PDF: 저장 위치를 고르는 창 (바탕화면부터). 클릭 직후에 열어야 해서 파일 만들기 전에 먼저 띄움
// 이미지는 컴퓨터에서 다운로드 폴더로 바로 (준, 2026-12-25)
async function pickSaveFile(filename, type) {
  if (type !== 'pdf' || isMobileDevice() || typeof window.showSaveFilePicker !== 'function') return null
  const pdf = type === 'pdf'
  return window.showSaveFilePicker({
    suggestedName: filename,
    startIn: 'desktop',
    types: [pdf ? { description: 'PDF 문서', accept: { 'application/pdf': ['.pdf'] } } : { description: 'PNG 이미지', accept: { 'image/png': ['.png'] } }],
  })
}
async function writeToHandle(handle, blob) {
  const w = await handle.createWritable()
  await w.write(blob)
  await w.close()
}
async function shareOrDownload(blob, filename) {
  const file = new File([blob], filename, { type: blob.type })
  if (isMobileDevice()) {
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: filename })
        return 'shared'
      }
    } catch (e) { if (e?.name === 'AbortError') return 'cancelled' }
  }
  // 컴퓨터(사파리 등 저장 위치 창이 없는 브라우저)는 다운로드 폴더로 내려받기
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
  return 'downloaded'
}
// PDF는 항목이 많아도 무조건 A4 1장 (준, 2026-12-25): 넘치면 비율 그대로 줄여서 한 장에 맞춤
async function makePdf(el) {
  const canvas = await sheetCanvas(el)
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' })
  const pageW = 210, pageH = 297, margin = 6
  const maxW = pageW - margin * 2, maxH = pageH - margin * 2
  const ratio = Math.min(maxW / canvas.width, maxH / canvas.height)
  const w = canvas.width * ratio, h = canvas.height * ratio
  pdf.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', (pageW - w) / 2, margin, w, h)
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
  q.discountLabel = '콜리'
  q.payment = '계좌이체'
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
  // 공급자 정보는 서버 DB(관리자 로그인해야 읽힘)에 두고 모든 관리자 기기에서 같이 씀
  const [supSync, setSupSync] = useState('')   // '' | 'loading' | 'saved' | 'dirty' | 'error'
  const api = async (method, body) => {
    const token = await auth.currentUser?.getIdToken()
    const r = await fetch('/api/inquiries?kind=supplier', { method, headers: { Authorization: `Bearer ${token || ''}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.error || `오류 (${r.status})`)
    return j
  }
  const saveSupplier = async (s = supplier) => {
    if (demo) { setSupSync('saved'); setMsg('미리보기라 서버에는 저장하지 않았어요'); return }
    setSupSync('loading')
    try { await api('POST', { supplier: s }); setSupSync('saved'); setMsg('공급자 정보를 모든 관리자 기기에 저장했어요') }
    catch (e) { setSupSync('error'); alert('공급자 정보 저장 실패: ' + e.message) }
  }
  useEffect(() => {
    if (demo) return
    let alive = true
    setSupSync('loading')
    api('GET').then(j => {
      if (!alive) return
      if (j.supplier) setSupplier(s => ({ ...s, ...Object.fromEntries(Object.entries(j.supplier).filter(([, v]) => v)) }))
      setSupSync(j.supplier ? 'saved' : '')
    }).catch(() => alive && setSupSync('error'))
    return () => { alive = false }
  }, [])  // eslint-disable-line react-hooks/exhaustive-deps
  // 한 번 채우기 링크 (#supplier=...): 상호·주소·대표자·담당자·전화·이메일만 받음. 사업자번호·계좌는 링크로 받지 않음
  const [importing, setImporting] = useState(null)
  useEffect(() => {
    try {
      const m = /[#&]supplier=([^&]+)/.exec(location.hash || '')
      if (!m) return
      const raw = JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')))))
      const allow = ['company', 'address', 'ceo', 'manager', 'phone', 'email']
      const data = Object.fromEntries(allow.filter(k => typeof raw[k] === 'string' && raw[k].trim()).map(k => [k, raw[k].trim().slice(0, 200)]))
      if (Object.keys(data).length) { setImporting(data); setShowSupplier(true) }
    } catch { /* 잘못된 링크는 무시 */ }
    try { history.replaceState(null, '', location.pathname + location.search) } catch { /* 무시 */ }
  }, [])
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(''), 3500); return () => clearTimeout(t) }, [msg])

  const calc = useMemo(() => calcQuote(q, withAddons), [q, withAddons])
  const setClient = (k, v) => setQ(x => ({ ...x, client: { ...x.client, [k]: v } }))
  const setLine = (id, patch) => setQ(x => ({ ...x, lines: x.lines.map(l => l.id === id ? { ...l, ...patch } : l) }))
  const removeLine = id => setQ(x => ({ ...x, lines: x.lines.filter(l => l.id !== id) }))
  const addGear = item => setQ(x => {
    const hit = x.lines.find(l => l.kind === 'gear' && l.name === item.name)
    let lines = hit
      ? x.lines.map(l => l === hit ? { ...l, qty: (Number(l.qty) || 0) + 1 } : l)
      : [...x.lines, { id: uid(), kind: 'gear', name: item.name, price: item.price || 0, qty: 1, days: null, perDay: true, unit: item.unit || '대', ...(item.tag ? { note: item.tag } : {}) }]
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
    const filename = `${fileBase()}.${type === 'pdf' ? 'pdf' : 'png'}`
    // 컴퓨터(크롬·엣지)에서는 저장 위치부터 고름. 취소하면 아무것도 안 만듦
    let handle = null
    try { handle = await pickSaveFile(filename, type) }
    catch (e) { if (e?.name === 'AbortError') return; handle = null }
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
      if (handle) {
        await writeToHandle(handle, blob)
        setMsg(`고른 위치에 저장했어요 (${handle.name || filename})`)
        return
      }
      const res = await shareOrDownload(blob, filename)
      if (res !== 'cancelled') setMsg(res === 'shared'
        ? (type === 'pdf' ? '공유 창을 열었어요' : '공유 창에서 "이미지 저장"을 누르면 사진 앱에 들어가요')
        : '다운로드 폴더에 저장했어요')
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
          <div style={h3}>공급자 정보 <span style={{ fontWeight: 400, fontSize: 11, color: '#777' }}>· 저장하면 모든 관리자 기기에서 같이 써요</span></div>
          {importing && (
            <div style={{ background: '#fff8e1', border: '1px solid #f5d77a', borderRadius: 8, padding: 12, marginBottom: 12, fontSize: 13 }}>
              <b>링크로 받은 공급자 정보로 채울까요?</b>
              <div style={{ fontSize: 12, color: '#555', margin: '6px 0 8px', lineHeight: 1.6 }}>
                {Object.entries(importing).map(([k, v]) => <div key={k}>{({ company: '상호', address: '공급자 주소', ceo: '대표자명', manager: '담당자', phone: '전화번호', email: 'E-MAIL & TAX' })[k]}: {v}</div>)}
                <div style={{ marginTop: 4 }}>사업자번호와 입금계좌는 링크로 받지 않아요. 아래 칸에 직접 적어 주세요.</div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button style={{ ...smallBtn, background: '#111', color: '#fff', borderColor: '#111' }} onClick={() => { const next = { ...supplier, ...importing }; setSupplier(next); setImporting(null); saveSupplier(next) }}>채우고 저장</button>
                <button style={smallBtn} onClick={() => setImporting(null)}>안 할게요</button>
              </div>
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px,1fr))', gap: 10 }}>
            {[['company', '상호'], ['address', '공급자 주소'], ['ceo', '대표자명'], ['manager', '담당자'], ['bizNo', '사업자번호'], ['phone', '전화번호'], ['bank', '입금계좌'], ['email', 'E-MAIL & TAX']].map(([k, t]) => (
              <div key={k}><span style={lab}>{t}</span><input style={inp} value={supplier[k] || ''} onChange={e => { setSupplier(s => ({ ...s, [k]: e.target.value })); setSupSync('dirty') }} /></div>
            ))}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
            <button style={{ ...smallBtn, background: '#111', color: '#fff', borderColor: '#111' }} disabled={supSync === 'loading'} onClick={() => saveSupplier()}>{supSync === 'loading' ? '저장 중…' : '모든 기기에 저장'}</button>
            <span style={{ fontSize: 11, color: supSync === 'error' ? '#d0021b' : '#777' }}>{supSync === 'saved' ? '저장돼 있어요' : supSync === 'dirty' ? '바뀐 내용이 아직 저장 안 됐어요' : supSync === 'error' ? '서버와 연결이 안 돼요. 이 기기에만 남아 있어요' : ''}</span>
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
          <div><span style={lab}>결제방법</span><input style={inp} value={q.payment || ''} placeholder="예: 계좌이체 / 카드" onChange={e => setQ(x => ({ ...x, payment: e.target.value }))} /></div>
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
                    <span style={{ flex: 1, fontSize: 13 }}>{i.name}{i.tag && <b style={{ marginLeft: 6, fontSize: 11, color: '#c0392b' }}>{i.tag}</b>}</span>
                    <span style={{ fontSize: 12, color: '#555' }}>{i.price ? `${won(i.price)}${i.unit ? `/${i.unit}` : ''}` : '가격 없음'}</span>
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
        <div style={{ marginTop: 10 }}><span style={lab}>할인 이름 (견적서에 "이름 D.C 30%"로 나와요)</span><input style={{ ...inp, maxWidth: 240 }} value={q.discountLabel || ''} placeholder="예: 콜리" onChange={e => setQ(x => ({ ...x, discountLabel: e.target.value }))} /></div>
      </div>

      <div style={box}>
        <div style={h3}>비고 <span style={{ fontWeight: 400, fontSize: 11, color: '#777' }}>· 견적서 아래에 한 줄씩 들어가요</span></div>
        <textarea style={{ ...inp, minHeight: 70, resize: 'vertical' }} value={q.note} placeholder="예: 견적 유효기간 2주 / 리허설 별도 협의" onChange={e => setQ(x => ({ ...x, note: e.target.value }))} />
      </div>

      <div style={box}>
        <div style={h3}>합계
          <label style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 500, display: 'inline-flex', gap: 5, alignItems: 'center' }}>
            <input type="checkbox" checked={q.roundDown !== false} onChange={e => setQ(x => ({ ...x, roundDown: e.target.checked }))} /> 만 원 미만 절사
          </label>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 3, fontSize: 13 }}>
          <span style={{ color: '#555' }}>장비 소계</span><span>{won(calc.gearSum)}</span>
          {calc.rate > 0 && <><span style={{ color: '#d0021b' }}>장비 할인 {calc.rate}%</span><span style={{ color: '#d0021b' }}>- {won(calc.discountAmount)}</span></>}
          <span style={{ color: '#555' }}>인건비 · 기타</span><span>{won(calc.serviceSum)}</span>
          {calc.cut > 0 && <><span style={{ color: '#d0021b' }}>만 원 미만 절사</span><span style={{ color: '#d0021b' }}>- {won(calc.cut)}</span></>}
          <span style={{ color: '#555' }}>공급가액 (총합계)</span><span>{won(calc.supply)}</span>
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
