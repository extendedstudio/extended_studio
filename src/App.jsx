import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import data from './data.json'
import { db, getFcmMessaging, getToken, onMessage, VAPID_KEY, auth, signInWithEmailAndPassword, onAuthStateChanged, signOut } from './firebase'
import { collection, onSnapshot, doc, updateDoc, addDoc, deleteDoc, setDoc, serverTimestamp, query, orderBy, limit } from 'firebase/firestore'
import './index.css'
import AgencyAdmin from './AgencyAdmin.jsx'
import AdminInbox from './AdminInbox.jsx'
import NaverAutoSync from './NaverAutoSync.jsx'
import InquiryArchive, { ARCHIVE_DEMO } from './InquiryArchive.jsx'
import QuoteBuilder, { quoteFromRequest } from './QuoteBuilder.jsx'
import { AGENCY_DIRECTOR, AGENCY_ROLES } from './agencyConfig.js'
import { ChannelBadge, PayBadge, QuickAdd, CalendarView, PaymentPanel, SyncTools, EditPanel, BulkAdd, NaverBlock, needsNaverBlock, BookingModal, Materials, conflictsOf, channelOf, categoryOf } from './BookingHub.jsx'
import { CHANNELS, CATEGORIES } from './paymentConfig.js'
import { SiteFooter, Privacy } from './SiteFooter.jsx'

const $ = {
  gold: 'var(--accent)',
  bg: '#ffffff',
  bg2: '#ffffff',
  text: '#111111',
  muted: '#555555',
  border: '#e4e4e2',
}

const CAT_ICON = {
  'DJ PACKAGE': '🎛️', 'LINE ARRAY': '🔊', 'PA SYSTEM': '📢', default: '🎵'
}

// ─── AI 챗봇 ────────────────────────────────────────────
// 2026-12-12 준 요청으로 손님 화면에서 숨김. 다시 켜려면 true로 바꾸면 됨.
const SHOW_AI_CHAT = false

function AiChat() {
  const [open, setOpen] = useState(false)
  const msgsEndRef = useRef(null)
  const [msgs, setMsgs] = useState([{ role: 'assistant', content: '안녕하세요! Extended Studio AI 상담사입니다 🎛️\n행사 규모나 필요한 장비를 말씀해 주시면 맞춤 추천해 드릴게요!' }])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)

  const send = async () => {
    const text = input.trim()
    if (!text || loading) return
    const newMsgs = [...msgs, { role: 'user', content: text }]
    setMsgs(newMsgs)
    setInput('')
    setLoading(true)
    try {
      const r = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: newMsgs.map(m => ({ role: m.role, content: m.content })) })
      })
      const d = await r.json()
      const reply = d?.content?.[0]?.text
      if (reply) {
        setMsgs(prev => [...prev, { role: 'assistant', content: reply }])
      } else {
        console.warn('AI chat unexpected response:', r.status, d)
        // 오류 코드를 작게 붙여서 원인 파악이 쉽게
        const code = d?.code || r.status
        setMsgs(prev => [...prev, { role: 'assistant', content: `죄송해요, 지금 응답이 어려워요. 카카오톡으로 문의해 주세요 🙏${code ? `\n(오류 코드 ${code})` : ''}` }])
      }
    } catch (err) {
      console.error('AI chat error:', err)
      setMsgs(prev => [...prev, { role: 'assistant', content: '죄송해요, 지금 응답이 어려워요. 카카오톡으로 문의해 주세요 🙏' }])
    }
    setLoading(false)
    setTimeout(() => msgsEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50)
  }

  return (
    <>
      <button className={`ai-btn${open ? ' open' : ''}`} onClick={() => setOpen(!open)}>
        {open ? '✕ 닫기' : 'AI 상담'}
      </button>
      {open && (
        <div className="ai-box">
          <div className="ai-header">
            <div className="ai-avatar">🤖</div>
            <div style={{ flex: 1 }}>
              <div style={{ color: '#ffffff', fontSize: 13, fontWeight: 700 }}>AI 장비 상담</div>
              <div style={{ color: '#bdbdbd', fontSize: 11 }}>Extended Studio</div>
            </div>
            <button className="ai-close-btn" onClick={() => setOpen(false)}>✕</button>
          </div>
          <div className="ai-msgs">
            {msgs.map((m, i) => (
              <div key={i} className={`ai-msg ${m.role === 'user' ? 'user' : 'bot'}`}>
                <div className="ai-bubble">{m.content}</div>
              </div>
            ))}
            {loading && <div className="ai-msg bot"><div className="ai-bubble" style={{ color: '#1a1a1a' }}>답변 작성 중...</div></div>}
            <div ref={msgsEndRef} />
          </div>
          <div className="ai-quick">
            {['100명 행사 추천', '야외 행사 장비', '예산 50만원'].map(q => (
              <button key={q} onClick={() => setInput(q)}>{q}</button>
            ))}
          </div>
          <div className="ai-input-row">
            <input className="ai-input" value={input} onChange={e => setInput(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && send()} placeholder="장비 문의 입력" />
            <button className="ai-send" onClick={send} disabled={loading}>↑</button>
          </div>
        </div>
      )}
    </>
  )
}

// ─── 포트폴리오 공통 ────────────────────────────────────
// 브랜드 이름 공개 규칙
// - 항목에 "nameOk": false 를 넣으면 그 항목은 alt(대체 문구)·altVenue 로 보입니다.
// - PF_ONLY_APPROVED_NAMES 를 true 로 바꾸면 "nameOk": true 인 항목만 브랜드 이름이 보이고
//   나머지는 모두 대체 문구로 바뀝니다. (기본값 false = 지금처럼 이름 그대로)
const PF_ONLY_APPROVED_NAMES = false
const pfHidden = p => !!p.alt && (p.nameOk === false || (PF_ONLY_APPROVED_NAMES && p.nameOk !== true))
const pfTitle = p => pfHidden(p) ? p.alt : p.title
const pfVenue = p => pfHidden(p) && p.altVenue ? p.altVenue : p.venue
// 보이는 순서 = data.json 순서
const PF_SORTED = data.portfolio || []

// ─── 포트폴리오 모달 ────────────────────────────────────
function PfModal({ item, onClose }) {
  if (!item) return null
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-content" onClick={e => e.stopPropagation()} style={{ position: 'relative' }}>
        <button className="modal-close" onClick={onClose}>✕</button>
        <img className="modal-img" src={item.img} alt={pfTitle(item)} referrerPolicy="no-referrer" onError={hideBrokenImg} />
        <div className="modal-body">
          <h2 style={{ fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif", fontSize: 32, letterSpacing: '.06em', marginBottom: 6 }}>{pfTitle(item)}</h2>
          <p style={{ color: 'var(--muted)', fontSize: 13 }}>{pfVenue(item)}</p>
          {item.link && <a href={item.link} target="_blank" rel="noreferrer" style={{ display: 'inline-block', marginTop: 12, fontSize: 13, color: '#03c75a', fontWeight: 700 }}>블로그 현장 후기 보기 →</a>}
        </div>
      </div>
    </div>
  )
}

// ─── 포트폴리오 페이지 ──────────────────────────────────
// 분류 없이 한 목록. data.json의 portfolio 순서 = 보이는 순서
// (큰 행사·브랜드 인지도 높은 작업이 위로)
function Portfolio({ setPage }) {
  const [modal, setModal] = useState(null)

  return (
    <div className="rk">
      <div className="section">
        <div className="gold-bar" />
        <h1 className="section-title">PORTFOLIO</h1>
        <p className="section-sub">국내 주요 브랜드 및 아티스트와 함께한 현장들</p>
        <div className="pf-grid">
          {PF_SORTED.map((item, i) => (
            <div key={i} className="pf-card" onClick={() => setModal(item)}>
              <img src={item.img} alt={pfTitle(item)} loading="lazy" referrerPolicy="no-referrer" onError={hideBrokenImg} />
              <div className="pf-overlay">
                <h3 className="pf-title">{pfTitle(item)}</h3>
                <p className="pf-venue">{pfVenue(item)}</p>
              </div>
            </div>
          ))}
        </div>
        <div style={{ textAlign: 'center', padding: '40px 0', borderTop: '1px solid var(--border)' }}>
          <p style={{ color: 'var(--muted)', fontSize: 13, marginBottom: 20, letterSpacing: '.06em' }}>YOUR EVENT IS NEXT</p>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button className="btn-gold" style={{ fontSize: 16, padding: '14px 48px' }} onClick={() => setPage('quote')}>행사 견적 문의</button>
            <button className="btn-ghost" style={{ fontSize: 14, padding: '14px 32px' }} onClick={() => setPage('booking')}>장비 렌탈 예약</button>
          </div>
        </div>
      </div>
      {modal && <PfModal item={modal} onClose={() => setModal(null)} />}
    </div>
  )
}

// ─── 패키지 페이지 ──────────────────────────────────────
// ─── 장비 카드 컴포넌트 ────────────────────────────────────
function Lightbox({ src, alt, onClose }) {
  const [scale, setScale] = useState(1)
  const [tx, setTx] = useState(0)
  const [ty, setTy] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const stageRef = useRef(null)
  const dragRef = useRef({ dragging: false, x: 0, y: 0, tx: 0, ty: 0 })
  const pinchRef = useRef({ pinching: false, dist: 0, scale: 1 })

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [onClose])

  // wheel은 passive 기본값이라 native로 등록
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const onWheel = (e) => {
      e.preventDefault()
      const delta = -e.deltaY * 0.0025
      setScale(prev => {
        const next = Math.min(6, Math.max(1, prev * (1 + delta * 4)))
        if (next <= 1.01) { setTx(0); setTy(0) }
        return next
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const reset = () => { setScale(1); setTx(0); setTy(0) }

  const handleMouseDown = (e) => {
    if (scale <= 1) return
    e.preventDefault()
    dragRef.current = { dragging: true, x: e.clientX, y: e.clientY, tx, ty }
    setIsDragging(true)
  }
  const handleMouseMove = (e) => {
    if (!dragRef.current.dragging || scale <= 1) return
    const newTx = dragRef.current.tx + (e.clientX - dragRef.current.x)
    const newTy = dragRef.current.ty + (e.clientY - dragRef.current.y)
    dragRef.current.lastTx = newTx
    dragRef.current.lastTy = newTy
    requestAnimationFrame(() => {
      setTx(dragRef.current.lastTx)
      setTy(dragRef.current.lastTy)
    })
  }
  const handleMouseUp = () => { dragRef.current.dragging = false; setIsDragging(false) }

  const handleTouchStart = (e) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX
      const dy = e.touches[0].clientY - e.touches[1].clientY
      pinchRef.current = { pinching: true, dist: Math.hypot(dx, dy), scale }
    } else if (e.touches.length === 1 && scale > 1) {
      dragRef.current = { dragging: true, x: e.touches[0].clientX, y: e.touches[0].clientY, tx, ty }
    }
  }
  const handleTouchMove = (e) => {
    if (e.touches.length === 2 && pinchRef.current.pinching) {
      const dx = e.touches[0].clientX - e.touches[1].clientX
      const dy = e.touches[0].clientY - e.touches[1].clientY
      const dist = Math.hypot(dx, dy)
      const next = Math.min(6, Math.max(1, pinchRef.current.scale * (dist / pinchRef.current.dist)))
      setScale(next)
      if (next <= 1.01) { setTx(0); setTy(0) }
    } else if (e.touches.length === 1 && dragRef.current.dragging) {
      setTx(dragRef.current.tx + (e.touches[0].clientX - dragRef.current.x))
      setTy(dragRef.current.ty + (e.touches[0].clientY - dragRef.current.y))
    }
  }
  const handleTouchEnd = (e) => {
    if (e.touches.length < 2) pinchRef.current.pinching = false
    if (e.touches.length === 0) dragRef.current.dragging = false
  }

  const handleDoubleClick = (e) => {
    e.stopPropagation()
    if (scale > 1) reset()
    else setScale(2.5)
  }

  return (
    <div className="lightbox" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div
        ref={stageRef}
        className="lightbox-stage"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onDoubleClick={handleDoubleClick}
      >
        <div className="lightbox-img-wrap">
          <img
            src={src}
            alt={alt}
            draggable={false}
            onClick={e => e.stopPropagation()}
            style={{
              transform: `translate(${tx}px, ${ty}px) scale(${scale})`,
              transition: isDragging ? 'none' : 'transform .15s ease-out',
              cursor: scale > 1 ? (isDragging ? 'grabbing' : 'grab') : 'zoom-in'
            }}
          />
          <button className="lightbox-close" onClick={(e) => { e.stopPropagation(); onClose() }} aria-label="닫기">×</button>
          {scale > 1.05 && (
            <button className="lightbox-reset" onClick={(e) => { e.stopPropagation(); reset() }} aria-label="원래대로" title="원래 크기로">⟲</button>
          )}
        </div>
      </div>
      <div className="lightbox-hint">
        휠/핀치 줌 · 드래그 이동 · 더블클릭 토글
      </div>
    </div>
  )
}

function GearCard({ item, onBook, inCart }) {
  const [qty, setQty] = useState(1)
  return (
    <div className="gear-card">
      {item.img && (
        <img
          className="gear-img"
          src={item.img}
          alt={item.name}
          loading="lazy"
          style={{ objectFit: 'contain', objectPosition: 'center', background: 'transparent' }}
        />
      )}
      {!item.img && <div className="gear-img gear-noimg">사진 준비 중</div>}
      <div className="gear-body">
        <div className="gear-cat">{item.cat}</div>
        <div className="gear-name">{item.name}</div>
        <div className="gear-sub">{item.sub}</div>
        {item.tag && <div style={{display:'inline-block',marginTop:6,padding:'2px 8px',border:'1px solid var(--accent)',color:'var(--accent)',fontSize:12,fontWeight:700,borderRadius:3}}>{item.tag}</div>}
        {item.price > 0 && <div style={{color:'var(--accent)',fontWeight:700,fontSize:17,margin:'10px 0'}}>{item.price.toLocaleString('ko-KR')}원/{item.unit ? `${item.unit}·일` : '일'}</div>}
        {item.spec && <div className="gear-spec">{item.spec}</div>}
        {(item.blogUrl || item.blogLinks?.length > 0) && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 14 }}>
            {(item.blogLinks?.length ? item.blogLinks : [{ label: '설치 사례 · 블로그', url: item.blogUrl }]).map(l => (
              <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer"
                onClick={e => e.stopPropagation()}
                style={{
                  flex: '1 1 auto', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  padding: '9px 10px', background: 'transparent', border: '1px solid var(--border)',
                  borderRadius: 4, color: 'var(--text)', fontSize: 12, fontWeight: 700, letterSpacing: '.04em',
                  textDecoration: 'none', transition: 'all .15s ease', whiteSpace: 'nowrap',
                }}
                onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--accent)'; e.currentTarget.style.color = 'var(--accent)' }}
                onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.color = 'var(--text)' }}>
                {l.label} →
              </a>
            ))}
          </div>
        )}
        {onBook && !inCart && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: '#ffffff', border: '1px solid #e4e4e2', borderRadius: 8, padding: '6px 10px' }}>
              <button onClick={e => { e.stopPropagation(); setQty(q => Math.max(1, q - 1)) }}
                style={{ background: 'transparent', border: 'none', color: '#1a1a1a', cursor: 'pointer', fontSize: 18, lineHeight: 1, padding: '0 2px' }}>−</button>
              <span style={{ fontSize: 15, fontWeight: 700, color: '#111111', minWidth: 20, textAlign: 'center' }}>{qty}</span>
              <button onClick={e => { e.stopPropagation(); setQty(q => q + 1) }}
                style={{ background: 'transparent', border: 'none', color: '#1a1a1a', cursor: 'pointer', fontSize: 18, lineHeight: 1, padding: '0 2px' }}>+</button>
            </div>
            <button
              className="btn-gold"
              style={{ flex: 1, padding: '10px', fontSize: 12, letterSpacing: '.1em' }}
              onClick={e => { e.stopPropagation(); onBook(item, qty) }}
            >
              + 예약하기
            </button>
          </div>
        )}
        {onBook && inCart && (
          <button
            className="btn-gold-outline"
            style={{ width: '100%', marginTop: 14, padding: '10px', fontSize: 12, letterSpacing: '.1em' }}
            disabled
          >
            ✓ 장바구니 담김
          </button>
        )}
      </div>
    </div>
  )
}

const PKG_CATS = ['전체', 'DJ PACKAGE', 'POPUP SET', 'PA SYSTEM', 'LINE ARRAY']
const MIC_FILTERS = { '전체': null, '무선': ['디지털 무선', '아날로그 무선'], '유선 · 악기': ['유선 마이크'], '인이어': ['인이어 모니터'] }
const RENTAL_TABS = ['패키지', '전체 가격표', 'DJ 장비', '스피커', '마이크', '콘솔', '액세서리']

// ─── 전체 가격표 (data.json에서 자동 생성, 가격 낮은 순) ───
const LONG_TERM = [['3박 4일 이상', '20%'], ['6박 7일 이상', '30%'], ['10박 11일 이상', '50%'], ['20박 21일 이상', '60%'], ['1개월 이상', '70%'], ['2개월 이상', '80%']]
const SERVICES = [['설치 · 철수 (라인어레이 · DJ FULL SET 별도)', '200,000원'], ['음향 오퍼레이터 (1일)', '500,000원'], ['현장 스텝 (1명 1일)', '200,000원'], ['퀵 배송 (서울 왕복, 시가 변동)', '80,000원부터'], ['전날 리허설', '장비값의 50%']]

const GEAR_NOTES = { 'JBL 8340A': '전용 앰프 QSC DCA1824 100,000원 별도 (필수)', 'Behringer WING Rack': 'S16 스테이지박스 포함', 'Kanals BK-3002': '1세트에 마이크 2개', 'Sennheiser 송수신기 + 이어훅 마이크 (핀마이크)': '송수신기 포함 (필수)' }

function PriceTable({ title, head, rows }) {
  return (
    <section className="pl-block">
      <h2 className="pl-title">{title}</h2>
      <table className="pl-table">
        <thead><tr>{head.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </section>
  )
}

function PriceList({ onBook }) {
  const won = n => `${n.toLocaleString('ko-KR')}원`
  const sets = cats => data.packages.filter(p => cats.includes(p.cat))
    .map(p => ({ p, price: parsePricingPrice(p.pricing) })).sort((a, b) => a.price - b.price)
    .map(({ p, price }) => [<><b>{p.name}</b><small>{p.coverage}</small></>, won(price)])
  const gear = list => list.filter(g => g.price > 0).sort((a, b) => a.price - b.price).map(g => [<><b>{g.name}</b>{GEAR_NOTES[g.name] && <small>{GEAR_NOTES[g.name]}</small>}</>, won(g.price)])
  const isLine = g => g.cat.startsWith('라인어레이')
  return (
    <div className="pl">
      <p className="pl-note">1일 기준, VAT 별도입니다. 설치·철수와 운송비는 따로 계산돼요. 인원은 여유 있게 잡은 최적 기준입니다.</p>
      <div className="pl-grid">
        <PriceTable title="스피커 세트" head={['세트', '1일 가격']} rows={sets(['POPUP SET', 'PA SYSTEM'])} />
        <div>
          <PriceTable title="라인어레이 세트" head={['세트', '1일 가격']} rows={sets(['LINE ARRAY'])} />
          <PriceTable title="DJ 세트" head={['세트', '1일 가격']} rows={sets(['DJ PACKAGE'])} />
        </div>
        <PriceTable title="DJ 장비, 현직 DJ 20% 할인" head={['장비 (1대)', '기본가', '현직 DJ']}
          rows={[...data.dj_gear].sort((a, b) => a.price - b.price).map(g => [<b>{g.name}</b>, won(g.price), won(Math.round(g.price * (1 - DJ_PRO_RATE)))])} />
        <PriceTable title="콘솔 · 스테이지박스" head={['장비', '1일 가격']} rows={gear(data.consoles)} />
        <PriceTable title="스피커 (1대)" head={['장비', '1일 가격']} rows={gear(data.speakers.filter(g => !isLine(g)))} />
        <div>
          <PriceTable title="라인어레이 (1대)" head={['장비', '1일 가격']} rows={gear(data.speakers.filter(isLine))} />
          <PriceTable title="마이크 · 인이어" head={['장비', '1일 가격']} rows={gear(data.mics)} />
        </div>
        <PriceTable title="오래 빌릴수록 할인" head={['대여 기간', '장비 할인']} rows={LONG_TERM.map(([a, b]) => [<b>{a}</b>, b])} />
        <PriceTable title="추가 서비스" head={['서비스', '비용']} rows={SERVICES.map(([a, b]) => [<b>{a}</b>, b])} />
      </div>
      <p className="pl-note">현직 DJ 할인은 본인이 직접 예약·결제할 때 적용되고, 장기 할인과 중복되지 않아요.</p>
      <button className="btn-gold pl-cta" onClick={onBook}>예약 문의하기</button>
    </div>
  )
}

function RentalGear({ setPage, addToCart, cartItems, clearCart, initialTab, initialCat, onViewChange }) {
  const [catFilter, setCatFilter] = useState(initialCat || '전체')
  const [selected, setSelected] = useState(null)
  const [micFilter, setMicFilter] = useState('전체')
  const [tab, setTab] = useState(initialTab || '패키지')
  // 보던 탭·분류를 앱에 알려서 저장 (새로고침해도 유지)
  useEffect(() => { onViewChange && onViewChange(tab, catFilter) }, [tab, catFilter])  // eslint-disable-line react-hooks/exhaustive-deps
  const [confirmModal, setConfirmModal] = useState(null) // { msg, onOk }
  const showConfirm = (msg, onOk, okLabel = '확인', cancelLabel = '취소') => setConfirmModal({ msg, onOk, okLabel, cancelLabel })

  // initialTab이 바뀌면 (홈에서 다른 카테고리 카드 클릭 시) 탭 동기화
  const viewMounted = useRef(false)
  useEffect(() => {
    // 이 화면에서 탭을 바꿔 앱에 알린 경우(같은 값)는 다시 맞출 필요 없음 (처음 열 때는 분류 위치로 스크롤해야 해서 통과)
    const first = !viewMounted.current; viewMounted.current = true
    if (!first && initialTab === tab && (initialCat || '전체') === catFilter) return
    if (initialTab) {
      setTab(initialTab)
      setCatFilter(initialCat || '전체')
      setSelected(null)
      if (initialCat && initialCat !== '전체') {
        setTimeout(() => {
          const el = document.getElementById(`speaker-cat-${initialCat}`)
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }, 100)
      }
    }
  }, [initialTab, initialCat])
  const [zoomImg, setZoomImg] = useState(null)
  const inCart = (name) => cartItems?.some(c => c.name === name)
  const hasPackageInCart = () => cartItems?.some(c => data.packages?.some(p => p.name === c.name))
  const handleBook = (item, qty = 1) => {
    if (cartItems && cartItems.length > 0 && !inCart(item.name)) {
      showConfirm('장바구니에 장비가 있습니다. 추가로 담을까요?', () => {
        addToCart({ ...item, qty })
      }, '추가로 담기', '그냥 두기')
      return
    }
    addToCart({ ...item, qty })
  }

  const filtered = catFilter === '전체' ? data.packages : data.packages.filter(p => p.cat === catFilter)

  return (
    <div className="rk">
      {/* ─── 커스텀 확인 모달 ─── */}
      {confirmModal && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9999,
          background: 'rgba(26,24,20,0.5)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: '20px'
        }}>
          <div style={{
            background: '#ffffff', borderRadius: 16,
            padding: '32px 28px', maxWidth: 360, width: '100%',
            boxShadow: '0 20px 60px rgba(0,0,0,0.15)',
            border: '1px solid #e4e4e2'
          }}>
            <p style={{ fontSize: 15, color: '#111111', lineHeight: 1.6, marginBottom: 28, textAlign: 'center' }}>
              {confirmModal.msg}
            </p>
            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={() => setConfirmModal(null)}
                style={{ flex: 1, padding: '12px', background: 'transparent', border: '1px solid #e4e4e2', borderRadius: 8, fontSize: 14, color: '#1a1a1a', cursor: 'pointer', fontFamily: 'Noto Sans KR, sans-serif' }}>
                {confirmModal.cancelLabel || '취소'}
              </button>
              <button onClick={() => { confirmModal.onOk(); setConfirmModal(null) }}
                style={{ flex: 1, padding: '12px', background: 'var(--accent)', border: 'none', borderRadius: 8, fontSize: 14, color: '#fff', cursor: 'pointer', fontWeight: 700, fontFamily: 'Noto Sans KR, sans-serif' }}>
                {confirmModal.okLabel || '확인'}
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="section">
        <div className="gold-bar" />
        <h1 className="section-title">RENTAL GEAR</h1>
        <p className="section-sub">행사 규모에 맞는 최적의 음향 패키지</p>

        {/* 메인 탭 */}
        <div className="section-tabs">
          {RENTAL_TABS.map(t => (
            <button key={t} className={`section-tab${tab === t ? ' active' : ''}`} onClick={() => setTab(t)}>{t}</button>
          ))}
        </div>

        {/* 패키지 탭 */}
        {tab === '패키지' && <>
        <div className="pf-tabs" style={{ marginBottom: 32 }}>
          {PKG_CATS.map(c => <button key={c} className={`tab-btn${catFilter === c ? ' on' : ''}`} onClick={() => setCatFilter(c)}>{c}</button>)}
        </div>
        <div className="pkg-grid">
          {filtered.map(pkg => (
            <div key={pkg.id} className={`pkg-card${selected === pkg.id ? ' selected' : ''}`}
              onClick={() => setSelected(selected === pkg.id ? null : pkg.id)}>
              {pkg.img ? (
                <img className="pkg-img" src={pkg.img} alt={pkg.name}
                  style={{ cursor: 'zoom-in' }}
                  onClick={e => { e.stopPropagation(); setZoomImg({ src: pkg.img, alt: pkg.name }); }} />
              ) : (
                <div className="pkg-img-placeholder">{CAT_ICON[pkg.cat] || CAT_ICON.default}</div>
              )}
              <div className="pkg-body">
                <div className="pkg-cat">{pkg.cat}</div>
                <div className="pkg-name">{pkg.name}</div>
                <div className="pkg-sub">{pkg.sub}</div>
                <div className="pkg-coverage">{pkg.coverage}</div>
                <ul className="pkg-items">
                  {pkg.items.map((item, i) => <li key={i}>{item}</li>)}
                </ul>
                <div className="pkg-pricing">
                  <div className="pkg-price-row">
                    <span>시작가</span>
                    <span className="price">{toWon(firstPrice(pkg))}원~</span>
                  </div>
                  <div className="pkg-price-note">설치·철수 및 운송비 별도 · 정확한 금액은 맞춤 견적으로 안내드려요</div>
                </div>
                {pkg.note && <p className="pkg-note">{pkg.note}</p>}
                {(pkg.blogLinks?.length ? pkg.blogLinks : pkg.blogUrl ? [{ label: '설치 사례 · 블로그', url: pkg.blogUrl }] : []).map((l, i) => (
                  <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer"
                    onClick={e => e.stopPropagation()}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      gap: 6, width: '100%', marginTop: i ? 8 : 16, padding: '11px 14px',
                      background: 'transparent', border: '1px solid var(--border)',
                      borderRadius: 4, color: 'var(--text)', fontSize: 12,
                      letterSpacing: '.08em', textDecoration: 'none',
                      transition: 'all .15s ease', cursor: 'pointer',
                    }}
                    onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--accent)'; e.currentTarget.style.color = 'var(--accent)' }}
                    onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.color = 'var(--text)' }}>
                    {l.label} →
                  </a>
                ))}
                <button
                  className={inCart(pkg.name) ? "btn-gold-outline" : "btn-gold"}
                  style={{ width: '100%', marginTop: pkg.blogUrl ? 8 : 16 }}
                  onClick={e => {
                    e.stopPropagation()
                    if (!inCart(pkg.name)) {
                      const pkgPrice = (() => {
                        const pr = pkg.pricing?.find(pp => pp.l === '패키지 가격')
                        if (!pr) return 0
                        return parseInt(pr.p.replace(/[^0-9]/g, '')) || 0
                      })()
                      handleBook({ ...pkg, price: pkgPrice })
                    }
                  }}
                  disabled={inCart(pkg.name)}
                >
                  {inCart(pkg.name) ? '✓ 장바구니 담김' : '이 패키지로 예약하기'}
                </button>
              </div>
            </div>
          ))}
        </div>
        </>}

        {tab === '전체 가격표' && <PriceList onBook={() => setPage('booking')} />}

        {/* DJ 장비 탭 */}
        {tab === 'DJ 장비' && (
          <>
          <div style={{ padding: '14px 16px', marginBottom: 20, border: '1px solid var(--accent)', borderRadius: 8, fontSize: 14, color: 'var(--text)', lineHeight: 1.6 }}>
            <b>현직 DJ 20% 할인</b> · 직접 예약·결제하시면 DJ 장비 전 품목에 적용돼요. 예약 화면에서 "현직 DJ예요"를 체크해 주세요.
          </div>
          <div className="pkg-grid">
            {data.dj_gear.map(item => <GearCard key={item.id} item={item} onBook={handleBook} inCart={inCart(item.name)} />)}
          </div>
          </>
        )}

        {/* 스피커 탭 */}
        {tab === '스피커' && (
          <>
            {['액티브 PA','액티브 PA 서브','라인어레이','라인어레이 서브','모니터'].map(cat => {
              const items = data.speakers.filter(s => s.cat === cat)
              if(!items.length) return null
              return (
                <div key={cat} id={`speaker-cat-${cat}`} style={{marginBottom: 40}}>
                  <div style={{fontSize:10,letterSpacing:'.2em',color:'var(--accent)',marginBottom:16}}>{cat.toUpperCase()}</div>
                  <div className="pkg-grid">{items.map(item => <GearCard key={item.id} item={item} onBook={handleBook} inCart={inCart(item.name)} />)}</div>
                </div>
              )
            })}
          </>
        )}

        {/* 마이크 탭 */}
        {tab === '마이크' && (
          <>
            <div className="pf-tabs">
              {Object.keys(MIC_FILTERS).map(f => <button key={f} className={`tab-btn${micFilter === f ? ' on' : ''}`} onClick={() => setMicFilter(f)}>{f}</button>)}
            </div>
            {['디지털 무선','아날로그 무선','유선 마이크','인이어 모니터'].filter(cat => !MIC_FILTERS[micFilter] || MIC_FILTERS[micFilter].includes(cat)).map(cat => {
              const items = data.mics.filter(m => m.cat === cat)
              if(!items.length) return null
              return (
                <div key={cat} style={{marginBottom: 40}}>
                  <div style={{fontSize:10,letterSpacing:'.2em',color:'var(--accent)',marginBottom:16}}>{cat.toUpperCase()}</div>
                  <div className="pkg-grid">{items.map(item => <GearCard key={item.id} item={item} onBook={handleBook} inCart={inCart(item.name)} />)}</div>
                </div>
              )
            })}
          </>
        )}

        {/* 콘솔 탭 */}
        {tab === '콘솔' && (
          <>
            {['디지털 콘솔','아날로그 콘솔','스테이지박스'].map(cat => {
              const items = data.consoles.filter(c => c.cat === cat)
              if(!items.length) return null
              return (
                <div key={cat} style={{marginBottom: 40}}>
                  <div style={{fontSize:10,letterSpacing:'.2em',color:'var(--accent)',marginBottom:16}}>{cat.toUpperCase()}</div>
                  <div className="pkg-grid">{items.map(item => <GearCard key={item.id} item={item} onBook={handleBook} inCart={inCart(item.name)} />)}</div>
                </div>
              )
            })}
          </>
        )}

        {/* 액세서리 탭 */}
        {tab === '액세서리' && (
          <div className="pkg-grid">
            {data.accessories.map(item => <GearCard key={item.id} item={item} onBook={handleBook} inCart={inCart(item.name)} />)}
          </div>
        )}

      </div>
      {/* 패키지 이미지 확대 */}
      {zoomImg && <Lightbox src={zoomImg.src} alt={zoomImg.alt} onClose={() => setZoomImg(null)} />}
    </div>
  )
}

// ─── 예약 폼 ────────────────────────────────────────────
// data.json 기반으로 GEAR_GROUPS 자동 생성 (RentalGear와 자동 동기화)
function parsePricingPrice(pricingArr) {
  if (!Array.isArray(pricingArr) || !pricingArr.length) return 0
  const str = pricingArr[0]?.p || ''
  const digits = String(str).replace(/[^\d]/g, '')
  return digits ? parseInt(digits, 10) : 0
}

function buildGearGroups(d) {
  const groups = []

  // 1) 패키지 (cat별로 그룹화: DJ PACKAGE / PA SYSTEM / LINE ARRAY 등)
  const PKG_LABEL = { 'DJ PACKAGE': 'DJ 패키지', 'PA SYSTEM': 'PA 시스템', 'LINE ARRAY': '라인어레이', 'POPUP SET': '팝업 세트' }
  const PKG_ORDER = ['DJ 패키지', '팝업 세트', 'PA 시스템', '라인어레이']
  const pkgGroupMap = {}
  ;(d.packages || []).forEach(p => {
    const label = PKG_LABEL[p.cat] || p.cat || '패키지'
    if (!pkgGroupMap[label]) pkgGroupMap[label] = []
    pkgGroupMap[label].push({ name: p.name, price: parsePricingPrice(p.pricing), img: p.img })
  })
  // 정해진 순서대로 패키지 그룹 추가 (정해진 것 먼저, 나머지는 뒤에)
  PKG_ORDER.forEach(lab => { if (pkgGroupMap[lab]) groups.push({ label: lab, items: pkgGroupMap[lab] }) })
  Object.entries(pkgGroupMap).forEach(([lab, items]) => { if (!PKG_ORDER.includes(lab)) groups.push({ label: lab, items }) })

  // 2) DJ 장비
  const djItems = (d.dj_gear || []).map(g => ({ name: g.name, price: g.price || 0, img: g.img }))
  if (djItems.length) groups.push({ label: 'DJ 장비', items: djItems })

  // 3) 스피커 — 소제목별로 분리 (액티브 PA 먼저)
  const SP_ORDER = ['액티브 PA', '액티브 PA 서브', '라인어레이', '라인어레이 서브', '모니터']
  const SP_LABEL = {
    '액티브 PA': '스피커 · 액티브 PA',
    '액티브 PA 서브': '스피커 · 액티브 PA 서브',
    '라인어레이': '스피커 · 라인어레이',
    '라인어레이 서브': '스피커 · 라인어레이 서브',
    '모니터': '스피커 · 모니터',
  }
  SP_ORDER.forEach(sub => {
    const items = (d.speakers || []).filter(s => s.cat === sub).map(g => ({ name: g.name, price: g.price || 0, img: g.img }))
    if (items.length) groups.push({ label: SP_LABEL[sub] || `스피커 · ${sub}`, items })
  })

  // 4) 나머지 카테고리
  const SECTIONS = [
    { key: 'mics',        label: '마이크' },
    { key: 'consoles',    label: '콘솔' },
    { key: 'accessories', label: '액세서리' },
  ]
  SECTIONS.forEach(({ key, label }) => {
    const items = (d[key] || []).map(g => ({ name: g.name, price: g.price || 0, img: g.img, ...(g.unit ? { unit: g.unit } : {}), ...(g.tag ? { tag: g.tag } : {}) }))
    if (items.length) groups.push({ label, items })
  })

  return groups
}

const GEAR_GROUPS = buildGearGroups(data)

// 사진을 못 불러오면 깨진 그림 아이콘과 대체 글씨(제목)가 카드 위에 겹쳐 보이지 않게 숨김
const hideBrokenImg = e => { e.currentTarget.style.visibility = 'hidden' }
const won = n => n.toLocaleString('ko-KR') + '원'
const getPrice = name => GEAR_GROUPS.flatMap(g => g.items).find(i => i.name === name)?.price || 0
const getGearMeta = name => GEAR_GROUPS.flatMap(g => g.items).find(i => i.name === name) || null

// ─── 같이 나가야 하는 장비 (필수 동반) ───────────────────
// JBL 8340A는 패시브라 전용 앰프 QSC DCA1824 없이는 못 나감. 1대든 4대든 앰프 반드시 포함 (준, 2026-12-20)
// 앰프 1대 = 8340A 최대 4대 (4채널, 채널당 1대)
const REQUIRED_ADDONS = {
  'JBL 8340A': { name: 'QSC DCA1824', per: 4 },
}
const addonMeta = name => [...(data.accessories || []), ...(data.amps || [])].find(g => g.name === name) || null
const isLockedAddon = item => !!item?.requiredBy
// 담은 장비를 바로 보여 주는 목록 (렌탈 화면 아래 장바구니 · 예약 화면 견적 바)
// 손님이 직접 담은 장비만 크게, 자동 포함 앰프와 추천은 아래 작은 글씨로
// 칩 안 작은 사진: 담을 때 넣어 둔 사진, 없으면 장비 목록에서 찾음
const chipImg = it => it.img || getGearMeta(it.name)?.img || addonMeta(it.name)?.img || ''
// 사진을 못 불러오면 사진 자리를 빼서 이름만 남김
const hideChipImg = e => { e.currentTarget.style.display = 'none'; e.currentTarget.parentElement?.classList.remove('has-img') }
function CartChips({ items, className = '', onClick, notes = [] }) {
  if (!items || items.length === 0) return null
  const own = items.filter(it => !it.requiredBy)
  const auto = items.filter(it => it.requiredBy)
  const small = [
    ...auto.map(it => `+ ${it.name} ${it.qty || 1}대 자동 포함`),
    ...notes,
  ]
  return (
    <div className={`cart-list${className ? ' ' + className : ''}`} onClick={onClick}>
      <div className="cart-chips">
        {own.map(it => (
          <span key={it.name} className={`cart-chip${chipImg(it) ? ' has-img' : ''}`}>
            {chipImg(it) && (
              <img className="cart-chip-img" src={chipImg(it)} alt="" loading="lazy"
                referrerPolicy="no-referrer" onError={hideChipImg} />
            )}
            {it.name}{(it.qty || 1) > 1 && <b> ×{it.qty}</b>}
          </span>
        ))}
      </div>
      {small.length > 0 && <div className="cart-notes">{small.join(' · ')}</div>}
    </div>
  )
}
// 목록에 필수 동반 장비를 붙여서 돌려줌 (부모 바로 뒤에, requiredBy 표시, 수량은 부모 대수에 맞춰 고정)
// 부모가 빠지면 자동으로 붙었던 장비도 빠짐. 부모가 있는 동안 앰프를 빼거나 수량을 줄여도 다시 맞춰짐
function applyRequiredAddons(items) {
  const need = {}
  items.forEach(it => {
    const rule = REQUIRED_ADDONS[it.name]
    if (!rule) return
    const q = Math.max(1, Math.ceil((it.qty || 1) / rule.per))
    need[rule.name] = { qty: (need[rule.name]?.qty || 0) + q, by: it.name }
  })
  let out = items.filter(it => !(it.requiredBy && !need[it.name]))
  Object.entries(need).forEach(([name, { qty, by }]) => {
    const i = out.findIndex(it => it.name === name)
    if (i >= 0) {
      out[i] = { ...out[i], qty, requiredBy: by }
    } else {
      const meta = addonMeta(name)
      const item = { ...(meta || {}), name, price: meta?.price || 0, img: meta?.img, qty, requiredBy: by }
      const pi = out.findIndex(it => it.name === by)
      out = [...out.slice(0, pi + 1), item, ...out.slice(pi + 1)]
    }
  })
  return out
}

// 시작일~종료일 → 총 일수 (당일 = 1일, 1박2일 = 2일)
function calcDays(startStr, endStr) {
  if (!startStr || !endStr) return 1
  const s = new Date(startStr)
  const e = new Date(endStr)
  if (isNaN(s) || isNaN(e)) return 1
  const diff = Math.round((e - s) / 86400000) + 1
  return diff > 0 ? diff : 1
}

// 한국 시간 기준 오늘 (toISOString은 UTC라 오전 9시 전에는 어제 날짜가 나옴)
const kstToday = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)
// '2026-11-14' → '11/14(토)'
const fmtDay = d => {
  if (!d) return ''
  const [y, m, dd] = d.split('-').map(Number)
  const w = '일월화수목금토'[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()]
  return `${m}/${dd}(${w})`
}
// ISO 시각 → 한국 시간 'M/D HH:MM'
const fmtKst = iso => {
  if (!iso) return ''
  const t = new Date(new Date(iso).getTime() + 9 * 3600 * 1000)
  if (isNaN(t)) return ''
  return `${t.getUTCMonth() + 1}/${t.getUTCDate()} ${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`
}

// 일수 → 할인율 (장기 렌탈 할인표)
function calcDiscount(days) {
  if (days >= 60) return { rate: 0.80, label: '2개월 이상 80% 할인' }
  if (days >= 30) return { rate: 0.70, label: '1개월 이상 70% 할인' }
  if (days >= 21) return { rate: 0.60, label: '20박 21일 이상 60% 할인' }
  if (days >= 11) return { rate: 0.50, label: '10박 11일 이상 50% 할인' }
  if (days >= 7)  return { rate: 0.30, label: '6박 7일 이상 30% 할인' }
  if (days >= 4)  return { rate: 0.20, label: '3박 4일 이상 20% 할인' }
  return { rate: 0, label: '' }
}

// 일수 → 표기 문자열 (e.g. "3박 4일", "1일")
function formatDuration(days) {
  if (days <= 1) return '1일'
  return `${days - 1}박 ${days}일`
}

// 오퍼레이터 추천 장비 판별 (마이크 / 콘솔). 장비만 빌릴 수도 있어서 필수가 아니라 추천만 함
// 인이어 모니터, 스테이지박스는 제외
const OPERATOR_RECOMMEND_NAMES = new Set([
  ...(data.mics || []).filter(g => g.cat !== '인이어 모니터').map(g => g.name),
  ...(data.consoles || []).filter(g => g.cat !== '스테이지박스').map(g => g.name),
])
function recommendsOperator(name) {
  return OPERATOR_RECOMMEND_NAMES.has(name)
}

// 현직 DJ 할인: 본인이 직접 예약·결제하면 DJ 장비 낱개 품목만 20%
// 장기 렌탈 할인(3박 4일부터 20% 이상)과는 중복 안 됨 → 장기 할인이 없는 기간에만 적용
const DJ_PRO_RATE = 0.20
const DJ_PRO_LABEL = '현직 DJ 20% 할인 (DJ 장비)'
const DJ_GEAR_NAMES = new Set((data.dj_gear || []).map(g => g.name))

const OPERATOR_FEE = 500000  // 음향 오퍼레이터 일당 (선택)
// 스텝 인원을 추천하는 패키지 (필수 아님, 고르면 스텝 금액 200,000원/일 · 인원당)
// 지금은 없음: 스텝은 DJ FULL SET(필수)만 안내하고, 그 외에는 손님이 원할 때 스텝 칸에서 고름
const STAFF_RECOMMEND = {}
const STAFF_RECOMMEND_NOTE = {}
const INSTALL_FEE = 200000  // 전체 설치/철수 비용 (선택)
// 설치/철수와 스텝이 필수인 패키지 (선택하면 자동 체크, 해제 불가)
// DJ FULL SET: 설치/철수 + 스텝 2명 필수, 합쳐서 400,000원 고정 (스텝 2명이 설치/철수까지 담당)
const REQUIRED_SERVICES = {
  'DJ FULL SET': { install: true, staff: 2, bundleFee: 400000 },
}

function Booking({ setPage, cartItems, removeFromCart, clearCart, updateCartQty }) {
  // 날짜는 기본값 없이 고객이 직접 고르게 함 (기본값이면 실제 필요한 날짜인지 구분 불가)
  // 장비를 더 담으러 렌탈 화면에 다녀와도 적던 내용이 남도록 이 창(탭) 안에서만 임시 저장
  const [form, setForm] = useState(() => {
    const blank = { name: '', phone: '', startDate: '', endDate: '', type: '', area: '', gear: [], qty: {}, operator: 'no', install: false, staffCount: 0, rehearsal: false, rehearsalDate: '', djPro: false, note: '' }
    try {
      const saved = loadSaved(LS_BOOKING_DRAFT, CART_TTL) || JSON.parse(sessionStorage.getItem('bookingDraft') || 'null')
      return saved ? { ...blank, ...saved } : blank
    } catch (_) { return blank }
  })
  const [done, setDone] = useState(false)
  useEffect(() => {
    try {
      if (done) { sessionStorage.removeItem('bookingDraft'); removeLocal(LS_BOOKING_DRAFT) }   // 접수 끝나면 임시 저장 지움
      else saveLocal(LS_BOOKING_DRAFT, form)   // 기기에 저장(7일): 앱을 닫았다 열거나 새로고침해도 적던 내용 유지
    } catch (_) {}
  }, [form, done])
  // 렌탈 화면으로 돌아가 장비·패키지 더 담기 (담은 장비와 적던 내용은 그대로)
  const goAddMore = () => { setQuoteOpen(false); setPage('rental') }
  // 견적 요약은 접힌 채로 시작 (펼치면 화면 아래에서 올라오는 시트 + 뒤 화면 어둡게)
  const [quoteOpen, setQuoteOpen] = useState(false)
  useEffect(() => {
    document.body.style.overflow = quoteOpen ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [quoteOpen])
  // 시트를 아래로 쓸어내리면 닫기. 덜 내리면 제자리로 돌아옴.
  // 머리(손잡이 막대 포함)는 언제든, 안쪽 목록은 맨 위까지 올라가 있을 때만 끌림.
  // 아이폰 사파리에서 확실히 되게 손가락은 터치 이벤트로 받고, 마우스만 포인터 이벤트로 받음.
  const sheetRef = useRef(null)
  const backdropRef = useRef(null)
  const sheetDrag = useRef({ y0: 0, dy: 0, t0: 0, active: false, moved: false, mode: '' })
  const sheetDragStart = (y) => {
    sheetDrag.current = { y0: y, dy: 0, t0: Date.now(), active: true, moved: false, mode: '' }
  }
  const sheetDragMove = (y) => {
    const d = sheetDrag.current
    const dy = Math.max(0, y - d.y0)
    d.dy = dy
    if (dy > 6) d.moved = true
    const el = sheetRef.current
    if (!el) return
    el.style.transition = 'none'
    el.style.transform = `translateY(${dy}px)`
    if (backdropRef.current) {
      backdropRef.current.style.transition = 'none'
      backdropRef.current.style.opacity = String(Math.max(0, 1 - dy / el.offsetHeight))
    }
  }
  const sheetDragEnd = () => {
    const d = sheetDrag.current
    if (!d.active) return
    d.active = false
    const el = sheetRef.current
    const h = el ? el.offsetHeight : 600
    const speed = d.dy / Math.max(1, Date.now() - d.t0)
    const shouldClose = d.dy > Math.min(120, h * 0.25) || (d.dy > 30 && speed > 0.6)
    if (el) {
      el.style.transition = 'transform .2s ease-out'
      el.style.transform = shouldClose ? `translateY(${h}px)` : ''
    }
    if (backdropRef.current) {
      backdropRef.current.style.transition = 'opacity .2s ease-out'
      backdropRef.current.style.opacity = shouldClose ? '0' : ''
    }
    if (shouldClose) setTimeout(() => setQuoteOpen(false), 190)
    else setTimeout(() => { if (el) el.style.transition = '' }, 210)
  }
  // 마우스 (컴퓨터)
  const onSheetPointerDown = (e) => {
    if (!quoteOpen || e.pointerType !== 'mouse' || e.button > 0) return
    sheetDragStart(e.clientY)
  }
  const onSheetPointerMove = (e) => {
    const d = sheetDrag.current
    if (e.pointerType !== 'mouse' || !d.active) return
    if (!d.moved && e.clientY - d.y0 > 6) {
      try { e.currentTarget.setPointerCapture(e.pointerId) } catch (_) {}
    }
    sheetDragMove(e.clientY)
  }
  const onSheetPointerUp = (e) => { if (e.pointerType === 'mouse') sheetDragEnd() }
  // 손가락 (휴대폰) — touchmove를 막아야 해서 passive: false로 직접 붙임
  useEffect(() => {
    if (!quoteOpen) return
    const el = sheetRef.current
    if (!el) return
    const onStart = (e) => {
      if (e.touches.length !== 1) { sheetDrag.current.active = false; return }
      const t = e.target
      const body = t && t.closest ? t.closest('.quote-sheet-body') : null
      if (body && t.closest('input, textarea, select')) { sheetDrag.current.active = false; return }
      sheetDragStart(e.touches[0].clientY)
      sheetDrag.current.mode = body ? 'body' : 'head'
      sheetDrag.current.body = body
    }
    const onMove = (e) => {
      const d = sheetDrag.current
      if (!d.active) return
      const y = e.touches[0].clientY
      const raw = y - d.y0
      if (d.mode === 'body' && !d.claimed) {
        if (raw === 0) return
        // 목록이 맨 위이고 아래로 끌 때만 시트를 끌고, 아니면 목록 스크롤에 맡김
        if (raw < 0 || (d.body && d.body.scrollTop > 0)) { d.active = false; return }
      }
      d.claimed = true
      if (e.cancelable) e.preventDefault()
      sheetDragMove(y)
    }
    const onEnd = () => {
      const d = sheetDrag.current
      if (d.claimed) { d.claimed = false; sheetDragEnd() } else d.active = false
    }
    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onEnd)
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
    }
  }, [quoteOpen])
  // 닫힌 뒤 (그려지기 전에) 끌던 흔적 지우기
  useLayoutEffect(() => {
    if (quoteOpen) return
    if (sheetRef.current) { sheetRef.current.style.transform = ''; sheetRef.current.style.transition = '' }
  }, [quoteOpen])

  // 장바구니 ↔ form.gear 동기화
  // fromCart: 장바구니에서 들어온 장비 이름. 장바구니에서 빠지면 폼에서도 뺌
  // (예약 화면 장비 목록에서 직접 고른 장비는 건드리지 않음)
  useEffect(() => {
    const names = (cartItems || []).map(c => c.name)
    setForm(f => {
      const fromCart = f.fromCart || []
      const removed = fromCart.filter(n => !names.includes(n))
      const missing = names.filter(n => !f.gear.includes(n))
      const newFromCart = names
      if (!removed.length && !missing.length && fromCart.length === newFromCart.length) return f
      const newQty = { ...f.qty }
      removed.forEach(n => { delete newQty[n] })
      missing.forEach(n => { if (!newQty[n]) newQty[n] = 1 })
      const gear = [...f.gear.filter(g => !removed.includes(g)), ...missing]
      return { ...f, gear, qty: newQty, fromCart: newFromCart }
    })
  }, [cartItems])

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const toggleGear = g => {
    // 필수 동반 장비(8340A 전용 앰프)는 8340A가 있는 동안 못 뺌
    if (selectedItems.some(it => it.name === g && isLockedAddon(it))) return
    // 장바구니에서 온 장비를 끄면 장바구니에서도 뺌 (안 빼면 합계에 계속 남음)
    if (form.gear.includes(g) && cartItems.some(c => c.name === g)) { removeCartItem(g); return }
    setForm(f => {
      const has = f.gear.includes(g)
      if (has) {
        const q = { ...f.qty }; delete q[g]
        return { ...f, gear: f.gear.filter(x => x !== g), qty: q }
      }
      return { ...f, gear: [...f.gear, g], qty: { ...f.qty, [g]: 1 } }
    })
  }
  const setQty = (name, n) => setForm(f => ({ ...f, qty: { ...f.qty, [name]: Math.max(1, Math.min(99, n)) } }))
  // 수량 바꾸기: 장바구니 장비면 장바구니 수량도 같이 (합계는 장바구니 수량을 따라감)
  const changeQty = (name, n) => {
    const v = Math.max(1, Math.min(99, n))
    if (cartItems.some(c => c.name === name)) updateCartQty(name, v)
    setQty(name, v)
  }

  // 선택한 장비 명세 (form.gear + 카트의 커스텀 아이템 + 수량)
  const selectedItems = (() => {
    const items = []
    form.gear.forEach(name => {
      const meta = getGearMeta(name)
      const cartItem = cartItems.find(c => c.name === name)
      const qty = cartItem?.qty || form.qty[name] || 1
      if (meta) items.push({ name, price: meta.price || 0, img: meta.img, qty })
      else {
        if (cartItem) items.push({ name, price: cartItem.price || 0, img: cartItem.img, qty })
      }
    })
    cartItems.forEach(c => {
      if (!items.some(i => i.name === c.name)) {
        items.push({ name: c.name, price: c.price || 0, img: c.img, qty: c.qty || form.qty[c.name] || 1 })
      }
    })
    // 8340A가 있으면 전용 앰프(QSC DCA1824)를 반드시 포함
    return applyRequiredAddons(items)
  })()
  const qtyOf = name => selectedItems.find(i => i.name === name)?.qty || form.qty[name] || 1

  const subtotal = selectedItems.reduce((s, i) => s + (i.price || 0) * (i.qty || 1), 0)
  const days = calcDays(form.startDate, form.endDate)
  const longDiscount = calcDiscount(days)
  const grossTotal = subtotal * days
  const djGearSubtotal = selectedItems.filter(i => DJ_GEAR_NAMES.has(i.name)).reduce((s, i) => s + (i.price || 0) * (i.qty || 1), 0)
  const djProOn = !!form.djPro && djGearSubtotal > 0 && longDiscount.rate === 0
  const discount = djProOn ? { rate: DJ_PRO_RATE, label: DJ_PRO_LABEL } : longDiscount
  const discountAmount = Math.round((djProOn ? djGearSubtotal * days : grossTotal) * discount.rate)

  // 마이크 / 콘솔이 담기면 오퍼레이터 추천 (필수 아님, 손님이 고를 때만 합계에 더함)
  const recommendOperatorItems = selectedItems.filter(it => recommendsOperator(it.name))
  const operatorRecommended = recommendOperatorItems.length > 0
  const effectiveOperator = form.operator
  const operatorFee = effectiveOperator === 'yes' ? OPERATOR_FEE * days : 0
  // 필수 설치/스텝 패키지 자동 감지 (락됨)
  const requiredServiceItems = selectedItems.filter(it => REQUIRED_SERVICES[it.name])
  const installRequired = requiredServiceItems.some(it => REQUIRED_SERVICES[it.name].install)
  const staffMin = requiredServiceItems.reduce((m, it) => Math.max(m, REQUIRED_SERVICES[it.name].staff || 0), 0)
  const requiredServiceNames = requiredServiceItems.map(it => it.name).join(', ')
  // 스텝 추천 패키지 (필수 아님)
  const staffRecommendItems = selectedItems.filter(it => STAFF_RECOMMEND[it.name])
  const staffRecommend = staffRecommendItems.reduce((m, it) => Math.max(m, STAFF_RECOMMEND[it.name]), 0)
  const staffRecommendNames = staffRecommendItems.map(it => it.name).join(', ')
  const effectiveInstall = installRequired || form.install
  const effectiveStaff = Math.max(form.staffCount || 0, staffMin)
  // 필수 서비스 묶음 요금 (설치/철수 + 필수 스텝 합산 고정가)
  const serviceBundleFee = requiredServiceItems.reduce((m, it) => Math.max(m, REQUIRED_SERVICES[it.name].bundleFee || 0), 0)
  const hasBundle = serviceBundleFee > 0
  const installFee = hasBundle ? 0 : (effectiveInstall ? INSTALL_FEE : 0)
  const STAFF_FEE = 200000
  const billableStaff = hasBundle ? effectiveStaff - staffMin : effectiveStaff
  const staffFee = billableStaff * STAFF_FEE * days
  const rehearsalFee = form.rehearsal ? Math.round(subtotal * 0.5) : 0
  const finalPrice = grossTotal - discountAmount + operatorFee + serviceBundleFee + installFee + staffFee + rehearsalFee

  // 관심 장비 카드: 담은 장비(위, 크게)와 아직 안 담은 장비(아래, 작게)에서 같이 씀
  const isGearOn = (name) => form.gear.includes(name) || selectedItems.some(it => it.name === name && isLockedAddon(it))
  const selectedGearMeta = selectedItems.map(it => getGearMeta(it.name)).filter(Boolean)
  const renderGearCard = ({name, price, img}, compact) => {
    const meta = getGearMeta(name) || {}
                      const lockedAddon = selectedItems.find(it => it.name === name && isLockedAddon(it))
    const on = form.gear.includes(name) || !!lockedAddon
    const qty = qtyOf(name)
    const needsOp = recommendsOperator(name)
    return (
      <div key={name}
        style={{
          background: on ? 'rgba(var(--accent-rgb),0.08)' : 'var(--bg2)',
          border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
          borderRadius: 10,
          overflow: 'hidden',
          cursor: lockedAddon ? 'default' : 'pointer',
          transition: 'all .15s ease',
          display: 'flex',
          flexDirection: 'column',
        }}
        onClick={() => toggleGear(name)}
      >
        {/* 이미지 영역 */}
        <div style={{
          position: 'relative', width: '100%', aspectRatio: compact ? '1.25 / 1' : '1.3 / 1',
          background: 'var(--bg)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          overflow: 'hidden'
        }}>
          {img ? (
            <img src={img} alt={name} loading="lazy"
              style={{ width: '100%', height: '100%', objectFit: 'contain', objectPosition: 'center' }} />
          ) : (
            <div style={{ fontSize: 32, color: 'var(--text)' }}>♪</div>
          )}
          {/* 오퍼레이터 추천 배지 */}
          {needsOp && (
            <div style={{
              position: 'absolute', top: 8, left: 8,
              background: 'rgba(var(--accent-rgb),0.95)', color: '#ffffff',
              fontSize: compact ? 8 : 9, letterSpacing: '.05em', fontWeight: 700,
              padding: compact ? '2px 4px' : '3px 7px', borderRadius: 3
            }}>OPERATOR 추천</div>
          )}
          {/* 선택 체크박스 (흰 박스, 선택하면 ✓) */}
          <div aria-hidden="true" style={{
            position: 'absolute', top: 8, right: 8,
            width: compact ? 20 : 24, height: compact ? 20 : 24, borderRadius: 5,
            background: '#ffffff',
            border: `2px solid ${on ? '#111111' : '#c8c8c6'}`,
            boxShadow: '0 1px 4px rgba(0,0,0,0.25)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 15, lineHeight: 1, color: '#111111', fontWeight: 900,
          }}>{on ? '✓' : ''}</div>
        </div>

        {/* 본문 */}
        <div style={{ padding: compact ? '7px 8px' : '10px 12px', display: 'flex', flexDirection: 'column', gap: compact ? 3 : 6 }}>
          <div style={{
            fontSize: compact ? 11 : 13, color: 'var(--text)', fontWeight: 600,
            lineHeight: 1.3, minHeight: compact ? 28 : 34,
            display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
            overflow: 'hidden'
          }}>{name}</div>
          {meta.tag && <div style={{ fontSize: compact ? 9 : 11, color: 'var(--accent)', fontWeight: 700 }}>{meta.tag}</div>}
          {price > 0 && (
            <div style={{ fontSize: compact ? 11 : 13, color: 'var(--accent)', fontWeight: 700 }}>{won(price)} <span style={{ fontSize: 10, color: 'var(--text)', fontWeight: 400 }}>/{meta.unit ? `${meta.unit}·일` : '일'}</span></div>
          )}

          {/* 8340A 전용 앰프: 자동 포함, 못 뺌 */}
          {lockedAddon && (
            <div style={{ marginTop: 6, padding: '6px 4px', borderTop: '1px solid var(--border)', fontSize: 11, color: '#FF7A7A', fontWeight: 700 }}>
              {lockedAddon.requiredBy} 전용 · 필수 포함 {lockedAddon.qty}대
            </div>
          )}
          {/* 수량 컨트롤 (선택된 경우만) */}
          {on && !lockedAddon && (
            <div
              onClick={e => e.stopPropagation()}
              style={{
                display: 'flex', alignItems: 'center', gap: 10,
                marginTop: 6, padding: '6px 4px',
                borderTop: '1px solid var(--border)'
              }}>
              <span style={{ fontSize: 10, color: 'var(--text)', letterSpacing: '.1em' }}>수량</span>
              <button type="button"
                onClick={() => changeQty(name, qty - 1)}
                disabled={qty <= 1}
                style={{
                  width: 28, height: 28, borderRadius: 4,
                  background: qty <= 1 ? 'var(--bg2)' : 'var(--bg2)',
                  border: '1px solid var(--border)', color: qty <= 1 ? 'var(--text)' : '#fff',
                  cursor: qty <= 1 ? 'not-allowed' : 'pointer',
                  fontSize: 16, lineHeight: 1, fontWeight: 700,
                  display: 'flex', alignItems: 'center', justifyContent: 'center'
                }}>−</button>
              <span style={{
                fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif", fontSize: 20,
                color: 'var(--text)', minWidth: 28, textAlign: 'center'
              }}>{qty}</span>
              <button type="button"
                onClick={() => changeQty(name, qty + 1)}
                style={{
                  width: 28, height: 28, borderRadius: 4,
                  background: 'var(--bg2)', border: '1px solid var(--border)', color: 'var(--text)',
                  cursor: 'pointer', fontSize: 16, lineHeight: 1, fontWeight: 700,
                  display: 'flex', alignItems: 'center', justifyContent: 'center'
                }}>+</button>
              {price > 0 && (
                <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--accent)', fontWeight: 700 }}>
                  = {won(price * qty)}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    )
  }

  const removeCartItem = (name) => {
    removeFromCart(name)
    setForm(f => ({ ...f, gear: f.gear.filter(g => g !== name) }))
  }

  // 필수 칸이 비어 있으면 경고 창 대신 시트를 닫고 첫 빈 칸으로 이동 (빨간 테두리 + 짧은 안내)
  const reqRefs = useRef({})
  const [missingTried, setMissingTried] = useState(false)
  const REQUIRED_FIELDS = [['name', '이름을 입력해 주세요'], ['phone', '연락처를 입력해 주세요'], ['startDate', '대여 시작일을 골라 주세요'], ['endDate', '반납일을 골라 주세요']]
  const missingMsg = (k) => {
    if (!missingTried || form[k]) return null
    const hit = REQUIRED_FIELDS.find(([key]) => key === k)
    return hit ? hit[1] : null
  }
  const missStyle = (k) => missingMsg(k) ? { borderColor: '#FF7A7A', boxShadow: '0 0 0 1px #FF7A7A' } : undefined
  const missHint = (k) => missingMsg(k) ? <div style={{ color: '#FF7A7A', fontSize: 12, marginTop: 6, fontWeight: 600 }}>{missingMsg(k)}</div> : null
  const jumpToMissing = () => {
    const first = REQUIRED_FIELDS.find(([k]) => !form[k])
    if (!first) return false
    setMissingTried(true)
    setQuoteOpen(false)
    const el = reqRefs.current[first[0]]
    if (el) {
      // 아이폰은 탭 안에서 바로 포커스해야 키보드가 뜸 (날짜 칸은 달력이 갑자기 뜨지 않게 포커스 안 함)
      if (el.type !== 'date') { try { el.focus({ preventScroll: true }) } catch (_) { el.focus() } }
      setTimeout(() => { el.scrollIntoView({ behavior: 'smooth', block: 'center' }) }, 220)
    }
    return true
  }

  // 저장·알림용 장비 목록과 수량은 합계를 계산한 목록(selectedItems)에서 그대로 가져옴
  const savedGear = selectedItems.map(i => i.name)
  const savedQty = Object.fromEntries(selectedItems.map(i => [i.name, i.qty || 1]))

  const submit = async () => {
    if (jumpToMissing()) return
    try {
      await addDoc(collection(db, 'requests'), {
        name: form.name,
        phone: form.phone,
        date: form.startDate,       // 호환성 (기존 admin 표시)
        startDate: form.startDate,
        endDate: form.endDate,
        dur: formatDuration(days),  // 호환성
        days,
        type: form.type,
        area: form.area || '',
        gear: savedGear,
        qty: savedQty,
        items: selectedItems.map(i => ({ name: i.name, price: i.price || 0, qty: i.qty || 1, ...(i.requiredBy ? { requiredBy: i.requiredBy } : {}) })),
        operator: effectiveOperator,
        operatorRecommended,
        operatorFee,
        install: effectiveInstall,
        installRequired,
        installFee,
        staffCount: effectiveStaff,
        staffRequired: staffMin,
        serviceBundleFee,
        staffFee,
        rehearsal: form.rehearsal,
        rehearsalDate: form.rehearsalDate,
        rehearsalFee,
        note: form.note,
        subtotal,
        discountRate: discount.rate,
        discountLabel: discount.label,
        discountAmount,
        finalPrice,
        status: '신청',
        channel: 'app',
        createdAt: new Date().toISOString(),
        serverTime: serverTimestamp(),
      })
      // 어드민에게 푸시 알림 발송 (실패해도 예약은 정상 처리)
      try {
        fetch('/api/notify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: form.name,
            phone: form.phone,
            date: form.startDate,
            dur: formatDuration(days),
            type: form.type,
            gear: savedGear,
            qty: savedQty,
            operator: form.operator,
            note: [djProOn && '현직 DJ 할인 신청 (본인 확인 필요)', form.area && `공연장 대략 평수: ${form.area}`, form.note].filter(Boolean).join(' / '),
            finalPrice,
          }),
        }).catch(err => console.warn('알림 발송 실패 (무시됨):', err))
      } catch (_) {}
      clearCart && clearCart()
      try { sessionStorage.removeItem('bookingDraft'); removeLocal(LS_BOOKING_DRAFT) } catch (_) {}
      setDone(true)
    } catch (e) {
      console.error('예약 저장 실패:', e)
      alert('예약 신청 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.\n\n' + (e?.message || ''))
    }
  }

  if (done) return (
    <div className="rk" style={{ minHeight: '80vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: 44, color: 'var(--accent)', marginBottom: 20 }}>✓</div>
        <h2 style={{ fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif", fontSize: 38, letterSpacing: '.1em', marginBottom: 14 }}>예약 문의 완료</h2>
        <p style={{ color: 'var(--text)', marginBottom: 12, fontSize: 14 }}>빠른 시간 내에 카카오톡 또는 전화로 연락드리겠습니다.</p>
        <p style={{ color: 'var(--muted)', marginBottom: 36, fontSize: 12, lineHeight: 1.7 }}>
          견적 확정 후 결제 안내를 보내드립니다 · 계좌이체<br />
          International guests: card payment (Visa · Master) via PayPal is available.
        </p>
        <button className="btn-ghost" onClick={() => setPage('landing')}>홈으로</button>
      </div>
    </div>
  )

  return (
    <div className="rk bk">
      <div className="booking-wrap">
        <div style={{ marginBottom: 44 }}>
          <div className="gold-bar" />
          <h1 className="section-title">RESERVATION</h1>
          <p style={{ color: 'var(--text)', fontSize: 13 }}>장비 예약 문의 — 확인 후 상세 견적을 안내드립니다</p>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>


          {/* ─── 서비스 안내 ─── */}
          <div style={{ fontSize: 11, color: 'var(--text)', lineHeight: 1.8, padding: '14px 16px', background: 'rgba(var(--accent-rgb),0.04)', borderLeft: `2px solid ${'var(--accent)'}`, borderRadius: 4 }}>
            <strong style={{ color: 'var(--accent)', letterSpacing: '.05em', display: 'block', marginBottom: 8 }}>📋 서비스 안내</strong>
            기본 대여는 직접 수령 / 반납 기준이며 행사 시간 6시간 기준입니다. 배송 요청 시 퀵비 별도 (서울 기준 왕복 80,000원, 시가에 따라 변동될 수 있어요), 설치 및 철수 +200,000원은 선택 가능합니다. 현장 상주가 필요하신 경우 음향 오퍼레이터 +500,000원 / 스텝 +200,000원으로 별도 요청 가능합니다.
            <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid rgba(var(--accent-rgb),0.15)' }}>
              <strong style={{ color: 'var(--accent)', fontSize: 10, letterSpacing: '.05em' }}>📦 수령 / 배송</strong><br />
              · <strong style={{ color: 'var(--text)' }}>직접 수령</strong>: 창고 방문 (고양시 향동 현대테라타워) / DJ 장비는 이태원 또는 논현동 픽업 가능<br />
              · <strong style={{ color: 'var(--text)' }}>배송</strong>: 퀵비 서울 왕복 80,000원 기준 (시가에 따라 변동될 수 있어요) / 그외 지방 별도 시세 협의
            </div>
            <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid rgba(var(--accent-rgb),0.15)' }}>
              <strong style={{ color: 'var(--accent)', fontSize: 10, letterSpacing: '.05em' }}>🗓️ 장기 렌탈 할인</strong><br />
              · 3박 4일 이상 20% · 6박 7일 이상 30% · 10박 11일 이상 50%<br />
              · 20박 21일 이상 60% · 1개월 이상 70% · 2개월 이상 80%
            </div>
            <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid rgba(var(--accent-rgb),0.15)' }}>
              <strong style={{ color: 'var(--accent)', fontSize: 10, letterSpacing: '.05em' }}>🎧 현직 DJ 할인</strong><br />
              · 현직 DJ가 직접 예약·결제하면 DJ 장비 20% 할인 (패키지 제외, 장기 렌탈 할인과 중복 불가)
            </div>
            <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid rgba(var(--accent-rgb),0.15)' }}>
              <strong style={{ color: 'var(--accent)', fontSize: 10, letterSpacing: '.05em' }}>⚠️ 고장 / 파손 안내</strong><br />
              · 장비 반납 시 고장 또는 파손이 확인될 경우 수리 비용이 청구될 수 있습니다.<br />
              · 사용 중 이상이 발생하면 즉시 연락 주시기 바랍니다. 임의 수리는 불가합니다.
            </div>
          </div>

          {/* 이름/연락처 */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px,100%),1fr))', gap: 14 }}>
            {[['name','이름 *','김익텐','text'],['phone','연락처 *','010-0000-0000','tel']].map(([k,l,p,t]) => (
              <div key={k}>
                <label style={{ fontSize: 11, letterSpacing: '.12em', color: 'var(--text)', display: 'block', marginBottom: 7 }}>{l}</label>
                <input type={t} className="field" placeholder={p} value={form[k]} onChange={e => set(k, e.target.value)}
                  ref={el => { reqRefs.current[k] = el }} style={missStyle(k)} />
                {missHint(k)}
              </div>
            ))}
          </div>

          {/* 날짜 (시작일 ~ 반납일) / 행사유형 */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px,1fr))', gap: 14 }}>
            <div>
              <label style={{ fontSize: 11, letterSpacing: '.12em', color: 'var(--text)', display: 'block', marginBottom: 7 }}>대여 시작일 *</label>
              <input type="date" className="field" value={form.startDate} min={kstToday()}
                ref={el => { reqRefs.current.startDate = el }} style={missStyle('startDate')}
                onChange={e => {
                  const v = e.target.value
                  setForm(f => ({
                    ...f,
                    startDate: v,
                    // 종료일이 없거나 시작일보다 빠르면 시작일로 자동 보정
                    endDate: (!f.endDate || f.endDate < v) ? v : f.endDate
                  }))
                }} />
              {missHint('startDate')}
              {/* 아이폰 사파리는 빈 날짜 칸에 오늘 날짜를 회색으로 보여줘서 고른 것처럼 보임 → 안내 */}
              {!form.startDate && form.endDate && (
                <div style={{ fontSize: 11, color: '#FF7A7A', marginTop: 6 }}>시작일을 눌러서 골라 주세요 (회색 날짜는 선택 전이에요)</div>
              )}
            </div>
            <div>
              <label style={{ fontSize: 11, letterSpacing: '.12em', color: 'var(--text)', display: 'block', marginBottom: 7 }}>반납일 *</label>
              <input type="date" className="field" value={form.endDate}
                min={form.startDate || undefined}
                ref={el => { reqRefs.current.endDate = el }} style={missStyle('endDate')}
                onChange={e => set('endDate', e.target.value)} />
              {missHint('endDate')}
            </div>
            <div>
              <label style={{ fontSize: 11, letterSpacing: '.12em', color: 'var(--text)', display: 'block', marginBottom: 7 }}>행사 유형</label>
              <select className="field" value={form.type} onChange={e => set('type', e.target.value)}>
                {['','브랜드 이벤트','기업 행사','공연/콘서트','클럽/파티','야외 페스티벌','웨딩','기타'].map(t => <option key={t}>{t}</option>)}
              </select>
            </div>
            <div>
              <label style={{ fontSize: 11, letterSpacing: '.12em', color: 'var(--text)', display: 'block', marginBottom: 7 }}>공연장 대략 평수</label>
              <input className="field" value={form.area || ''} onChange={e => set('area', e.target.value)} placeholder="예: 약 50평 (대략이면 돼요)" />
            </div>
          </div>

          {/* 오퍼레이터 */}
          <div>
            <label style={{ fontSize: 11, letterSpacing: '.12em', color: 'var(--text)', display: 'block', marginBottom: 10 }}>
              오퍼레이터 / 엔지니어
              {operatorRecommended ? (
                <span style={{ marginLeft: 8, color: 'var(--accent)', fontSize: 10, letterSpacing: '.05em' }}>
                  · 추천
                </span>
              ) : (
                <span style={{ marginLeft: 8, color: 'var(--text)', fontSize: 10 }}>· 선택 사항</span>
              )}
            </label>
            {operatorRecommended && (
              <div style={{
                background: 'rgba(var(--accent-rgb),0.07)',
                border: `1px solid ${'var(--accent)'}`,
                borderRadius: 8, padding: '12px 16px', marginBottom: 10,
              }}>
                <div style={{ fontSize: 13, color: 'var(--accent)', fontWeight: 700, marginBottom: 4 }}>
                  🎚 마이크·콘솔이 들어가는 행사는 오퍼레이터를 추천해요 (일당 {won(OPERATOR_FEE)})
                </div>
                <div style={{ fontSize: 11, color: 'var(--text)' }}>
                  선택하신 {recommendOperatorItems.map(it => it.name).slice(0, 2).join(', ')}
                  {recommendOperatorItems.length > 2 && ` 외 ${recommendOperatorItems.length - 2}개`}
                  {' '}운영에 전문 엔지니어를 추천드려요. 장비만 빌리셔도 되고, '필요함'을 고르시면 합계에 더해져요.
                </div>
              </div>
            )}
            {(
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px,1fr))', gap: 10 }}>
                {[
                  { v: 'no', label: '필요 없음', sub: '셀프 운영' },
                  { v: 'yes', label: '필요함', sub: `+ 일당 ${won(OPERATOR_FEE)}` },
                  { v: 'consult', label: '협의', sub: '카톡 상의' },
                ].map(opt => {
                  const on = form.operator === opt.v
                  return (
                    <div key={opt.v} onClick={() => set('operator', opt.v)}
                      style={{
                        background: on ? 'rgba(var(--accent-rgb),0.08)' : 'var(--bg2)',
                        border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
                        borderRadius: 8, padding: '12px 14px', cursor: 'pointer',
                        transition: 'all .15s ease'
                      }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                        <span style={{ fontSize: 13, color: on ? 'var(--accent)' : 'var(--muted)' }}>{on ? '◉' : '○'}</span>
                        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>{opt.label}</span>
                      </div>
                      <div style={{ fontSize: 10, color: 'var(--text)', marginLeft: 24 }}>{opt.sub}</div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* 스텝 상주 */}
          <div>
            <label style={{ fontSize: 11, letterSpacing: '.12em', color: 'var(--text)', display: 'block', marginBottom: 10 }}>
              스텝 상주
              {staffMin > 0 ? (
                <span style={{ marginLeft: 8, color: 'var(--accent)', fontSize: 10, letterSpacing: '.05em' }}>· {requiredServiceNames} 선택으로 {staffMin}명 자동 적용됨{hasBundle ? ' · 패키지 포함, 추가 인원은 200,000원/일' : ' · 200,000원/일 · 인원당'}</span>
              ) : staffRecommend > 0 ? (
                <span style={{ marginLeft: 8, color: 'var(--accent)', fontSize: 10, letterSpacing: '.05em' }}>· 추천 {staffRecommend}명 · 200,000원/일 · 인원당</span>
              ) : (
                <span style={{ marginLeft: 8, color: 'var(--text)', fontSize: 10 }}>· 선택 사항 · 200,000원/일 · 인원당</span>
              )}
            </label>
            {staffMin === 0 && staffRecommend > 0 && (
              <div style={{
                background: 'rgba(var(--accent-rgb),0.07)',
                border: `1px solid ${'var(--accent)'}`,
                borderRadius: 8, padding: '12px 16px', marginBottom: 10,
                display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
              }}>
                <div>
                  <div style={{ fontSize: 13, color: 'var(--accent)', fontWeight: 700, marginBottom: 4 }}>
                    👥 {staffRecommendNames}는 스텝 {staffRecommend}명을 추천해요
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text)' }}>
                    필수는 아니에요. 스텝을 고르시면 1명당 200,000원/일이 합계에 더해져요.
                  </div>
                  {staffRecommendItems.filter(it => STAFF_RECOMMEND_NOTE[it.name]).map(it => (
                    <div key={it.name} style={{ fontSize: 11, color: 'var(--text)', marginTop: 4 }}>{STAFF_RECOMMEND_NOTE[it.name]}</div>
                  ))}
                </div>
                {effectiveStaff < staffRecommend && (
                  <button onClick={e => { e.stopPropagation(); set('staffCount', staffRecommend) }}
                    style={{ flexShrink: 0, border: '1px solid var(--accent)', background: 'var(--bg)', color: 'var(--text)', borderRadius: 999, padding: '7px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                    {staffRecommend}명 담기
                  </button>
                )}
              </div>
            )}
            <div style={{
              background: effectiveStaff > 0 ? 'rgba(var(--accent-rgb),0.08)' : 'var(--bg2)',
              border: `1px solid ${effectiveStaff > 0 ? 'var(--accent)' : 'var(--border)'}`,
              borderRadius: 8, padding: '12px 14px',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12
            }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>스텝 상주 요청</div>
                <div style={{ fontSize: 10, color: 'var(--text)', marginTop: 2 }}>행사 진행 보조 스텝 현장 상주</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                {effectiveStaff > 0 && (
                  <div style={{ fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif", fontSize: 16, color: 'var(--accent)' }}>
                    {hasBundle && billableStaff === 0 ? '패키지 포함' : `+ ${won(billableStaff * 200000)}/일`}
                  </div>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button onClick={e => { e.stopPropagation(); set('staffCount', Math.max(staffMin, effectiveStaff - 1)) }}
                    style={{ width: 28, height: 28, borderRadius: '50%', border: '1px solid var(--border)', background: 'var(--bg2)', color: 'var(--text)', cursor: 'pointer', fontSize: 16, lineHeight: 1 }}>−</button>
                  <span style={{ fontSize: 16, fontWeight: 700, color: effectiveStaff > 0 ? 'var(--accent)' : 'var(--text)', minWidth: 20, textAlign: 'center' }}>{effectiveStaff}</span>
                  <button onClick={e => { e.stopPropagation(); set('staffCount', effectiveStaff + 1) }}
                    style={{ width: 28, height: 28, borderRadius: '50%', border: '1px solid var(--border)', background: 'var(--bg2)', color: 'var(--text)', cursor: 'pointer', fontSize: 16, lineHeight: 1 }}>+</button>
                </div>
              </div>
            </div>
          </div>

          {/* 설치 / 철수 */}
          <div>
            <label style={{ fontSize: 11, letterSpacing: '.12em', color: 'var(--text)', display: 'block', marginBottom: 10 }}>
              설치 / 철수
              {installRequired ? (
                <span style={{ marginLeft: 8, color: 'var(--accent)', fontSize: 10, letterSpacing: '.05em' }}>· {requiredServiceNames} 선택으로 자동 적용됨</span>
              ) : (
                <span style={{ marginLeft: 8, color: 'var(--text)', fontSize: 10 }}>· 선택 사항</span>
              )}
            </label>
            <div onClick={() => { if (!installRequired) set('install', !form.install) }}
              style={{
                background: effectiveInstall ? 'rgba(var(--accent-rgb),0.08)' : 'var(--bg2)',
                border: `1px solid ${effectiveInstall ? 'var(--accent)' : 'var(--border)'}`,
                borderRadius: 8, padding: '12px 14px', cursor: installRequired ? 'default' : 'pointer',
                transition: 'all .15s ease',
                display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12
              }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 13, color: effectiveInstall ? 'var(--accent)' : 'var(--muted)' }}>{effectiveInstall ? '☑' : '☐'}</span>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>전체 설치 / 철수 요청</div>
                  <div style={{ fontSize: 10, color: 'var(--text)', marginTop: 2 }}>장비 운반 + 현장 설치 + 철수</div>
                </div>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div style={{ fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif", fontSize: 18, color: effectiveInstall ? 'var(--accent)' : 'var(--muted)', letterSpacing: '.04em' }}>
                  {hasBundle ? '패키지 포함' : `+ ${won(INSTALL_FEE)}`}
                </div>
              </div>
            </div>
          </div>

          {/* 리허설 */}
          <div>
            <label style={{ fontSize: 11, letterSpacing: '.12em', color: 'var(--text)', display: 'block', marginBottom: 10 }}>
              리허설
              <span style={{ marginLeft: 8, color: 'var(--text)', fontSize: 10 }}>· 선택 사항</span>
            </label>
            <div onClick={() => set('rehearsal', !form.rehearsal)}
              style={{
                background: form.rehearsal ? 'rgba(var(--accent-rgb),0.08)' : 'var(--bg2)',
                border: `1px solid ${form.rehearsal ? 'var(--accent)' : 'var(--border)'}`,
                borderRadius: 8, padding: '12px 14px', cursor: 'pointer',
                transition: 'all .15s ease',
                display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12
              }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 13, color: form.rehearsal ? 'var(--accent)' : 'var(--muted)' }}>{form.rehearsal ? '☑' : '☐'}</span>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>전날 리허설 추가</div>
                  <div style={{ fontSize: 10, color: 'var(--text)', marginTop: 2 }}>장비 대여비의 50% 추가 청구</div>
                </div>
              </div>
              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                <div style={{ fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif", fontSize: 18, color: form.rehearsal ? 'var(--accent)' : 'var(--muted)', letterSpacing: '.04em' }}>
                  {subtotal > 0 ? `+ ${won(Math.round(subtotal * 0.5))}` : '50%'}
                </div>
              </div>
            </div>
            {form.rehearsal && (
              <div style={{ marginTop: 8 }}>
                <label style={{ fontSize: 11, color: 'var(--text)', display: 'block', marginBottom: 6 }}>리허설 날짜</label>
                <input type="date" className="field" value={form.rehearsalDate}
                  onChange={e => set('rehearsalDate', e.target.value)}
                  style={{ width: '100%', boxSizing: 'border-box' }} />
              </div>
            )}
          </div>

          {/* 시작일이 비어 있으면 기간·할인율을 계산할 수 없음 → 안내 */}
          {!form.startDate && form.endDate && (
            <div style={{
              padding: '10px 14px', background: '#2A1216', border: '1px solid #6B2A33',
              borderRadius: 8, marginTop: -8, fontSize: 12, color: '#FF9A9A'
            }}>
              대여 시작일을 골라야 대여 기간과 장기 렌탈 할인율이 계산돼요
            </div>
          )}
          {/* 기간 자동 표시 */}
          {form.startDate && form.endDate && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 10,
              padding: '10px 14px', background: 'var(--bg2)', border: '1px solid var(--border)',
              borderRadius: 8, marginTop: -8
            }}>
              <span style={{ fontSize: 11, color: 'var(--text)' }}>대여 기간</span>
              <span style={{ fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif", fontSize: 18, letterSpacing: '.04em', color: 'var(--text)' }}>
                {formatDuration(days)}
              </span>
              {longDiscount.rate > 0 && (
                <span style={{
                  marginLeft: 'auto', fontSize: 10, letterSpacing: '.15em',
                  padding: '4px 10px', borderRadius: 4,
                  background: 'var(--accent)', color: '#ffffff', fontWeight: 700
                }}>
                  {Math.round(longDiscount.rate * 100)}% OFF
                </span>
              )}
            </div>
          )}

          {/* 현직 DJ 할인: DJ 장비 낱개를 담았을 때만 보임 */}
          {djGearSubtotal > 0 && (
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '12px 14px', border: `1px solid ${form.djPro ? 'var(--accent)' : 'var(--border)'}`, borderRadius: 8, cursor: 'pointer', fontSize: 13, color: 'var(--text)' }}>
              <input type="checkbox" checked={!!form.djPro} onChange={e => set('djPro', e.target.checked)}
                style={{ width: 18, height: 18, marginTop: 1, flexShrink: 0, accentColor: 'var(--accent)' }} />
              <span>
                <b>현직 DJ예요 · DJ 장비 20% 할인</b>
                <span style={{ display: 'block', fontSize: 11, color: 'var(--muted)', marginTop: 3, lineHeight: 1.5 }}>
                  {form.djPro && longDiscount.rate > 0
                    ? `지금 기간은 장기 렌탈 ${Math.round(longDiscount.rate * 100)}% 할인이 적용돼요 (중복 할인 불가)`
                    : '본인이 직접 예약·결제할 때 적용돼요. 확인을 위해 활동 계정을 여쭤볼 수 있어요.'}
                </span>
              </span>
            </label>
          )}

          {/* ─── 견적 요약 (아래 고정 바 → 누르면 시트로 펼침) ─── */}
          {selectedItems.length > 0 && quoteOpen && (
            <div className="quote-backdrop" ref={backdropRef} onClick={() => setQuoteOpen(false)} />
          )}
          {selectedItems.length > 0 && (
            <div className={`quote-sheet${quoteOpen ? ' open' : ''}`} ref={sheetRef}>
              {/* 접힌 상태에서도 담은 장비가 바로 보이게 */}
              {!quoteOpen && <CartChips items={selectedItems} className="in-sheet" onClick={() => setQuoteOpen(true)}
                notes={[
                  ...(operatorRecommended && effectiveOperator !== 'yes' ? ['오퍼레이터 추천'] : []),
                  ...(staffRecommend > 0 && !(form.staffCount > 0) ? [`스텝 ${staffRecommend}명 추천`] : []),
                ]} />}
              {/* 토글 헤더 */}
              <div className="quote-sheet-head"
                onClick={() => { if (sheetDrag.current.moved) { sheetDrag.current.moved = false; return } setQuoteOpen(o => !o) }}
                onPointerDown={onSheetPointerDown} onPointerMove={onSheetPointerMove}
                onPointerUp={onSheetPointerUp} onPointerCancel={onSheetPointerUp}>
                {quoteOpen && <span className="quote-grip" aria-hidden="true" />}
                <div className="quote-sheet-sum">
                  <span className="quote-sheet-label">견적 요약 · {selectedItems.length}개 장비{form.startDate && form.endDate ? ` · ${formatDuration(days)}` : ''}</span>
                  {subtotal > 0 && <span className="quote-sheet-total">{won(finalPrice)}</span>}
                  {subtotal > 0 && !quoteOpen && (
                    discount.rate > 0
                      ? <span className="quote-sheet-disc">{djProOn ? '현직 DJ' : '장기 렌탈'} {Math.round(discount.rate * 100)}% 할인 적용 · −{won(discountAmount)}</span>
                      : <span className="quote-sheet-disc muted">3박 4일 이상 대여시 20% · 10박 11일 이상 50% · 최대 80% 할인</span>
                  )}
                </div>
                <div className="quote-sheet-actions">
                  {quoteOpen && (
                    <button className="quote-clear" onClick={(e) => { e.stopPropagation(); clearCart(); setForm(f => ({...f, gear: []})); setQuoteOpen(false) }}>비우기</button>
                  )}
                  <span className="quote-toggle">{quoteOpen ? '닫기' : '자세히 보기'}</span>
                </div>
              </div>
              {/* 펼쳐진 내용 */}
              {quoteOpen && (
              <div className="quote-sheet-body">

              {/* 장비 명세 */}
              <div style={{
                display: 'flex', flexDirection: 'column', gap: 6,
                marginBottom: 14
              }}>
                {selectedItems.map(item => (
                  <div key={item.name} style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8,
                    fontSize: 12, color: 'var(--text)', padding: '6px 0',
                    borderBottom: '1px solid var(--border)'
                  }}>
                    <span style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {item.name}
                      {isLockedAddon(item) && <span style={{ display: 'block', fontSize: 10, color: '#FF7A7A', fontWeight: 700 }}>{item.requiredBy} 전용 앰프 · 필수 포함</span>}
                      {!isLockedAddon(item) && getGearMeta(item.name)?.tag && <span style={{ display: 'block', fontSize: 10, color: 'var(--accent)', fontWeight: 700 }}>{getGearMeta(item.name).tag} · 1{getGearMeta(item.name).unit || '대'} 가격</span>}
                    </span>
                    {isLockedAddon(item) ? (
                      <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--muted)', flexShrink: 0, minWidth: 16, textAlign: 'center' }}>{item.qty || 1}대</span>
                    ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                      <button onClick={() => changeQty(item.name, (item.qty||1) - 1)}
                        style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text)', width: 32, height: 32, borderRadius: '50%', cursor: 'pointer', fontSize: 16, lineHeight: 1 }}>−</button>
                      <span style={{ fontSize: 13, fontWeight: 700, color: (item.qty||1) > 1 ? 'var(--accent)' : 'var(--muted)', minWidth: 16, textAlign: 'center' }}>{item.qty || 1}</span>
                      <button onClick={() => changeQty(item.name, (item.qty||1) + 1)}
                        style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text)', width: 32, height: 32, borderRadius: '50%', cursor: 'pointer', fontSize: 16, lineHeight: 1 }}>+</button>
                    </div>
                    )}
                    <span style={{ color: 'var(--text)', flexShrink: 0, minWidth: 60, textAlign: 'right' }}>
                      {item.price > 0 ? won(item.price * (item.qty || 1)) : '견적'}
                    </span>
                    {isLockedAddon(item) ? (
                      <span style={{ width: 23, flexShrink: 0 }} aria-hidden="true" />
                    ) : (
                    <button type="button" onClick={(e) => { e.stopPropagation(); removeCartItem(item.name) }}
                      style={{ background: 'transparent', border: 'none', color: 'var(--text)', cursor: 'pointer', padding: '2px 4px', fontSize: 15, lineHeight: 1, flexShrink: 0 }}
                      onMouseEnter={(e) => { e.currentTarget.style.color = '#ef4444' }}
                      onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--muted)' }}>×</button>
                    )}
                  </div>
                ))}
              </div>
              <button type="button" className="add-more-btn" onClick={goAddMore}>+ 장비 추가 담기</button>

              {/* 계산 라인 */}
              {subtotal > 0 && (
                <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text)' }}>
                    <span>1일 단가 합계</span>
                    <span>{won(subtotal)}</span>
                  </div>
                  {days > 1 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text)' }}>
                      <span>× {days}일</span>
                      <span>{won(grossTotal)}</span>
                    </div>
                  )}
                  {discount.rate > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--accent)' }}>
                      <span>{discount.label}</span>
                      <span>− {won(discountAmount)}</span>
                    </div>
                  )}
                  {operatorFee > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--muted)' }}>
                      <span>오퍼레이터 (요청) × {days}일</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span>+ {won(operatorFee)}</span>
                        {<button onClick={() => set('operator', 'no')} style={{ background: 'transparent', border: 'none', color: 'var(--text)', cursor: 'pointer', fontSize: 15, lineHeight: 1, padding: '0 2px' }} onMouseEnter={e => e.currentTarget.style.color='#ef4444'} onMouseLeave={e => e.currentTarget.style.color='#8f8f8f'}>×</button>}
                      </div>
                    </div>
                  )}
                  {hasBundle && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--accent)' }}>
                      <span>{requiredServiceNames} 필수 (설치/철수 + 스텝 {staffMin}명)</span>
                      <span>+ {won(serviceBundleFee)}</span>
                    </div>
                  )}
                  {installFee > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--text)' }}>
                      <span>설치 / 철수{installRequired ? ' (패키지 필수)' : ''}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span>+ {won(installFee)}</span>
                        {!installRequired && <button onClick={() => set('install', false)} style={{ background: 'transparent', border: 'none', color: 'var(--text)', cursor: 'pointer', fontSize: 15, lineHeight: 1, padding: '0 2px' }} onMouseEnter={e => e.currentTarget.style.color='#ef4444'} onMouseLeave={e => e.currentTarget.style.color='#8f8f8f'}>×</button>}
                      </div>
                    </div>
                  )}
                  {staffFee > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--text)' }}>
                      <span>스텝 상주 {hasBundle ? `추가 ${billableStaff}` : effectiveStaff}명 ({days}일){staffMin > 0 && !hasBundle ? ' · 패키지 필수 ' + staffMin + '명' : ''}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span>+ {won(staffFee)}</span>
                        {effectiveStaff > staffMin && <button onClick={() => set('staffCount', staffMin)} style={{ background: 'transparent', border: 'none', color: 'var(--text)', cursor: 'pointer', fontSize: 15, lineHeight: 1, padding: '0 2px' }} onMouseEnter={e => e.currentTarget.style.color='#ef4444'} onMouseLeave={e => e.currentTarget.style.color='#8f8f8f'}>×</button>}
                      </div>
                    </div>
                  )}
                  {rehearsalFee > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--text)' }}>
                      <span>리허설 (+50%){form.rehearsalDate ? ` · ${form.rehearsalDate}` : ''}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span>+ {won(rehearsalFee)}</span>
                        <button onClick={() => set('rehearsal', false)} style={{ background: 'transparent', border: 'none', color: 'var(--text)', cursor: 'pointer', fontSize: 15, lineHeight: 1, padding: '0 2px' }} onMouseEnter={e => e.currentTarget.style.color='#ef4444'} onMouseLeave={e => e.currentTarget.style.color='#8f8f8f'}>×</button>
                      </div>
                    </div>
                  )}
                  <div style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    marginTop: 8, paddingTop: 12, borderTop: '1px solid var(--border)'
                  }}>
                    <span style={{ fontSize: 12, color: 'var(--text)', letterSpacing: '.1em' }}>합계 (VAT 별도)</span>
                    <span style={{
                      fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif", fontSize: 28,
                      color: 'var(--accent)', letterSpacing: '.04em'
                    }}>{won(finalPrice)}</span>
                  </div>
                  <div style={{ fontSize: 10, color: 'var(--text)', lineHeight: 1.5, marginTop: 8, padding: '8px 10px', background: 'var(--bg2)', borderRadius: 4, border: '1px solid var(--border)' }}>
                    {hasBundle
                      ? `* ${requiredServiceNames}에는 스텝 ${staffMin}명 현장 상주와 설치/철수가 포함됩니다 (${won(serviceBundleFee)}, 대여 기간과 관계없이 1회). 추가 스텝 인원과 음향 오퍼레이터 비용만 별도입니다.`
                      : '* 기본 대여는 직접 수령 / 반납 기준입니다. 배송 퀵비는 별도이며, 서울 기준 왕복 80,000원입니다 (시가에 따라 변동될 수 있어요). 설치/철수, 스텝 상주, 음향 오퍼레이터는 선택하거나 필요한 경우에만 위 합계에 더해집니다.'}
                  </div>
                  {/* 예약 문의 버튼 (견적 박스 안) */}
                  <button className="btn-gold"
                    style={{ width: '100%', padding: '14px', fontSize: 14, letterSpacing: '.1em', marginTop: 14 }}
                    onClick={submit}>
                    예약 문의 보내기
                  </button>
                </div>
              )}
            </div>
              )}
            </div>
          )}

          {/* 장비 선택 */}
          <div>
            <label style={{ fontSize: 11, letterSpacing: '.12em', color: 'var(--text)', display: 'block', marginBottom: 14 }}>관심 장비 선택 <span style={{ color: 'var(--text)', fontSize: 10 }}>· 클릭해서 추가, 수량 조절 가능</span></label>
            {/* 담은 장비는 위에 한데 모아 크게 (체크 표시) */}
            {selectedGearMeta.length > 0 && (
              <div className="gear-picked">
                <div className="gear-picked-head">✓ 담은 장비 · {selectedGearMeta.length}개</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px,1fr))', gap: 12 }}>
                  {selectedGearMeta.map(it => renderGearCard(it, false))}
                </div>
              </div>
            )}
            {selectedGearMeta.length > 0 && (
              <div style={{ fontSize: 11, letterSpacing: '.12em', color: 'var(--muted)', margin: '26px 0 12px', fontWeight: 600 }}>더 담을 수 있는 장비</div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
              {GEAR_GROUPS.filter(group => group.items.some(it => !isGearOn(it.name))).map(group => (
                <div key={group.label}>
                  <div style={{ fontSize: 10, letterSpacing: '.2em', color: 'var(--accent)', marginBottom: 8, fontWeight: 700 }}>{group.label}</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px,1fr))', gap: 8 }}>
                    {group.items.filter(it => !isGearOn(it.name)).map(it => renderGearCard(it, true))}
                  </div>
                </div>
              ))}
            </div>
          </div>



          {/* 요청사항 */}
          <div>
            <label style={{ fontSize: 11, letterSpacing: '.12em', color: 'var(--text)', display: 'block', marginBottom: 7 }}>추가 요청사항</label>
            <textarea className="field" rows={4} placeholder="행사 장소, 규모, 특이사항 등을 알려주세요"
              value={form.note} onChange={e => set('note', e.target.value)} style={{ resize: 'vertical' }} />
          </div>

          {/* 렌탈 화면으로 돌아가 더 담기 */}
          <button type="button" className="add-more-btn" style={{ marginBottom: 0 }} onClick={goAddMore}>+ 장비 추가 담기</button>
          {/* 폼 맨 아래 보내기 버튼 (견적 요약을 안 펼쳐도 보낼 수 있게) */}
          <button className="btn-gold" style={{ width: '100%', padding: '14px', fontSize: 14, letterSpacing: '.1em' }} onClick={submit}>
            예약 문의 보내기
          </button>
          {/* 아래 고정된 견적 요약 바에 가리지 않게 여백 */}
          {selectedItems.length > 0 && <div style={{ height: 150 }} />}
        </div>
      </div>
    </div>
  )
}

// ─── 랜딩 ───────────────────────────────────────────────
// ─── 블로그 최신 글 (네이버 블로그 RSS → /api/blog) ───────────
function useBlogPosts(limit = 6) {
  const [state, setState] = useState({ posts: [], blog: 'https://blog.naver.com/extended-studio' })
  useEffect(() => {
    let alive = true
    fetch(`/api/blog?limit=${limit}`)
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(j => { if (alive) setState({ posts: j.posts || [], blog: j.blog || 'https://blog.naver.com/extended-studio' }) })
      .catch(() => {})
    return () => { alive = false }
  }, [limit])
  return state
}

const CONTACT = {
  kakao: 'http://pf.kakao.com/_mANXG/chat',
  instagram: 'https://instagram.com/extended_studio',
  email: 'extended_studio@naver.com',
  phone: '010-3049-0339',
}
const toWon = n => n.toLocaleString('ko-KR')
const firstPrice = pkg => parseInt(String(pkg.pricing?.[0]?.p || '').replace(/[^0-9]/g, '')) || 0

function Landing({ setPage, goToRental }) {
  const sp = data.speakers || []
  const pf = PF_SORTED
  const blog = useBlogPosts(6)

  const PKG_INFO = [
    { cat: 'DJ PACKAGE', label: 'DJ Package', ko: 'DJ 패키지' },
    { cat: 'POPUP SET', label: 'Pop-up Set', ko: '팝업 세트' },
    { cat: 'PA SYSTEM', label: 'PA System', ko: 'PA 시스템' },
    { cat: 'LINE ARRAY', label: 'Line Array', ko: '라인어레이' },
  ].map(p => {
    const list = (data.packages || []).filter(x => x.cat === p.cat)
    const prices = list.map(firstPrice).filter(Boolean)
    return { ...p, n: list.length, from: prices.length ? Math.min(...prices) : 0 }
  }).filter(p => p.n > 0)

  const gear = [
    { label: 'DJ Equipment', ko: 'DJ 장비', desc: 'CDJ-3000, DJM-A9, XDJ-XZ', count: data.dj_gear?.length || 0, tab: 'DJ 장비' },
    { label: 'Line Array', ko: '라인어레이', desc: 'Martin Audio, Logic Systems, X-Treme', count: sp.filter(s => s.cat.startsWith('라인어레이')).length, tab: '스피커', cat: '라인어레이' },
    { label: 'PA & Monitor', ko: 'PA · 모니터', desc: 'HK Audio, Montarbo, JBL', count: sp.filter(s => !s.cat.startsWith('라인어레이')).length, tab: '스피커' },
    { label: 'Microphone', ko: '마이크 · 인이어', desc: 'Sennheiser, Shure, Kanals', count: data.mics?.length || 0, tab: '마이크' },
    { label: 'Console', ko: '믹싱 콘솔', desc: 'Behringer WING, Midas M32, A&H', count: data.consoles?.length || 0, tab: '콘솔' },
    { label: 'Accessories', ko: '액세서리', desc: 'DJ 테이블, 스탠드, 테이블 랩핑', count: data.accessories?.length || 0, tab: '액세서리' },
  ]

  return (
    <div className="wk">
      {/* HERO — 영상 + 로고 */}
      <section className="wk-hero">
        <video className="wk-hero-video" src="/brand/hero.mp4" poster="/brand/hero-poster.jpg" autoPlay muted loop playsInline preload="metadata" />
        <div className="wk-hero-shade" />
        <div className="wk-hero-center">
          <img className="wk-hero-logo" src="/brand/logo-white.png" alt="Extended Studio" />
        </div>
      </section>
      <section className="wk-band">
        <p className="wk-hash">#Sound Rental &amp; Event Production</p>
        <p className="wk-band-sub">Better Experience, Extended Life.</p>
        <button className="ag-cta" onClick={() => setPage('quote')}>행사 견적 문의</button>
        <button className="wk-down" aria-label="아래로" onClick={() => document.getElementById('wk-works')?.scrollIntoView({ behavior: 'smooth' })}>↓</button>
      </section>

      {/* PORTFOLIO GRID */}
      <section className="wk-sec" id="wk-works">
        <div className="wk-grid wk-grid-pf">
          {pf.slice(0, 15).map((p, i) => (
            <figure className="wk-tile" key={i} onClick={() => setPage('portfolio')}>
              <div className="wk-tile-img">{p.img && <img src={p.img} alt={pfTitle(p) || ''} loading="lazy" referrerPolicy="no-referrer" onError={hideBrokenImg} />}</div>
              <figcaption><b>{pfTitle(p)}</b><span>{pfVenue(p)}</span></figcaption>
            </figure>
          ))}
        </div>
        <div className="wk-links">
          <button className="wk-link" onClick={() => setPage('portfolio')}>View all {pf.length} projects →</button>
          <button className="wk-link" onClick={() => setPage('quote')}>행사 견적 문의 →</button>
        </div>
      </section>

      {/* ABOUT */}
      <section className="wk-sec wk-about">
        <h2 className="wk-h">About</h2>
        <div className="wk-about-body">
          <p className="wk-lead">We are sound &amp; DJ system rental studio based in Itaewon, Seoul.</p>
          <p>DJ 장비 · PA 시스템 · 라인어레이 렌탈부터 행사 음향 운영까지. 브랜드 행사, 페스티벌, 웨딩, 기업 행사 현장에서 사운드를 설계하고 직접 운영합니다.</p>
        </div>
      </section>

      {/* PACKAGES */}
      <section className="wk-sec">
        <h2 className="wk-h">Rental</h2>
        <ul className="wk-list">
          {PKG_INFO.map(p => (
            <li key={p.cat} onClick={() => goToRental('패키지', p.cat)}>
              <span className="wk-list-t">{p.label}<em>{p.ko}</em></span>
              <span className="wk-list-m">{p.n} sets</span>
              <span className="wk-list-p">{p.from > 0 ? `₩${toWon(p.from)}~` : ''}</span>
            </li>
          ))}
          {gear.map(g => (
            <li key={g.label} className="wk-list-sub" onClick={() => goToRental(g.tab, g.cat)}>
              <span className="wk-list-t">{g.label}<em>{g.ko}</em></span>
              <span className="wk-list-m">{g.desc}</span>
              <span className="wk-list-p">{g.count} items</span>
            </li>
          ))}
        </ul>
        <p className="wk-note">패키지 금액은 시작가 기준이며 설치·철수 및 운송비는 별도입니다. 최종 금액은 맞춤 견적으로 안내드려요.</p>
      </section>

      {/* AGENCY */}
      <section className="wk-sec">
        <h2 className="wk-h">Agency</h2>
        <ul className="wk-list ag-list">
          {AGENCY_ROLES.map(r => (
            <li key={r.key} onClick={() => setPage('agency')}>
              <span className="wk-list-t">{r.label}<em>{r.ko}</em></span>
              <span className="wk-list-m">{r.desc}</span>
              <span className="wk-list-p">{r.badge && <b className="ag-badge">{r.badge}</b>}</span>
            </li>
          ))}
        </ul>
        <button className="wk-link" onClick={() => setPage('agency')}>프로모터 · 의전 섭외 문의 →</button>
      </section>

      {/* JOURNAL (블로그) */}
      {blog.posts.length > 0 && (
        <section className="wk-sec">
          <h2 className="wk-h">현장 후기</h2>
          <div className="wk-grid wk-grid-blog">
            {blog.posts.map(p => (
              <a className="wk-tile" key={p.link} href={p.link} target="_blank" rel="noreferrer">
                <div className="wk-tile-img">{p.thumb && <img src={p.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" onError={e => { e.currentTarget.style.display = 'none' }} />}</div>
                <figcaption><b>{p.title}</b><span>{p.date}</span></figcaption>
              </a>
            ))}
          </div>
          <a className="wk-link" href={blog.blog} target="_blank" rel="noreferrer">Naver Blog →</a>
        </section>
      )}

      {/* CONTACT */}
      <section className="wk-sec wk-contact">
        <h2 className="wk-h">Contact</h2>
        <div className="wk-contact-body">
          <a className="wk-big" href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>
          <a className="wk-big" href={`tel:${CONTACT.phone.replace(/-/g, '')}`}>{CONTACT.phone}</a>
          <div className="wk-contact-links">
            <button onClick={() => setPage('quote')}>행사 견적 문의</button>
            <button onClick={() => setPage('booking')}>장비 예약 문의</button>
            <button onClick={() => setPage('agency')}>인력 섭외 문의</button>
            <a href={CONTACT.kakao} target="_blank" rel="noreferrer">KakaoTalk</a>
            <a href={CONTACT.instagram} target="_blank" rel="noreferrer">Instagram</a>
          </div>
        </div>
      </section>

      <SiteFooter setPage={setPage} />
    </div>
  )
}

// ─── 에이전시 (행사 인력: 프로모터·의전·모델·댄서·스태프) ─────────
// 담당: 송설아 AGENCY DIRECTOR — 개인 연락처는 노출하지 않고 회사 창구(대표번호·카카오·문의 폼)로만 접수
const AGENCY_EVENTS = [
  { label: 'Golf Tournament', ko: '골프 대회', desc: '의전 · 갤러리 안내 · 시상식 · 스폰서 부스', badge: '대표' },
  { label: 'Pop-up Store', ko: '팝업스토어', desc: '프로모터 · 고객 응대 · 현장 운영' },
  { label: 'Brand Launch', ko: '브랜드 런칭', desc: '모델 · 프로모터 · 의전' },
  { label: 'Corporate & Hotel', ko: '기업 · 호텔 행사', desc: '의전 · 등록 데스크 · 진행 스태프' },
  { label: 'Exhibition', ko: '전시 · 박람회', desc: '부스 모델 · 프로모터' },
  { label: 'Festival & Party', ko: '페스티벌 · 파티', desc: '댄서 · 운영 스태프' },
]
const AGENCY_STEPS = ['문의 접수', '후보 프로필 PDF 전달', '확정 · 계약', '행사 당일 운영', '정산']
const AGENCY_EVENT_TYPES = ['', '골프 대회', '팝업스토어', '브랜드 런칭', '기업 행사', '호텔 행사', '전시 · 박람회', '페스티벌 · 파티', '기타']
const AGENCY_BUDGETS = ['', '협의', '100만원 미만', '100~300만원', '300~500만원', '500~1,000만원', '1,000만원 이상']

// 빈 필수 칸: 경고 창 대신 첫 빈 칸으로 이동하고 빨간 테두리·짧은 안내 표시
function useRequiredJump(fields, isMissing) {
  const refs = useRef({})
  const [tried, setTried] = useState(false)
  const msg = (k) => { if (!tried || !isMissing(k)) return null; const hit = fields.find(([key]) => key === k); return hit ? hit[1] : null }
  const style = (k, box) => msg(k) ? (box ? { outline: '2px solid #d93025', outlineOffset: 4, borderRadius: 8 } : { borderColor: '#d93025', boxShadow: '0 0 0 1px #d93025' }) : undefined
  const hint = (k) => msg(k) ? <div style={{ color: '#d93025', fontSize: 12, marginTop: 6, fontWeight: 600 }}>{msg(k)}</div> : null
  const bind = (k) => (el) => { refs.current[k] = el }
  const jump = () => {
    const first = fields.find(([k]) => isMissing(k)); if (!first) return false
    setTried(true)
    const el = refs.current[first[0]]
    if (el) {
      if (el.tagName === 'INPUT' && el.type !== 'date') { try { el.focus({ preventScroll: true }) } catch (_) { el.focus() } }
      setTimeout(() => { el.scrollIntoView({ behavior: 'smooth', block: 'center' }) }, 60)
    }
    return true
  }
  return { bind, style, hint, jump }
}

function Agency({ setPage }) {
  const empty = {
    company: '', name: '', phone: '', email: '', eventName: '', eventType: '',
    startDate: '', endDate: '', startTime: '', endTime: '', venue: '',
    counts: Object.fromEntries(AGENCY_ROLES.map(r => [r.key, 0])),
    dress: '', vipNote: '', budget: '', withRental: false, withDj: false, note: '',
  }
  const [form, setForm] = useState(empty)
  const [sending, setSending] = useState(false)
  const [done, setDone] = useState(false)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const setCount = (k, n) => setForm(f => ({ ...f, counts: { ...f.counts, [k]: Math.max(0, Math.min(99, n)) } }))
  const totalHeads = Object.values(form.counts).reduce((s, n) => s + n, 0)
  const scrollToForm = () => document.getElementById('ag-form')?.scrollIntoView({ behavior: 'smooth' })

  const req = useRequiredJump(
    [['name', '담당자 이름을 입력해 주세요'], ['phone', '연락처를 입력해 주세요'], ['startDate', '행사 시작일을 골라 주세요'], ['heads', '필요한 인력을 1명 이상 골라 주세요']],
    (k) => k === 'heads' ? totalHeads === 0 : !form[k])
  const submit = async () => {
    if (req.jump()) return
    setSending(true)
    const roleSummary = AGENCY_ROLES.filter(r => form.counts[r.key] > 0).map(r => `${r.ko} ${form.counts[r.key]}명`)
    try {
      await addDoc(collection(db, 'agency_requests'), {
        ...form,
        roleSummary,
        totalHeads,
        assignee: AGENCY_DIRECTOR.name,
        status: '문의',
        adminMemo: '',
        createdAt: new Date().toISOString(),
        serverTime: serverTimestamp(),
      })
      // 어드민 푸시 알림 (기존 /api/notify 형식 재사용, 실패해도 접수는 유지)
      fetch('/api/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `[에이전시] ${form.company || form.name}`,
          kind: 'agency',
          phone: form.phone,
          date: form.startDate,
          dur: form.startTime && form.endTime ? `${form.startTime}~${form.endTime}` : '',
          type: form.eventType,
          gear: roleSummary,
          note: form.note,
        }),
      }).catch(err => console.warn('알림 발송 실패 (무시됨):', err))
      setDone(true)
      window.scrollTo(0, 0)
    } catch (e) {
      console.error('에이전시 문의 저장 실패:', e)
      alert('문의 접수 중 오류가 발생했습니다. 대표번호 또는 카카오톡으로 연락 부탁드립니다.\n\n' + (e?.message || ''))
    } finally {
      setSending(false)
    }
  }

  if (done) return (
    <div style={{ minHeight: '80vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#ffffff', padding: 24 }}>
      <div style={{ textAlign: 'center', maxWidth: 460 }}>
        <div style={{ fontSize: 44, marginBottom: 20 }}>✓</div>
        <h2 style={{ fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif", fontSize: 34, letterSpacing: '.08em', marginBottom: 14 }}>문의 접수 완료</h2>
        <p style={{ color: '#1a1a1a', marginBottom: 36, fontSize: 14, lineHeight: 1.7 }}>
          담당 디렉터가 행사 조건을 확인한 뒤<br />후보 프로필(PDF)과 함께 연락드리겠습니다.
        </p>
        <button className="btn-ghost" onClick={() => setPage('landing')}>홈으로</button>
      </div>
    </div>
  )

  const label = (t, sub) => (
    <label className="ag-label">{t}{sub && <span>{sub}</span>}</label>
  )

  return (
    <div className="wk ag">
      {/* 상단 소개 */}
      <section className="wk-band ag-band">
        <p className="ag-kicker">EXTENDED STUDIO · AGENCY</p>
        <h1 className="ag-title">Promoter &amp; Protocol</h1>
        <p className="wk-band-sub">프로모터 · 의전 · 모델 · 댄서 · 행사 스태프 섭외</p>
        <button className="ag-cta" onClick={scrollToForm}>인력 섭외 문의하기</button>
      </section>

      <section className="wk-sec wk-about">
        <h2 className="wk-h">Agency</h2>
        <div className="wk-about-body">
          <p className="wk-lead">팝업스토어부터 골프 대회까지, 현장에 맞는 사람을 섭외합니다.</p>
          <p>프로모터와 의전을 중심으로 모델 · 댄서 · 행사 스태프를 행사 성격에 맞게 구성합니다. 음향 · DJ 렌탈과 함께 맡기시면 장비와 인력을 한 창구에서 진행할 수 있습니다.</p>
        </div>
      </section>

      {/* 인력 카테고리 */}
      <section className="wk-sec">
        <h2 className="wk-h">Talent</h2>
        <ul className="wk-list ag-list">
          {AGENCY_ROLES.map(r => (
            <li key={r.key} onClick={scrollToForm}>
              <span className="wk-list-t">{r.label}<em>{r.ko}</em></span>
              <span className="wk-list-m">{r.desc}</span>
              <span className="wk-list-p">{r.badge && <b className="ag-badge">{r.badge}</b>}</span>
            </li>
          ))}
        </ul>
        <p className="wk-note">인력 프로필은 공개하지 않습니다. 문의를 확인한 뒤 행사 조건에 맞는 후보 프로필을 PDF로 보내드립니다.</p>
      </section>

      {/* 행사 유형 */}
      <section className="wk-sec">
        <h2 className="wk-h">Events</h2>
        <ul className="wk-list ag-list">
          {AGENCY_EVENTS.map(ev => (
            <li key={ev.label} onClick={scrollToForm}>
              <span className="wk-list-t">{ev.label}<em>{ev.ko}</em></span>
              <span className="wk-list-m">{ev.desc}</span>
              <span className="wk-list-p">{ev.badge && <b className="ag-badge">{ev.badge}</b>}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* 진행 과정 */}
      <section className="wk-sec">
        <h2 className="wk-h">Process</h2>
        <ol className="ag-steps">
          {AGENCY_STEPS.map((s, i) => (
            <li key={s}><span>{String(i + 1).padStart(2, '0')}</span>{s}</li>
          ))}
        </ol>
      </section>

      {/* 결합 패키지 */}
      <section className="wk-sec">
        <h2 className="wk-h">Package</h2>
        <div className="ag-pkgs">
          <div className="ag-pkg">
            <b>팝업 · 브랜드 패키지</b>
            <span>음향 · DJ 렌탈 + 프로모터 · 모델</span>
          </div>
          <div className="ag-pkg">
            <b>기업 · 호텔 · 골프 대회 패키지</b>
            <span>음향 렌탈 + 의전 · 진행 스태프</span>
          </div>
        </div>
        <p className="wk-note">패키지 구성과 금액은 행사 규모에 따라 맞춤 견적으로 안내드립니다.</p>
      </section>

      {/* 문의 폼 */}
      <section className="wk-sec" id="ag-form">
        <h2 className="wk-h">Inquiry</h2>
        <div className="ag-form">
          <div className="ag-grid">
            <div>{label('회사 / 브랜드명')}<input className="field" value={form.company} onChange={e => set('company', e.target.value)} placeholder="회사 또는 브랜드명" /></div>
            <div>{label('담당자 이름 *')}<input ref={req.bind('name')} style={req.style('name')} className="field" value={form.name} onChange={e => set('name', e.target.value)} placeholder="김익텐" />{req.hint('name')}</div>
            <div>{label('연락처 *')}<input ref={req.bind('phone')} style={req.style('phone')} className="field" type="tel" value={form.phone} onChange={e => set('phone', e.target.value)} placeholder="010-0000-0000" />{req.hint('phone')}</div>
            <div>{label('이메일', '· 후보 프로필 PDF 수신용')}<input className="field" type="email" value={form.email} onChange={e => set('email', e.target.value)} placeholder="name@company.com" /></div>
          </div>

          <div className="ag-grid">
            <div>{label('행사명')}<input className="field" value={form.eventName} onChange={e => set('eventName', e.target.value)} placeholder="행사명" /></div>
            <div>{label('행사 유형')}
              <select className="field" value={form.eventType} onChange={e => set('eventType', e.target.value)}>
                {AGENCY_EVENT_TYPES.map(t => <option key={t} value={t}>{t || '선택'}</option>)}
              </select>
            </div>
            <div>{label('장소')}<input className="field" value={form.venue} onChange={e => set('venue', e.target.value)} placeholder="행사 장소 (주소 또는 장소명)" /></div>
          </div>

          <div className="ag-grid ag-grid-4">
            <div>{label('행사 시작일 *')}
              <input ref={req.bind('startDate')} style={req.style('startDate')} type="date" className="field" value={form.startDate} min={kstToday()}
                onChange={e => { const v = e.target.value; setForm(f => ({ ...f, startDate: v, endDate: (!f.endDate || f.endDate < v) ? v : f.endDate })) }} />
              {req.hint('startDate')}
            </div>
            <div>{label('행사 종료일')}<input type="date" className="field" value={form.endDate} min={form.startDate || undefined} onChange={e => set('endDate', e.target.value)} /></div>
            <div>{label('근무 시작')}<input type="time" className="field" value={form.startTime} onChange={e => set('startTime', e.target.value)} /></div>
            <div>{label('근무 종료')}<input type="time" className="field" value={form.endTime} onChange={e => set('endTime', e.target.value)} /></div>
          </div>

          <div>
            {label('필요 인력 *', totalHeads > 0 ? `· 총 ${totalHeads}명` : '')}
            <div className="ag-counts" ref={req.bind('heads')} style={req.style('heads', true)}>
              {AGENCY_ROLES.map(r => {
                const n = form.counts[r.key]
                return (
                  <div key={r.key} className={`ag-count${n > 0 ? ' on' : ''}`}>
                    <div><b>{r.ko}</b>{r.badge && <em>{r.badge}</em>}</div>
                    <div className="ag-stepper">
                      <button type="button" onClick={() => setCount(r.key, n - 1)} aria-label={`${r.ko} 줄이기`}>−</button>
                      <span>{n}</span>
                      <button type="button" onClick={() => setCount(r.key, n + 1)} aria-label={`${r.ko} 늘리기`}>+</button>
                    </div>
                  </div>
                )
              })}
            </div>
            {req.hint('heads')}
          </div>

          <div className="ag-grid">
            <div>{label('복장 · 조건')}<input className="field" value={form.dress} onChange={e => set('dress', e.target.value)} placeholder="예: 검정 정장, 키 165cm 이상, 영어 가능" /></div>
            <div>{label('예산 범위')}
              <select className="field" value={form.budget} onChange={e => set('budget', e.target.value)}>
                {AGENCY_BUDGETS.map(b => <option key={b} value={b}>{b || '선택'}</option>)}
              </select>
            </div>
          </div>

          {form.counts.protocol > 0 && (
            <div>{label('VIP 동선 · 의전 메모')}
              <textarea className="field" rows={3} value={form.vipNote} onChange={e => set('vipNote', e.target.value)} placeholder="VIP 인원, 도착 시간, 동선, 시상식 순서 등" />
            </div>
          )}

          <div>
            {label('함께 필요한 서비스', '· 선택')}
            <div className="ag-checks">
              <label><input type="checkbox" checked={form.withRental} onChange={e => set('withRental', e.target.checked)} /> 음향 · 조명 렌탈</label>
              <label><input type="checkbox" checked={form.withDj} onChange={e => set('withDj', e.target.checked)} /> DJ 섭외</label>
            </div>
          </div>

          <div>{label('기타 요청')}
            <textarea className="field" rows={4} value={form.note} onChange={e => set('note', e.target.value)} placeholder="행사 내용, 참고 사항을 자유롭게 적어주세요" />
          </div>

          <button className="btn-gold ag-submit" disabled={sending} onClick={submit}>{sending ? '접수 중…' : '섭외 문의 보내기'}</button>
        </div>
      </section>

      {/* 연락처 — 대표번호만 노출 */}
      <section className="wk-sec wk-contact">
        <h2 className="wk-h">Contact</h2>
        <div className="wk-contact-body">
          <p className="ag-director">{AGENCY_DIRECTOR.title}<b>{AGENCY_DIRECTOR.name}</b></p>
          <div className="ag-contact-btns">
            <a className="ag-btn ag-btn-kakao" href={CONTACT.kakao} target="_blank" rel="noreferrer">카카오톡 문의</a>
            <button className="ag-btn" onClick={scrollToForm}>사이트에서 문의하기</button>
          </div>
          <p className="ag-rep">대표번호 <a href={`tel:${CONTACT.phone.replace(/-/g, '')}`}>{CONTACT.phone}</a></p>
        </div>
      </section>

      <SiteFooter setPage={setPage} />
    </div>
  )
}

// ─── 행사 견적 문의 (브랜드·기업 담당자용) ─────────────────
// 장비를 고르지 않아도 행사 조건만으로 견적을 요청하는 폼.
// 접수: Firestore 'requests' (관리자 예약 목록에 종류 '행사'로 표시) + /api/notify (텔레그램·관리자 푸시)
const QUOTE_EVENT_TYPES = ['', '브랜드 런칭 · 팝업', '페스티벌 · 야외 공연', '기업 · 호텔 행사', '파티 · 애프터파티', '전시 · 컨퍼런스', '스포츠 · 골프 대회', '웨딩', '기타']
const QUOTE_SPACES = ['', '실내', '야외', '실내 + 야외']
const QUOTE_GUESTS = ['', '50명 이하', '50~100명', '100~300명', '300~1,000명', '1,000명 이상']
const QUOTE_BUDGETS = ['', '협의', '100만원 미만', '100~300만원', '300~500만원', '500~1,000만원', '1,000만원 이상']
const QUOTE_NEEDS = [
  { key: 'sound', ko: '음향 시스템' },
  { key: 'dj', ko: 'DJ 장비 · DJ 섭외' },
  { key: 'light', ko: '조명' },
  { key: 'engineer', ko: '오퍼레이터 · 엔지니어' },
  { key: 'staff', ko: '행사 인력 (프로모터 · 의전)' },
]

function Quote({ setPage }) {
  const empty = {
    company: '', name: '', phone: '', email: '', eventName: '', eventType: '',
    startDate: '', endDate: '', venue: '', area: '', space: '', guests: '', budget: '',
    needs: [], note: '',
  }
  const [form, setForm] = useState(empty)
  const [sending, setSending] = useState(false)
  const [done, setDone] = useState(false)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const toggleNeed = k => setForm(f => ({ ...f, needs: f.needs.includes(k) ? f.needs.filter(x => x !== k) : [...f.needs, k] }))
  const label = (t, sub) => <label className="ag-label">{t}{sub && <span>{sub}</span>}</label>

  const req = useRequiredJump(
    [['name', '담당자 이름을 입력해 주세요'], ['phone', '연락처를 입력해 주세요'], ['startDate', '행사 시작일을 골라 주세요']],
    (k) => !form[k])
  const submit = async () => {
    if (req.jump()) return
    setSending(true)
    const needs = QUOTE_NEEDS.filter(n => form.needs.includes(n.key)).map(n => n.ko)
    const who = form.company ? `${form.company} · ${form.name}` : form.name
    const summary = [
      form.eventName && `행사명: ${form.eventName}`,
      form.venue && `장소: ${form.venue}`,
      form.area && `공연장 대략 평수: ${form.area}`,
      form.space && `실내/야외: ${form.space}`,
      form.guests && `예상 인원: ${form.guests}`,
      form.budget && `예산: ${form.budget}`,
      form.email && `이메일: ${form.email}`,
    ].filter(Boolean)
    try {
      await addDoc(collection(db, 'requests'), {
        kind: 'quote',
        category: 'event',
        name: who,
        phone: form.phone,
        date: form.startDate,
        startDate: form.startDate,
        endDate: form.endDate || form.startDate,
        type: form.eventType,
        gear: needs,
        quote: { ...form, needs },
        note: [...summary, form.note].filter(Boolean).join('\n'),
        status: '신청',
        channel: 'app',
        createdAt: new Date().toISOString(),
        serverTime: serverTimestamp(),
      })
      fetch('/api/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: who,
          kind: 'quote',
          phone: form.phone,
          date: [form.startDate, form.endDate && form.endDate !== form.startDate ? form.endDate : ''].filter(Boolean).join(' ~ '),
          type: form.eventType,
          gear: needs,
          note: [...summary, form.note].filter(Boolean).join(' / '),
        }),
      }).catch(err => console.warn('알림 발송 실패 (무시됨):', err))
      setDone(true)
      window.scrollTo(0, 0)
    } catch (e) {
      console.error('견적 문의 저장 실패:', e)
      alert('문의 접수 중 오류가 발생했습니다. 대표번호 또는 카카오톡으로 연락 부탁드립니다.\n\n' + (e?.message || ''))
    } finally {
      setSending(false)
    }
  }

  if (done) return (
    <div style={{ minHeight: '80vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#ffffff', padding: 24 }}>
      <div style={{ textAlign: 'center', maxWidth: 460 }}>
        <div style={{ fontSize: 44, marginBottom: 20 }}>✓</div>
        <h2 style={{ fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif", fontSize: 34, letterSpacing: '.08em', marginBottom: 14 }}>견적 문의 접수 완료</h2>
        <p style={{ color: '#1a1a1a', marginBottom: 36, fontSize: 14, lineHeight: 1.7 }}>
          행사 조건을 확인한 뒤<br />담당자가 연락드리겠습니다.
        </p>
        <button className="btn-ghost" onClick={() => setPage('portfolio')}>포트폴리오 보기</button>
      </div>
    </div>
  )

  return (
    <div className="wk ag">
      <section className="wk-band ag-band">
        <p className="ag-kicker">EXTENDED STUDIO · EVENT SOUND</p>
        <h1 className="ag-title">Event Quote</h1>
        <p className="wk-band-sub">행사 음향 · DJ · 조명 견적 문의</p>
      </section>

      <section className="wk-sec wk-about">
        <h2 className="wk-h">Quote</h2>
        <div className="wk-about-body">
          <p className="wk-lead">장비를 몰라도 괜찮습니다. 행사 조건만 알려주세요.</p>
          <p>날짜 · 장소 · 인원을 보고 현장에 맞는 음향 구성과 운영 인력을 맞춤 견적으로 안내드립니다. 장비 설치부터 행사 당일 운영까지 직접 진행합니다.</p>
        </div>
      </section>

      <section className="wk-sec" id="quote-form">
        <h2 className="wk-h">Inquiry</h2>
        <div className="ag-form">
          <div className="ag-grid">
            <div>{label('회사 / 브랜드명')}<input className="field" value={form.company} onChange={e => set('company', e.target.value)} placeholder="회사 또는 브랜드명" /></div>
            <div>{label('담당자 이름 *')}<input ref={req.bind('name')} style={req.style('name')} className="field" value={form.name} onChange={e => set('name', e.target.value)} placeholder="김익텐" />{req.hint('name')}</div>
            <div>{label('연락처 *')}<input ref={req.bind('phone')} style={req.style('phone')} className="field" type="tel" value={form.phone} onChange={e => set('phone', e.target.value)} placeholder="010-0000-0000" />{req.hint('phone')}</div>
            <div>{label('이메일', '· 견적서 수신용')}<input className="field" type="email" value={form.email} onChange={e => set('email', e.target.value)} placeholder="name@company.com" /></div>
          </div>

          <div className="ag-grid">
            <div>{label('행사명')}<input className="field" value={form.eventName} onChange={e => set('eventName', e.target.value)} placeholder="행사명" /></div>
            <div>{label('행사 유형')}
              <select className="field" value={form.eventType} onChange={e => set('eventType', e.target.value)}>
                {QUOTE_EVENT_TYPES.map(t => <option key={t} value={t}>{t || '선택'}</option>)}
              </select>
            </div>
            <div>{label('장소')}<input className="field" value={form.venue} onChange={e => set('venue', e.target.value)} placeholder="행사 장소 (주소 또는 장소명)" /></div>
            <div>{label('공연장 대략 평수', '· 대략이면 돼요')}<input className="field" value={form.area} onChange={e => set('area', e.target.value)} placeholder="예: 약 100평 / 30평 정도" /></div>
          </div>

          <div className="ag-grid ag-grid-4">
            <div>{label('행사 시작일 *')}
              <input ref={req.bind('startDate')} style={req.style('startDate')} type="date" className="field" value={form.startDate} min={kstToday()}
                onChange={e => { const v = e.target.value; setForm(f => ({ ...f, startDate: v, endDate: (!f.endDate || f.endDate < v) ? v : f.endDate })) }} />
              {req.hint('startDate')}
            </div>
            <div>{label('행사 종료일')}<input type="date" className="field" value={form.endDate} min={form.startDate || undefined} onChange={e => set('endDate', e.target.value)} /></div>
            <div>{label('실내 / 야외')}
              <select className="field" value={form.space} onChange={e => set('space', e.target.value)}>
                {QUOTE_SPACES.map(t => <option key={t} value={t}>{t || '선택'}</option>)}
              </select>
            </div>
            <div>{label('예상 인원')}
              <select className="field" value={form.guests} onChange={e => set('guests', e.target.value)}>
                {QUOTE_GUESTS.map(t => <option key={t} value={t}>{t || '선택'}</option>)}
              </select>
            </div>
          </div>

          <div>
            {label('필요한 것', '· 여러 개 선택 가능')}
            <div className="ag-checks">
              {QUOTE_NEEDS.map(n => (
                <label key={n.key}><input type="checkbox" checked={form.needs.includes(n.key)} onChange={() => toggleNeed(n.key)} /> {n.ko}</label>
              ))}
            </div>
          </div>

          <div className="ag-grid">
            <div>{label('예산 범위')}
              <select className="field" value={form.budget} onChange={e => set('budget', e.target.value)}>
                {QUOTE_BUDGETS.map(b => <option key={b} value={b}>{b || '선택'}</option>)}
              </select>
            </div>
          </div>

          <div>{label('행사 내용 · 요청 사항')}
            <textarea className="field" rows={4} value={form.note} onChange={e => set('note', e.target.value)} placeholder="행사 진행 순서, 공연 · DJ 여부, 참고 링크 등을 자유롭게 적어주세요" />
          </div>

          <button className="btn-gold ag-submit" disabled={sending} onClick={submit}>{sending ? '접수 중…' : '견적 문의 보내기'}</button>
        </div>
      </section>

      <section className="wk-sec wk-contact">
        <h2 className="wk-h">Contact</h2>
        <div className="wk-contact-body">
          <div className="ag-contact-btns">
            <a className="ag-btn ag-btn-kakao" href={CONTACT.kakao} target="_blank" rel="noreferrer">카카오톡 문의</a>
            <button className="ag-btn" onClick={() => setPage('portfolio')}>포트폴리오 보기</button>
          </div>
          <p className="ag-rep">대표번호 <a href={`tel:${CONTACT.phone.replace(/-/g, '')}`}>{CONTACT.phone}</a></p>
        </div>
      </section>

      <SiteFooter setPage={setPage} />
    </div>
  )
}

// ─── 어드민 ─────────────────────────────────────────────

// ─── 어드민: 방문자 통계 (Vercel Web Analytics) ─────────────
function VisitorStats() {
  const [stats, setStats] = useState(null)
  const [err, setErr] = useState(null)
  const [loading, setLoading] = useState(true)

  const load = async () => {
    setLoading(true); setErr(null)
    try {
      // 로그인한 관리자 토큰으로 조회 (앱 코드에 비밀번호를 두지 않음)
      const token = await auth.currentUser?.getIdToken()
      const r = await fetch('/api/analytics', { headers: { Authorization: `Bearer ${token || ''}` } })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw Object.assign(new Error(j.error || `오류 (${r.status})`), { code: j.code })
      setStats(j)
    } catch (e) {
      setErr({ message: e.message, code: e.code })
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { load() }, [])

  const card = { background: '#f4f4f3', border: '1px solid #e4e4e2', borderRadius: 6, padding: 16 }
  const label = { fontSize: 11, color: '#6f6f6f', letterSpacing: '.05em', marginBottom: 6 }
  const fmt = n => (n ?? 0).toLocaleString('ko-KR')

  if (loading) return <p style={{ color: '#1a1a1a', fontSize: 13, marginTop: 24 }}>방문자 통계 불러오는 중...</p>
  if (err) return (
    <div style={{ ...card, marginTop: 24, fontSize: 13, color: '#1a1a1a', lineHeight: 1.7 }}>
      <strong>방문자 통계를 불러오지 못했습니다.</strong><br />
      {err.message}<br />
      {err.code === 'NO_TOKEN' && <span style={{ color: '#6f6f6f' }}>Vercel 프로젝트 설정 → Environment Variables 에 VERCEL_TOKEN 을 추가하고 다시 배포해 주세요.</span>}
      <div><button onClick={load} style={{ marginTop: 10, background: 'transparent', border: '1px solid #e4e4e2', padding: '6px 12px', borderRadius: 6, cursor: 'pointer', fontSize: 12 }}>다시 시도</button></div>
    </div>
  )

  // 최근 30일 일별 — 데이터 없는 날은 0으로 채움
  const byDate = {}
  stats.daily.forEach(d => { byDate[d.date.slice(0, 10)] = d })
  const days = []
  for (let i = 29; i >= 0; i--) {
    const key = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10)
    days.push({ key, ...(byDate[key] || { visitors: 0, pageviews: 0 }) })
  }
  const max = Math.max(1, ...days.map(d => d.visitors))

  const List = ({ title, rows }) => {
    const top = Math.max(1, ...rows.map(r => r.visitors))
    return (
      <div style={card}>
        <div style={label}>{title}</div>
        {rows.length === 0 && <p style={{ fontSize: 12, color: '#6f6f6f' }}>아직 데이터가 없습니다.</p>}
        {rows.map(r => (
          <div key={r.label} style={{ marginBottom: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#1a1a1a', marginBottom: 3 }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginRight: 8 }}>{r.label}</span>
              <span>{fmt(r.visitors)}명</span>
            </div>
            <div style={{ height: 4, background: '#e4e4e2', borderRadius: 2 }}>
              <div style={{ height: 4, width: `${(r.visitors / top) * 100}%`, background: 'var(--accent)', borderRadius: 2 }} />
            </div>
          </div>
        ))}
      </div>
    )
  }

  const t = stats.totals
  return (
    <div style={{ marginTop: 24, display: 'grid', gap: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
        {[['오늘', t.today], ['최근 7일', t.last7], ['최근 30일', t.last30]].map(([name, v]) => (
          <div key={name} style={card}>
            <div style={label}>{name} 방문자</div>
            <div style={{ fontSize: 28, fontWeight: 700, color: '#111' }}>{fmt(v.visitors)}<span style={{ fontSize: 13, fontWeight: 400 }}> 명</span></div>
            <div style={{ fontSize: 11, color: '#6f6f6f', marginTop: 4 }}>페이지뷰 {fmt(v.pageviews)}</div>
          </div>
        ))}
      </div>

      <div style={card}>
        <div style={label}>최근 30일 일별 방문자</div>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 120 }}>
          {days.map(d => (
            <div key={d.key} title={`${d.key} · 방문자 ${d.visitors}명 · 페이지뷰 ${d.pageviews}`}
              style={{ flex: 1, height: `${(d.visitors / max) * 100}%`, minHeight: 2, background: d.visitors ? 'var(--accent)' : '#e4e4e2', borderRadius: '2px 2px 0 0' }} />
          ))}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#6f6f6f', marginTop: 6 }}>
          <span>{days[0].key.slice(5).replace('-', '/')}</span>
          <span>{days[29].key.slice(5).replace('-', '/')}</span>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
        <List title="유입 경로 (최근 30일)" rows={stats.referrers} />
        <List title="기기 (최근 30일)" rows={stats.devices} />
        <List title="국가 (최근 30일)" rows={stats.countries} />
      </div>

      <p style={{ fontSize: 11, color: '#6f6f6f' }}>
        업데이트: {new Date(stats.updatedAt).toLocaleString('ko-KR')} ·
        <button onClick={load} style={{ background: 'none', border: 'none', color: 'var(--accent)', cursor: 'pointer', fontSize: 11, padding: '0 4px' }}>새로고침</button>
      </p>
    </div>
  )
}


function Admin({ openReq }) {
  // 관리자 인증: Firebase 로그인 (데이터 접근은 Firestore 보안 규칙이 관리자 이메일만 허용)
  const [user, setUser] = useState(undefined) // undefined = 확인 중, null = 로그아웃
  const authed = !!user
  // 아이디 저장: 이 기기 브라우저에만 이메일 저장 (비밀번호는 저장하지 않음)
  const savedEmail = (() => { try { return localStorage.getItem('admin_saved_email') || '' } catch { return '' } })()
  const [loginEmail, setLoginEmail] = useState(savedEmail)
  const [rememberEmail, setRememberEmail] = useState(!!savedEmail)
  const [loginPw, setLoginPw] = useState('')
  const [loginError, setLoginError] = useState('')
  const [loggingIn, setLoggingIn] = useState(false)
  useEffect(() => onAuthStateChanged(auth, u => setUser(u || null)), [])
  const [requests, setRequests] = useState([])
  const [selected, setSelected] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  // 알림 상태: 'unsupported' | 'denied' | 'granted-active' | 'granted-inactive' | 'default'
  const [notifStatus, setNotifStatus] = useState('default')
  const [notifMsg, setNotifMsg] = useState('')
  const [adminTab, setAdminTab] = useState(() => { try { return /[#&]supplier=/.test(location.hash) ? 'quote' : 'requests' } catch { return 'requests' } })
  // 문의에서 '견적서 만들기'를 누르면 그 문의 내용을 견적 만들기 탭으로 넘김
  const [quoteSeed, setQuoteSeed] = useState(null)
  const openQuoteFrom = r => { setQuoteSeed(quoteFromRequest(r, { operatorFee: OPERATOR_FEE })); setModalId(null); setAdminTab('quote') }
  const [reqView, setReqView] = useState('calendar') // 'calendar' | 'list'
  const [modalId, setModalId] = useState(null)
  const [showQuick, setShowQuick] = useState(false)
  const [showBulk, setShowBulk] = useState(false)
  const [chFilter, setChFilter] = useState('all')
  // 접근 범위: 'checking' | 'full'(전체 관리자) | 'agency'(에이전시 전용)
  // 이메일 목록을 공개 코드에 두지 않기 위해, 예약 데이터 읽기 권한이 있는지로 판별 (권한 자체는 Firestore 규칙이 결정)
  const [access, setAccess] = useState('checking')
  const isFull = access === 'full'
  const [chatLogs, setChatLogs] = useState([])
  const [chatLoading, setChatLoading] = useState(false)
  // 상단 새 문의 알림에서 항목을 누르면 그 문의를 바로 연다
  const openedReq = useRef(0)
  useEffect(() => {
    if (!openReq || openedReq.current === openReq.n || access === 'checking') return
    if (openReq.col === 'agency') { openedReq.current = openReq.n; setAdminTab('agency'); return }
    if (!isFull || !requests.some(r => r.id === openReq.id)) return
    openedReq.current = openReq.n
    setAdminTab('requests')
    setModalId(openReq.id)
  }, [openReq, requests, access, isFull])
  const STATUS = ['신청', '확인중', '확정', '취소']
  const STATUS_COLOR = { '신청': '#1c1c1c', '확인중': '#6f6f6f', '확정': '#22c55e', '취소': '#ef4444' }

  // 앱 아이콘 숫자: 처리 안 한 건수 (전체 관리자 = 예약 '신청' + 에이전시 '문의', 에이전시 담당 = 에이전시 '문의')
  const [agencyNew, setAgencyNew] = useState(0)
  useEffect(() => {
    if (!authed || access === 'checking') return
    return onSnapshot(collection(db, 'agency_requests'),
      snap => setAgencyNew(snap.docs.filter(d => (d.data().status || '문의') === '문의').length),
      () => setAgencyNew(0))
  }, [authed, access])
  useEffect(() => {
    if (!authed || access === 'checking' || !('setAppBadge' in navigator)) return
    const n = agencyNew + (isFull ? requests.filter(r => (r.status || '신청') === '신청').length : 0)
    ;(n > 0 ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {})
  }, [authed, access, isFull, requests, agencyNew])

  // 알림 상태 체크: 이미 허용된 기기면 관리자 화면을 열 때마다 토큰을 다시 등록 (만료·교체 대비)
  useEffect(() => {
    if (!authed || !isFull) return
    if (!('Notification' in window) || !('serviceWorker' in navigator)) {
      setNotifStatus('unsupported')
      return
    }
    if (Notification.permission === 'denied') { setNotifStatus('denied'); return }
    if (Notification.permission === 'granted') registerPush(false)
    else setNotifStatus('default')
  }, [authed, isFull])

  // 채팅 로그 실시간 조회
  useEffect(() => {
    if (!authed || adminTab !== 'chat_logs') return
    setChatLoading(true)
    const q = query(collection(db, 'chat_logs'), orderBy('createdAt', 'desc'), limit(200))
    const unsub = onSnapshot(q, snap => {
      setChatLogs(snap.docs.map(d => ({ id: d.id, ...d.data() })))
      setChatLoading(false)
    }, err => {
      console.error('채팅 로그 조회 실패:', err)
      setChatLoading(false)
    })
    return () => unsub()
  }, [authed, adminTab])


  // 푸시 알림 등록: 서비스워커는 /sw.js 하나로 통일 (FCM 수신 포함)
  // ※ 예전엔 /sw.js 와 /firebase-messaging-sw.js 가 같은 범위('/')를 두고 서로 덮어써서, 페이지를 열 때마다 알림 수신 코드가 사라졌음
  const fgHooked = useRef(false)
  const registerPush = async (interactive) => {
    try {
      if (interactive) {
        setNotifMsg('권한 요청 중...')
        const permission = await Notification.requestPermission()
        if (permission !== 'granted') {
          setNotifStatus('denied')
          setNotifMsg('알림이 차단되었습니다. 브라우저(또는 휴대폰) 설정에서 이 사이트 알림을 허용해주세요.')
          return
        }
        setNotifMsg('알림 등록 중...')
      }
      const reg = await navigator.serviceWorker.register('/sw.js')
      await navigator.serviceWorker.ready
      const messaging = await getFcmMessaging()
      if (!messaging) {
        setNotifStatus('unsupported')
        if (interactive) setNotifMsg('이 브라우저는 푸시 알림을 지원하지 않습니다. 아이폰은 Safari에서 "홈 화면에 추가"한 앱에서만 알림이 됩니다.')
        return
      }
      const token = await getToken(messaging, { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg })
      if (!token) throw new Error('토큰 발급 실패')
      // 토큰 자체를 문서 ID로 사용 → 같은 기기는 덮어쓰기 (중복 없음)
      await setDoc(doc(db, 'admin_tokens', token), {
        token,
        userAgent: navigator.userAgent,
        email: user?.email || '',
        updatedAt: new Date().toISOString(),
      }, { merge: true })
      // 화면을 보고 있을 때 도착한 알림도 표시
      if (!fgHooked.current) {
        fgHooked.current = true
        onMessage(messaging, payload => {
          const title = payload.notification?.title || payload.data?.title || '새 예약'
          reg.showNotification(title, { body: payload.notification?.body || payload.data?.body || '', icon: '/pwa-192.png', data: payload.data || {} })
        })
      }
      setNotifStatus('granted-active')
      if (interactive) { setNotifMsg('이 기기에서 알림을 받습니다 ✓'); setTimeout(() => setNotifMsg(''), 3000) }
    } catch (e) {
      console.error('registerPush error:', e)
      setNotifStatus('default')
      if (interactive) setNotifMsg('오류: ' + (e?.message || e))
    }
  }
  const enableNotifications = () => registerPush(true)

  // 알림 테스트: 등록된 모든 관리자 기기로 테스트 알림 발송
  const testNotification = async () => {
    setNotifMsg('테스트 알림 보내는 중...')
    try {
      const r = await fetch('/api/notify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '[알림 테스트]', phone: '이 알림이 보이면 정상입니다', gear: [] }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || `서버 오류 ${r.status}`)
      const tg = j.telegram || {}
      const tgMsg = tg.skipped ? '텔레그램: 미설정' : `텔레그램: 성공 ${tg.sent ?? 0} · 실패 ${tg.failed ?? 0}${tg.errors?.length ? ` (${tg.errors[0]})` : ''}`
      setNotifMsg(`테스트 알림 — 웹 알림: 성공 ${j.sent ?? 0}대 · 실패 ${j.failed ?? 0}대${j.cleaned ? ` (만료 ${j.cleaned}대 정리)` : ''} / ${tgMsg}`)
    } catch (e) {
      setNotifMsg('테스트 실패: ' + (e?.message || e))
    }
  }

  const submitLogin = async e => {
    e?.preventDefault?.()
    if (!loginEmail || !loginPw) return setLoginError('이메일과 비밀번호를 입력하세요')
    setLoggingIn(true); setLoginError('')
    try {
      await signInWithEmailAndPassword(auth, loginEmail.trim(), loginPw)
      try {
        if (rememberEmail) localStorage.setItem('admin_saved_email', loginEmail.trim())
        else localStorage.removeItem('admin_saved_email')
      } catch { /* 저장 불가 환경은 무시 */ }
      setLoginPw('')
    } catch (err) {
      const c = err?.code || ''
      setLoginError(
        c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found') ? '이메일 또는 비밀번호가 맞지 않습니다'
        : c.includes('too-many-requests') ? '시도가 너무 많습니다. 잠시 후 다시 시도하세요'
        : c.includes('operation-not-allowed') ? 'Firebase 콘솔에서 이메일/비밀번호 로그인이 아직 켜지지 않았습니다'
        : '로그인 실패: ' + (err?.message || c))
    } finally { setLoggingIn(false) }
  }

  const logout = () => signOut(auth)

  useEffect(() => {
    if (!authed) { setAccess('checking'); return }
    const unsub = onSnapshot(
      collection(db, 'requests'),
      snap => {
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() }))
          .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        setRequests(list)
        setLoading(false)
        setError(null)
        setAccess('full')
      },
      err => {
        if (err?.code === 'permission-denied') {
          // 예약 데이터 권한 없음 → 에이전시 전용 계정
          setAccess('agency')
          setAdminTab('agency')
          setLoading(false)
          return
        }
        console.error('Firestore onSnapshot error:', err)
        setError(err?.message || '데이터를 불러올 수 없습니다 (Firestore 권한/네트워크 확인 필요)')
        setLoading(false)
        setAccess('full')
      }
    )
    return () => unsub()
  }, [authed])

  const updateStatus = async (id, status) => {
    try {
      await updateDoc(doc(db, 'requests', id), { status })
    } catch (e) {
      console.error('updateStatus error:', e)
      alert('상태 업데이트 실패: ' + (e?.message || ''))
    }
  }

  const deleteRequest = async (id, name) => {
    if (!confirm(`"${name}" 님의 예약을 정말 삭제하시겠습니까?\n\n이 작업은 되돌릴 수 없습니다.`)) return
    try {
      await deleteDoc(doc(db, 'requests', id))
      if (selected?.id === id) setSelected(null)
    } catch (e) {
      console.error('deleteRequest error:', e)
      alert('삭제 실패: ' + (e?.message || ''))
    }
  }

  if (user === undefined) return <div style={{ minHeight: '70vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: $.muted }}>확인 중...</div>

  // 로그인 화면
  if (!authed) {
    const inp = { width: '100%', background: '#f4f4f3', border: '1px solid #e4e4e2', borderRadius: 10, padding: '14px 16px', color: '#111111', fontSize: 15, outline: 'none', marginBottom: 10, fontFamily: 'inherit' }
    return (
      <section style={{ maxWidth: 420, margin: '0 auto', padding: '120px 24px 80px', minHeight: '70vh' }}>
        <div style={{ textAlign: 'center', marginBottom: 36 }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>🔒</div>
          <h2 style={{ fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif", fontSize: 36, letterSpacing: '.1em', marginBottom: 8 }}>ADMIN</h2>
          <p style={{ color: $.muted, fontSize: 13 }}>관리자 계정으로 로그인하세요</p>
        </div>
        <form onSubmit={submitLogin}>
          <input type="email" autoComplete="username" autoFocus={!savedEmail} placeholder="이메일" value={loginEmail} onChange={e => { setLoginEmail(e.target.value); setLoginError('') }} style={inp} />
          <input type="password" autoComplete="current-password" autoFocus={!!savedEmail} placeholder="비밀번호" value={loginPw} onChange={e => { setLoginPw(e.target.value); setLoginError('') }} style={{ ...inp, borderColor: loginError ? '#ef4444' : '#e4e4e2', marginBottom: 12 }} />
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#1a1a1a', marginBottom: 16, cursor: 'pointer', userSelect: 'none' }}>
            <input type="checkbox" checked={rememberEmail} onChange={e => setRememberEmail(e.target.checked)} style={{ width: 16, height: 16 }} />
            아이디 저장
          </label>
          {loginError && <div style={{ color: '#ef4444', fontSize: 13, marginBottom: 16, textAlign: 'center' }}>{loginError}</div>}
          <button type="submit" className="btn-gold" disabled={loggingIn} style={{ width: '100%', padding: '14px' }}>
            {loggingIn ? '확인 중...' : '로그인'}
          </button>
        </form>
      </section>
    )
  }

  if (access === 'checking') return <div style={{ minHeight: '70vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: $.muted }}>권한 확인 중...</div>

  return (
    <div style={{ background: '#ffffff', minHeight: '100vh', padding: 'clamp(16px,4vw,40px)', fontFamily: "'Noto Sans KR', sans-serif" }}>
      <div style={{ maxWidth: 900, margin: '0 auto' }}>
        <div style={{ marginBottom: 32, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
          <div>
            <div style={{ width: 40, height: 2, background: 'var(--accent)', marginBottom: 16 }} />
            <h1 style={{ fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif", fontSize: 44, letterSpacing: '.08em', marginBottom: 4 }}>ADMIN</h1>
            <p style={{ color: $.muted, fontSize: 13 }}>
            {adminTab === 'requests' ? `예약 신청 관리 · 총 ${requests.length}건` : adminTab === 'agency' ? `에이전시 문의 관리 · 담당 ${AGENCY_DIRECTOR.name}` : adminTab === 'visitors' ? '방문자 통계 · Vercel Web Analytics' : adminTab === 'archive' ? '문의 보관함 · 앱으로 들어온 신청 내용' : adminTab === 'quote' ? '견적 만들기 · 장비 골라 견적서 PDF 저장' : `AI 상담 로그 · 총 ${chatLogs.length}건`}
          </p>
          {isFull && <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
            <button onClick={() => setAdminTab('requests')} style={{
              padding: '8px 16px', fontSize: 12, letterSpacing: '.08em',
              background: adminTab === 'requests' ? 'var(--accent)' : 'transparent',
              color: adminTab === 'requests' ? '#f2f2f2' : '#9a9a9a',
              border: `1px solid ${adminTab === 'requests' ? 'var(--accent)' : '#f4f4f3'}`,
              borderRadius: 4, cursor: 'pointer', fontWeight: 600
            }}>📋 예약 신청</button>
            <button onClick={() => setAdminTab('quote')} style={{
              padding: '8px 16px', fontSize: 12, letterSpacing: '.08em',
              background: adminTab === 'quote' ? 'var(--accent)' : 'transparent',
              color: adminTab === 'quote' ? '#f2f2f2' : '#9a9a9a',
              border: `1px solid ${adminTab === 'quote' ? 'var(--accent)' : '#f4f4f3'}`,
              borderRadius: 4, cursor: 'pointer', fontWeight: 600
            }}>🧾 견적 만들기</button>
            <button onClick={() => setAdminTab('agency')} style={{
              padding: '8px 16px', fontSize: 12, letterSpacing: '.08em',
              background: adminTab === 'agency' ? 'var(--accent)' : 'transparent',
              color: adminTab === 'agency' ? '#f2f2f2' : '#9a9a9a',
              border: `1px solid ${adminTab === 'agency' ? 'var(--accent)' : '#f4f4f3'}`,
              borderRadius: 4, cursor: 'pointer', fontWeight: 600
            }}>🤝 에이전시</button>
            <button onClick={() => setAdminTab('archive')} style={{
              padding: '8px 16px', fontSize: 12, letterSpacing: '.08em',
              background: adminTab === 'archive' ? 'var(--accent)' : 'transparent',
              color: adminTab === 'archive' ? '#f2f2f2' : '#9a9a9a',
              border: `1px solid ${adminTab === 'archive' ? 'var(--accent)' : '#f4f4f3'}`,
              borderRadius: 4, cursor: 'pointer', fontWeight: 600
            }}>📥 문의 보관함</button>
            <button onClick={() => setAdminTab('chat_logs')} style={{
              padding: '8px 16px', fontSize: 12, letterSpacing: '.08em',
              background: adminTab === 'chat_logs' ? 'var(--accent)' : 'transparent',
              color: adminTab === 'chat_logs' ? '#f2f2f2' : '#9a9a9a',
              border: `1px solid ${adminTab === 'chat_logs' ? 'var(--accent)' : '#f4f4f3'}`,
              borderRadius: 4, cursor: 'pointer', fontWeight: 600
            }}>💬 AI 상담 로그</button>
            <button onClick={() => setAdminTab('visitors')} style={{
              padding: '8px 16px', fontSize: 12, letterSpacing: '.08em',
              background: adminTab === 'visitors' ? 'var(--accent)' : 'transparent',
              color: adminTab === 'visitors' ? '#f2f2f2' : '#9a9a9a',
              border: `1px solid ${adminTab === 'visitors' ? 'var(--accent)' : '#f4f4f3'}`,
              borderRadius: 4, cursor: 'pointer', fontWeight: 600
            }}>📈 방문자</button>
          </div>}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {/* 알림 활성화 버튼 (전체 관리자만 — 알림에 예약 고객 정보가 포함됨) */}
            {!isFull ? null : notifStatus === 'unsupported' ? (
              <span style={{ fontSize: 11, color: '#1a1a1a' }}>📵 알림 미지원</span>
            ) : notifStatus === 'granted-active' ? (
              <span style={{ fontSize: 11, color: '#22c55e', padding: '6px 12px', border: '1px solid #22c55e33', borderRadius: 6 }}>🔔 알림 ON</span>
            ) : notifStatus === 'denied' ? (
              <span style={{ fontSize: 11, color: '#ef4444', padding: '6px 12px', border: '1px solid #ef444433', borderRadius: 6 }}>🔕 알림 차단됨</span>
            ) : (
              <button onClick={enableNotifications} style={{
                background: 'transparent', border: '1px solid var(--accent)', color: 'var(--accent)',
                padding: '8px 14px', borderRadius: 6, cursor: 'pointer', fontSize: 12,
                fontFamily: 'inherit', whiteSpace: 'nowrap'
              }}>
                🔔 알림 활성화
              </button>
            )}
            {isFull && <button onClick={testNotification} style={{ background: 'transparent', border: '1px solid #e4e4e2', color: '#1a1a1a', padding: '6px 12px', borderRadius: 6, cursor: 'pointer', fontSize: 11, fontFamily: 'inherit', whiteSpace: 'nowrap' }}>테스트 알림</button>}
            <span style={{ fontSize: 11, color: '#6f6f6f' }}>{user?.email}</span>
            <button onClick={logout} style={{
              background: 'transparent', border: '1px solid #e4e4e2', color: '#1a1a1a',
              padding: '8px 14px', borderRadius: 6, cursor: 'pointer', fontSize: 12,
              fontFamily: 'inherit', whiteSpace: 'nowrap'
            }}>
              로그아웃
            </button>
          </div>
        </div>
        {notifMsg && (
          <div style={{ marginBottom: 16, padding: '10px 14px', background: '#f4f4f3', border: '1px solid #e4e4e2', borderRadius: 6, fontSize: 12, color: '#1a1a1a' }}>
            {notifMsg}
          </div>
        )}

        {isFull && adminTab === 'requests' && (
        loading ? (
          <div style={{ color: $.muted, textAlign: 'center', padding: 60 }}>불러오는 중...</div>
        ) : error ? (
          <div style={{ background: '#ffffff', border: '1px solid #ef4444', borderRadius: 8, padding: 24, color: '#1a1a1a' }}>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>⚠ 데이터를 불러올 수 없습니다</div>
            <div style={{ fontSize: 13, color: '#1a1a1a', wordBreak: 'break-word' }}>{error}</div>
            <div style={{ fontSize: 12, color: '#1a1a1a', marginTop: 12, lineHeight: 1.6 }}>
              로그인한 계정({user?.email})이 관리자 목록에 없거나 Firestore 보안 규칙이 막고 있습니다.<br />
              Firebase Console → Firestore Database → 규칙(Rules)에서 관리자 이메일을 확인하세요.
            </div>
          </div>
        ) : (
          <div>
          {/* ① 빠른 등록 — 가장 자주 쓰는 버튼이라 따로 크게 */}
          <button onClick={() => { setShowQuick(v => !v); setShowBulk(false) }} style={{ width: '100%', padding: '16px', fontSize: 16, fontWeight: 800, borderRadius: 12, cursor: 'pointer', border: 'none', background: showQuick ? '#555' : '#111', color: '#fff', marginBottom: 14, letterSpacing: '.02em' }}>
            {showQuick ? '✕ 빠른 등록 닫기' : '＋ 빠른 등록'}
          </button>
          {/* ② 보기 전환(캘린더 → 목록) · 필터 */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
            {[['calendar', '📅 캘린더'], ['list', '📋 목록']].map(([k, l]) => (
              <button key={k} onClick={() => setReqView(k)} style={{ padding: '8px 16px', fontSize: 13, fontWeight: 700, borderRadius: 8, cursor: 'pointer', border: `1px solid ${reqView === k ? '#111' : '#e4e4e2'}`, background: reqView === k ? '#111' : 'transparent', color: reqView === k ? '#fff' : '#555' }}>{l}</button>
            ))}
            <div style={{ flex: 1 }} />
            <select value={chFilter} onChange={e => setChFilter(e.target.value)} style={{ padding: '8px 10px', fontSize: 12, borderRadius: 8, border: '1px solid #e4e4e2', fontFamily: 'inherit' }}>
              <option value="all">전체 ({requests.length})</option>
              {CATEGORIES.map(c => <option key={'cat:' + c.key} value={'cat:' + c.key}>{c.icon} {c.label} ({requests.filter(r => categoryOf(r).key === c.key).length})</option>)}
              {CHANNELS.map(c => <option key={c.key} value={c.key}>{c.label} ({requests.filter(r => channelOf(r).key === c.key).length})</option>)}
              <option value="block">네이버 막기 필요 ({requests.filter(needsNaverBlock).length})</option>
              <option value="review">확인 필요 ({requests.filter(r => r.needsReview).length})</option>
              <option value="unpaid">미입금만 ({requests.filter(r => r.paymentStatus === '미입금' && r.status !== '취소').length})</option>
            </select>
          </div>
          {/* ③ 도구 — 가끔 쓰는 기능은 접어둠 */}
          <details style={{ marginBottom: 14, border: '1px solid #eee', borderRadius: 8, padding: '8px 12px' }}>
            <summary style={{ cursor: 'pointer', fontSize: 12, color: '#555', fontWeight: 700 }}>⚙ 도구 (네이버 메일 · 일괄 등록 · 구독 링크 · 알림 설정)</summary>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
              <button onClick={() => { setShowBulk(v => !v); setShowQuick(false) }} style={{ padding: '7px 12px', fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: 'pointer', border: '1px solid #2f9e8f', background: 'transparent', color: '#2f9e8f' }}>⇪ 일괄 등록</button>
              <SyncTools />
            </div>
          </details>
          {showQuick && <QuickAdd requests={requests} onClose={() => setShowQuick(false)} />}
          {showBulk && <BulkAdd requests={requests} onClose={() => setShowBulk(false)} />}
          {modalId && <BookingModal r={requests.find(x => x.id === modalId)} onClose={() => setModalId(null)} onQuote={openQuoteFrom} />}
          {reqView === 'calendar' ? (
            <CalendarView requests={chFilter === 'all' ? requests : requests.filter(r => chFilter.startsWith('cat:') ? categoryOf(r).key === chFilter.slice(4) : chFilter === 'block' ? needsNaverBlock(r) : chFilter === 'review' ? !!r.needsReview : chFilter === 'unpaid' ? (r.paymentStatus === '미입금' && r.status !== '취소') : channelOf(r).key === chFilter)} onPick={r => setModalId(r.id)} />
          ) : requests.length === 0 ? (
          <div style={{ color: $.muted, textAlign: 'center', padding: 60 }}>신청 내역이 없습니다</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {requests.filter(r => chFilter === 'all' ? true : chFilter.startsWith('cat:') ? categoryOf(r).key === chFilter.slice(4) : chFilter === 'block' ? needsNaverBlock(r) : chFilter === 'review' ? !!r.needsReview : chFilter === 'unpaid' ? (r.paymentStatus === '미입금' && r.status !== '취소') : channelOf(r).key === chFilter).map(r => (
              <div key={r.id} onClick={() => setSelected(selected?.id === r.id ? null : r)}
                style={{ background: '#ffffff', border: `1px solid ${selected?.id === r.id ? 'var(--accent)' : '#f4f4f3'}`, borderRadius: 12, padding: '16px 20px', cursor: 'pointer', transition: 'border-color .2s' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: selected?.id === r.id ? 16 : 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                      <div style={{ background: STATUS_COLOR[r.status] || '#666', borderRadius: 20, padding: '3px 10px', fontSize: 11, fontWeight: 700, color: '#ffffff', whiteSpace: 'nowrap' }}>{r.status || '신청'}</div>
                      <ChannelBadge r={r} />
                      <PayBadge r={r} />
                    </div>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>{r.name} <span style={{ fontWeight: 400, fontSize: 12, color: $.muted }}>{r.phone}</span></div>
                      <div style={{ fontSize: 13, color: '#111111', marginTop: 2 }}>
                        📅 대여 <b>{fmtDay(r.startDate || r.date)}</b>
                        {r.endDate && r.endDate !== (r.startDate || r.date) && <> ~ <b>{fmtDay(r.endDate)}</b></>}
                        {r.startTime && <b> {r.startTime}{r.endTime ? `~${r.endTime}` : ''}</b>}
                        {(r.days || r.dur) && <span style={{ color: $.muted }}> · {r.days ? `${r.days}일` : r.dur}</span>}
                        {r.status !== '취소' && conflictsOf(r, requests).length > 0 && <span style={{ color: '#ef4444', fontWeight: 700 }}> · ⚠ 겹침 {conflictsOf(r, requests).length}</span>}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                    {r.finalPrice > 0 && (
                      <div style={{ fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif", fontSize: 16, color: 'var(--accent)', letterSpacing: '.04em' }}>
                        {won(r.finalPrice)}
                      </div>
                    )}
                    <div style={{ fontSize: 11, color: $.muted }}>접수 {fmtKst(r.createdAt) || r.createdAt?.slice(0,10)}</div>
                  </div>
                </div>

                {selected?.id === r.id && (
                  <div>
                    <div style={{ borderTop: '1px solid #e4e4e2', paddingTop: 16, marginBottom: 16 }}>
                      {r.type && <div style={{ fontSize: 13, marginBottom: 8 }}>행사유형: <span style={{ color: 'var(--accent)' }}>{r.type}</span></div>}
                      {r.gear?.length > 0 && (
                        <div style={{ fontSize: 13, marginBottom: 8 }}>
                          관심 장비: <span style={{ color: '#1a1a1a' }}>{r.gear.map(g => r.qty?.[g] > 1 ? `${g} ×${r.qty[g]}` : g).join(', ')}</span>
                        </div>
                      )}
                      {r.subtotal > 0 && (
                        <div style={{ fontSize: 13, marginBottom: 8, color: '#1a1a1a' }}>
                          1일 단가 합계: <span style={{ color: '#2b2b2b' }}>{won(r.subtotal)}</span>
                          {r.days > 1 && <> · × {r.days}일 = <span style={{ color: '#2b2b2b' }}>{won(r.subtotal * r.days)}</span></>}
                          {r.discountRate > 0 && (
                            <> · <span style={{ color: 'var(--accent)' }}>{r.discountLabel}</span> (−{won(r.discountAmount)})</>
                          )}
                        </div>
                      )}
                      {r.note && <div style={{ fontSize: 13, color: '#1a1a1a' }}>메모: {r.note}</div>}
                      {r.status !== '취소' && conflictsOf(r, requests).length > 0 && (
                        <div style={{ fontSize: 12, color: '#b91c1c', marginTop: 8 }}>⚠ 같은 일정: {conflictsOf(r, requests).map(c => `${c.name}(${channelOf(c).label})`).join(', ')}</div>
                      )}
                    </div>
                    <NaverBlock r={r} />
                    <EditPanel key={`e-${r.id}`} r={r} withMaterials />
                    <PaymentPanel key={r.id} r={r} />
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      {STATUS.map(st => (
                        <button key={st} onClick={e => { e.stopPropagation(); updateStatus(r.id, st) }}
                          style={{ border: `1px solid ${r.status === st ? STATUS_COLOR[st] : '#f4f4f3'}`, borderRadius: 20, padding: '5px 14px', fontSize: 12, fontWeight: 700, cursor: 'pointer', background: r.status === st ? STATUS_COLOR[st] : 'transparent', color: r.status === st ? '#f2f2f2' : '#9a9a9a' }}>
                          {st}
                        </button>
                      ))}
                      <div style={{ flex: 1 }} />
                      <button onClick={e => { e.stopPropagation(); deleteRequest(r.id, r.name) }}
                        style={{ border: '1px solid #ef4444', borderRadius: 20, padding: '5px 14px', fontSize: 12, fontWeight: 700, cursor: 'pointer', background: 'transparent', color: '#ef4444', display: 'flex', alignItems: 'center', gap: 4 }}
                        title="예약 삭제">
                        🗑 삭제
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
          )}
          </div>
        )
        )}

        {adminTab === 'agency' && <AgencyAdmin />}

        {isFull && adminTab === 'visitors' && <VisitorStats />}

        {isFull && adminTab === 'archive' && <InquiryArchive />}
        {isFull && adminTab === 'quote' && <QuoteBuilder groups={GEAR_GROUPS} withAddons={applyRequiredAddons} seed={quoteSeed} onSeedUsed={() => setQuoteSeed(null)} />}

        {isFull && adminTab === 'chat_logs' && (
          <div style={{ marginTop: 24 }}>
            {chatLoading && <p style={{ color: '#1a1a1a', fontSize: 13 }}>로그 불러오는 중...</p>}
            {!chatLoading && chatLogs.length === 0 && (
              <p style={{ color: '#1a1a1a', fontSize: 13, textAlign: 'center', padding: '40px 0' }}>
                아직 AI 상담 기록이 없습니다.
              </p>
            )}
            <div style={{ display: 'grid', gap: 12 }}>
              {chatLogs.map(log => {
                const date = log.createdAt?.toDate ? log.createdAt.toDate() : null
                const dateStr = date ? `${date.getMonth()+1}/${date.getDate()} ${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}` : '...'
                return (
                  <div key={log.id} style={{ background: '#f4f4f3', border: '1px solid #e4e4e2', borderRadius: 6, padding: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <span style={{ fontSize: 10, color: '#1a1a1a', letterSpacing: '.05em' }}>
                        {dateStr} · 대화 {log.conversationLength || 1}턴
                        {log.outputTokens && ` · 토큰 ${log.inputTokens||0}+${log.outputTokens}`}
                      </span>
                      <button onClick={async () => { if(window.confirm('이 상담 기록을 삭제할까요?')) { await deleteDoc(doc(db, 'chat_logs', log.id)); } }}
                        style={{ background: 'transparent', border: 'none', color: '#1a1a1a', cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: '0 4px' }} title="삭제">✕</button>
                    </div>
                    <div style={{ fontSize: 13, color: '#2b2b2b', marginBottom: 10, padding: '8px 10px', background: 'rgba(var(--accent-rgb),0.06)', borderRadius: 4, borderLeft: `2px solid ${'var(--accent)'}` }}>
                      <strong style={{ color: 'var(--accent)', fontSize: 10 }}>Q.</strong> {log.question}
                    </div>
                    <div style={{ fontSize: 12, color: '#1a1a1a', lineHeight: 1.6, whiteSpace: 'pre-wrap', maxHeight: 200, overflowY: 'auto' }}>
                      <strong style={{ color: '#1a1a1a', fontSize: 10 }}>A.</strong> {log.answer}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ─── 네비게이션 ─────────────────────────────────────────
function Nav({ page, setPage, cartCount = 0 }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const go = p => { setPage(p); setMenuOpen(false) }

  return (
    <nav className="nav">
      <div className="nav-inner">
        <div className="logo" onClick={() => go('landing')}>
          <img src="/brand/logo-white.png" alt="" />
          <span>EXTENDED STUDIO</span>
        </div>

        {/* 데스크탑 메뉴 */}
        <div className="nav-links desktop-only">
          <span className={`nav-link${page === 'rental' ? ' active' : ''}`} onClick={() => setPage('rental')}>RENTAL GEAR</span>
          <span className={`nav-link${page === 'agency' ? ' active' : ''}`} onClick={() => setPage('agency')}>AGENCY</span>
          <span className={`nav-link${page === 'portfolio' ? ' active' : ''}`} onClick={() => setPage('portfolio')}>PORTFOLIO</span>
          <span className={`nav-link${page === 'quote' ? ' active' : ''}`} onClick={() => setPage('quote')}>행사 견적</span>
          <button className="btn-booking" onClick={() => setPage('booking')}>장비 예약</button>
          <a className="btn-kakao" href="http://pf.kakao.com/_mANXG/chat" target="_blank" rel="noreferrer">카카오톡</a>
          <span className="nav-link admin" style={{ fontSize: 10, opacity: .4 }} onClick={() => setPage('admin')}>ADMIN</span>
        </div>

        {/* 모바일: 렌탈기어·카톡·장바구니(→예약) 항상 보이게 + 햄버거 */}
        <div className="nav-cta-m mobile-only">
          <button className={`nav-text${page === 'rental' ? ' active' : ''}`} onClick={() => go('rental')}>RENTAL GEAR</button>
          <a className="nav-icon" href="http://pf.kakao.com/_mANXG/chat" target="_blank" rel="noreferrer" aria-label="카카오톡 문의">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4C7 4 3 7.1 3 11c0 2.4 1.5 4.5 3.9 5.8L6 20l3.9-2.3c.7.1 1.4.2 2.1.2 5 0 9-3.1 9-6.9S17 4 12 4z"/></svg>
          </a>
          <button className="nav-icon" onClick={() => go('booking')} aria-label={`장바구니 ${cartCount}개`}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2.2l2.3 10.6a1.5 1.5 0 0 0 1.5 1.2h8.4a1.5 1.5 0 0 0 1.5-1.1L20.6 8H6.4"/><circle cx="9.5" cy="19.5" r="1.3"/><circle cx="17" cy="19.5" r="1.3"/></svg>
            {cartCount > 0 && <span className="nav-badge">{cartCount}</span>}
          </button>
          <button className="nav-icon" onClick={() => setMenuOpen(!menuOpen)} aria-label="menu">
            {menuOpen
              ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
              : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>}
          </button>
        </div>
      </div>

      {/* 모바일 드롭다운 메뉴 */}
      {menuOpen && (
        <div className="mobile-menu mobile-only">
          <div className={`mobile-menu-item${page === 'rental' ? ' active' : ''}`} onClick={() => go('rental')}>RENTAL GEAR</div>
          <div className={`mobile-menu-item${page === 'agency' ? ' active' : ''}`} onClick={() => go('agency')}>AGENCY · 인력 섭외</div>
          <div className={`mobile-menu-item${page === 'portfolio' ? ' active' : ''}`} onClick={() => go('portfolio')}>PORTFOLIO</div>
          <div className={`mobile-menu-item${page === 'quote' ? ' active' : ''}`} onClick={() => go('quote')}>행사 견적 문의</div>
          <div className={`mobile-menu-item${page === 'booking' ? ' active' : ''}`} onClick={() => go('booking')}>장비 예약</div>
          <a className="mobile-menu-item kakao" href="http://pf.kakao.com/_mANXG/chat" target="_blank" rel="noreferrer" onClick={() => setMenuOpen(false)}>카카오톡 문의</a>
          <div className="mobile-menu-item admin" onClick={() => go('admin')}>ADMIN</div>
        </div>
      )}
    </nav>
  )
}

// ─── 화면·장바구니 저장 도우미 (기기 localStorage, 시간 지나면 버림) ───
// 미리보기 주소(deploy-preview)에서만 ?quoteDemo=1 로 견적 만들기 화면을 로그인 없이 볼 수 있음 (실제 앱 주소에서는 꺼짐)
const QUOTE_DEMO = (() => {
  try { return location.hostname.includes('deploy-preview') && new URLSearchParams(location.search).has('quoteDemo') } catch { return false }
})()
const PAGES = ['landing', 'rental', 'portfolio', 'booking', 'agency', 'quote', 'privacy', 'admin']
const LS_LAST_PAGE = 'es_last_page'
const LS_RENTAL_VIEW = 'es_rental_view'
const LS_CART = 'es_cart'
const LS_BOOKING_DRAFT = 'es_booking_draft'
const LAST_PAGE_TTL = 3 * 60 * 60 * 1000      // 3시간
const CART_TTL = 7 * 24 * 60 * 60 * 1000      // 7일
function readPageFromUrl() {
  try {
    const p = new URLSearchParams(window.location.search).get('page')
    return PAGES.includes(p) && p !== 'landing' ? p : null
  } catch { return null }
}
function pageUrl(p) {
  try {
    const u = new URL(window.location.href)
    if (p && p !== 'landing') u.searchParams.set('page', p)
    else u.searchParams.delete('page')
    return u.pathname + (u.search || '') + u.hash
  } catch { return p && p !== 'landing' ? `/?page=${p}` : '/' }
}
function saveLocal(key, value) {
  try { localStorage.setItem(key, JSON.stringify({ v: value, t: Date.now() })) } catch (_) {}
}
function removeLocal(key) {
  try { localStorage.removeItem(key) } catch (_) {}
}
function loadSaved(key, ttl) {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || 'null')
    if (!raw || typeof raw !== 'object' || !('v' in raw)) return null
    if (ttl && Date.now() - (raw.t || 0) > ttl) { localStorage.removeItem(key); return null }
    return raw.v
  } catch { return null }
}

// ─── 앱 루트 ────────────────────────────────────────────
// 새 버전 알림: 열어둔 창이 예전 화면을 계속 쓰지 않도록, 서버의 최신 버전과 비교해서 안내
function UpdateBanner() {
  const [stale, setStale] = useState(false)
  useEffect(() => {
    const mine = [...document.scripts].map(s => s.src).find(s => /\/assets\/index-[^/]+\.js/.test(s))
    if (!mine) return
    const check = async () => {
      try {
        const h = await (await fetch(`/?v=${Date.now()}`, { cache: 'no-store' })).text()
        const latest = (h.match(/\/assets\/index-[^"']+\.js/) || [])[0]
        if (latest && !mine.endsWith(latest)) setStale(true)
      } catch { /* 오프라인 등 무시 */ }
    }
    const t = setInterval(check, 5 * 60 * 1000)
    const onFocus = () => document.visibilityState === 'visible' && check()
    document.addEventListener('visibilitychange', onFocus)
    check()
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onFocus) }
  }, [])
  if (!stale) return null
  return (
    <div style={{ position: 'fixed', left: '50%', bottom: 20, transform: 'translateX(-50%)', zIndex: 2000, background: '#111', color: '#fff', borderRadius: 30, padding: '12px 18px', fontSize: 14, boxShadow: '0 6px 24px rgba(0,0,0,.25)', display: 'flex', gap: 12, alignItems: 'center', whiteSpace: 'nowrap' }}>
      새 버전이 있습니다
      <button onClick={() => location.reload()} style={{ background: '#fff', color: '#111', border: 'none', borderRadius: 20, padding: '6px 14px', fontWeight: 800, cursor: 'pointer' }}>새로고침</button>
    </div>
  )
}

export default function App() {
  // ─── 화면 상태 유지 ───
  // 주소에 ?page=rental 처럼 붙어 오면 그 화면부터 연다 (윅스 RENTAL GEAR 페이지 연결용).
  // 화면을 옮길 때마다 주소(?page=)와 방문 기록을 바꿔서, 새로고침·새 버전 새로고침·뒤로 가기에도 그 화면이 유지되게 함.
  // 아이폰 홈 화면 앱은 오래 두면 처음 주소(/)로 다시 열릴 수 있어서, 마지막 화면을 기기에 같이 저장해 두고 3시간 안이면 이어서 연다.
  const [page, setPageRaw] = useState(() => {
    const fromUrl = readPageFromUrl()
    if (fromUrl) return fromUrl
    const last = loadSaved(LS_LAST_PAGE, LAST_PAGE_TTL)
    return last && PAGES.includes(last) && last !== 'admin' && last !== 'privacy' ? last : 'landing'
  })
  const pageRef = useRef(page)
  useEffect(() => { pageRef.current = page; saveLocal(LS_LAST_PAGE, page) }, [page])
  // 첫 화면의 기록을 주소에 맞춰 둠 (뒤로 가기 시작점)
  useEffect(() => {
    try { window.history.replaceState({ page: pageRef.current, idx: 0 }, '', pageUrl(pageRef.current)) } catch (_) {}
    const onPop = (e) => {
      const p = (e.state && e.state.page) || readPageFromUrl() || 'landing'
      setPageRaw(p)
      window.scrollTo(0, 0)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const setPage = (p) => {
    if (p !== pageRef.current) {
      try {
        const idx = ((window.history.state && window.history.state.idx) || 0) + 1
        window.history.pushState({ page: p, idx }, '', pageUrl(p))
      } catch (_) {}
      pageRef.current = p
    }
    setPageRaw(p)
    window.scrollTo(0, 0)
  }
  // 렌탈 화면 탭·분류도 기기에 저장 (새로고침해도 보던 탭 그대로)
  const savedView = loadSaved(LS_RENTAL_VIEW, CART_TTL) || {}
  const [rentalTab, setRentalTab] = useState(savedView.tab || '패키지')
  const [rentalCat, setRentalCat] = useState(savedView.cat || '전체')
  useEffect(() => { saveLocal(LS_RENTAL_VIEW, { tab: rentalTab, cat: rentalCat }) }, [rentalTab, rentalCat])
  // 장바구니도 기기에 저장 (7일) — 앱을 닫았다 열거나 새 버전으로 새로고침해도 남아 있음
  const [cartItems, setCartItems] = useState(() => {
    const saved = loadSaved(LS_CART, CART_TTL)
    return Array.isArray(saved) ? applyRequiredAddons(saved.filter(it => it && it.name)) : []
  })
  useEffect(() => {
    if (cartItems.length) saveLocal(LS_CART, cartItems)
    else removeLocal(LS_CART)
  }, [cartItems])
  // 유튜브 인트로 팝업: 2026-10 리뉴얼에서 사용 중지 (다시 켜려면 false → () => !sessionStorage.getItem('introSeen'))
  const [showIntro, setShowIntro] = useState(false)
  // 관리자 새 문의 알림에서 누른 항목 (관리 화면에서 바로 열기)
  const [openReq, setOpenReq] = useState(null)
  const openFromInbox = (col, id) => { setOpenReq({ col, id, n: Date.now() }); setPage('admin') }

  // 카테고리 카드 → rental 페이지로 이동 + 탭 선택
  const goToRental = (tab, cat) => {
    if (tab) setRentalTab(tab)
    setRentalCat(cat || '전체')
    setPage('rental')
  }

  // 필수 동반 장비(8340A → QSC 앰프)는 applyRequiredAddons가 항상 맞춰 줌
  const addToCart = (item) => setCartItems(prev => applyRequiredAddons(
    prev.some(p => p.name === item.name) ? prev : [...prev, { ...item, qty: item.qty || 1 }]
  ))
  const removeFromCart = (name) => setCartItems(prev => applyRequiredAddons(prev.filter(p => p.name !== name)))
  const updateCartQty = (name, qty) => setCartItems(prev => applyRequiredAddons(prev.map(p => p.name === name ? { ...p, qty: Math.max(1, qty) } : p)))
  const clearCart = () => setCartItems([])
  const closeIntro = () => { sessionStorage.setItem('introSeen', '1'); setShowIntro(false) }

  // 뒤로가기 로직
  const goBack = () => {
    // 앱 안에서 넘어온 화면이면 실제 뒤로 가기 (방문 기록과 맞게)
    if (window.history.state && window.history.state.idx > 0) { window.history.back(); return }
    if (page === 'booking') setPage('rental')
    else if (page !== 'landing') setPage('landing')
  }

  // 스와이프 뒤로가기 (모바일)
  // 예전에는 화면 어디서든 오른쪽으로 80px만 밀어도 뒤로 가서, 가로로 넘기는 목록·사진을 밀다가 처음 화면으로 튕겼음.
  // 이제는 화면 왼쪽 끝(24px 안)에서 시작해 옆으로 길게 민 경우만 뒤로 감.
  // 사파리 브라우저에는 자체 뒤로 가기 밀기가 있어서, 홈 화면 앱(standalone)에서만 이 밀기를 씀
  const isStandalone = (() => { try { return window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches } catch { return false } })()
  const handleTouchStart = e => {
    const t = e.touches[0]
    window._swipe = isStandalone && t.clientX <= 24 ? { x: t.clientX, y: t.clientY } : null
  }
  const handleTouchEnd = e => {
    const s0 = window._swipe; window._swipe = null
    if (!s0) return
    const t = e.changedTouches[0]
    const dx = t.clientX - s0.x, dy = Math.abs(t.clientY - s0.y)
    if (dx > 90 && dy < 50) goBack()
  }

  // 키보드 단축키: ESC 또는 Backspace (input 안에 있을 때는 제외)
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && page !== 'landing') {
        const tag = (e.target.tagName || '').toLowerCase()
        if (tag !== 'input' && tag !== 'textarea') goBack()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [page])

  return (
    <div onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
      {showIntro && (
        <div onClick={closeIntro} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.82)',zIndex:9999,display:'flex',alignItems:'center',justifyContent:'center'}}>
          <div onClick={e=>e.stopPropagation()} style={{position:'relative',width:'min(90vw,720px)',borderRadius:12,overflow:'hidden',boxShadow:'0 8px 40px rgba(0,0,0,0.6)'}}>
            <iframe src="https://www.youtube.com/embed/iXDLwa6DC8Q?autoplay=1&mute=1&rel=0" allow="autoplay; encrypted-media" allowFullScreen style={{width:'100%',aspectRatio:'16/9',display:'block',border:'none'}} />
            <button onClick={closeIntro} style={{position:'absolute',top:10,right:12,background:'rgba(0,0,0,0.55)',border:'none',color:'#fff',fontSize:22,width:36,height:36,borderRadius:'50%',cursor:'pointer',lineHeight:'36px',textAlign:'center'}}>✕</button>
          </div>
        </div>
      )}
      <Nav page={page} setPage={setPage} cartCount={cartItems.length} />
      {/* 데스크탑 뒤로가기 버튼 (landing 제외) */}
      {page !== 'landing' && (
        <button className="back-btn" onClick={goBack} aria-label="뒤로가기" title="뒤로가기 (ESC)">
          ←
        </button>
      )}
      {page === 'landing' && <Landing setPage={setPage} goToRental={goToRental} />}
      {page === 'rental' && <RentalGear setPage={setPage} addToCart={addToCart} cartItems={cartItems} clearCart={clearCart} initialTab={rentalTab} initialCat={rentalCat} onViewChange={(t, c) => { setRentalTab(t); setRentalCat(c) }} />}
      {page === 'portfolio' && <Portfolio setPage={setPage} />}
      {page === 'agency' && <Agency setPage={setPage} />}
      {page === 'quote' && <Quote setPage={setPage} />}
      {page === 'booking' && <Booking setPage={setPage} cartItems={cartItems} removeFromCart={removeFromCart} clearCart={clearCart} updateCartQty={updateCartQty} />}
      {page === 'privacy' && <Privacy setPage={setPage} />}
      {/* 처음·인력·견적·방침 화면은 화면 안에 하단 정보가 들어 있어서, 나머지 손님 화면에만 붙임 */}
      {['rental', 'portfolio', 'booking'].includes(page) && <div className="rk rk-foot"><SiteFooter setPage={setPage} /></div>}
      {page === 'admin' && (QUOTE_DEMO
        ? <div style={{ maxWidth: 900, margin: '0 auto', padding: '90px 16px 60px' }}><h1 style={{ fontSize: 28, letterSpacing: '.08em', marginBottom: 4 }}>ADMIN</h1><p style={{ color: '#6f6f6f', fontSize: 13, marginBottom: 16 }}>견적 만들기 · 미리보기 예시</p><QuoteBuilder groups={GEAR_GROUPS} withAddons={applyRequiredAddons} demo /></div>
        : ARCHIVE_DEMO
        ? <div style={{ maxWidth: 900, margin: '0 auto', padding: '90px 16px 60px' }}><h1 style={{ fontSize: 28, letterSpacing: '.08em', marginBottom: 4 }}>ADMIN</h1><p style={{ color: '#6f6f6f', fontSize: 13 }}>문의 보관함 · 미리보기 예시</p><InquiryArchive demo /></div>
        : <Admin openReq={openReq} />)}
      <AdminInbox onOpen={openFromInbox} />
      <NaverAutoSync />
      <UpdateBanner />
      {/* 아래 버튼 묶음: 장바구니(렌탈 화면, 1개 이상일 때) + AI 상담을 한 줄로.
          예약 화면(견적 요약 바)과 관리자 화면에서는 숨김 */}
      {page !== 'booking' && page !== 'admin' && (() => {
        const showCart = page === 'rental' && cartItems.length > 0
        if (!showCart && !SHOW_AI_CHAT) return null
        return (
          <>
            {showCart && <div className="fab-dock-spacer" />}
            <div className={`fab-dock${showCart ? ' has-cart' : ''}`}>
              {showCart && <CartChips items={cartItems} className="in-dock" onClick={() => setPage('booking')} />}
              {showCart && (
                <button onClick={() => setPage('booking')} className="dock-cart">
                  장바구니 <span className="cart-badge">{cartItems.length}</span>
                  <span className="dock-cart-go">견적 보기 →</span>
                </button>
              )}
              {SHOW_AI_CHAT && <AiChat />}
            </div>
          </>
        )
      })()}
    </div>
  )
}
