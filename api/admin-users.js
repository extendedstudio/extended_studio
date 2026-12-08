// Vercel Serverless Function: 관리자 계정 추가 (대표 계정만 실행 가능)
//   POST { action: 'preview', email } → 바뀔 Firestore 보안 규칙 미리보기
//   POST { action: 'apply',   email } → 규칙 반영 + 로그인 계정 생성 + 비밀번호 설정 링크 발급
import { randomBytes } from 'node:crypto'
import { getAuth } from 'firebase-admin/auth'
import { getSecurityRules } from 'firebase-admin/security-rules'
import { FieldValue } from 'firebase-admin/firestore'
import { getAdminApp, adminDb, requireAdmin } from './_lib/admin.js'
import { addEmailToRules } from './_lib/rulesEdit.js'

export const config = { maxDuration: 30 }
const OWNER = () => String(process.env.OWNER_EMAIL || 'insidecore@naver.com').toLowerCase()

export default async function handler(req, res) {
  const a = await requireAdmin(req)
  if (!a.ok) return res.status(a.status).json({ error: a.error })
  if (a.email !== OWNER()) return res.status(403).json({ error: '대표 계정만 관리자를 추가할 수 있습니다' })
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})
  if (body.action === 'telegram-add' || body.action === 'telegram-list') {
    const ref = adminDb().collection('system').doc('notify')
    if (body.action === 'telegram-add') {
      const id = String(body.chatId || '').trim()
      if (!/^-?\d{5,20}$/.test(id)) return res.status(400).json({ error: '텔레그램 채팅 ID는 숫자여야 합니다 (예: 123456789)' })
      await ref.set({ telegramChatIds: FieldValue.arrayUnion(id), updatedAt: new Date().toISOString() }, { merge: true })
      // 바로 확인 메시지 보내기
      const token = process.env.TELEGRAM_BOT_TOKEN
      let test = null
      if (token) {
        const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: id, text: '✅ EXTENDED STUDIO 예약 알림이 연결되었습니다.' }) })
        const j = await r.json().catch(() => ({}))
        test = j.ok ? 'ok' : (j.description || `HTTP ${r.status}`)
      }
      return res.status(200).json({ added: id, test })
    }
    return res.status(200).json({ chatIds: (await ref.get()).data()?.telegramChatIds || [] })
  }
  const email = String(body.email || '').trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: '이메일 형식이 올바르지 않습니다' })

  const app = getAdminApp()
  let source
  try {
    source = (await getSecurityRules(app).getFirestoreRuleset()).source[0]?.content || ''
  } catch (e) {
    return res.status(502).json({ error: 'Firestore 보안 규칙을 읽지 못했습니다: ' + (e?.message || '') })
  }
  const edit = addEmailToRules(source, OWNER(), email)

  if (body.action === 'preview') return res.status(200).json({ email, ...edit, before: source })

  if (body.action !== 'apply') return res.status(400).json({ error: 'action 이 필요합니다' })
  if (!edit.found && !edit.already) return res.status(409).json({ error: '규칙에서 대표 이메일 목록을 찾지 못해 자동으로 고칠 수 없습니다. 규칙을 직접 수정해야 합니다.', before: source })
  try {
    if (edit.changed) await getSecurityRules(app).releaseFirestoreRulesetFromSource(edit.after)
  } catch (e) {
    return res.status(502).json({ error: '보안 규칙 반영 실패: ' + (e?.message || '') })
  }
  const auth = getAuth(app)
  let created = false
  try { await auth.getUserByEmail(email) } catch (e) {
    if (e?.code !== 'auth/user-not-found') return res.status(502).json({ error: '계정 확인 실패: ' + (e?.message || '') })
    await auth.createUser({ email, password: randomBytes(18).toString('base64url') })
    created = true
  }
  const resetLink = await auth.generatePasswordResetLink(email)
  await adminDb().collection('system').doc('admins').set({ emails: FieldValue.arrayUnion(email), updatedAt: new Date().toISOString() }, { merge: true })
  return res.status(200).json({ email, rulesChanged: edit.changed, created, resetLink })
}
