// Vercel Serverless Function: 예약 캘린더 구독 링크 (ICS)
//   GET /api/calendar?key=<CALENDAR_KEY>      → 아이폰/구글 캘린더가 구독하는 ICS
//   GET /api/calendar?link=1 (관리자 로그인)   → 구독 주소 돌려줌
// 환경변수: CALENDAR_KEY — 선택. 없으면 Firebase 비밀키에서 만든 고정 키를 씀 (CALENDAR_KEY를 바꾸면 기존 구독 링크는 끊김)
// 개인정보 보호: 전화번호는 넣지 않음. 링크를 아는 사람은 일정·이름을 볼 수 있으니 공유 주의.
import { timingSafeEqual } from 'node:crypto'
import { adminDb, requireAdmin, derivedSecret } from './_lib/admin.js'
import { buildIcs } from './_lib/ics.js'

const calKey = () => process.env.CALENDAR_KEY || derivedSecret('calendar')
const keyOk = given => {
  const key = calKey()
  if (key.length < 20 || !given) return false
  const a = Buffer.from(String(given)); const b = Buffer.from(key)
  return a.length === b.length && timingSafeEqual(a, b)
}

export default async function handler(req, res) {
  try {
    if (req.query?.link) {
      const a = await requireAdmin(req)
      if (!a.ok) return res.status(a.status).json({ error: a.error })
      const key = calKey()
      if (key.length < 20) return res.status(400).json({ error: '캘린더 키를 만들 수 없습니다 (Firebase 환경변수 확인 필요).' })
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
