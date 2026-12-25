// Vercel Serverless Function: 문의 보관함 + 견적서 공급자 정보 (전체 관리자 로그인 필요)
//   GET                 → 아직 보관 안 된 앱 문의를 먼저 복사한 뒤, 보관된 문의 전체를 최신순으로 돌려줌
//   GET  ?kind=supplier → 견적서 공급자 정보 (Firestore system/quote_supplier)
//   POST ?kind=supplier → 공급자 정보 저장 { supplier: {...} }
//   보관함은 읽기 전용: 여기서는 지우거나 고치지 않음
//   ※ 공급자 정보(사업자번호·계좌 등)는 공개 저장소에 두지 않으려고 서버 DB에만 저장함 (2026-12-25 준 요청)
import { adminDb, requireAdmin } from './_lib/admin.js'
import { syncArchive, listArchive } from './_lib/inquiryArchive.js'

export const config = { maxDuration: 30 }

const SUPPLIER_FIELDS = ['company', 'address', 'ceo', 'manager', 'bizNo', 'phone', 'bank', 'email']
const supplierRef = db => db.collection('system').doc('quote_supplier')

export default async function handler(req, res) {
  const kind = String(req.query?.kind || '')
  if (req.method !== 'GET' && !(req.method === 'POST' && kind === 'supplier')) return res.status(405).json({ error: 'Method Not Allowed' })
  const a = await requireAdmin(req)
  if (!a.ok) return res.status(a.status).json({ error: a.error })
  try {
    const db = adminDb()
    if (kind === 'supplier') {
      if (req.method === 'GET') {
        const d = (await supplierRef(db).get()).data() || null
        return res.status(200).json({ supplier: d ? Object.fromEntries(SUPPLIER_FIELDS.map(k => [k, String(d[k] || '')])) : null, updatedAt: d?.updatedAt || '' })
      }
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})
      const s = body.supplier || {}
      const clean = Object.fromEntries(SUPPLIER_FIELDS.map(k => [k, String(s[k] ?? '').slice(0, 200)]))
      const updatedAt = new Date().toISOString()
      await supplierRef(db).set({ ...clean, updatedAt, updatedBy: a.email })
      return res.status(200).json({ ok: true, updatedAt })
    }
    const { added, liveIds } = await syncArchive(db)
    const items = (await listArchive(db)).map(x => ({ ...x, inList: liveIds.has(x.id) }))
    return res.status(200).json({ added, count: items.length, items })
  } catch (e) {
    console.error('inquiries error:', e)
    return res.status(500).json({ error: e?.message || String(e) })
  }
}
