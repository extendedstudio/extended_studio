// Vercel Serverless Function: 일정 첨부 사진 (관리자 전용)
//   GET    /api/attachments?requestId=ID   → 목록
//   POST   { requestId, name, dataUrl }     → 추가 (브라우저에서 줄인 JPEG, 900KB 이하)
//   DELETE /api/attachments?id=ID           → 삭제
// Firebase Storage 대신 Firestore 'attachments' 컬렉션에 저장 (추가 설정 없이 동작)
// PDF: 600KB씩 나눠 'attachment_chunks'에 저장 (문서 1MB·요청 4.5MB 제한 때문), 최대 50MB
//   POST { action:'pdf-init', requestId, name, size, chunks } → { id }
//   POST { action:'pdf-chunk', id, index, data(base64) }
//   POST { action:'pdf-done', id }
//   GET  /api/attachments?file=ID&chunk=N → { data, chunks, name }
import { FieldValue } from 'firebase-admin/firestore'
import { adminDb, requireAdmin } from './_lib/admin.js'

export const config = { maxDuration: 20 }
const MAX = 900 * 1024
const PDF_MAX = 50 * 1024 * 1024
const CHUNK = 600 * 1024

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
    if (req.method === 'GET' && req.query?.usage) {
      // 첨부 전체 용량 (데이터베이스 무료 한도 1GB 대비 확인용) — 사진은 저장된 문자열 길이, PDF는 조각 문자열 기준
      const all = await col.get()
      let bytes = 0, photos = 0, pdfs = 0
      all.docs.forEach(d => { const x = d.data(); if (x.kind === 'pdf') { pdfs++; bytes += Math.ceil((x.size || 0) * 4 / 3) } else { photos++; bytes += (x.dataUrl || '').length + (x.name || '').length } })
      return res.status(200).json({ bytes, photos, pdfs })
    }
    if (req.method === 'GET' && req.query?.file) {
      const fid = String(req.query.file); const n = Number(req.query.chunk || 0)
      const meta = await col.doc(fid).get()
      if (!meta.exists || meta.data().kind !== 'pdf') return res.status(404).json({ error: '파일 없음' })
      const ch = await adminDb().collection('attachment_chunks').doc(`${fid}_${n}`).get()
      if (!ch.exists) return res.status(404).json({ error: '조각 없음' })
      return res.status(200).json({ data: ch.data().data, chunks: meta.data().chunks, name: meta.data().name })
    }
    if (req.method === 'GET') {
      const id = String(req.query?.requestId || '')
      if (!id) return res.status(400).json({ error: 'requestId 필요' })
      const snap = await col.where('requestId', '==', id).get()
      const files = snap.docs.map(d => ({ id: d.id, ...d.data(), serverTime: undefined })).filter(f => f.kind !== 'pdf' || f.status === 'ready')
        .sort((x, y) => String(x.createdAt).localeCompare(String(y.createdAt)))
      return res.status(200).json({ files })
    }
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})
      if (body.action === 'pdf-init') {
        const { requestId = '', name = '', size = 0, chunks = 0 } = body
        if (!requestId) return res.status(400).json({ error: 'requestId 필요' })
        if (!(size > 0) || size > PDF_MAX) return res.status(413).json({ error: 'PDF는 50MB까지 올릴 수 있습니다' })
        if (chunks !== Math.ceil(size / CHUNK)) return res.status(400).json({ error: '조각 수가 맞지 않습니다' })
        const ref = await col.add({ kind: 'pdf', status: 'uploading', requestId: String(requestId), name: String(name).slice(0, 160), size, chunks, by: a.email, createdAt: new Date().toISOString(), serverTime: FieldValue.serverTimestamp() })
        return res.status(200).json({ id: ref.id, chunkSize: CHUNK })
      }
      if (body.action === 'pdf-chunk') {
        const { id = '', index = -1, data = '' } = body
        const meta = await col.doc(String(id)).get()
        if (!meta.exists || meta.data().kind !== 'pdf') return res.status(404).json({ error: '파일 없음' })
        if (!(index >= 0 && index < meta.data().chunks)) return res.status(400).json({ error: '조각 번호 오류' })
        if (typeof data !== 'string' || data.length > CHUNK * 1.37 + 16) return res.status(413).json({ error: '조각이 너무 큽니다' })
        await adminDb().collection('attachment_chunks').doc(`${id}_${index}`).set({ fileId: String(id), index, data })
        return res.status(200).json({ ok: true })
      }
      if (body.action === 'pdf-done') {
        const id = String(body.id || '')
        const meta = await col.doc(id).get()
        if (!meta.exists || meta.data().kind !== 'pdf') return res.status(404).json({ error: '파일 없음' })
        const m = meta.data()
        const got = await adminDb().collection('attachment_chunks').where('fileId', '==', id).count().get()
        if (got.data().count !== m.chunks) return res.status(409).json({ error: `업로드가 덜 됐습니다 (${got.data().count}/${m.chunks})` })
        await col.doc(id).update({ status: 'ready' })
        await adminDb().collection('requests').doc(m.requestId).update({ pdfs: FieldValue.arrayUnion({ id, name: m.name, size: m.size }) }).catch(() => null)
        return res.status(200).json({ ok: true })
      }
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
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})
      if (body.action === 'rename') {
        // 파일 이름 바꾸기 (PDF는 일정 목록 버튼 이름도 같이)
        const id = String(body.id || ''); const name = String(body.name || '').trim().slice(0, 160)
        if (!id || !name) return res.status(400).json({ error: '이름이 필요합니다' })
        const cur = await col.doc(id).get(); if (!cur.exists) return res.status(404).json({ error: '파일 없음' })
        await col.doc(id).update({ name })
        const rid = cur.data().requestId
        if (cur.data().kind === 'pdf' && rid) await adminDb().runTransaction(async t => {
          const rref = adminDb().collection('requests').doc(rid); const rs = await t.get(rref)
          if (rs.exists) t.update(rref, { pdfs: (rs.data().pdfs || []).map(x => x.id === id ? { ...x, name } : x) })
        })
        return res.status(200).json({ ok: true })
      }
      // 예전에 올린 사진의 미리보기 채우기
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
      if (cur.exists && cur.data().kind === 'pdf') {
        const chunks = await adminDb().collection('attachment_chunks').where('fileId', '==', id).get()
        const batch = adminDb().batch(); chunks.docs.forEach(d => batch.delete(d.ref)); await batch.commit()
        if (rid) await adminDb().runTransaction(async t => {
          const rref = adminDb().collection('requests').doc(rid); const rs = await t.get(rref)
          if (rs.exists) t.update(rref, { pdfs: (rs.data().pdfs || []).filter(x => x.id !== id) })
        })
        return res.status(200).json({ ok: true })
      }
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
