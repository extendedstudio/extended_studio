import { useEffect, useState } from 'react'
import { auth, onAuthStateChanged } from './firebase'

// 네이버 예약 메일 자동 확인 (관리자 기기에서만)
// - Vercel 무료 요금제 크론은 하루 1번(오전 9시)만 돌아서, 저녁에 온 예약 메일이 다음 날까지 앱에 안 들어왔음 (2026-12-30)
// - 관리자로 로그인된 기기에서 앱을 열 때, 백그라운드에 있던 앱으로 다시 돌아올 때, 열어 둔 동안 3분마다 최근 3일 메일 확인
// - 같은 기기에서는 2분에 한 번만 (여러 탭·화면이 동시에 불러도 한 번)
// - 실패하면(예: 네이버 비밀번호 바뀜) 화면 아래에 경고를 띄움 — 예전처럼 조용히 넘어가지 않게
// - 예약 관리 권한이 없는 계정(401·403)은 바로 멈춤. 손님은 로그인하지 않으므로 아무것도 안 함
// - 새 예약이 들어오면 위쪽 '새 문의' 알림(AdminInbox)이 실시간으로 띄움

const LAST_TRY = 'naver_auto_import'
const LAST_OK = 'naver_auto_import_ok'
const GAP = 2 * 60 * 1000
const EVERY = 3 * 60 * 1000

const readNum = k => { try { return Number(localStorage.getItem(k) || 0) } catch { return 0 } }
const writeNum = (k, v) => { try { localStorage.setItem(k, String(v)) } catch { /* 저장 불가 환경 무시 */ } }

// 마지막으로 자동 확인에 성공한 시각 (없으면 0)
export const lastNaverAutoSync = () => readNum(LAST_OK)

export default function NaverAutoSync() {
  const [user, setUser] = useState(null)
  const [err, setErr] = useState('')
  const [hidden, setHidden] = useState(false)

  useEffect(() => onAuthStateChanged(auth, u => setUser(u || null)), [])

  useEffect(() => {
    if (!user) { setErr(''); return }
    let stopped = false
    let running = false
    const run = async () => {
      if (stopped || running || document.visibilityState === 'hidden') return
      if (Date.now() - readNum(LAST_TRY) < GAP) return
      writeNum(LAST_TRY, Date.now())
      running = true
      try {
        const token = await user.getIdToken()
        const r = await fetch('/api/naver-import?days=3', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
        if (r.status === 401 || r.status === 403) { stopped = true; return }
        const j = await r.json().catch(() => null)
        if (!j) return // 서버 기능이 없는 주소(미리보기 등)
        if (!r.ok) { setErr(j.error || `HTTP ${r.status}`); setHidden(false); return }
        writeNum(LAST_OK, Date.now())
        setErr('')
      } catch { /* 인터넷 끊김 등 → 다음 차례에 다시 */ } finally { running = false }
    }
    run()
    const onBack = () => { if (document.visibilityState === 'visible') run() }
    document.addEventListener('visibilitychange', onBack)
    window.addEventListener('focus', onBack)
    window.addEventListener('online', onBack)
    const t = setInterval(run, EVERY)
    return () => {
      stopped = true
      clearInterval(t)
      document.removeEventListener('visibilitychange', onBack)
      window.removeEventListener('focus', onBack)
      window.removeEventListener('online', onBack)
    }
  }, [user])

  if (!user || !err || hidden) return null
  return (
    <div role="alert" style={{ position: 'fixed', bottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)', left: 0, right: 0, zIndex: 10040, display: 'flex', justifyContent: 'center', padding: '0 10px', pointerEvents: 'none' }}>
      <div style={{ width: '100%', maxWidth: 520, background: '#b91c1c', color: '#fff', borderRadius: 12, padding: '10px 12px', fontSize: 12, lineHeight: 1.5, boxShadow: '0 8px 24px rgba(0,0,0,.3)', pointerEvents: 'auto', fontFamily: "'Noto Sans KR', sans-serif", display: 'flex', gap: 10, alignItems: 'flex-start' }}>
        <div style={{ flex: 1 }}>
          <b>⚠ 네이버 예약 메일 자동 확인이 안 되고 있어요</b>
          <div style={{ opacity: 0.9, marginTop: 2, wordBreak: 'break-all' }}>{err}</div>
        </div>
        <button onClick={() => setHidden(true)} style={{ background: 'rgba(255,255,255,.2)', color: '#fff', border: 'none', borderRadius: 6, padding: '4px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}>닫기</button>
      </div>
    </div>
  )
}
