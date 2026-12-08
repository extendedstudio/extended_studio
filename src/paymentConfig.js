// 결제 안내 설정 — 관리자 화면의 '결제 안내 복사' 메시지에 들어가는 값
// ⚠ 아래 빈 값은 실제 정보로 채워야 메시지에 표시됩니다.
export const PAYMENT_CONFIG = {
  bank: 'KB국민은행',
  bankEn: 'KB Kookmin Bank', // 영문 안내용
  account: '026437-04-006321',
  holder: '문준(익스텐디드 스튜디오)',
  // PayPal 결제 링크 (손님이 금액을 직접 입력하는 방식, USD)
  paypalLink: 'https://www.paypal.com/ncp/payment/SLT57DVHCGM9J',
  depositHours: 24,
  // 네이버 예약 파트너센터 예약 캘린더 (다른 경로로 예약이 차면 여기서 막기)
  naverCalendarUrl: 'https://partner.booking.naver.com/bizes/1047770/booking-calendar-view',  // 입금 기한 (안내 메시지 기준, 시간)
}

// 예약이 들어오는 경로
export const CHANNELS = [
  { key: 'app', label: '앱', color: '#111111' },
  { key: 'naver', label: '네이버', color: '#03c75a' },
  { key: 'instagram', label: '인스타 DM', color: '#d62976' },
  { key: 'kakao', label: '카톡', color: '#c9a400' },
  { key: 'phone', label: '전화·기타', color: '#6f6f6f' },
  { key: 'timetree', label: '타임트리', color: '#2f9e8f' },
]

export const PAY_METHODS = ['계좌이체', 'PayPal', '네이버페이', '현장결제', '기타']
export const PAY_STATUS = ['미입금', '입금확인', '환불']

// 일정 종류 (채널과 별개: 어디서 들어왔나 ≠ 무슨 일인가)
export const CATEGORIES = [
  { key: 'speaker', label: '스피커 렌탈', icon: '🔊', color: '#2563eb' },
  { key: 'studio', label: '스튜디오', icon: '🎧', color: '#7c3aed' },
  { key: 'event', label: '행사', icon: '🎪', color: '#ea580c' },
  { key: 'etc', label: '기타', icon: '•', color: '#6f6f6f' },
]
