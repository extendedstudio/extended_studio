// Vercel Serverless Function: 일정 첨부 사진 (관리자 전용)
//   GET    /api/attachments?requestId=ID   → 목록
//   POST   { requestId, name, dataUrl }     → 추가 (브라우저에서 줄인 JPEG, 900KB 이하)
//   DELETE /api/attachments?id=ID           → 삭제
// Firebase Storage 대신 Firestore 'attachments' 컬렉션에 저장 (추가 설정 없이 동작)
import { FieldValue } from 'firebase-admin/firestore'
import { adminDb, requireAdmin } from './_lib/admin.js'

export const config = { maxDuration: 20 }
const MAX = 900 * 1024

async function addThumb(requestId, id, thumb) {
  const db = adminDb(); const rref = db.collection('requests').doc(requestId)
  await db.runTransaction(async t => {
    const rs = await t.get(rref); if (!rs.exists) return
    const cur = rs.data().photoThumbs || []
    if (cur.some(x => x.id === id)) return
    const count = await db.collection('attachments').where('requestId', '==', requestId).count().get()
    t.update(rref, { photoThumbs: [...cur, { id, t: thumb }].slice(-4), photoCount: count.data().count || cur.length + 1 })
  })
}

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
      const { requestId = '', name = '', dataUrl = '', thumb = '' } = body
      if (!requestId) return res.status(400).json({ error: 'requestId 필요' })
      if (!/^data:image\/(jpeg|png|webp);base64,/.test(dataUrl)) return res.status(400).json({ error: '이미지 파일만 올릴 수 있습니다' })
      if (dataUrl.length > MAX * 1.37) return res.status(413).json({ error: '사진이 너무 큽니다 (900KB 이하)' })
      const ref = await col.add({ requestId: String(requestId), name: String(name).slice(0, 120), dataUrl, by: a.email, createdAt: new Date().toISOString(), serverTime: FieldValue.serverTimestamp() })
      // 목록 미리보기용 작은 사진(최대 4장)을 일정 문서에 같이 저장
      if (/^data:image\/jpeg;base64,/.test(thumb) && thumb.length < 40000) await addThumb(String(requestId), ref.id, thumb)
      return res.status(200).json({ id: ref.id })
    }
    if (req.method === 'PATCH') {
      // 예전에 올린 사진의 미리보기 채우기
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})
      const { requestId = '', id = '', thumb = '' } = body
      if (requestId && id && /^data:image\/jpeg;base64,/.test(thumb) && thumb.length < 40000) await addThumb(String(requestId), String(id), thumb)
      return res.status(200).json({ ok: true })
    }
    if (req.method === 'DELETE') {
      const id = String(req.query?.id || '')
      if (!id) return res.status(400).json({ error: 'id 필요' })
      const cur = await col.doc(id).get()
      await col.doc(id).delete()
      const rid = cur.exists ? cur.data().requestId : null
      if (rid) await adminDb().runTransaction(async t => {
        const rref = adminDb().collection('requests').doc(rid); const rs = await t.get(rref)
        if (!rs.exists) return
        const thumbs = (rs.data().photoThumbs || []).filter(x => x.id !== id)
        t.update(rref, { photoThumbs: thumbs, photoCount: Math.max(0, (rs.data().photoCount || 1) - 1) })
      })
      return res.status(200).json({ ok: true })
    }
    return res.status(405).json({ error: 'Method Not Allowed' })
  } catch (e) {
    return res.status(500).json({ error: e?.message || String(e) })
  }
}
