// Firestore 보안 규칙 문자열에서 대표 이메일이 쓰인 자리에 새 이메일을 추가 (외부 의존성 없음)
//  - 목록 안:   ['a@x.com', ...]        → ['a@x.com', 'new@x.com', ...]
//  - 비교식:    email == 'a@x.com'      → email in ['a@x.com', 'new@x.com']
// 그 밖의 형태는 건드리지 않고 found=false 로 알림
export function addEmailToRules(source, ownerEmail, newEmail) {
  const src = String(source || '')
  if (src.toLowerCase().includes(newEmail.toLowerCase())) return { found: true, already: true, changed: false, after: src, edits: 0 }
  const esc = ownerEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(['"])${esc}\\1`, 'gi')
  let edits = 0
  const after = src.replace(re, (m, q, offset) => {
    const before = src.slice(0, offset).replace(/\s+$/, '')
    const next = src.slice(offset + m.length).replace(/^\s+/, '')[0]
    if (/==$/.test(before)) {
      // 'x == owner' → 'x in [owner, new]'  (== 를 in 으로)
      edits++
      return `${m}, ${q}${newEmail}${q}]`
    }
    if ((before.endsWith('[') || before.endsWith(',')) && (next === ',' || next === ']')) {
      edits++
      return `${m}, ${q}${newEmail}${q}`
    }
    return m
  })
  // 비교식은 앞의 '==' 를 'in [' 로 바꿔야 함
  let fixed = after
  if (edits) {
    const re2 = new RegExp(`==\\s*(['"])${esc}\\1, \\1${newEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1\\]`, 'gi')
    fixed = after.replace(re2, (m, q) => `in [${q}${ownerEmail}${q}, ${q}${newEmail}${q}]`)
  }
  return { found: edits > 0, already: false, changed: edits > 0, after: fixed, edits }
}
