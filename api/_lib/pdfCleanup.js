// 지난 일정의 PDF 자동 삭제 (용량 절약). 사진은 작아서 그대로 둠.
// - 일정 마지막 날(endDate, 없으면 startDate)이 오늘(KST)보다 이전이면 삭제 → 일정 끝난 다음 날 지워짐
// - 일정이 지워졌거나, 올리다 멈춘 PDF(하루 이상 'uploading')도 삭제
import { adminDb } from './admin.js'

export const kstToday = (now = Date.now()) => new Date(now + 9 * 3600e3).toISOString().slice(0, 10)
export const lastDay = r => (r && (r.endDate || r.startDate || r.date)) || ''

export function shouldDelete(file, req, now = Date.now()) {
  if (file.status !== 'ready') return now - Date.parse(file.createdAt || 0) > 86400e3
  if (!req) return true
  const d = lastDay(req)
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && d < kstToday(now)
}

export async function cleanupPdfs({ limit = 5, now = Date.now() } = {}) {
  const db = adminDb()
  const snap = await db.collection('attachments').where('kind', '==', 'pdf').get()
  const reqCache = new Map()
  let deleted = 0
  for (const doc of snap.docs) {
    if (deleted >= limit) break
    const f = doc.data()
    const rid = f.requestId || ''
    if (rid && !reqCache.has(rid)) { const rs = await db.collection('requests').doc(rid).get(); reqCache.set(rid, rs.exists ? rs.data() : null) }
    if (!shouldDelete(f, rid ? reqCache.get(rid) : null, now)) continue
    const chunks = await db.collection('attachment_chunks').where('fileId', '==', doc.id).get()
    for (let i = 0; i < chunks.docs.length; i += 400) {
      const b = db.batch(); chunks.docs.slice(i, i + 400).forEach(d => b.delete(d.ref)); await b.commit()
    }
    await doc.ref.delete()
    if (rid && reqCache.get(rid)) await db.runTransaction(async t => {
      const rref = db.collection('requests').doc(rid); const rs = await t.get(rref)
      if (rs.exists) t.update(rref, { pdfs: (rs.data().pdfs || []).filter(x => x.id !== doc.id) })
    })
    deleted++
  }
  return deleted
}
