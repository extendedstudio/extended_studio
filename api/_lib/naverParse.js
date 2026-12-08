// 네이버 예약 알림 메일 해석기 (외부 의존성 없음 — 단위 테스트 가능)
// 실제 메일 형식을 확인하지 못한 상태라 여러 표기를 넓게 받아들이고,
// 핵심 값(날짜)이 안 잡히면 missing 에 남겨 관리자가 확인하게 한다.

const clean = s => String(s || '').replace(/ /g, ' ').replace(/[ \t]+/g, ' ')

export function isNaverBookingMail({ from = '', subject = '', text = '' }) {
  const f = from.toLowerCase()
  const blob = `${subject}\n${text}`
  const fromNaver = /naver|navercorp/.test(f)
  const mentionsBooking = /예약/.test(blob)
  const mentionsNaverBooking = /네이버\s*예약|booking\.naver|스마트플레이스/.test(blob)
  return mentionsBooking && (fromNaver || mentionsNaverBooking)
}

export function bookingKind({ subject = '', text = '' }) {
  const s = subject
  if (/취소/.test(s)) return 'cancel'
  if (/변경/.test(s)) return 'change'
  if (/(예약이?\s*취소|취소\s*(되었|됐|완료|처리))/.test(text) && !/(신청|접수|확정)/.test(s)) return 'cancel'
  return 'new'
}

const field = (text, labels, valueRe = '([^\\n\\r]{1,80})') => {
  for (const l of labels) {
    const m = text.match(new RegExp(`(?:^|\\n|\\s)${l}\\s*[:：]?\\s*${valueRe}`))
    if (m) return m[1].trim()
  }
  return ''
}

function to24(ampm, h, m) {
  let hh = Number(h)
  if (ampm === '오후' && hh < 12) hh += 12
  if (ampm === '오전' && hh === 12) hh = 0
  return `${String(hh).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

const DATE_RE = /(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?\.?/g
const TIME_RE = /(오전|오후)?\s*(\d{1,2})\s*[:시]\s*(\d{2})?/g

export function parseWhen(line) {
  const dates = [...String(line).matchAll(DATE_RE)].map(m => `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`)
  // 날짜 부분을 지운 뒤 시간만 찾음 (날짜 숫자를 시간으로 오인하지 않게)
  const rest = String(line).replace(DATE_RE, ' ').replace(/\([^)]*\)/g, ' ')
  const times = [...rest.matchAll(TIME_RE)]
    .filter(m => m[3] !== undefined || m[1]) // '14:00' 또는 '오후 2시'
    .map(m => to24(m[1], m[2], m[3] || '00'))
    .filter(t => Number(t.slice(0, 2)) <= 23)
  return { startDate: dates[0] || '', endDate: dates[1] || dates[0] || '', startTime: times[0] || '', endTime: times[1] || '' }
}

export function parseNaverBookingMail({ subject = '', text = '' }) {
  const t = clean(text)
  const kind = bookingKind({ subject, text: t })
  const bookingNo = field(t, ['예약\\s*번호', '주문\\s*번호'], '([0-9][0-9\\-]{5,})').replace(/-/g, '')
  let name = field(t, ['예약자\\s*명?', '이용자\\s*명?', '고객\\s*명', '성함', '방문자'])
  name = name.replace(/\s*(고객님|님)(\s.*)?$/, '').replace(/\s{2,}.*/, '').replace(/[|,].*$/, '').trim().slice(0, 30)
  const phone = (field(t, ['연락처', '전화\\s*번호', '휴대폰\\s*번호?', '휴대전화'], '(0\\d{1,2}[\\- .]?[\\d*]{3,4}[\\- .]?\\d{4})') || '').replace(/[ .]/g, '-')
  const product = field(t, ['예약\\s*상품', '상품\\s*명', '이용\\s*상품', '예약\\s*메뉴', '상품'])
  // 예: '결제금액 YOUTUBE RECORDING POST(1) 50,000원 = 50,000원' → 줄의 마지막 금액(합계)
  const amountLine = field(t, ['총\\s*결제\\s*금액', '결제\\s*예정\\s*금액', '결제\\s*금액', '이용\\s*금액', '금액'], '([^\\n\\r]{1,200})')
  const wons = [...amountLine.matchAll(/([\d,]+)\s*원/g)].map(m => Number(m[1].replace(/,/g, '')) || 0)
  const amount = wons.length ? wons[wons.length - 1] : 0
  const request = field(t, ['요청\\s*사항'], '([^\\n\\r]{1,200})').replace(/^-$/, '')
  const payMethod = field(t, ['결제\\s*수단'], '([^\\n\\r]{1,40})')
  const whenLine = field(t, ['이용\\s*일시', '예약\\s*일시', '방문\\s*일시', '이용\\s*일자', '이용\\s*일', '예약\\s*일자', '일시', '일정'], '([^\\n\\r]{4,80})')
  let when = parseWhen(whenLine)
  if (!when.startDate) when = parseWhen(t) // 라벨을 못 찾으면 본문 첫 날짜
  const paid = /(결제\s*상태\s*[:：]?\s*결제\s*완료|결제가\s*완료|선결제)/.test(t) || (/결제\s*완료/.test(t) && !/(미결제|결제\s*대기|현장\s*결제)/.test(t))
  const missing = ['startDate', 'name'].filter(k => !(k === 'startDate' ? when.startDate : name))
  return { kind, bookingNo, name, phone, product, amount, paid, request, payMethod, ...when, missing }
}
