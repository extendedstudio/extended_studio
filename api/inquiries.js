// Vercel Serverless Function: 문의 보관함 (전체 관리자 로그인 필요)
//   GET → 아직 보관 안 된 앱 문의를 먼저 복사한 뒤, 보관된 문의 전체를 최신순으로 돌려줌
//   보관함은 읽기 전용: 여기서는 지우거나 고치지 않음
import { adminDb, requireAdmin } from './_lib/admin.js'
import { syncArchive, listArchive } from './_lib/inquiryArchive.js'

export const config = { maxDuration: 30 }

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method Not Allowed' })
  const a = await requireAdmin(req)
  if (!a.ok) return res.status(a.status).json({ error: a.error })
  try {
    const db = adminDb()
    const { added, liveIds } = await syncArchive(db)
    const items = (await listArchive(db)).map(x => ({ ...x, inList: liveIds.has(x.id) }))
    return res.status(200).json({ added, count: items.length, items })
  } catch (e) {
    console.error('inquiries error:', e)
    return res.status(500).json({ error: e?.message || String(e) })
  }
}
