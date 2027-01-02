// 화면 맨 아래 사업자 정보 + 개인정보처리방침 (손님 화면 전체에서 공통으로 씀)
// 사업자 정보가 바뀌면 아래 BIZ만 고치면 됨
const BIZ = {
  name: '익스텐디드 스튜디오',
  ceo: '문준',
  regNo: '791-40-01149',
  mailOrderNo: '2023-서울용산-1871',
  address: '(04391) 서울 용산구 이태원로14길 17',
  phone: '010-3049-0339',
  email: 'extended_studio@naver.com',
}
const tel = `tel:${BIZ.phone.replace(/-/g, '')}`

export function SiteFooter({ setPage }) {
  return (
    <footer className="wk-foot">
      <div className="biz-name">{BIZ.name}</div>
      <ul className="biz-info">
        <li>대표 {BIZ.ceo}</li>
        <li>사업자등록번호 {BIZ.regNo}</li>
        <li>통신판매업신고 {BIZ.mailOrderNo}</li>
        <li>{BIZ.address}</li>
        <li>전화 <a href={tel}>{BIZ.phone}</a></li>
        <li>이메일 <a href={`mailto:${BIZ.email}`}>{BIZ.email}</a></li>
      </ul>
      <a className="biz-privacy" href="/price" style={{ marginRight: 16 }}>전체 렌탈 가격표</a>
      <a className="biz-privacy" href="/?page=privacy" onClick={e => { e.preventDefault(); setPage('privacy') }}>개인정보처리방침</a>
      <div>© 2026 EXTENDED STUDIO all rights reserved.</div>
    </footer>
  )
}

// 내용은 앱이 실제로 받는 항목(장비 예약·행사 견적·인력 섭외 폼)과 실제로 쓰는 서비스 기준.
// 폼 항목이나 쓰는 서비스가 바뀌면 여기도 같이 고칠 것
export function Privacy({ setPage }) {
  return (
    <div className="wk">
      <article className="privacy">
        <h1>개인정보처리방침</h1>
        <p>{BIZ.name}(이하 “회사”)는 장비 렌탈과 행사 문의를 처리하는 데 필요한 개인정보만 받으며, 아래와 같이 처리합니다.</p>

        <h2>1. 수집하는 항목과 이용 목적</h2>
        <ul>
          <li><b>장비 예약</b>: 이름, 연락처, 대여 일정, 행사 종류, 요청사항</li>
          <li><b>행사 견적·인력 섭외 문의</b>: 담당자 이름, 연락처, 회사명, 이메일, 행사명, 일정, 장소, 예산, 요청사항</li>
          <li><b>자동으로 생기는 정보</b>: 방문 기록, 기기·브라우저 정보, 쿠키</li>
        </ul>
        <p>예약 확인, 견적 안내, 상담 연락, 계약 이행, 서비스 이용 통계 확인에만 사용합니다.</p>

        <h2>2. 보유 기간과 파기</h2>
        <p>상담과 거래가 끝나 더 이상 필요하지 않거나 고객이 삭제를 요청하면 지체 없이 파기합니다. 전자 파일은 복구할 수 없는 방법으로 삭제합니다. 다만 법령에서 보관하도록 정한 기록은 아래 기간 동안 보관합니다.</p>
        <ul>
          <li>계약 또는 청약철회, 대금결제 및 재화 공급에 관한 기록: 5년 (전자상거래법)</li>
          <li>소비자 불만 또는 분쟁 처리에 관한 기록: 3년 (전자상거래법)</li>
        </ul>

        <h2>3. 제3자 제공</h2>
        <p>고객의 동의가 있거나 법령에 따른 경우를 제외하고 개인정보를 외부에 제공하지 않습니다.</p>

        <h2>4. 이용하는 외부 서비스</h2>
        <p>앱 운영을 위해 아래 서비스를 이용하며, 이 과정에서 정보가 국외 서버로 전송되거나 처리될 수 있습니다.</p>
        <ul>
          <li><b>Google (Firebase, Google Analytics)</b>: 예약·문의 내용 저장, 접수 알림, 방문 통계</li>
          <li><b>Vercel</b>: 앱 운영 서버, 방문 통계</li>
          <li><b>Telegram</b>: 예약·문의 접수 알림을 담당자에게 전달</li>
        </ul>

        <h2>5. 쿠키와 기기 저장</h2>
        <p>방문 통계를 위해 쿠키를 사용하고, 장바구니와 작성 중인 예약 내용은 고객의 기기에 임시로 저장합니다. 브라우저 설정에서 쿠키를 거부하거나 저장된 정보를 지울 수 있습니다.</p>

        <h2>6. 고객의 권리</h2>
        <p>고객은 언제든지 본인의 개인정보를 열람, 정정, 삭제하거나 처리를 멈추도록 요청할 수 있습니다. 아래 연락처로 요청하시면 본인 확인 후 처리합니다.</p>

        <h2>7. 안전하게 지키기 위한 조치</h2>
        <p>예약·문의 내용은 로그인한 관리자만 볼 수 있도록 접근 권한을 제한하고, 암호화된 통신(HTTPS)으로 전송합니다.</p>

        <h2>8. 개인정보 보호책임자</h2>
        <p>{BIZ.ceo} (대표) · <a href={tel}>{BIZ.phone}</a> · <a href={`mailto:${BIZ.email}`}>{BIZ.email}</a></p>
        <p>개인정보 침해에 대한 상담은 개인정보침해신고센터(privacy.kisa.or.kr, 국번 없이 118)에서도 받을 수 있습니다.</p>

        <p className="privacy-date">시행일: 2026년 12월 30일</p>
      </article>
      <SiteFooter setPage={setPage} />
    </div>
  )
}
