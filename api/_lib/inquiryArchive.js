// 문의 보관함: 손님이 앱 폼으로 보낸 신청 내용을 처음 들어온 그대로 따로 복사해 둠
//   보관 위치: Firestore 'inquiry_archive' (문서 ID = `${원본컬렉션}_${원본ID}`)
//   - 예약 목록에서 고치거나 지워도 보관함 내용은 그대로 남음
//   - 서버(Firebase Admin)만 씀. 손님 화면은 읽지도 쓰지도 못함 (보안 규칙 변경 불필요)
//   대상: requests 중 앱에서 손님이 보낸 것(장비 예약·행사 견적) + agency_requests(인력 섭외 문의)
//   제외: 관리자가 직접 넣은 일정(manual), 네이버·카톡 등 다른 경로

const COL = 'inquiry_archive'
// 보관 글 형식 버전. 2: 오퍼레이터를 '필요함'일 때만 표시 (1에서는 '필요 없음'도 오퍼레이터로 잘못 표시)
const FORMAT_V = 2
const won = n => `${Number(n || 0).toLocaleString('ko-KR')}원`
const line = (label, v) => (v === undefined || v === null || v === '' || v === false) ? null : `${label}: ${v}`

export function isCustomerRequest(r) {
  if (!r || r.manual || r.seriesId) return false
  return (r.channel || 'app') === 'app'
}

function dateText(start, end, t1, t2) {
  const d = [start, end && end !== start ? `~ ${end}` : ''].filter(Boolean).join(' ')
  const t = t1 ? `${t1}${t2 ? `~${t2}` : ''}` : ''
  return [d, t].filter(Boolean).join(' ')
}

// 원본 문서 → 보관용 한 줄 기록 (신청 문구 전체를 사람이 읽는 글로 만들어 둠)
export function toArchive(col, id, r) {
  const base = {
    source: col, sourceId: id,
    createdAt: r.createdAt || '',
    archivedAt: new Date().toISOString(),
    v: FORMAT_V,
    phone: r.phone || '', email: r.email || r.quote?.email || '',
  }
  if (col === 'agency_requests') {
    const extras = [r.withRental && '장비 렌탈도 필요', r.withDj && 'DJ도 필요'].filter(Boolean).join(', ')
    const text = [
      line('회사', r.company), line('담당자', r.name), line('연락처', r.phone), line('이메일', r.email),
      line('행사명', r.eventName), line('행사 유형', r.eventType),
      line('일시', dateText(r.startDate, r.endDate, r.startTime, r.endTime)),
      line('장소', r.venue),
      line('필요 인력', (r.roleSummary || []).join(', ') + (r.totalHeads ? ` (총 ${r.totalHeads}명)` : '')),
      line('복장', r.dress), line('VIP·의전 참고', r.vipNote), line('예산', r.budget), line('추가 요청', extras),
      line('메모', r.note),
    ].filter(Boolean).join('\n')
    return { ...base, kind: 'agency', label: '인력 섭외 문의', name: r.name || '', company: r.company || '', eventDate: dateText(r.startDate, r.endDate, r.startTime, r.endTime), eventType: r.eventType || '', text, total: 0 }
  }
  if (r.kind === 'quote') {
    const q = r.quote || {}
    const text = [
      line('회사', q.company), line('담당자', q.name || r.name), line('연락처', r.phone), line('이메일', q.email),
      line('행사명', q.eventName), line('행사 유형', q.eventType || r.type),
      line('날짜', dateText(q.startDate || r.startDate, q.endDate || r.endDate)),
      line('장소', q.venue), line('실내/야외', q.space), line('예상 인원', q.guests), line('예산', q.budget),
      line('필요한 것', (q.needs || r.gear || []).join(', ')),
      line('메모', q.note !== undefined ? q.note : r.note),
    ].filter(Boolean).join('\n')
    return { ...base, kind: 'quote', label: '행사 견적 문의', name: q.name || r.name || '', company: q.company || '', eventDate: dateText(q.startDate || r.startDate, q.endDate || r.endDate), eventType: q.eventType || r.type || '', text, total: 0 }
  }
  // 앱 장비 예약 문의
  const items = Array.isArray(r.items) && r.items.length
    ? r.items.map(i => `- ${i.name}${i.qty > 1 ? ` ×${i.qty}` : ''}${i.price ? ` (${won(i.price)})` : ''}`)
    : (r.gear || []).map(g => `- ${g}${r.qty?.[g] > 1 ? ` ×${r.qty[g]}` : ''}`)
  const services = [
    // 앱 폼 값: 'no'(필요 없음, 기본) / 'yes'(필요함) / 'consult'(협의)
    (r.operator === 'yes' || r.operator === true) && `오퍼레이터${r.operatorFee ? ` ${won(r.operatorFee)}` : ''}`,
    r.operator === 'consult' && '오퍼레이터 협의',
    r.install && `설치·철수${r.installFee ? ` ${won(r.installFee)}` : ''}`,
    r.bluetooth && `블루투스 가능 설치${r.bluetoothFee ? ` ${won(r.bluetoothFee)}` : ''}`,
    r.staffCount > 0 && `스텝 ${r.staffCount}명${r.staffFee ? ` ${won(r.staffFee)}` : ''}`,
    r.rehearsal && `리허설${r.rehearsalDate ? ` ${r.rehearsalDate}` : ''}${r.rehearsalFee ? ` ${won(r.rehearsalFee)}` : ''}`,
  ].filter(Boolean).join(', ')
  const text = [
    line('이름', r.name), line('연락처', r.phone),
    line('대여 기간', dateText(r.startDate || r.date, r.endDate, r.startTime, r.endTime) + (r.days ? ` (${r.days}일)` : r.dur ? ` (${r.dur})` : '')),
    line('행사 유형', r.type),
    items.length ? `장비:\n${items.join('\n')}` : null,
    line('추가 서비스', services),
    r.discountRate > 0 ? line('할인', `${r.discountLabel || ''} −${won(r.discountAmount)}`) : null,
    r.finalPrice > 0 ? line('합계', `${won(r.finalPrice)} (VAT 별도)`) : null,
    line('메모', r.note),
  ].filter(Boolean).join('\n')
  return { ...base, kind: 'equipment', label: '장비 예약 문의', name: r.name || '', company: '', eventDate: dateText(r.startDate || r.date, r.endDate, r.startTime, r.endTime), eventType: r.type || '', text, total: Number(r.finalPrice) || 0 }
}

// 아직 보관 안 된 문의를 보관함에 복사. sinceIso를 주면 그 이후 접수된 것만 확인 (알림 때 가볍게)
// 반환: { added, liveIds: Set(`${col}_${id}`) }  ※ liveIds는 sinceIso 없이 돌렸을 때만 전체 목록
export async function syncArchive(db, { sinceIso = '' } = {}) {
  const read = async col => {
    const ref = db.collection(col)
    const snap = sinceIso ? await ref.where('createdAt', '>=', sinceIso).get() : await ref.get()
    return snap.docs.map(d => ({ col, id: d.id, data: d.data() }))
  }
  const [reqs, ags] = await Promise.all([read('requests'), read('agency_requests')])
  const cands = [...reqs.filter(x => isCustomerRequest(x.data)), ...ags]
  const liveIds = new Set(cands.map(x => `${x.col}_${x.id}`))
  if (!cands.length) return { added: 0, liveIds }
  const refs = cands.map(x => db.collection(COL).doc(`${x.col}_${x.id}`))
  const existing = []
  for (let i = 0; i < refs.length; i += 300) existing.push(...await db.getAll(...refs.slice(i, i + 300)))
  const missing = cands.filter((_, i) => !existing[i].exists)
  // 예전 형식(v 없음)으로 보관된 글은 원본이 남아 있으면 새 형식으로 다시 만듦 (보관 시각은 그대로)
  const outdated = cands.map((x, i) => [x, existing[i]]).filter(([, e]) => e.exists && (e.data().v || 1) < FORMAT_V)
  const writes = [
    ...missing.map(x => [x, toArchive(x.col, x.id, x.data)]),
    ...outdated.map(([x, e]) => [x, { ...toArchive(x.col, x.id, x.data), archivedAt: e.data().archivedAt || new Date().toISOString() }]),
  ]
  for (let i = 0; i < writes.length; i += 400) {
    const batch = db.batch()
    for (const [x, doc] of writes.slice(i, i + 400)) batch.set(db.collection(COL).doc(`${x.col}_${x.id}`), doc)
    await batch.commit()
  }
  return { added: missing.length, updated: outdated.length, liveIds }
}

export async function listArchive(db) {
  const snap = await db.collection(COL).get()
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}
