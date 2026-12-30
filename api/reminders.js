// Vercel Serverless Function: 일정 시작 전 미리 알림 (텔레그램·앱 푸시)
//   GET /api/reminders  — GitHub Actions(.github/workflows/reminders.yml, naver-mail.yml)와 네이버 메일 확인(naver-import)이 호출
// GitHub 무료 실행은 10분 간격으로 적어도 실제로는 3~11시간에 한 번만 돌 때가 많음 (2026-12 확인).
// 그래서 최근 이틀의 실제 실행 간격을 기록해 두고, 다음 실행이 늦어도 빠지지 않을 만큼 미리(3~24시간 전) 알림.
// 10~15분마다 부르는 외부 서비스를 붙이면 이틀 뒤부터 저절로 '3시간 전'으로 맞춰짐.
// 각 일정에 reminded3h 표시를 남겨 여러 번 호출돼도 한 번만 보냄. 응답에는 개인정보 없이 건수만.
// - 시간이 있는 일정: 시작 N시간 전(위 간격에 따라 3~24)부터 시작 전까지 사이에 알림
// - 종일 일정(시간 없음): 당일 오전 9시부터 알림
import { adminDb, derivedSecret } from './_lib/admin.js'
import { cleanupPdfs } from './_lib/pdfCleanup.js'

export const config = { maxDuration: 60 }
const HOURS = 3
const MAX_HOURS = 24
const DAY = 24 * 3600e3
const CH = { app: '앱', naver: '네이버', instagram: '인스타 DM', kakao: '카톡', phone: '전화', timetree: '타임트리' }
const CAT = { speaker: '🔊 스피커 렌탈', studio: '🎧 스튜디오', event: '🎪 행사', etc: '기타' }

// KST 날짜·시각 → UTC ms
const kstMs = (date, time) => { const [y, m, d] = date.split('-').map(Number); const [hh, mm] = (time || '00:00').split(':').map(Number); return Date.UTC(y, m - 1, d, hh - 9, mm) }
const kstYmd = ms => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10)

// 최근 이틀 동안 가장 길었던 실행 간격 + 30분 (3~24시간). 기록이 하루치가 안 되면 안전하게 12시간
export function lookaheadHours(runs, now = Date.now()) {
  const past = (runs || []).filter(t => t <= now).sort((a, b) => a - b)
  if (!past.length || now - past[0] < DAY) return 12
  const from = past.filter(t => t < now - 2 * DAY).slice(-1)
  const seq = [...from, ...past.filter(t => t >= now - 2 * DAY), now]
  const gap = Math.max(...seq.slice(1).map((t, i) => t - seq[i]))
  return Math.min(MAX_HOURS, Math.max(HOURS, gap / 3600e3 + 0.5))
}

export function dueReminders(rows, now = Date.now(), hours = HOURS) {
  return rows.filter(r => {
    if (r.status === '취소' || r.reminded3h) return false
    const date = r.startDate || r.date
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return false
    if (/^\d{2}:\d{2}$/.test(r.startTime || '')) {
      const start = kstMs(date, r.startTime)
      return now >= start - hours * 3600e3 && now < start
    }
    // 종일: 당일 09:00 ~ 23:59
    return now >= kstMs(date, '09:00') && kstYmd(now) === date
  })
}

export function leadText(ms) {
  const min = Math.max(1, Math.round(ms / 60e3))
  return min < 60 ? `${min}분 뒤 시작` : `약 ${Math.round(min / 60)}시간 뒤 시작`
}

// 네이버 예약 메일도 여기서 같이 확인 (2026-12-30)
// Vercel 무료 크론은 하루 1번(오전 9시)뿐이라, GitHub Actions가 2시간마다 부르는 이 주소에서 naver-import 를 대신 부름.
// 비밀 키는 서버 안에서만 만들고, 우리 앱 주소(고정)로만 보냄. 누구나 부를 수 있는 주소라 20분에 한 번만.
// naver-import 가 이 주소를 부를 때는 ?from=naver 가 붙어 다시 부르지 않음 (서로 무한 호출 방지).
const APP_HOST = process.env.VERCEL_PROJECT_PRODUCTION_URL || 'extended-studio.vercel.app'
async function checkNaverMail(db, req) {
  if (req.query?.from === 'naver') return 'skip'
  const key = derivedSecret('cron')
  if (!key || !process.env.NAVER_IMAP_PASS) return 'off'
  const ref = db.collection('system').doc('naver_import')
  const last = (await ref.get()).data()?.lastAutoAt || 0
  if (Date.now() - last < 20 * 60e3) return 'recent'
  await ref.set({ lastAutoAt: Date.now() }, { merge: true })
  const r = await fetch(`https://${APP_HOST}/api/naver-import?days=3&noreminders=1&key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(40000) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) return `fail ${r.status}`
  return { matched: j.matched || 0, created: j.created || 0, cancelled: j.cancelled || 0, updated: j.updated || 0, already: j.skipped || 0, review: j.review || 0, errors: (j.errors || []).length }
}

export default async function handler(req, res) {
  try {
    const db = adminDb()
    // 새 예약이 먼저 들어와야 아래 미리 알림에도 잡힘. 실패해도 알림은 계속
    const naver = await checkNaverMail(db, req).catch(e => 'error ' + String(e?.name || e?.message || e).slice(0, 40))
    const now = Date.now()
    const days = [kstYmd(now), kstYmd(now + 86400e3)]
    const snap = await db.collection('requests').where('startDate', 'in', days).get()
    const rows = snap.docs.map(d => ({ id: d.id, ref: d.ref, ...d.data() }))
    // 실행 시각 기록 (최근 사흘치만, 5분 안에 또 부르면 기록 생략)
    const runRef = db.collection('system').doc('reminders')
    const runs = (await runRef.get()).data()?.runs || []
    const hours = lookaheadHours(runs, now)
    if (now - (runs[runs.length - 1] || 0) > 5 * 60e3) await runRef.set({ runs: [...runs.filter(t => t > now - 3 * DAY), now] }, { merge: true })
    const due = dueReminders(rows, now, hours).slice(0, 10)
    // 밤 11시~아침 8시에는 텔레그램을 소리 없이 보냄
    const hourKst = new Date(now + 9 * 3600e3).getUTCHours()
    const silent = hourKst >= 23 || hourKst < 8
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
          kind: 'reminder', silent, name: r.name || '', phone: r.phone || '', date: when,
          dur: r.startTime ? leadText(kstMs(r.startDate, r.startTime) - now) : '',
          type: [CAT[r.category] || '', CH[r.channel || 'app'] || ''].filter(Boolean).join(' · '),
          note: [r.note, r.mapUrl && `📍 ${r.mapUrl}`].filter(Boolean).join('\n'),
        }),
      }).catch(() => null)
      sent++
    }
    // 지난 일정 PDF 정리 (실패해도 알림에는 영향 없음)
    const pdfDeleted = await cleanupPdfs().catch(() => -1)
    return res.status(200).json({ checked: rows.length, sent, hours: Math.round(hours * 10) / 10, pdfDeleted, naver })
  } catch (e) {
    return res.status(500).json({ error: e?.message || String(e) })
  }
}
