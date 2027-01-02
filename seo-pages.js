// 검색 로봇·AI가 읽을 수 있는 가격표 페이지를 빌드할 때 자동으로 만듦
// 가격은 src/data.json 하나만 고치면 앱 · /price · llms.txt 에 모두 반영됨
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const SITE = 'https://extended-studio.vercel.app'
const AS_OF = '2027년 1월'
const BIZ = { name: '익스텐디드 스튜디오', en: 'EXTENDED STUDIO', phone: '010-3049-0339', addr: '서울 용산구 이태원로14길 17', zip: '04391', kakao: 'http://pf.kakao.com/_mANXG/chat', insta: 'https://instagram.com/extended_studio', blog: 'https://blog.naver.com/extended-studio' }
const LONG = [['3박 4일 이상', '20%'], ['6박 7일 이상', '30%'], ['10박 11일 이상', '50%'], ['20박 21일 이상', '60%'], ['1개월 이상', '70%'], ['2개월 이상', '80%']]
const SERVICE = [['설치 · 철수 (라인어레이 · DJ FULL SET 별도)', '200,000원'], ['음향 오퍼레이터 (1일)', '500,000원'], ['현장 스텝 (1명 1일)', '200,000원'], ['퀵 배송 (서울 왕복, 시가 변동)', '80,000원부터'], ['전날 리허설', '장비값의 50%']]

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const won = n => `${n.toLocaleString('ko-KR')}원`
const num = p => parseInt(String(p.pricing?.[0]?.p || '').replace(/\D/g, '')) || 0
const byPrice = (a, b) => a.price - b.price

export function buildSeo(data) {
  const sets = data.packages.map(p => ({ ...p, price: num(p) })).filter(p => p.price).sort(byPrice)
  const set = name => { const s = sets.find(x => x.name.startsWith(name)); if (!s) throw new Error(`가격표 페이지: 세트를 찾을 수 없음 (${name})`); return s }
  const groups = [
    ['스피커 세트 가격', sets.filter(p => ['POPUP SET', 'PA SYSTEM'].includes(p.cat))],
    ['DJ 장비 세트 가격', sets.filter(p => p.cat === 'DJ PACKAGE')],
    ['라인어레이 세트 가격', sets.filter(p => p.cat === 'LINE ARRAY')],
  ]
  const isLine = g => g.cat.startsWith('라인어레이')
  const gear = [
    ['DJ 장비 (1대)', data.dj_gear], ['스피커 (1대)', data.speakers.filter(g => !isLine(g))], ['라인어레이 (1대)', data.speakers.filter(isLine)],
    ['마이크 · 인이어', data.mics], ['콘솔 · 스테이지박스', data.consoles], ['액세서리', data.accessories],
  ].map(([t, l]) => [t, l.filter(g => g.price > 0).sort(byPrice)])

  const p10 = set('HK AUDIO POLAR 10'), sm = set('STUDIOMASTER'), prx = set('JBL PRX635'), sp = set('Special Package'), small = set('Logic Systems VA SMALL'), large = set('Logic Systems VA LARGE'), pop = set('Behringer POPUP'), eon = set('JBL EON')
  const cdj = data.dj_gear.find(g => /CDJ-3000/.test(g.name)), a9 = data.dj_gear.find(g => /DJM-A9/.test(g.name))
  const faq = [
    ['50명 행사에 맞는 스피커 렌탈 가격은 얼마인가요?', `${sm.name} 세트는 1일 ${won(sm.price)}, ${p10.name} 세트는 1일 ${won(p10.price)}입니다. 두 세트 모두 좌우 스피커 1조와 아날로그 믹싱콘솔이 포함됩니다.`],
    ['100명 행사는 얼마인가요?', `15인치 탑과 18인치 우퍼가 들어간 ${prx.name}는 1일 ${won(prx.price)}이고, 아날로그 믹싱콘솔이 포함됩니다.`],
    ['300명이 넘는 공연이나 페스티벌은요?', `${small.name}(${small.coverage})은 1일 ${won(small.price)}, ${large.name}(${large.coverage})는 1일 ${won(large.price)}입니다. 설치와 운영 비용은 현장을 확인하고 견적 드립니다.`],
    ['DJ 장비만 빌릴 수 있나요?', `네. CDJ-3000 2대와 DJM-A9 믹서를 빌리면 1일 ${won(cdj.price * 2 + a9.price)}입니다. 현직 DJ가 직접 예약·결제하면 DJ 장비는 20% 할인됩니다. 스피커까지 필요하면 XDJ-XZ와 스피커가 들어간 ${sp.name}가 1일 ${won(sp.price)}입니다.`],
    ['팝업스토어에 쓸 작은 스피커도 있나요?', `${pop.name}는 1일 ${won(pop.price)}, 배터리가 내장된 ${eon.name}는 1일 ${won(eon.price)}입니다.`],
    ['설치와 운영도 맡길 수 있나요?', '네. 설치·철수는 200,000원(라인어레이와 DJ FULL SET은 별도), 음향 오퍼레이터는 1일 500,000원입니다. 장비만 직접 수령해서 쓰셔도 됩니다.'],
    ['오래 빌리면 할인되나요?', '네. 3박 4일 이상 20%, 6박 7일 이상 30%, 10박 11일 이상 50%, 20박 21일 이상 60%, 1개월 이상 70%, 2개월 이상 80% 할인됩니다.'],
  ]
  const offer = (name, price, desc, img) => ({
    '@type': 'Offer', businessFunction: 'http://purl.org/goodrelations/v1#LeaseOut', price, priceCurrency: 'KRW',
    priceSpecification: { '@type': 'UnitPriceSpecification', price, priceCurrency: 'KRW', unitCode: 'DAY', valueAddedTaxIncluded: false },
    itemOffered: { '@type': 'Service', name: `${name} 렌탈`, ...(desc ? { description: desc } : {}), ...(img ? { image: SITE + img } : {}) },
  })
  const ld = {
    '@context': 'https://schema.org', '@type': 'LocalBusiness', '@id': `${SITE}/#business`, name: BIZ.name, alternateName: BIZ.en, url: `${SITE}/`, image: `${SITE}/og-image.jpg`,
    telephone: '+82-10-3049-0339', sameAs: [BIZ.insta, BIZ.blog],
    address: { '@type': 'PostalAddress', streetAddress: '이태원로14길 17', addressLocality: '용산구', addressRegion: '서울특별시', postalCode: BIZ.zip, addressCountry: 'KR' },
    hasOfferCatalog: { '@type': 'OfferCatalog', name: '음향 · DJ 장비 렌탈 가격표', itemListElement: [
      ...groups.map(([name, l]) => ({ '@type': 'OfferCatalog', name, itemListElement: l.map(p => offer(p.name, p.price, `${p.coverage} · ${p.items.join(', ')}`, p.img?.startsWith('/') ? p.img : null)) })),
      ...gear.map(([name, l]) => ({ '@type': 'OfferCatalog', name, itemListElement: l.map(g => offer(g.name, g.price, g.sub)) })),
    ] },
  }
  const desc = `서울 이태원 음향 장비 렌탈 가격표. 50명용 스피커 세트 1일 ${won(sm.price)}부터, 100명용 ${won(prx.price)}, 라인어레이 ${won(small.price)}부터. DJ 장비, 마이크, 콘솔 낱개 가격까지 모두 공개합니다.`
  const title = '스피커 · DJ 장비 렌탈 가격표 | 익스텐디드 스튜디오 (서울 이태원)'
  const row = (name, sub, price) => `<tr><th scope="row">${esc(name)}${sub ? `<small>${esc(sub)}</small>` : ''}</th><td>${esc(price)}</td></tr>`
  const table = (h, rows, a = '장비', b = '1일 가격') => `<section><h2>${esc(h)}</h2><table><thead><tr><th scope="col">${a}</th><th scope="col">${b}</th></tr></thead><tbody>${rows.join('')}</tbody></table></section>`
  const card = p => `<article>${p.img ? `<img src="${esc(p.img)}" alt="${esc(p.name)} 렌탈 구성" width="1200" height="900" loading="lazy">` : ''}<p class="cap">${esc(p.coverage)}</p><h3>${esc(p.name)}</h3><p class="sub">${esc(p.items.join(', '))}</p><p class="price">${won(p.price)}<span>/1일</span></p></article>`

  const html = `<!doctype html>
<html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${SITE}/price"><meta name="theme-color" content="#000000"><link rel="icon" href="/favicon.ico">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:image" content="${SITE}/og-image.jpg"><meta property="og:url" content="${SITE}/price"><meta property="og:type" content="website"><meta property="og:locale" content="ko_KR">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Black+Han+Sans&display=swap">
<style>
*{box-sizing:border-box;margin:0;padding:0}body{background:#000;color:#F6F3F5;font-family:'Pretendard Variable',Pretendard,sans-serif;line-height:1.6;word-break:keep-all}
a{color:inherit}.w{max-width:1160px;margin:0 auto;padding:0 20px}
header{border-bottom:1px solid #2A2729}header .w{display:flex;justify-content:space-between;align-items:center;height:72px}header a{text-decoration:none;font-weight:800}header img{width:36px;height:36px;vertical-align:middle;margin-right:10px}
.btn{display:inline-block;background:#FF2D9A;color:#141113;font-weight:800;text-decoration:none;padding:13px 24px;border-radius:999px}.btn.k{background:#FEE500}header .btn{padding:8px 16px;font-size:14px}
h1,h2{font-family:'Black Han Sans','Pretendard Variable',sans-serif;font-weight:400;line-height:1.2}h1{font-size:clamp(34px,6vw,60px);margin:56px 0 14px}h2{font-size:28px;margin:56px 0 16px}
.lead{max-width:720px;color:#D9D4D7;font-size:17px}.note{color:#B9B3B7;font-size:14px;margin-top:14px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr));gap:20px}article{border:1px solid #3A3639;border-radius:4px;padding-bottom:20px}article img{width:100%;height:auto;aspect-ratio:4/3;object-fit:contain;display:block}article>*:not(img){margin:0 18px}
.cap{color:#FF2D9A;font-weight:800}h3{font-size:20px;line-height:1.35}.sub{color:#B9B3B7;font-size:14px}article>.price{font-family:'Black Han Sans',sans-serif;font-size:32px;margin-top:8px}.price span{font-size:15px;color:#B9B3B7;margin-left:4px}
.g{display:grid;grid-template-columns:1fr 1fr;gap:0 40px;align-items:start}@media(max-width:760px){.g{grid-template-columns:minmax(0,1fr)}}
table{width:100%;border-collapse:collapse;font-size:15px}thead th{background:#FF2D9A;color:#141113;padding:9px 12px;text-align:left;font-weight:800}tbody th{font-weight:700;text-align:left}tbody th,td{padding:12px;border-bottom:1px solid #3A3639}td,thead th:last-child{text-align:right;white-space:nowrap;font-weight:800}small{display:block;color:#B9B3B7;font-weight:500;font-size:13px}
@media(max-width:760px){.cards{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}article>*:not(img){margin:0 10px;overflow-wrap:anywhere}h3{font-size:15px}.cap{font-size:13px}.sub{font-size:12px}article>.price{font-size:20px}.price span{display:none}}
dt{font-weight:800;font-size:17px;margin-top:22px}dd{color:#D9D4D7;margin-top:6px;max-width:820px}
.cta{display:flex;gap:12px;flex-wrap:wrap;margin:48px 0}footer{border-top:1px solid #2A2729;margin-top:40px;padding:28px 0 64px;color:#B9B3B7;font-size:13px}
</style></head><body>
<header><div class="w"><a href="/"><img src="/brand/logo-white.png" alt="">${BIZ.en}</a><a class="btn" href="/?page=booking">장비 예약</a></div></header>
<main class="w">
<h1>스피커 · DJ 장비<br>렌탈 가격표</h1>
<p class="lead">익스텐디드 스튜디오는 서울 이태원에 있는 음향 장비 렌탈 · 행사 음향 회사입니다. 스피커, 라인어레이, DJ 장비, 마이크, 콘솔의 하루 대여 가격을 모두 공개합니다.</p>
<p class="note">${AS_OF} 기준 · 1일 가격 · VAT 별도 · 설치·철수와 운송비는 따로 계산됩니다. 인원은 소리에 여유가 있도록 잡은 최적 기준입니다.</p>
${groups.map(([h, l]) => `<section><h2>${esc(h)}</h2><div class="cards">${l.map(card).join('')}</div></section>`).join('\n')}
<div class="g">${gear.map(([h, l]) => table(h, l.map(g => row(g.name, g.sub, won(g.price) + (g.unit ? `/${g.unit}` : ''))))).join('\n')}
${table('오래 빌릴수록 할인', LONG.map(([a, b]) => row(a, '', b)), '대여 기간', '장비 할인')}
${table('추가 서비스', SERVICE.map(([a, b]) => row(a, '', b)), '서비스', '비용')}</div>
<p class="note">현직 DJ가 직접 예약·결제하면 DJ 장비(낱개)는 20% 할인됩니다. 장기 할인과는 중복되지 않습니다. JBL 8340A는 전용 앰프 QSC DCA1824와 함께 대여합니다.</p>
<section><h2>자주 묻는 질문</h2><dl>${faq.map(([q, a]) => `<dt>${esc(q)}</dt><dd>${esc(a)}</dd>`).join('')}</dl></section>
<div class="cta"><a class="btn" href="/?page=booking">장비 예약하기</a><a class="btn" href="/?page=quote">행사 견적 문의</a><a class="btn k" href="${BIZ.kakao}">카카오톡 상담</a></div>
</main>
<footer><div class="w">${BIZ.name} · (${BIZ.zip}) ${BIZ.addr}<br>전화 <a href="tel:01030490339">${BIZ.phone}</a> · <a href="${BIZ.insta}">인스타그램 @extended_studio</a> · <a href="${BIZ.blog}">블로그</a></div></footer>
</body></html>`

  const llms = `# ${BIZ.name} (${BIZ.en})

> 서울 이태원 기반 음향 · DJ 장비 렌탈, 행사 음향 운영 회사. ${AS_OF} 기준 1일 가격이며 VAT, 설치·철수, 운송비는 별도입니다. 인원은 최대가 아니라 여유 있게 잡은 최적 기준입니다.

- 가격표: ${SITE}/price
- 장비 예약: ${SITE}/?page=booking
- 행사 견적: ${SITE}/?page=quote
- 전화: ${BIZ.phone}
- 주소: ${BIZ.addr}
${groups.map(([h, l]) => `\n## ${h}\n${l.map(p => `- ${p.name} (${p.coverage}): ${won(p.price)} | ${p.items.join(', ')}`).join('\n')}`).join('\n')}
${gear.map(([h, l]) => `\n## ${h}\n${l.map(g => `- ${g.name}: ${won(g.price)}${g.sub ? ` | ${g.sub}` : ''}`).join('\n')}`).join('\n')}

## 할인
${LONG.map(([a, b]) => `- ${a}: ${b}`).join('\n')}
- 현직 DJ 직접 예약·결제: DJ 장비(낱개) 20%, 장기 할인과 중복 불가

## 추가 서비스
${SERVICE.map(([a, b]) => `- ${a}: ${b}`).join('\n')}

## 자주 묻는 질문
${faq.map(([q, a]) => `### ${q}\n${a}`).join('\n\n')}
`
  const noscript = `<noscript><h1>익스텐디드 스튜디오 | 행사 음향 · DJ 장비 렌탈</h1><p>${esc(desc)}</p><ul>${sets.map(p => `<li>${esc(p.name)} (${esc(p.coverage)}) 1일 ${won(p.price)}</li>`).join('')}</ul><p><a href="/price">전체 렌탈 가격표</a> · 전화 ${BIZ.phone} · ${BIZ.addr}</p></noscript>`
  return { html, llms, noscript }
}

export default function seoPages() {
  const load = () => buildSeo(JSON.parse(readFileSync(new URL('./src/data.json', import.meta.url), 'utf8')))
  let out = 'dist'
  return {
    name: 'seo-pages',
    configResolved(c) { out = c.build.outDir },
    transformIndexHtml(html) { return html.replace('<div id="root"></div>', `<div id="root"></div>\n    ${load().noscript}`) },
    closeBundle() {
      const { html, llms } = load()
      mkdirSync(join(out, 'price'), { recursive: true })
      writeFileSync(join(out, 'price', 'index.html'), html)
      writeFileSync(join(out, 'llms.txt'), llms)
      writeFileSync(join(out, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${SITE}/sitemap.xml\n`)
      writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['/', '/price'].map(u => `  <url><loc>${SITE}${u}</loc></url>`).join('\n')}\n</urlset>\n`)
    },
  }
}
