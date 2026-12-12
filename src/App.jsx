import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, BadgeCheck, BarChart3, CircleHelp, House, MapPin, Moon, Search, ShieldCheck, TrainFront, X } from 'lucide-react'
import { api } from './api.js'
import Inspection from './Inspection.jsx'

const criteria = [
  { id:'price',title:'가격 경쟁력',icon:BarChart3,short:'같은 동의 유사 실거래와 비교',detail:'같은 법정동·주택 유형·계약 방식에서 면적이 ±20%인 거래를 비교합니다. 월세는 보증금도 ±20%로 맞춥니다. 최근 6개월에 거래가 5건 미만이면 12개월로 넓힙니다. ㎡당 가격이 거래 중앙값의 90%·95%·105%·110% 이하일 때 순서대로 100·80·60·40점, 110%를 넘으면 20점입니다.' },
  { id:'contract',title:'계약 위험 신호',icon:ShieldCheck,short:'건축물대장과 보증금 관련 서류 확인',detail:'임대 권한 불일치, 미해결 권리 문제, HUG 상담에서 확인한 보증금 회수 우려, 위반건축물 표기를 확인합니다. 각 신호는 25점입니다. 확인할 서류가 남아 있으면 합계를 보류합니다.' },
  { id:'access',title:'생활 접근성',icon:TrainFront,short:'전철역·정류장·생활시설까지의 거리',detail:'500m 안 전철역은 60점입니다. 전철역이 없으면 버스정류장 거리에 따라 40점(300m 이내), 20점(500m 이내)을 줍니다. 편의점·대형마트·병원·약국은 각각 500m 안에 있으면 10점입니다.' },
  { id:'night',title:'귀갓길 환경',icon:Moon,short:'생활방범 CCTV와 300m 내 생활 거점 거리',detail:'생활방범 CCTV가 100m 이내이면 60점, 200m 이내이면 40점, 300m 이내이면 20점입니다. 300m 이내 편의점(20점)과 버스정류장·전철역(20점) 여부를 합산해 100점 만점으로 계산합니다.' },
]

const historyKey = 'anbang.recentSearches'

function readHistory() {
  try {
    const saved = JSON.parse(localStorage.getItem(historyKey))
    if (!Array.isArray(saved)) return []

    const addresses = saved.filter(value => typeof value === 'string' && value.trim() && value.length <= 150)
    return [...new Set(addresses.map(value => value.trim()))].slice(0, 10)
  } catch {
    return []
  }
}

export default function App() {
  const [address,setAddress] = useState('')
  const [history,setHistory] = useState(readHistory)
  const [historyError,setHistoryError] = useState('')
  const [candidates,setCandidates] = useState([])
  const [lookup,setLookup] = useState(null)
  const [loading,setLoading] = useState(false)
  const [searchingList,setSearchingList] = useState(false)
  const [error,setError] = useState('')
  const request = useRef(null), autoRequest = useRef(null), dialog = useRef(null), results = useRef(null)
  const historyRef = useRef(history)
  const autoTimer = useRef(null)
  const skipAutoRef = useRef(false)

  useEffect(() => () => {
    request.current?.abort()
    autoRequest.current?.abort()
  },[])

  useEffect(() => {
    const syncHistory = event => {
      if (event.key === historyKey || event.key === null) {
        historyRef.current = readHistory()
        setHistory(historyRef.current)
      }
    }
    window.addEventListener('storage', syncHistory)
    return () => window.removeEventListener('storage', syncHistory)
  },[])

  useEffect(() => {
    if (skipAutoRef.current) {
      skipAutoRef.current = false
      return
    }
    const value = address.trim()
    if (!value) {
      autoRequest.current?.abort()
      setCandidates([])
      setSearchingList(false)
      return
    }

    autoTimer.current = setTimeout(async () => {
      autoRequest.current?.abort()
      const controller = new AbortController()
      autoRequest.current = controller
      setSearchingList(true)
      try {
        const data = await api('address', { address: value, autocomplete: true }, controller.signal)
        if (!controller.signal.aborted && Array.isArray(data?.candidates)) {
          setCandidates(data.candidates)
          if (data.candidates.length > 0) setError('')
        }
      } catch {
        // 자동완성 일시 오류 무시
      } finally {
        if (!controller.signal.aborted) setSearchingList(false)
      }
    }, 300)

    return () => {
      clearTimeout(autoTimer.current)
      autoRequest.current?.abort()
    }
  }, [address])

  function updateHistory(next) {
    historyRef.current = next
    setHistory(next)
    try {
      if (next.length) localStorage.setItem(historyKey, JSON.stringify(next))
      else localStorage.removeItem(historyKey)
      setHistoryError('')
    } catch {
      setHistoryError('브라우저 저장소를 사용할 수 없어 기록 변경이 이번 탭에만 적용됩니다.')
    }
  }

  function showResult(data) {
    setLookup(data)
    const value = data.name.replace(/\s*\([^)]*\)\s*$/, '').trim()
    updateHistory([value, ...historyRef.current.filter(item => item !== value)].slice(0, 10))
    requestAnimationFrame(() => results.current?.focus({preventScroll:true}))
  }

  async function searchAddress(value) {
    if (!value) {
      setError('도로명주소 또는 지번을 입력하세요.')
      return
    }
    clearTimeout(autoTimer.current)
    autoRequest.current?.abort()
    setSearchingList(false)
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    setCandidates([])
    setLookup(null)
    try {
      const data = await api('address',{address:value},controller.signal)
      if (controller.signal.aborted) return
      if (Array.isArray(data?.candidates) && data.candidates.length > 0) {
        setCandidates(data.candidates)
      } else {
        showResult(data)
      }
    } catch(err) {
      if (!controller.signal.aborted) setError(err.message)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  function check(e) {
    e.preventDefault()
    searchAddress(address.trim())
  }

  function searchHistory(value) {
    // 기록에는 주소만 저장하고 점검 자료는 다시 조회한다.
    skipAutoRef.current = address !== value
    setAddress(value)
    searchAddress(value)
  }

  function selectCandidate(item) {
    skipAutoRef.current = address !== item.queryValue
    clearTimeout(autoTimer.current)
    autoRequest.current?.abort()
    request.current?.abort()
    setLoading(false)
    setSearchingList(false)
    setAddress(item.queryValue)
    setCandidates([])
    setError('')
    showResult(item.lookup)
  }

  return <>
    <header className="site-header" id="top"><div className="shell site-bar">
      <a className="brand" href="./"><span className="brand-mark"><House size={19}/></span>안방</a>
      <button className="criterion-link" onClick={() => dialog.current.showModal()}><CircleHelp size={17}/> 점검 기준</button>
    </div></header>
    <main>
      <section className={'hero'+(lookup ? ' compact':'')} style={{ overflow: 'visible', position: 'relative', zIndex: 20 }}><div className="shell hero-layout" style={{ overflow: 'visible' }}>
        <div className="hero-copy" hidden={Boolean(lookup)}>
          <span className="region-label"><MapPin size={15}/> 천안 전월세 점검</span>
          <h1>계약 전,<br/>주소부터 점검.</h1>
          <p>찾아둔 집의 주소를 입력하세요.<br className="desktop-break"/> 시세와 계약, 주변 환경을 한곳에서 살펴볼 수 있습니다.</p>
        </div>
        {!lookup && <div className="door-art" aria-hidden="true"><div className="wood-frame"><div className="door-leaf"><div className="door-window"/><i/></div></div><div className="door-shadow"/></div>}
        <div className="address-area" style={{ position: 'relative' }}>
          <form onSubmit={check} className="address-form">
            <label htmlFor="address">매물 주소</label>
            <div className={'address-input'+(error ? ' invalid':'')}>
              <MapPin size={21}/>
              <input id="address" type="search" autoComplete="off" maxLength={150} value={address} onChange={e => { setAddress(e.target.value); if (error) setError('') }} placeholder="예) 두정동 또는 두정로 146" aria-describedby={error ? 'lookup-error':'address-hint'}/>
              <button className="primary" type="submit" disabled={loading}><Search size={17}/>{loading ? '주소 확인 중':'주소 점검'}</button>
            </div>
          </form>
          {error ? <p className="lookup-error" id="lookup-error" role="alert">{error}</p> : <p className="coverage" id="address-hint">{searchingList ? '주변 매물 주소를 불러오는 중...' : '천안 전 지역 읍·면·동'}</p>}
          {candidates.length > 0 && (
              <div
                  style={{
                    position: 'absolute',
                    top: '100%',
                    left: 0,
                    right: 0,
                    zIndex: 9999,
                    marginTop: '8px',
                    backgroundColor: '#fffdf9',
                    borderRadius: '14px',
                    border: '1px solid #d6cbb9',
                    boxShadow: '0 14px 32px rgba(37, 26, 20, 0.28)',
                    overflow: 'hidden'
                  }}
              >

              <div style={{ padding: '8px 14px', backgroundColor: '#f5efe6', borderBottom: '1px solid #e6ddd0', fontSize: '12px', color: '#6b635b', fontWeight: 600 }}>
                  검색 결과 {candidates.length}건 · 주소를 선택하세요
                </div>
                <ul
                    role="listbox"
                    aria-label="주소 검색 결과"
                    style={{
                      listStyle: 'none',
                      margin: 0,
                      padding: '6px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '4px',
                      maxHeight: '340px',
                      overflowY: 'auto'
                    }}
                >
                  {candidates.map((item, idx) => (
                      <li key={idx}>
                        <button
                            type="button"
                            onClick={() => selectCandidate(item)}
                            style={{
                              width: '100%',
                              textAlign: 'left',
                              padding: '10px 14px',
                              border: 'none',
                              borderRadius: '10px',
                              backgroundColor: 'transparent',
                              cursor: 'pointer',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '2px',
                              transition: 'background-color 0.15s'
                            }}
                            onMouseEnter={e => { e.currentTarget.style.backgroundColor = '#f3ede2' }}
                            onMouseLeave={e => { e.currentTarget.style.backgroundColor = 'transparent' }}
                        >
                          <strong style={{ fontSize: '14px', color: '#251a14', fontWeight: 700 }}>{item.label}</strong>
                          <small style={{ fontSize: '12px', color: '#6b635b' }}>{item.subLabel}</small>
                        </button>
                      </li>
                  ))}
                </ul>
              </div>
          )}
        </div>
        {(history.length > 0 || historyError) && <section className="recent-searches" aria-label="최근 검색">
          {history.length > 0 && <>
            <div className="history-heading">
              <h2>최근 검색</h2>
              <button type="button" className="history-clear" onClick={() => updateHistory([])}>전체 기록 삭제</button>
            </div>
            <ul className="history-list">
              {history.map(value => <li key={value}>
                <button type="button" className="history-address" onClick={() => searchHistory(value)}>{value}</button>
                <button type="button" className="history-delete" aria-label={value+' 검색 기록 삭제'} onClick={() => updateHistory(history.filter(item => item !== value))}>
                  <X size={16} aria-hidden="true"/>
                </button>
              </li>)}
            </ul>
          </>}
          {historyError && <p className="history-error" role="status">{historyError}</p>}
        </section>}
      </div></section>
      {lookup ? <section className="shell report-wrap" ref={results} tabIndex={-1} aria-label="주소 점검 결과">
        <Inspection key={lookup.name} lookup={lookup} criteria={criteria}/>
      </section> : <section className="shell overview" aria-labelledby="overview-title">
        <div className="section-heading">
          <div><h2 id="overview-title">무엇을 확인하나요?</h2><p>네 항목은 각각의 근거와 점수로 표시합니다.</p></div>
        </div>
        <div className="score-grid">
          {criteria.map(({id,title,icon:Icon,short}) => <article className="intro-card" key={id}><span className="tile-icon"><Icon size={21}/></span><h3>{title}</h3><p>{short}</p></article>)}
        </div>
      </section>}
    </main>
    <footer className="shell site-footer"><span><House size={14}/> 안방</span><span>천안 전월세 점검</span></footer>
    <dialog ref={dialog} className="criteria-dialog" aria-labelledby="criteria-title" onClick={e => { if (e.target===dialog.current) dialog.current.close() }}>
      <div className="dialog-inner">
        <div className="section-heading"><h2 id="criteria-title"><BadgeCheck size={22}/> 점검 기준</h2><button className="icon-button" aria-label="닫기" onClick={() => dialog.current.close()}><X size={20}/></button></div>
        {criteria.map(({id,title,detail}) => <section key={id}><h3>{title}</h3><p>{detail}</p></section>)}
        <a className="source-link" href="https://www.data.go.kr/" target="_blank" rel="noreferrer">공공데이터포털 <ArrowUpRight size={13}/></a>
      </div>
    </dialog>
  </>
}
