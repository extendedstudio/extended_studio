// 예약 목록 → iCalendar(ICS) 텍스트. 외부 의존성 없음.
const CH = { app: '앱', naver: '네이버', instagram: '인스타', kakao: '카톡', phone: '전화' }
const pad = n => String(n).padStart(2, '0')
const esc = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
const fold = line => {
  // 75바이트 단위 줄접기 (UTF-8 기준, 글자 중간을 자르지 않음)
  const out = []; let cur = ''; let bytes = 0
  for (const ch of line) {
    const b = Buffer.byteLength(ch)
    if (bytes + b > 73) { out.push(cur); cur = ' ' + ch; bytes = 1 + b } else { cur += ch; bytes += b }
  }
  out.push(cur); return out.join('\r\n')
}
// KST(UTC+9, 서머타임 없음) 날짜·시간 → UTC 'YYYYMMDDTHHMMSSZ'
const kstToUtc = (date, time) => {
  const [y, m, d] = date.split('-').map(Number); const [hh, mm] = time.split(':').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d, hh - 9, mm))
  return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}T${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}00Z`
}
// 'YYYYMMDDTHHMMSSZ' + 1시간 (종료 시간이 없을 때 기본 1시간)
const plusHour = u => {
  const t = new Date(Date.UTC(+u.slice(0, 4), +u.slice(4, 6) - 1, +u.slice(6, 8), +u.slice(9, 11) + 1, +u.slice(11, 13)))
  return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}T${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}00Z`
}
const dayOnly = date => date.replace(/-/g, '')
const nextDay = date => { const [y, m, d] = date.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d + 1)); return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}` }
const valid = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '')
const validT = s => /^\d{2}:\d{2}$/.test(s || '')

export function buildIcs(rows, { name = 'EXTENDED STUDIO 예약', now = new Date() } = {}) {
  const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}00Z`
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Extended Studio//Booking//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(name)}`, 'X-WR-TIMEZONE:Asia/Seoul', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H']
  for (const r of rows) {
    const start = r.startDate || r.date
    if (!valid(start) || r.status === '취소') continue
    const end = valid(r.endDate) ? r.endDate : start
    const ch = CH[r.channel || 'app'] || '기타'
    const what = r.type || (Array.isArray(r.gear) && r.gear.length ? r.gear.slice(0, 3).join(', ') : '')
    const unpaid = r.paymentStatus === '미입금' ? ' (미입금)' : ''
    const ev = ['BEGIN:VEVENT', `UID:${r.id}@extended-studio`, `DTSTAMP:${stamp}`]
    if (start === end && validT(r.startTime)) {
      const s0 = kstToUtc(start, r.startTime)
      const e0 = validT(r.endTime) && r.endTime > r.startTime ? kstToUtc(start, r.endTime) : plusHour(s0)
      ev.push(`DTSTART:${s0}`, `DTEND:${e0}`)
    } else {
      ev.push(`DTSTART;VALUE=DATE:${dayOnly(start)}`, `DTEND;VALUE=DATE:${nextDay(end)}`)
    }
    ev.push(`SUMMARY:${esc(`[${ch}] ${r.name || ''}${what ? ` · ${what}` : ''}${unpaid}`)}`)
    ev.push(`DESCRIPTION:${esc([r.status && `상태: ${r.status}`, r.paymentStatus && `결제: ${r.paymentStatus}${r.paymentMethod ? ` (${r.paymentMethod})` : ''}`, r.finalPrice ? `금액: ${Number(r.finalPrice).toLocaleString('ko-KR')}원` : '', r.mapUrl && `지도: ${r.mapUrl}`, ...(r.links || [])].filter(Boolean).join('\n'))}`)
    ev.push('END:VEVENT')
    lines.push(...ev)
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
