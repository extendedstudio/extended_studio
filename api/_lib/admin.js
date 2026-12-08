// 서버 함수 공통: Firebase Admin 초기화 + 관리자/크론 인증
import { initializeApp, getApps, cert } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { getAuth } from 'firebase-admin/auth'
import { createHash } from 'node:crypto'

export function getAdminApp() {
  if (getApps().length) return getApps()[0]
  const projectId = process.env.FIREBASE_PROJECT_ID
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n')
  if (!projectId || !clientEmail || !privateKey) {
    throw new Error('Firebase Admin 환경변수가 설정되지 않았습니다 (FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY)')
  }
  return initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) })
}

export const adminDb = () => getFirestore(getAdminApp())

// 전체 관리자 이메일 (쉼표 구분). 미설정 시 대표 계정만 허용
const adminEmails = () => String(process.env.ADMIN_EMAILS || 'insidecore@naver.com')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean)

const bearer = req => {
  const h = req.headers?.authorization || req.headers?.Authorization || ''
  return h.startsWith('Bearer ') ? h.slice(7).trim() : ''
}

// Vercel Cron 요청인지 (CRON_SECRET 설정 시 Vercel이 Authorization: Bearer <CRON_SECRET> 를 붙여 보냄)
export function isCron(req) {
  // 외부 크론 서비스용: ?key=<자동 생성 키> (관리자 화면 '자동 확인 링크'에서 복사)
  const k = derivedSecret('cron')
  if (k && (req.query?.key === k || bearer(req) === k)) return true
  const secret = process.env.CRON_SECRET
  if (secret) return bearer(req) === secret
  // CRON_SECRET 미설정: Vercel Cron 요청(user-agent)만 인정. 위조될 수 있으므로 호출부에서 실행 간격을 제한함
  return /^vercel-cron\//i.test(String(req.headers?.['user-agent'] || ''))
}

// 비밀값을 따로 넣지 않아도 되도록, 이미 있는 Firebase 비밀키에서 고정된 비밀값을 만들어 씀
export function derivedSecret(purpose) {
  const base = process.env.FIREBASE_PRIVATE_KEY || ''
  if (!base) return ''
  return createHash('sha256').update(`${purpose}:${base}`).digest('base64url').slice(0, 32)
}

// 로그인한 전체 관리자인지 (Firebase ID 토큰 검증)
export async function requireAdmin(req) {
  const token = bearer(req)
  if (!token) return { ok: false, status: 401, error: '로그인이 필요합니다' }
  try {
    const decoded = await getAuth(getAdminApp()).verifyIdToken(token)
    const email = String(decoded.email || '').toLowerCase()
    if (!adminEmails().includes(email)) {
      // 관리자 화면에서 추가한 관리자 (system/admins)
      const extra = (await adminDb().collection('system').doc('admins').get()).data()?.emails || []
      if (!extra.map(e => String(e).toLowerCase()).includes(email)) return { ok: false, status: 403, error: '권한이 없습니다' }
    }
    return { ok: true, email }
  } catch (e) {
    return { ok: false, status: 401, error: '로그인 확인 실패: ' + (e?.message || '') }
  }
}
