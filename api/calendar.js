// Vercel Serverless Function: 예약 캘린더 구독 링크 (ICS)
//   GET /api/calendar?key=<CALENDAR_KEY>      → 아이폰/구글 캘린더가 구독하는 ICS
//   GET /api/calendar?link=1 (관리자 로그인)   → 구독 주소 돌려줌
// 환경변수: CALENDAR_KEY — 아무도 추측 못 할 긴 문자열 (20자 이상)
// 개인정보 보호: 전화번호는 넣지 않음. 링크를 아는 사람은 일정·이름을 볼 수 있으니 공유 주의.
import { timingSafeEqual } from 'node:crypto'
import { adminDb, requireAdmin } from './_lib/admin.js'
import { buildIcs } from './_lib/ics.js'

const keyOk = given => {
  const key = process.env.CALENDAR_KEY || ''
  if (key.length < 20 || !given) return false
  const a = Buffer.from(String(given)); const b = Buffer.from(key)
  return a.length === b.length && timingSafeEqual(a, b)
}

export default async function handler(req, res) {
  try {
    if (req.query?.link) {
      const a = await requireAdmin(req)
      if (!a.ok) return res.status(a.status).json({ error: a.error })
      const key = process.env.CALENDAR_KEY || ''
      if (key.length < 20) return res.status(400).json({ error: 'Vercel 환경변수 CALENDAR_KEY(20자 이상)를 먼저 넣어주세요.' })
      const host = req.headers['x-forwarded-host'] || req.headers.host
      const https = `https://${host}/api/calendar?key=${encodeURIComponent(key)}`
      return res.status(200).json({ url: https, webcal: https.replace(/^https:/, 'webcal:') })
    }
    if (!keyOk(req.query?.key)) return res.status(404).send('Not found')
    const since = new Date(Date.now() - 60 * 86400 * 1000).toISOString().slice(0, 10)
    const snap = await adminDb().collection('requests').get()
    const rows = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .filter(r => (r.endDate || r.startDate || r.date || '') >= since)
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8')
    res.setHeader('Cache-Control', 'private, max-age=300')
    return res.status(200).send(buildIcs(rows))
  } catch (e) {
    console.error('calendar error:', e)
    return res.status(500).json({ error: e?.message || String(e) })
  }
}
