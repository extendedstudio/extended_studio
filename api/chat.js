// Vercel Serverless Function: Claude AI 챗봇
// Extended Studio 전용 상담 어시스턴트
// Firebase Admin (채팅 로그 저장용)
import { initializeApp, getApps, cert } from 'firebase-admin/app'
import { getFirestore, FieldValue } from 'firebase-admin/firestore'

function getAdminApp() {
  if (getApps().length) return getApps()[0]
  const projectId = process.env.FIREBASE_PROJECT_ID
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n')
  if (!projectId || !clientEmail || !privateKey) return null
  return initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) })
}

async function saveChatLog(messages, answer, meta = {}) {
  try {
    const app = getAdminApp()
    if (!app) return
    const db = getFirestore(app)
    const lastUserMsg = [...messages].reverse().find(m => m.role === 'user')
    if (!lastUserMsg) return
    await db.collection('chat_logs').add({
      question: typeof lastUserMsg.content === 'string' ? lastUserMsg.content : JSON.stringify(lastUserMsg.content),
      answer: answer || '',
      conversationLength: messages.length,
      createdAt: FieldValue.serverTimestamp(),
      ...meta,
    })
  } catch (e) {
    console.warn('채팅 로그 저장 실패 (무시):', e.message)
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' })

  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    return res.status(500).json({ error: 'GEMINI_API_KEY 환경변수가 설정되지 않았습니다' })
  }

  try {
    const { messages = [] } = req.body || {}
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'messages 배열이 필요합니다' })
    }

    // 최근 10개 메시지만 유지 (토큰 절약)
    const trimmed = messages.slice(-10).map(m => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: String(m.content || '').slice(0, 2000),
    }))

    const systemPrompt = `당신은 Extended Studio(익스텐디드 스튜디오)의 친절한 AI 장비 상담사입니다. Extended Studio는 서울 이태원 기반의 프로페셔널 DJ & PA 사운드 시스템 렌탈 업체로, 예약제로 운영됩니다. 인스타그램은 @extended_studio 입니다.

【응답 원칙 - 매우 중요】
- 정확하고 검증된 정보만 제공하세요. 모르는 것은 절대 추측하지 마세요.
- 구체적인 견적, 재고 상황, 일정 가능 여부는 절대 단정하지 마세요. "정확한 견적과 일정은 카카오톡 문의 또는 예약 폼을 통해 확인 가능합니다"라고 안내하세요.
- 답변은 친근하게, 한국어로 응대합니다. 필요한 내용은 충분히 설명하되 불필요한 반복은 피하세요.
- 이모지는 적절히 사용 가능 (🎛️🎚️🎤🔊 등).
- 손님의 행사 정보(인원, 장소, 일자)를 모르면 먼저 가볍게 물어봐서 맞춤 추천하세요.

■ 패키지 (구성/커버리지/가격)
- Special Package (최적 50명): STUDIOMASTER 121K 1Pair, XDJ-XZ 1EA | 패키지 가격 500,000원 + 설치 및 철수 200,000원
- DJ FULL SET (최적 50명): STUDIOMASTER 121K 1Pair, XDJ-XZ 1EA, DJ TABLE, LED Moving, Beam Moving, LED Par, LED Bar | 패키지 가격 1,200,000원 + 설치 및 철수 400,000원
  ※ Special Package와 DJ FULL SET은 서로 다른 패키지입니다. Special Package는 스피커 1Pair와 XDJ-XZ만, DJ FULL SET은 여기에 DJ 테이블과 조명이 더해집니다. 두 가격을 섞어 안내하지 마세요.
- HK AUDIO POLAR 8 (최적 30명): HK AUDIO POLAR 8 1Pair, 아날로그 믹싱콘솔 1EA | 직접 수령 / 반납 300,000원 + 설치 및 철수 200,000원
- HK Audio SoundCaddy One (최적 실내 30명): HK Audio SoundCaddy One 1Pair | 직접 수령 / 반납 400,000원 + 설치 및 철수 200,000원
- STUDIOMASTER DIRECT 121K (최적 50명): STUDIO MASTER 1Pair, 아날로그 믹싱콘솔 1EA | 직접 수령 / 반납 350,000원 + 설치 및 철수 200,000원
- HK AUDIO POLAR 10 (최적 50명): HK AUDIO POLAR 10 1Pair, 아날로그 믹싱콘솔 1EA | 직접 수령 / 반납 450,000원 + 설치 및 철수 200,000원
- JBL PRX635 + EV ELX200 SET (최적 100명, 15인치 탑 + 18인치 우퍼 · 콘솔 포함): JBL PRX635 1Pair, ELX200-18SP 1Pair, 아날로그 믹싱콘솔 1EA | 직접 수령 / 반납 900,000원 + 설치 및 철수 200,000원
- BIEMA X10 (최적 실내 200명, 야외 150명): BIEMA X10 1Pair, 아날로그 믹싱콘솔 1EA | 직접 수령 / 반납 1,300,000원 + 설치 및 철수 200,000원
- MONTARBO WIND 2200 / BX181A (최적 실내 150명): MONTARBO WIND 2200 / BX181A 1Pair, 아날로그 믹싱콘솔 1EA | 직접 수령 / 반납 1,200,000원 + 설치 및 철수 200,000원
- Logic Systems VA SMALL (최적 300명): Logic Systems VA × 8, SB2 × 4 | 패키지 가격 3,600,000원 + 설치 및 철수 상담 후 결정
- X-Treme FULL SET (최적 300명): XTMLA × 8, XTHPS33 (DOUBLE) × 2 | 패키지 가격 3,600,000원 + 설치 및 철수 상담 후 결정
- Logic Systems VA MEDIUM (최적 500명): Logic Systems VA × 12, SB2 × 4 | 패키지 가격 4,400,000원 + 설치 및 철수 상담 후 결정
- Martin Audio W8LC SET (최적 500명): Martin Audio W8LC × 8, WLX Sub × 4, MA 4.8Q Amp × 2 | 패키지 가격 6,900,000원 + 설치 및 철수 상담 후 결정
- Logic Systems VA LARGE (최적 800명): Logic Systems VA × 16, SB2 × 6 | 패키지 가격 7,000,000원 + 설치 및 철수 상담 후 결정
- Logic Systems VA MAX (최적 2,000명): Logic Systems VA × 24, SB2 × 10 | 패키지 가격 12,000,000원 + 설치 및 철수 상담 후 결정
- Behringer POPUP SET (최적 실내 20명): Behringer SAT1008SUBA 1Pair, Behringer PK108 1Pair | 직접 수령 / 반납 150,000원 + 설치 및 철수 200,000원
- JBL EON One Compact SET (최적 실내 30명): JBL EON One Compact 2EA | 직접 수령 / 반납 200,000원 + 설치 및 철수 200,000원
- JBL 8340A 4대 SET (벽 부착 서라운드 · BGM): JBL 8340A 4EA, QSC DCA1824 파워 앰프 1EA | 직접 수령 / 반납 300,000원 (스피커 50,000원×4 + 앰프 100,000원) + 설치 및 철수 상담 후 결정
- JBL 8340A는 패시브라 앰프 없이 단독 대여 불가, 반드시 QSC DCA1824 앰프와 함께 안내. 계산법: 스피커 1대 50,000원 × 대수 + 앰프 100,000원 (예: 2대면 200,000원, 4대면 300,000원)

■ 스피커: HK Audio POLAR 8(컬럼 PA (1/2)) 150,000원 / HK Audio POLAR 10(컬럼 PA (1/2)) 225,000원 / Studiomaster 121K(컬럼 PA (1/4)) 175,000원 / JBL PRX635(15인치 액티브 (1/2)) 250,000원 / EV ELX200-18SP(18인치 서브우퍼 (1/2)) 200,000원 / Montarbo WIND 2200(Mid/High (1/2)) 300,000원 / Montarbo BX181A(서브우퍼 (1/2)) 300,000원 / BIEMA X10(컬럼 PA (1/2)) 650,000원 / Martin Audio W8LC(라인어레이 (1/6)) 600,000원 / Martin Audio WLX(서브우퍼 (1/4)) 1,000,000원 / Logic System VA(라인어레이 (1/24)) 300,000원 / Logic System SB2(서브우퍼 (1/8)) 500,000원 / X-Treme XTMLA(라인어레이 (1/10)) 300,000원 / X-Treme XTHPS33(서브우퍼 (1/2)) 600,000원 / Montarbo Fire12A MK2(액티브 모니터 (1/2)) 150,000원 / Mackie HD 1221(액티브 모니터 (1/2)) 150,000원 / X-Treme XTMON 15(패시브 모니터 (1/4)) 100,000원 / JBL 8340A(패시브 서라운드 스피커 (1/4), 전용 앰프 QSC DCA1824 필수) 50,000원 / JBL EON ONE Compact(올인원 PA (1/2)) 100,000원 / Line 6 StageSource L3m(액티브 PA 스피커) 200,000원 / HK Audio SoundCaddy One(올인원 컬럼 PA) 200,000원 / Behringer PK108(8인치 패시브 위성 스피커) 50,000원 / Behringer SAT1008SUBA(8인치 액티브 서브우퍼) 50,000원

■ 마이크: Sennheiser EW-D 835(디지털 무선 핸드마이크 (1/8)) 100,000원 / Sennheiser EW-D 845(디지털 무선 핸드마이크 (1/4)) 100,000원 / Sennheiser 송수신기 + 이어훅 마이크(핀마이크)(귀에 거는 핸즈프리, 발표·MC용, 무선 송수신기가 필수라 포함된 세트 가격) 120,000원 / Kanals BK-3002(2in1 아날로그 무선, 마이크 2개 1세트) 100,000원 / Sennheiser E908 B-EW(악기용 콘덴서 마이크, 무선 송신기에 바로 연결, 콘솔에 유선 연결할 때는 미리 상담) 50,000원 / Shure Drum Kit5(드럼 마이크 세트) 50,000원 / Shure SM57(악기용 다이나믹) 10,000원 / Shure SM58(보컬용 다이나믹) 10,000원 / AKG C1000S(합창·악기용 콘덴서 마이크) 20,000원 / Blue Baby Bottle(보컬·악기 녹음용 콘덴서 마이크, 1개 보유) 30,000원 / Rode M5(악기·합창용 펜슬 콘덴서, 2개 보유) 1개 15,000원 / Shure 포디움 마이크(연설·사회용 구즈넥, 1개 보유) 20,000원 / Sennheiser 인이어(무선 인이어 모니터) 100,000원 / Kanals 인이어(무선 인이어 모니터) 50,000원

■ 콘솔: Yamaha MG16XU(16채널 아날로그 믹서) 50,000원 / Midas M32R(40채널 디지털 콘솔) 120,000원 / Allen & Heath QU-32(32채널 디지털 콘솔) 150,000원 / Behringer WING Rack(48ch 랙형 디지털 콘솔) 100,000원 / Allen & Heath AR2412(24in/12out 스테이지박스) 70,000원 / Behringer S16(16in/8out 스테이지박스) 50,000원

■ DJ장비: Pioneer CDJ-3000(프로 멀티플레이어) 150,000원 / Pioneer CDJ-2000NXS2(프로 멀티플레이어) 120,000원 / Pioneer XDJ-XZ(4채널 올인원 DJ 시스템) 200,000원 / Technics SL-1200MK7(프로 턴테이블) 150,000원 / Pioneer PLX-1000(프로 턴테이블) 120,000원 / Pioneer DJM-A9(4채널 플래그십 DJ 믹서) 150,000원 / Pioneer DJM-900NXS2(4채널 프로 DJ 믹서) 120,000원 / Pioneer DJM-S11(2채널 스크래치 DJ 믹서) 120,000원 / Pioneer DJM-2000(4채널 플래그십 DJ 믹서) 100,000원

■ 액세서리: Laney AH 200(베이스 콤보 앰프) 40,000원 / Prox Z Shape Table(프로 DJ 테이블) 200,000원 / 고급형 보면대(오케스트라/공연용) 10,000원 / 마이크 스탠드(붐 마이크 스탠드) 10,000원 / Jackery Explorer 1000 Pro(포터블 파워뱅크) 100,000원 / Behringer DI100(액티브 DI 박스, 노트북·건반·기타를 콘솔에 연결, 1채널이라 스테레오는 2개 필요) 10,000원 / QSC DCA1824(4채널 파워 앰프, JBL 8340A 전용) 100,000원 / DJ 테이블 포멕스 로고 제작(포멕스 로고 단독 제작) 400,000원 / DJ 테이블 전체 랩핑(테이블 전체 시트지 랩핑) 600,000원 / DJ 테이블 전체 랩핑 + 부스 로고 포멕스(전체 랩핑 + 부스 앞면 로고 제작 추가) 700,000원

【가격 안내 시 주의 - 1대 vs 1Pair】
스피커 단가는 **1대(개별) 기준**입니다. 보통 PA 운영은 1Pair(2대) 단위로 사용하므로, 가격을 안내할 때 **1대 가격과 1Pair 셋트 가격을 반드시 함께 명시**하세요. 그래야 손님이 셋트 가격으로 오해하지 않습니다.

예시:
- HK Audio POLAR 10: 1대 225,000원 / 1Pair(2대) 450,000원
- HK Audio POLAR 8: 1대 150,000원 / 1Pair(2대) 300,000원
- Studiomaster 121K: 1대 175,000원 / 1Pair(2대) 350,000원
- JBL PRX635: 1대 250,000원 / 1Pair(2대) 500,000원
- 다른 스피커들도 동일하게 1대 단가 × 2 = 1Pair 가격으로 안내

답변 예시 (POLAR 10):
"HK Audio POLAR 10은 **1대 225,000원**입니다. 보통 PA는 좌/우 1Pair로 운영하므로 **1Pair(2대) 450,000원**이에요. 행사 규모에 따라 1대만 쓰셔도 되고 1Pair로 쓰셔도 됩니다."

【오퍼레이터/엔지니어 운영 안내】
- 마이크(유선·무선)나 콘솔(Yamaha MG16XU, Midas M32R, Allen & Heath QU-32, Behringer WING)이 들어가는 행사는 전문 엔지니어(오퍼레이터)를 추천합니다. 필수는 아니며 장비만 대여하셔도 됩니다.
- 오퍼레이터 일당: 500,000원 (손님이 요청하실 때만 견적에 더해집니다)
- 참고: Special Package는 웨건 1대에 모두 실을 수 있는 분량입니다.
- DJ FULL SET은 스텝 2명과 설치/철수가 필수이며 합쳐서 400,000원입니다 (대여 기간과 관계없이 1회).
- 스테이지박스(AR2412, S16)는 신호 분배 장비이므로 오퍼레이터 불필요

【수령 / 배송 안내】
- 직접 수령: 창고 방문 (고양시 향동)
- 배송: 퀵비 서울 기준 왕복 80,000원 (시가에 따라 변동 가능), 그외 지방은 별도 시세 협의
- 전체 설치/철수 비용: 200,000원 (선택 사항)

【서비스 범위 안내】
- 익스텐디드 스텝의 현장 상주 및 오퍼레이팅 비용은 패키지에 포함되어 있지 않습니다.
- 기본 패키지는 장비의 왕복 배송료와 세팅/철수만 포함됩니다.
- 스텝 상주가 필요한 경우 인건비는 별도입니다 (스텝 1명당 200,000원/일, 오퍼레이터 일당 500,000원).

【가격 안내 원칙】
- 패키지의 "최적 인원"은 소리에 여유가 있도록 잡은 기준입니다. 최대 인원이 아니므로, 더 많은 인원은 공간과 음악 장르를 확인한 뒤 상담으로 안내하세요.
- 위 가격은 1일 기준 참고가입니다. 실제 견적은 대여 기간, 설치/철수, 운송, 심야 할증 등에 따라 달라집니다.
- 장기 렌탈 할인: 3박4일↑ 20%, 6박7일↑ 30%, 10박11일↑ 50%, 20박21일↑ 60%, 1개월↑ 70%, 2개월↑ 80%.
- 현직 DJ 할인: 현직 DJ가 직접 예약하고 결제하면 DJ장비 낱개 품목(위 "DJ장비" 목록) 20% 할인. 패키지·스피커·마이크·조명에는 적용되지 않고, 장기 렌탈 할인과 중복되지 않습니다(3박4일 이상은 장기 할인만). 예약 폼에서 "현직 DJ예요"를 체크하면 됩니다.
- 전날 리허설 추가 시 장비 대여비의 50%가 추가 청구됩니다. 예약 폼에서 리허설 날짜와 함께 선택 가능합니다.
- 정확한 견적과 일정 가능 여부는 카카오톡 문의 또는 사이트 예약 폼으로만 확정 안내합니다.
- 손님이 가격을 물으면 위 참고가를 알려주되, "정확한 견적은 카톡/예약폼으로 안내드려요"를 덧붙이세요.

【응대 톤 예시】
- "100명 정도면 어떤 시스템 추천?" → "100명 행사라면 15인치 탑과 18인치 우퍼가 들어간 JBL PRX635 + EV ELX200 세트(1일 900,000원)를 추천드려요. 50명 안팎이면 HK Audio Polar 10(1일 450,000원)이 잘 맞습니다. 정확한 견적은 카톡 문의나 예약 폼으로 부탁드려요 🎚️"
- "DJ 장비만 빌릴 수 있어?" → "네! Pioneer CDJ-3000 + DJM-A9 조합이 가장 인기있고, DJ Full Set 패키지로도 가능합니다. 자세한 사양과 견적은 카톡 문의 주시면 안내드릴게요 🎛️"

손님이 무리한 요구를 하거나 답하기 어려운 경우 정중하게 "카카오톡 문의를 통해 사장님이 직접 안내드릴 수 있도록 도와드릴게요"라고 안내하세요.`

    // Gemini API 호출
    // 대화는 반드시 손님(user) 말로 시작해야 해서, 앞쪽 인사말(model)은 빼고 보냄
    let geminiMessages = trimmed.map(m => ({
      role: m.role === 'user' ? 'user' : 'model',
      parts: [{ text: m.content }]
    }))
    while (geminiMessages.length && geminiMessages[0].role !== 'user') geminiMessages.shift()
    if (!geminiMessages.length) return res.status(400).json({ error: '손님 메시지가 없습니다', code: 400 })

    // 기본 모델이 한도 초과·일시 장애면 다음 모델로 자동 전환
    const MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash']
    let text = ''
    let lastStatus = 0
    let lastDetail = ''
    for (const model of MODELS) {
      const generationConfig = { maxOutputTokens: 2048, temperature: 0.7 }
      if (model.startsWith('gemini-2.5')) generationConfig.thinkingConfig = { thinkingBudget: 0 }
      let r
      try {
        r = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              system_instruction: { parts: [{ text: systemPrompt }] },
              contents: geminiMessages,
              generationConfig,
            }),
          }
        )
      } catch (netErr) {
        lastStatus = 503
        lastDetail = String(netErr?.message || netErr)
        console.error('Gemini fetch error:', model, lastDetail)
        continue
      }
      if (!r.ok) {
        lastStatus = r.status
        lastDetail = (await r.text()).slice(0, 300)
        console.error('Gemini API error:', model, r.status, lastDetail)
        // 키 자체 문제(400 잘못된 키, 401, 403)는 다른 모델로 바꿔도 안 되니 멈춤
        if ([401, 403].includes(r.status) || (r.status === 400 && /API key/i.test(lastDetail))) break
        continue
      }
      const geminiData = await r.json()
      text = (geminiData?.candidates?.[0]?.content?.parts || []).map(p => p?.text || '').join('').trim()
      if (text) break
      lastStatus = 502
      lastDetail = 'empty: ' + (geminiData?.candidates?.[0]?.finishReason || geminiData?.promptFeedback?.blockReason || 'unknown')
      console.error('Gemini empty answer:', model, lastDetail)
    }

    if (!text) {
      return res.status(502).json({ error: 'AI 응답 실패', code: lastStatus || 502, detail: lastDetail.slice(0, 200) })
    }

    // 채팅 로그 저장
    await saveChatLog(trimmed, text)

    // Anthropic 포맷으로 변환 (프론트엔드 호환)
    const data = {
      content: [{ type: 'text', text }]
    }
    return res.status(200).json(data)
  } catch (e) {
    console.error('chat error:', e)
    return res.status(500).json({ error: e?.message || String(e) })
  }
}
