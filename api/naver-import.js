// Vercel Serverless Function: 네이버 메일(IMAP)에서 네이버 예약 알림을 읽어 requests 에 자동 등록
// 환경변수 (Vercel → Settings → Environment Variables):
//   NAVER_IMAP_USER     — 예약 메일을 받는 네이버 메일 주소 (선택, 기본 insidecore@naver.com)
//   NAVER_IMAP_PASS     — 네이버 비밀번호 또는 2단계 인증의 '애플리케이션 비밀번호'
//   NAVER_IMAP_MAILBOX  — 읽을 메일함 (선택, 기본 BOOKING)
//   CRON_SECRET         — 매일 자동 실행(Vercel Cron)용 비밀값 (선택 — 없으면 Vercel Cron 요청만 받고 20분 간격 제한)
//   ADMIN_EMAILS        — 버튼을 누를 수 있는 관리자 이메일, 쉼표 구분 (선택, 기본 insidecore@naver.com)
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import { createHash } from 'node:crypto'
import { FieldValue } from 'firebase-admin/firestore'
import { adminDb, requireAdmin, isCron, derivedSecret } from './_lib/admin.js'
import { isNaverBookingMail, parseNaverBookingMail } from './_lib/naverParse.js'

export const config = { maxDuration: 60 }

const MAX_MESSAGES = 400

function docIdFor(parsed, messageId) {
  if (parsed.bookingNo) return `naver_${parsed.bookingNo}`
  return 'naver_msg_' + createHash('sha1').update(String(messageId)).digest('hex').slice(0, 16)
}

export default async function handler(req, res) {
  if (req.query?.cronlink) {
    const a = await requireAdmin(req)
    if (!a.ok) return res.status(a.status).json({ error: a.error })
    const host = req.headers['x-forwarded-host'] || req.headers.host
    return res.status(200).json({ url: `https://${host}/api/naver-import?key=${derivedSecret('cron')}` })
  }
  const cron = isCron(req)
  if (!cron) {
    const a = await requireAdmin(req)
    if (!a.ok) return res.status(a.status).json({ error: a.error })
  }
  // 네이버 메일을 확인할 때마다 일정 미리 알림도 같이 확인 (GitHub 실행이 늦는 것 보완, 실패해도 계속)
  if (!req.query?.noreminders) await fetch(`https://${req.headers['x-forwarded-host'] || req.headers.host}/api/reminders?from=naver`, { signal: AbortSignal.timeout(15000) }).catch(() => null)
  const user = process.env.NAVER_IMAP_USER || 'insidecore@naver.com'
  const pass = process.env.NAVER_IMAP_PASS
  if (!pass) {
    return res.status(400).json({ error: '네이버 메일 비밀번호가 없습니다. Vercel 환경변수 NAVER_IMAP_PASS 에 네이버 애플리케이션 비밀번호를 넣어주세요.' })
  }
  if (cron && !process.env.CRON_SECRET && req.query?.key === undefined) {
    // 위조된 크론 요청으로 메일 접속이 반복되지 않게 20분 간격 제한
    const ref = adminDb().collection('system').doc('naver_import')
    const last = (await ref.get()).data()?.lastCronAt || 0
    if (Date.now() - last < 20 * 60 * 1000) return res.status(429).json({ error: '잠시 후 다시 시도' })
    await ref.set({ lastCronAt: Date.now() }, { merge: true })
  }
  const days = Math.min(Math.max(Number(req.query?.days) || 30, 1), 400)
  const since = new Date(Date.now() - days * 86400 * 1000)
  const result = { days, scanned: 0, matched: 0, created: 0, cancelled: 0, updated: 0, skipped: 0, review: 0, errors: [] }

  const client = new ImapFlow({ host: 'imap.naver.com', port: 993, secure: true, auth: { user, pass }, logger: false })
  try {
    await client.connect()
  } catch (e) {
    return res.status(502).json({ error: '네이버 메일 접속 실패 — IMAP 사용 설정과 비밀번호를 확인하세요. (' + (e?.responseText || e?.message || '') + ')' })
  }

  const db = adminDb()
  const lock = await client.getMailboxLock(process.env.NAVER_IMAP_MAILBOX || 'BOOKING')
  try {
    const uids = (await client.search({ since }, { uid: true })) || []
    const recent = uids.slice(-MAX_MESSAGES * 3)
    // 1단계: 제목·보낸사람만 보고 후보 고르기
    const candidates = []
    for await (const m of client.fetch(recent, { envelope: true }, { uid: true })) {
      result.scanned++
      const from = (m.envelope?.from || []).map(f => `${f.name || ''} <${f.address || ''}>`).join(', ')
      const subject = m.envelope?.subject || ''
      if (/naverbooking/i.test(from) || (/예약/.test(subject) && (/naver|navercorp/i.test(from) || /네이버/.test(subject)))) {
        candidates.push({ uid: m.uid, from, subject, date: m.envelope?.date, messageId: m.envelope?.messageId })
      }
    }
    // 2단계: 후보 본문을 한 번에 받아 해석 (오래된 메일부터 → 신청 후 취소 순서가 맞게 반영)
    const picked = candidates.slice(-MAX_MESSAGES)
    const byUid = new Map(picked.map(c => [c.uid, c]))
    const parsed = []
    if (picked.length) {
      for await (const msg of client.fetch(picked.map(c => c.uid), { source: true }, { uid: true })) {
        const c = byUid.get(msg.uid)
        if (c) parsed.push({ c, source: msg.source })
      }
    }
    parsed.sort((a, b) => new Date(a.c.date || 0) - new Date(b.c.date || 0))
    const items = []
    for (const { c, source } of parsed) {
      try {
        const mail = await simpleParser(source)
        // 네이버 예약 메일은 표(HTML) 형식 → 칸은 공백, 줄은 줄바꿈으로 바꿔 '라벨 값'이 한 줄에 오게 함
        const text = mail.html ? htmlToLines(mail.html) : (mail.text || '')
        if (!isNaverBookingMail({ from: c.from, subject: c.subject, text })) { result.skipped++; continue }
        result.matched++
        const p = parseNaverBookingMail({ subject: c.subject, text })
        items.push({ c, text, p, id: docIdFor(p, c.messageId || c.uid) })
      } catch (e) {
        result.errors.push(`${c.subject?.slice(0, 40)}: ${e?.message || e}`)
      }
    }

    // 3단계: 기존 예약을 한 번에 읽고, 바뀐 것만 한 번에 저장
    const ids = [...new Set(items.map(i => i.id))]
    const refs = ids.map(id => db.collection('requests').doc(id))
    const snaps = refs.length ? await db.getAll(...refs) : []
    const state = new Map(snaps.map(sn => [sn.id, sn.exists ? sn.data() : null]))
    const events = [] // 알림 보낼 새 예약·취소
    const writes = new Map() // id → { mode: 'set' | 'update', data }
    const put = (id, mode, data) => {
      const prev = writes.get(id)
      if (prev && prev.mode === 'set') writes.set(id, { mode: 'set', data: { ...prev.data, ...data } })
      else writes.set(id, { mode, data: { ...(prev?.data || {}), ...data } })
      state.set(id, { ...(state.get(id) || {}), ...data })
    }
    for (const { c, text, p, id } of items) {
      const cur = state.get(id)
      if (p.kind === 'cancel') {
        if (cur) {
          if (cur.status !== '취소') { put(id, 'update', { status: '취소', cancelledAt: new Date().toISOString() }); events.push({ kind: 'naver-cancel', p: { ...p, name: p.name || cur.name, startDate: p.startDate || cur.startDate, startTime: p.startTime || cur.startTime }, c }); result.cancelled++ }
          else result.skipped++
        } else { put(id, 'set', baseDoc(p, c, text, '취소')); result.cancelled++ }
        continue
      }
      if (cur) {
        // 관리자가 고친 값을 덮어쓰지 않음. 변경 메일만 일정 갱신
        if (p.kind === 'change' && p.startDate) {
          put(id, 'update', { date: p.startDate, startDate: p.startDate, endDate: p.endDate || p.startDate, startTime: p.startTime, endTime: p.endTime, changedAt: new Date().toISOString() })
          result.updated++
        } else result.skipped++
        continue
      }
      const needsReview = p.missing.length > 0
      put(id, 'set', baseDoc(p, c, text, needsReview ? '확인중' : '확정'))
      events.push({ kind: 'naver', p, c })
      result.created++
      if (needsReview) result.review++
    }
    const entries = [...writes.entries()]
    for (let i = 0; i < entries.length; i += 400) {
      const batch = db.batch()
      for (const [id, w] of entries.slice(i, i + 400)) {
        const ref = db.collection('requests').doc(id)
        if (w.mode === 'set') batch.set(ref, w.data)
        else batch.update(ref, w.data)
      }
      await batch.commit()
    }

    // 알림: 최근 3일 안에 받은 메일만 (1년치 가져오기 때 알림이 쏟아지지 않게), 최대 5건
    const fresh = events.filter(e => Date.now() - new Date(e.c.date || 0).getTime() < 3 * 86400 * 1000)
    result.notified = 0
    const host = req.headers['x-forwarded-host'] || req.headers.host
    for (const e of fresh.slice(0, 5)) {
      try {
        await fetch(`https://${host}/api/notify`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: e.kind, name: e.p.name, date: [e.p.startDate, e.p.startTime && `${e.p.startTime}${e.p.endTime ? `~${e.p.endTime}` : ''}`].filter(Boolean).join(' '), type: e.p.product, note: e.p.amount ? `${e.p.amount.toLocaleString('ko-KR')}원` : '' }),
        })
        result.notified++
      } catch (err) { result.errors.push('알림 실패: ' + (err?.message || err)) }
    }
  } finally {
    lock.release()
    await client.logout().catch(() => {})
  }
  return res.status(200).json(result)
}

export function htmlToLines(html) {
  return String(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d|table|dt|dd)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n))
    .split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n')
}

function baseDoc(p, c, text, status) {
  const mailDate = c.date ? new Date(c.date) : new Date()
  return {
    channel: 'naver',
    source: 'naver-mail',
    bookingNo: p.bookingNo || '',
    name: p.name || '(이름 확인 필요)',
    phone: p.phone || '',
    date: p.startDate || '',
    startDate: p.startDate || '',
    endDate: p.endDate || p.startDate || '',
    startTime: p.startTime || '',
    endTime: p.endTime || '',
    type: p.product || '',
    gear: [],
    note: [p.product ? `네이버 예약: ${p.product}` : '네이버 예약', p.request && `요청: ${p.request}`].filter(Boolean).join(' · '),
    finalPrice: p.amount || 0,
    confirmedAmount: p.amount || 0,
    paymentMethod: '네이버페이',
    payDetail: p.payMethod || '',
    ...(p.paid ? { paymentStatus: '입금확인', paidAt: mailDate.toISOString() } : {}),
    status,
    needsReview: p.missing.length > 0,
    mailSubject: String(c.subject || '').slice(0, 200),
    mailExcerpt: String(text || '').replace(/\s+\n/g, '\n').slice(0, 1500),
    createdAt: mailDate.toISOString(),
    serverTime: FieldValue.serverTimestamp(),
  }
}
