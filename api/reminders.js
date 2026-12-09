// Vercel Serverless Function: 일정 3시간 전 미리 알림 (텔레그램·앱 푸시)
//   GET /api/reminders  — 10분마다 GitHub Actions가 호출 (.github/workflows/reminders.yml)
// 각 일정에 reminded3h 표시를 남겨 여러 번 호출돼도 한 번만 보냄. 응답에는 개인정보 없이 건수만.
// - 시간이 있는 일정: 시작 3시간 전부터 시작 전까지 사이에 알림
// - 종일 일정(시간 없음): 당일 오전 9시부터 알림
import { adminDb } from './_lib/admin.js'
import { cleanupPdfs } from './_lib/pdfCleanup.js'

export const config = { maxDuration: 30 }
const HOURS = 3
const CH = { app: '앱', naver: '네이버', instagram: '인스타 DM', kakao: '카톡', phone: '전화', timetree: '타임트리' }
const CAT = { speaker: '🔊 스피커 렌탈', studio: '🎧 스튜디오', event: '🎪 행사', etc: '기타' }

// KST 날짜·시각 → UTC ms
const kstMs = (date, time) => { const [y, m, d] = date.split('-').map(Number); const [hh, mm] = (time || '00:00').split(':').map(Number); return Date.UTC(y, m - 1, d, hh - 9, mm) }
const kstYmd = ms => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10)

export function dueReminders(rows, now = Date.now()) {
  return rows.filter(r => {
    if (r.status === '취소' || r.reminded3h) return false
    const date = r.startDate || r.date
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return false
    if (/^\d{2}:\d{2}$/.test(r.startTime || '')) {
      const start = kstMs(date, r.startTime)
      return now >= start - HOURS * 3600e3 && now < start
    }
    // 종일: 당일 09:00 ~ 23:59
    return now >= kstMs(date, '09:00') && kstYmd(now) === date
  })
}

export default async function handler(req, res) {
  try {
    const db = adminDb()
    const now = Date.now()
    const days = [kstYmd(now), kstYmd(now + 86400e3)]
    const snap = await db.collection('requests').where('startDate', 'in', days).get()
    const rows = snap.docs.map(d => ({ id: d.id, ref: d.ref, ...d.data() }))
    const due = dueReminders(rows, now).slice(0, 10)
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'extended-studio.vercel.app'
    let sent = 0
    for (const r of due) {
      // 먼저 표시해서 동시에 두 번 호출돼도 중복 알림이 나가지 않게 함
      const ok = await db.runTransaction(async t => {
        const cur = await t.get(r.ref)
        if (!cur.exists || cur.data().reminded3h) return false
        t.update(r.ref, { reminded3h: new Date().toISOString() })
        return true
      })
      if (!ok) continue
      const when = r.startTime ? `${r.startDate} ${r.startTime}${r.endTime ? `~${r.endTime}` : ''}` : `${r.startDate} (종일)`
      await fetch(`https://${host}/api/notify`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'reminder', name: r.name || '', phone: r.phone || '', date: when,
          type: [CAT[r.category] || '', CH[r.channel || 'app'] || ''].filter(Boolean).join(' · '),
          note: [r.note, r.mapUrl && `📍 ${r.mapUrl}`].filter(Boolean).join('\n'),
        }),
      }).catch(() => null)
      sent++
    }
    // 지난 일정 PDF 정리 (실패해도 알림에는 영향 없음)
    const pdfDeleted = await cleanupPdfs().catch(() => -1)
    return res.status(200).json({ checked: rows.length, sent, pdfDeleted })
  } catch (e) {
    return res.status(500).json({ error: e?.message || String(e) })
  }
}
