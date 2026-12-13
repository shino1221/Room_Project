import { ArrowUpRight, Building2, Check, CircleCheck, ClipboardCheck, Copy, MapPin } from 'lucide-react'
import { api } from './api.js'
import { amount, dateLabel, formatNumber, homes, riskItems } from './model.js'
import { useEffect, useRef, useState } from 'react'

const namedPlaces = { SW8:'전철역',BUS:'버스정류장',CS2:'편의점',MT1:'대형마트',HP8:'병원',PM9:'약국',SC4:'학교' }
const approvalDate = value => String(value || '').replace(/^(\d{4})(\d{2})(\d{2})$/,'$1.$2.$3') || '미확인'

function buildingAgeLabel(value) {
  const match = String(value || '').match(/^(\d{4})/)
  if (!match) return ''
  const year = Number(match[1])
  const nowYear = new Date().getFullYear()
  if (!year || year > nowYear) return ''
  const diff = nowYear - year
  return diff === 0 ? '올해 준공' : `약 ${diff}년 차`
}

function summarizeBuildings(items) {
  if (!items?.length) return null
  if (items.some(b => b.isViolation === true)) return '위반건축물 표기 있음'
  if (items.some(b => b.isViolation === false)) return '위반 표기 없음'
  return '대장 원문 확인 필요'
}

function nightScore(cctv, envValue) {
  if (!cctv) return null
  const nearest = cctv.points?.[0]?.distance ?? Infinity
  const cctvPts = nearest <= 100 ? 60 : nearest <= 200 ? 40 : nearest <= 300 ? 20 : 0

  if (!envValue) return cctvPts
  const convDist = (envValue.groups?.CS2?.items ?? envValue.reference?.CS2 ?? [])[0]?.distance ?? Infinity
  const stopDist = (envValue.stops?.items ?? envValue.reference?.BUS ?? [])[0]?.distance ?? Infinity
  const subwayDist = (envValue.groups?.SW8?.items ?? envValue.reference?.SW8 ?? [])[0]?.distance ?? Infinity
  const convPts = convDist <= 300 ? 20 : 0
  const transitPts = Math.min(stopDist, subwayDist) <= 300 ? 20 : 0

  return cctvPts + convPts + transitPts
}

function PriceMeter({ report, submitted }) {
  if (!report || report.score == null || !report.ratio) return null
  const pct = Math.max(0, Math.min(100, Math.round(report.ratio * 50)))
  const area = Number(submitted?.area)
  const fairTotal = area > 0 && report.median > 0 ? Math.round(report.median * area) : null
  const badge =
      report.ratio <= 0.85 ? '시세 대비 저렴한 편' :
          report.ratio <= 1.1 ? '주변 시세와 비슷한 수준' : '시세 대비 높은 편'

  return (
      <div style={{ marginTop: '12px', padding: '12px', borderRadius: '10px', background: '#faf7f2', border: '1px solid #e5dfd5' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '13px', fontWeight: 700, marginBottom: '8px' }}>
          <span>{badge}</span>
          <span>중앙값의 {formatNumber(report.ratio * 100)}%</span>
        </div>
        <div style={{ position: 'relative', height: '8px', borderRadius: '999px', background: 'linear-gradient(90deg, #16a34a 0%, #eab308 50%, #dc2626 100%)' }}>
          <div style={{
            position: 'absolute',
            top: '-3px',
            left: `calc(${pct}% - 7px)`,
            width: '14px',
            height: '14px',
            borderRadius: '50%',
            background: '#fff',
            border: '2.5px solid #251a14',
            boxShadow: '0 1px 3px rgba(0,0,0,0.25)'
          }} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: '#6b635b', marginTop: '6px' }}>
          <span>저렴</span>
          <span>중앙값(100%)</span>
          <span>높음(200%+)</span>
        </div>
        {fairTotal != null && (
            <p style={{ margin: '8px 0 0', fontSize: '12px', color: '#4b443d' }}>
              전용 {area}㎡ 기준 유사 거래 중앙 환산액: <strong>약 {amount(fairTotal)}</strong>
            </p>
        )}
      </div>
  )
}

function useResult(path, body, retryKey = 0) {
  const [result,setResult] = useState(null)
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    api(path,body,controller.signal).then(value => {
      if (!controller.signal.aborted) setResult({ path,body,retryKey,value })
    }).catch(err => {
      if (!controller.signal.aborted) setResult({ path,body,retryKey,error:err.message })
    })
    return () => controller.abort()
  },[path,body,retryKey])
  return result?.path===path && result.body===body && result.retryKey===retryKey ? result : {}
}

function Panel({ id,title,children,meta }) {
  return <section className="result-panel" id={id}>
    <div className="section-heading panel-heading"><h3>{title}</h3>{meta && <small>{meta}</small>}</div>
    {children}
  </section>
}

function Price({ submitted, submit, result, lookup }) {
  const [contract,setContract] = useState('월세')
  const report = result.value
  function run(e) {
    e.preventDefault()
    const data = Object.fromEntries(new FormData(e.currentTarget))
    submit({ ...data,rent:contract==='전세' ? 0 : data.rent,dong:lookup.dong,region:lookup.region })
  }
  return <Panel id="price" title="가격 경쟁력" meta="국토교통부 실거래가">
    <p className="panel-copy">매물에 나온 계약 조건을 입력하면 같은 동의 유사 거래와 비교합니다.</p>
    <form className="conditions" onSubmit={run}>
      <div className="field-grid">
        <label>계약 유형<select name="contract" value={contract} onChange={e => setContract(e.target.value)}><option>월세</option><option>전세</option></select></label>
        <label>주택 유형<select name="home">{homes.map(home => <option key={home}>{home}</option>)}</select></label>
        <label>전용면적 (㎡)<input type="number" name="area" min="0.01" step="any" required placeholder="예) 25"/></label>
        <label>보증금 (만 원)<input type="number" name="deposit" min={contract==='전세' ? '0.01':'0'} step="any" required placeholder="예) 500"/></label>
        {contract==='월세' && <label>월세 (만 원)<input type="number" name="rent" min="0.01" step="any" required placeholder="예) 45"/></label>}
      </div>
      <button className="secondary" type="submit">가격 점수 계산</button>
    </form>
    {submitted && <p className={result.error ? 'notice error':'notice'} role="status">
      {result.error || (!report ? '유사 실거래를 조회하고 있습니다.'
          : report.score==null ? '최근 '+report.months+'개월 조건에 맞는 실거래가 없습니다.'
              : (report.lowSample ? '표본 적어 참고용 · ' : '')+'유사 거래 '+report.count+'건 · '+submitted.contract+' ㎡당 중앙값 '+amount(report.median)+' · 이 집은 중앙값의 '+formatNumber(report.ratio*100)+'%')}
    </p>}

    <PriceMeter report={report} submitted={submitted} />
    {report?.rows.length>0 && <details className="detail"><summary>비교한 실거래 보기</summary><div className="table-wrap"><table>
      <thead><tr><th>계약일</th><th>전용면적</th><th>보증금</th><th>월세</th></tr></thead>
      <tbody>{report.rows.slice(0,15).map((row,i) => <tr key={i}><td>{row.date}</td><td>{row.area}㎡</td><td>{amount(row.deposit)}</td><td>{amount(row.rent)}</td></tr>)}</tbody>
    </table></div>{report.count>15 && <small>최근 거래 15건 표시</small>}</details>}
  </Panel>
}

function Contract({ building, buildingId, setBuildingId, onRetry }) {
  const rows = building.value?.items || []
  const preferred = rows.find(b => b.isViolation === true) || rows.find(b => b.isViolation === false) || rows[0] || null
  const selected = rows.find(b => b.id===buildingId) || preferred
  const age = buildingAgeLabel(selected?.approved)

  return <Panel id="contract" title="건물·계약 점검" meta="건축HUB · 정부24 · HUG">
    <div className="evidence">
      <h4><Building2 size={16}/> 건축물대장 조회 결과</h4>
      {!building.value ? (
          <div role="status">
            <p>
              {building.error
                  ? '현재 건축물대장 공공데이터 응답이 지연되고 있습니다. 다시 조회하거나 아래 원문에서 확인하세요.'
                  : '건물 정보를 조회하고 있습니다.'}
            </p>
            {building.error && (
                <button
                    type="button"
                    className="secondary"
                    onClick={onRetry}
                    style={{ marginTop: '8px' }}
                >
                  대장 다시 조회
                </button>
            )}
          </div>
      ) : !rows.length ? (
          <p>이 지번으로 등록된 건축물대장 요약 정보가 없습니다. 원문에서 확인하세요.</p>
      ) : (
          <>
            {rows.length>1 && (
                <label>동 선택 ({rows.length}개)
                  <select value={selected?.id || ''} onChange={e => setBuildingId(e.target.value)}>
                    {rows.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </label>
            )}
            {selected && (
                <>
                  <dl>
                    <div><dt>건물 주용도</dt><dd>{selected.purpose || '미확인'}</dd></div>
                    <div>
                      <dt>사용승인일</dt>
                      <dd>
                        {approvalDate(selected.approved)}
                        {age && <small style={{ display: 'block', color: '#6b635b' }}>{age}</small>}
                      </dd>
                    </div>
                    <div><dt>위반건축물 여부</dt><dd>{selected.violation || '미확인'}</dd></div>
                  </dl>
                  <small>공공 표제부에 위반 값이 비어 있는 건물이 있어, 호실별 내용은 대장 원문에서 한 번 더 확인하세요.</small>
                </>
            )}
          </>
      )}
    </div>

    <p className="panel-copy">API로 못 가져오는 항목입니다. 계약 전 아래 4가지만 대조하세요.</p>
    <div className="checks" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {riskItems.map(([id,name,description]) => (
          <div key={id} style={{ display: 'flex', flexDirection: 'column', gap: '2px', paddingTop: '8px', borderTop: '1px solid #ece5d8' }}>
            <strong style={{ fontSize: '14px' }}>{name}</strong>
            <small style={{ color: '#6b635b' }}>{description}</small>
          </div>
      ))}
    </div>

    <div className="links">
      <a href="https://www.gov.kr/mw/AA020InfoCappView.do?CappBizCD=15000000098" target="_blank" rel="noreferrer">건축물대장 원문 <ArrowUpRight size={13}/></a>
      <a href="https://www.iros.go.kr/" target="_blank" rel="noreferrer">인터넷등기소 <ArrowUpRight size={13}/></a>
      <a href="https://www.khug.or.kr/" target="_blank" rel="noreferrer">HUG <ArrowUpRight size={13}/></a>
    </div>
  </Panel>
}

function Access({ env, coords, fallbackStops = [] }) {
  return <Panel id="access" title="생활 접근성" meta="전철역 2km · 그 외 500m 기준">
    {!env.value ? <p className="notice" role="status">{env.error || (coords ? '주변 시설을 조회하고 있습니다.':'이 주소의 좌표 자료가 없어 주변 거리를 확인할 수 없습니다.')}</p> : <>
      {env.value.access.score==null && <p className="panel-copy">일부 자료를 받지 못했습니다. 공개 지도에서 확인되는 시설도 함께 표시합니다.</p>}
      <dl className="place-rows">
        {Object.entries(namedPlaces).map(([kind,name]) => {
          const serverStops = env.value.stops?.items?.length ? env.value.stops.items : (env.value.reference?.BUS?.length ? env.value.reference.BUS : fallbackStops)
          const first = kind==='BUS' ? serverStops?.[0] : (env.value.groups[kind]?.items ?? env.value.reference[kind])?.[0]
          return <div key={kind}><dt>{name}</dt><dd>{first ? <>{first.name}<small>{Math.round(first.distance)}m · {kind==='BUS' ? (env.value.stops?.items?.length ? 'TAGO/카카오' : '카카오 지도') : (env.value.groups[kind]?.items ? '카카오' : 'OpenStreetMap')}</small></>
              : (kind==='BUS' ? env.value.stops?.items : env.value.groups[kind]?.items) ? '반경 내 조회된 시설 없음':'자료 미확인'}</dd></div>
        })}
      </dl>
      <small>거리 기준 · {coords.source}</small>
    </>}
  </Panel>
}

function KakaoMap({ coords, cctv, env, fallbackStops = [] }) {
  const mapRef = useRef(null)

  useEffect(() => {
    if (!coords || !mapRef.current || !window.kakao?.maps) return

    window.kakao.maps.load(() => {
      const center = new window.kakao.maps.LatLng(coords.lat, coords.lon)
      const map = new window.kakao.maps.Map(mapRef.current, {
        center,
        level: 4
      })

      new window.kakao.maps.Circle({
        center,
        radius: 300,
        strokeWeight: 1,
        strokeColor: '#2563eb',
        strokeOpacity: 0.4,
        fillColor: '#3b82f6',
        fillOpacity: 0.06,
        map
      })

      const homeMarker = new window.kakao.maps.Marker({ position: center, map, zIndex: 10 })
      const info = new window.kakao.maps.InfoWindow({
        content: '<div style="padding:4px 8px;font-size:12px;font-weight:700;color:#251a14;">매물 위치</div>'
      })
      info.open(map, homeMarker)

      const cctvImg = new window.kakao.maps.MarkerImage(
              'https://t1.daumcdn.net/localimg/localimages/07/mapapidoc/markerStar.png',
              new window.kakao.maps.Size(24, 35)
          )

      ;(cctv?.points || []).forEach(p => {
        const pos = new window.kakao.maps.LatLng(p.lat, p.lon)
        const marker = new window.kakao.maps.Marker({
          position: pos,
          map,
          image: cctvImg,
          title: `생활방범 CCTV (${Math.round(p.distance)}m)`
        })
        const cctvInfo = new window.kakao.maps.InfoWindow({
          content: `<div style="padding:3px 7px;font-size:11px;color:#1d4ed8;">CCTV · 약 ${Math.round(p.distance)}m</div>`
        })
        window.kakao.maps.event.addListener(marker, 'mouseover', () => cctvInfo.open(map, marker))
        window.kakao.maps.event.addListener(marker, 'mouseout', () => cctvInfo.close())
      })

      if (env?.value) {
        Object.entries(namedPlaces).forEach(([kind, label]) => {
          const live = kind === 'BUS'
              ? { items: env.value.stops?.items?.length ? env.value.stops.items : fallbackStops }
              : env.value.groups?.[kind]
          const first = (live?.items ?? env.value.reference?.[kind])?.[0]
          if (!first?.lat || !first?.lon) return

          const pos = new window.kakao.maps.LatLng(first.lat, first.lon)
          const isTransport = kind === 'SW8' || kind === 'BUS'
          const bgColor = isTransport ? '#0f766e' : '#4b5563'

          const overlay = new window.kakao.maps.CustomOverlay({
            position: pos,
            yAnchor: 1.2,
            content: `<div style="background:${bgColor};color:#fff;padding:3px 7px;border-radius:12px;font-size:11px;font-weight:600;box-shadow:0 2px 4px rgba(0,0,0,0.2);white-space:nowrap;">
              ${label} · ${Math.round(first.distance)}m
            </div>`
          })
          overlay.setMap(map)
        })
      }
    })
  }, [coords, cctv, env, fallbackStops])

  if (!coords) return null
  return (
      <div style={{ margin: '14px 0' }}>
        <div
            ref={mapRef}
            style={{ width: '100%', height: '340px', borderRadius: '10px', border: '1px solid #e5dfd5' }}
        />
        <small style={{ display: 'block', marginTop: '6px', color: '#6b635b' }}>
          기본 핀: 매물 위치 · 파란 원: 반경 300m · 노란 별: 생활방범 CCTV · 배지: 주요 교통·편의시설
        </small>
      </div>
  )
}

function Night({ env, coords, fallbackStops = [] }) {
  const cctv = env.value?.cctv
  const nearest = cctv?.points[0]
  const date = nearest?.date || cctv?.date
  const score = nightScore(cctv, env.value)
  const cctvStatus = env.value ? 'CCTV 자료를 읽을 수 없습니다.' : coords
      ? 'CCTV 거리를 확인하고 있습니다.' : '주소 좌표를 확인할 수 없어 CCTV 거리를 보류합니다.'
  return <Panel id="night" title="귀갓길 환경" meta="CCTV · 주변 거점">
    {cctv ? <p className="notice">{nearest ? '가장 가까운 생활방범 CCTV 약 '+Math.round(nearest.distance)+'m':'자료상 300m 이내 생활방범 CCTV 0곳'} {score != null && <span className="inline-point">{score}점</span>}<small>{cctv.source}{date && ' · '+date+' 기준'}</small></p>
        : <p className="notice">{env.error || cctvStatus}</p>}
    <KakaoMap cctv={cctv} coords={coords} env={env} fallbackStops={fallbackStops} />
  </Panel>
}

export default function Inspection({ lookup,criteria }) {
  const [submitted,submit] = useState(null)
  const [buildingId,setBuildingId] = useState('')
  const [buildingRetry,setBuildingRetry] = useState(0)
  const [copied,setCopied] = useState(false)
  const [fallbackStops,setFallbackStops] = useState([])

  useEffect(() => {
    setBuildingId('')
    setBuildingRetry(0)
    setCopied(false)
    setFallbackStops([])
    submit(null)
  }, [lookup.name, lookup.jibun])

  const { coords } = lookup
  const building = useResult('building',lookup.parcel,buildingRetry)
  const env = useResult(coords ? 'environment?lat='+coords.lat+'&lon='+coords.lon : null)
  const price = useResult(submitted ? 'price':null,submitted)
  const nearby = env.value

  useEffect(() => {
    if (!coords || !nearby || nearby.stops?.items?.length || !window.kakao?.maps?.services) return
    window.kakao.maps.load(() => {
      const ps = new window.kakao.maps.services.Places()
      const loc = new window.kakao.maps.LatLng(coords.lat, coords.lon)
      ps.keywordSearch('버스정류장', (data, status) => {
        if (status === window.kakao.maps.services.Status.OK && data?.length) {
          const mapped = data.map(item => ({
            name: item.place_name,
            distance: Number(item.distance) || 0,
            lat: Number(item.y),
            lon: Number(item.x)
          })).sort((a, b) => a.distance - b.distance)
          setFallbackStops(mapped)
        }
      }, { location: loc, radius: 1500, sort: window.kakao.maps.services.SortBy.DISTANCE })
    })
  }, [coords, nearby])

  const nScore = nightScore(nearby?.cctv, nearby)
  const items = building.value?.items || []
  const picked = items.find(b => b.id === buildingId)
  const buildingSummary = picked
      ? (picked.isViolation === true ? '위반건축물 표기 있음' : picked.isViolation === false ? '위반 표기 없음' : '대장 원문 확인 필요')
      : summarizeBuildings(items) || (building.error ? '서류 대조 필요' : '대장 조회 중')
  const scores = [price.value?.score, null, nearby?.access.score, nScore]
  const details = [
    price.value ? '유사 거래 '+price.value.count+'건' : price.error ? '실거래 조회 실패' : submitted ? '실거래 조회 중' : '계약 조건 입력 필요',
    items.length > 1 ? `조회된 ${items.length}개 동 기준 · 서류 4항목 별도` : '등기·HUG·대장 확인 항목 4가지',
    nearby && nearby.access.score==null ? '일부 시설 자료 미확인'
        : nearby?.access.score!=null ? '교통 '+nearby.access.transport+'점 · 생활시설 '+nearby.access.daily+'점'
            : env.error ? '주변 자료 조회 실패' : coords ? '주변 시설 확인 중' : '좌표 자료 미확인',
    nScore!=null ? 'CCTV · 300m 생활 거점 반영'
        : env.error || nearby ? 'CCTV 조회 실패' : coords ? 'CCTV 확인 중' : '좌표 자료 미확인',
  ]
  const partial = [null, buildingSummary, nearby?.access.observed ? nearby.access.observed+'점 확인' : null, null]

  const isViolation = picked ? picked.isViolation === true : items.some(b => b.isViolation === true)
  const numericScores = [price.value?.score, nearby?.access.score, nScore].filter(s => typeof s === 'number')
  const rawTotal = numericScores.length
      ? Math.round(numericScores.reduce((acc, cur) => acc + cur, 0) / numericScores.length)
      : null
  const totalScore = rawTotal != null ? Math.max(0, rawTotal - (isViolation ? 15 : 0)) : null
  const totalGrade =
      totalScore == null ? null :
          totalScore >= 80 ? { label: '전반적 양호', color: '#15803d', bg: '#f0fdf4', border: '#bbf7d0' } :
              totalScore >= 60 ? { label: '무난한 수준', color: '#a16207', bg: '#fefce8', border: '#fef08a' } :
                  { label: '조건 꼼꼼히 확인', color: '#b91c1c', bg: '#fef2f2', border: '#fecaca' }

  function copySummary() {
    const nearestCctv = nearby?.cctv?.points?.[0]
    const lines = [
      `[안방 매물 점검 요약]`,
      `주소: ${lookup.name}${lookup.jibun !== lookup.name ? ` (${lookup.jibun})` : ''}`,
      `종합 점검 점수: ${totalScore != null ? `${totalScore}점 (${totalGrade.label})` : '산출 중'}`,
      `가격 경쟁력: ${price.value?.score != null ? `${price.value.score}점 (중앙값의 ${formatNumber(price.value.ratio * 100)}%)` : '조건 미입력'}`,
      `건물·계약: ${buildingSummary}`,
      `생활 접근성: ${nearby?.access.score != null ? `${nearby.access.score}점` : nearby?.access.observed ? `${nearby.access.observed}점 확인` : '확인 중'}`,
      `귀갓길 환경: ${nScore != null ? `${nScore}점${nearestCctv ? ` (최근접 CCTV 약 ${Math.round(nearestCctv.distance)}m)` : ''}` : '확인 중'}`,
    ]
    navigator.clipboard?.writeText(lines.join('\n')).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }

  return <>
    <div className="result-address">
      <div>
        <span className="status-label"><CircleCheck size={15}/> 주소 확인</span>
        <h2>{lookup.name}</h2>
        {lookup.jibun!==lookup.name && <p><MapPin size={15}/>{lookup.jibun}</p>}
      </div>
      <small>{lookup.source}{lookup.sourceDate && <><br/>{dateLabel(lookup.sourceDate)} 기준</>}</small>
    </div>

    <div style={{
      margin: '16px 0 20px',
      padding: '18px 20px',
      borderRadius: '14px',
      background: totalGrade ? totalGrade.bg : '#faf7f2',
      border: `1px solid ${totalGrade ? totalGrade.border : '#e5dfd5'}`,
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: '16px',
      flexWrap: 'wrap'
    }}>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
          <strong style={{ fontSize: '15px', color: '#251a14' }}>안방 종합 점검 점수</strong>
          {totalGrade && (
              <span style={{
                fontSize: '12px',
                fontWeight: 700,
                padding: '2px 8px',
                borderRadius: '999px',
                background: '#fff',
                color: totalGrade.color,
                border: `1px solid ${totalGrade.border}`
              }}>
                {totalGrade.label}
              </span>
          )}
        </div>
        <p style={{ margin: 0, fontSize: '13px', color: '#5c5349' }}>
          {totalScore == null
              ? '주변 시설과 CCTV 정보를 불러오는 중입니다.'
              : `점수 산출 ${numericScores.length}개 항목 평균${isViolation ? ' · 위반건축물 표기 감점(-15점) 반영' : ''}${price.value?.score == null ? ' (가격 조건 입력 시 최종 반영)' : ''}`}
        </p>
      </div>
      <div style={{ textAlign: 'right' }}>
        <strong style={{ fontSize: '30px', lineHeight: 1, color: totalGrade ? totalGrade.color : '#251a14' }}>
          {totalScore != null ? `${totalScore}점` : '-'}
        </strong>
        <small style={{ display: 'block', marginTop: '4px', fontSize: '11px', color: '#6b635b' }}>
          100점 만점 기준
        </small>
      </div>
    </div>

    <div className="section-heading score-heading" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
        <h2>항목별 점검 결과</h2><small>100점 기준</small>
      </div>
      <button
          type="button"
          className="secondary"
          onClick={copySummary}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 12px', fontSize: '13px' }}
      >
        {copied ? <><Check size={14}/> 복사됨</> : <><Copy size={14}/> 요약 복사</>}
      </button>
    </div>
    <div className="score-grid" aria-label="점검 점수">
      {criteria.map(({id,title,icon:Icon},i) => <a href={'#'+id} className="score-card" key={id}>
        <span className="tile-icon"><Icon size={19}/></span><span>{title}</span>
        <strong className={scores[i]==null && !partial[i] ? 'pending':''}>{scores[i]==null ? partial[i] || '점수 보류' : scores[i]+'점'}</strong>
        <small>{details[i]}</small><ArrowUpRight size={15} className="score-arrow"/>
      </a>)}
    </div>
    <div className="report-panels">
      <Price submitted={submitted} submit={submit} result={price} lookup={lookup}/>
      <Contract
          building={building}
          buildingId={buildingId}
          setBuildingId={setBuildingId}
          onRetry={() => setBuildingRetry(n => n + 1)}
      />
      <Access env={env} coords={coords} fallbackStops={fallbackStops}/>
      <Night env={env} coords={coords} fallbackStops={fallbackStops}/>
    </div>
    <div className="attribution"><ClipboardCheck size={14}/> 조회 자료 및 확인 안내 기준 <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap 기여자</a></div>
  </>
}
