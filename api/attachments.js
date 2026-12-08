// Vercel Serverless Function: 일정 첨부 사진 (관리자 전용)
//   GET    /api/attachments?requestId=ID   → 목록
//   POST   { requestId, name, dataUrl }     → 추가 (브라우저에서 줄인 JPEG, 900KB 이하)
//   DELETE /api/attachments?id=ID           → 삭제
// Firebase Storage 대신 Firestore 'attachments' 컬렉션에 저장 (추가 설정 없이 동작)
import { FieldValue } from 'firebase-admin/firestore'
import { adminDb, requireAdmin } from './_lib/admin.js'

export const config = { maxDuration: 20 }
const MAX = 900 * 1024

export default async function handler(req, res) {
  const a = await requireAdmin(req)
  if (!a.ok) return res.status(a.status).json({ error: a.error })
  const col = adminDb().collection('attachments')
  try {
    if (req.method === 'GET') {
      const id = String(req.query?.requestId || '')
      if (!id) return res.status(400).json({ error: 'requestId 필요' })
      const snap = await col.where('requestId', '==', id).get()
      const files = snap.docs.map(d => ({ id: d.id, ...d.data(), serverTime: undefined }))
        .sort((x, y) => String(x.createdAt).localeCompare(String(y.createdAt)))
      return res.status(200).json({ files })
    }
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})
      const { requestId = '', name = '', dataUrl = '' } = body
      if (!requestId) return res.status(400).json({ error: 'requestId 필요' })
      if (!/^data:image\/(jpeg|png|webp);base64,/.test(dataUrl)) return res.status(400).json({ error: '이미지 파일만 올릴 수 있습니다' })
      if (dataUrl.length > MAX * 1.37) return res.status(413).json({ error: '사진이 너무 큽니다 (900KB 이하)' })
      const ref = await col.add({ requestId: String(requestId), name: String(name).slice(0, 120), dataUrl, by: a.email, createdAt: new Date().toISOString(), serverTime: FieldValue.serverTimestamp() })
      return res.status(200).json({ id: ref.id })
    }
    if (req.method === 'DELETE') {
      const id = String(req.query?.id || '')
      if (!id) return res.status(400).json({ error: 'id 필요' })
      await col.doc(id).delete()
      return res.status(200).json({ ok: true })
    }
    return res.status(405).json({ error: 'Method Not Allowed' })
  } catch (e) {
    return res.status(500).json({ error: e?.message || String(e) })
  }
}
