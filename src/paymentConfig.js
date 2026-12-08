// 결제 안내 설정 — 관리자 화면의 '결제 안내 복사' 메시지에 들어가는 값
// ⚠ 아래 빈 값은 실제 정보로 채워야 메시지에 표시됩니다.
export const PAYMENT_CONFIG = {
  bank: '',          // 예: '국민은행'
  account: '',       // 예: '123456-01-234567'
  holder: '',        // 예: '익스텐디드스튜디오'
  paypalMe: '',      // paypal.me/ 뒤의 아이디만. 예: 'extendedstudio'
  depositHours: 24,  // 입금 기한 (안내 메시지 기준, 시간)
}

// 예약이 들어오는 경로
export const CHANNELS = [
  { key: 'app', label: '앱', color: '#111111' },
  { key: 'naver', label: '네이버', color: '#03c75a' },
  { key: 'instagram', label: '인스타 DM', color: '#d62976' },
  { key: 'kakao', label: '카톡', color: '#c9a400' },
  { key: 'phone', label: '전화·기타', color: '#6f6f6f' },
]

export const PAY_METHODS = ['계좌이체', 'PayPal', '네이버페이', '현장결제', '기타']
export const PAY_STATUS = ['미입금', '입금확인', '환불']
