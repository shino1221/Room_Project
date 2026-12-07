import { XMLParser } from 'fast-xml-parser'
import { accessibility, distance, nearbyCctv } from './environmentService.js'
import { fromPostOffice, buildAddress, supportedCode, nearbyReference } from './addressData.js'

const xml = new XMLParser({ parseTagValue:false, trimValues:true })
const monthCache = new Map()
const categories = ['SW8','CS2','MT1','HP8','PM9','SC4']
const list = value => value ? (Array.isArray(value) ? value : [value]) : []

async function request(url, headers, retries = 1) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(9500) })
      if ([401, 403].includes(response.status)) {
        throw new Error('제공처에서 인증 또는 이용 권한을 확인하지 못했습니다.')
      }
      if (!response.ok) {
        if (attempt < retries && response.status >= 500) {
          await new Promise(r => setTimeout(r, 600))
          continue
        }
        throw new Error('제공처 응답 오류 (' + response.status + ')')
      }
      return await response.text()
    } catch (err) {
      if (attempt < retries && !/인증|이용 권한/.test(err.message)) {
        await new Promise(r => setTimeout(r, 600))
        continue
      }
      if (/인증|이용 권한|응답 오류/.test(err.message)) throw err
      throw new Error('제공처에 연결하지 못했습니다. 잠시 후 다시 조회하세요.')
    }
  }
}


async function publicRows(service, params, key, size = 500) {
  if (!key) throw new Error('서버에 공공데이터 인증키가 설정되지 않았습니다.')
  const url = new URL('https://apis.data.go.kr/1613000/' + service)
  const rows = []
  url.search = new URLSearchParams({ ...params, serviceKey:decodeURIComponent(key), numOfRows:size })
  for (let page=1; ; page++) {
    url.searchParams.set('pageNo',page)
    const raw = (await request(url)).trim()
    let payload
    try { payload = raw.startsWith('{') ? JSON.parse(raw) : xml.parse(raw) }
    catch { throw new Error('공공데이터 응답을 읽을 수 없습니다.') }
    const result = payload.response
    const code = String(result?.header?.resultCode ?? payload.OpenAPI_ServiceResponse?.cmmMsgHeader?.returnReasonCode ?? '')
    if (['03','3'].includes(code)) return rows
    if (!/^0+$/.test(code) || !result?.body) throw new Error('공공데이터 조회에 실패했습니다. 서비스 승인 상태를 확인하세요.' + (/^\d{1,3}$/.test(code) ? ' (' + code + ')' : ''))
    const items = list(result.body.items?.item)
    const total = Number(result.body.totalCount)
    rows.push(...items)
    if (!Number.isFinite(total) || total < 0) throw new Error('제공처의 전체 건수를 확인할 수 없습니다.')
    if (rows.length >= total) return rows
    if (!items.length || page >= 50) throw new Error('제공처 자료의 일부만 수신했습니다.')
  }
}

async function kakao(path, params) {
  if (!process.env.KAKAO_REST_KEY) throw new Error('서버에 카카오 REST 키가 설정되지 않았습니다.')
  const url = new URL('https://dapi.kakao.com/v2/local/' + path + '.json')
  url.search = new URLSearchParams(params)
  const data = JSON.parse(await request(url,{ Authorization:'KakaoAK ' + process.env.KAKAO_REST_KEY }))
  if (!Array.isArray(data.documents)) throw new Error('카카오 응답을 읽을 수 없습니다.')
  return data.documents
}

function toCandidateFromDoc(doc) {
  const a = doc.address
  const r = doc.road_address
  const lat = Number(doc.y), lon = Number(doc.x)
  const coords = lat>=36.5 && lat<=37.1 && lon>=126.9 && lon<=127.5 ? { lat, lon, source:'카카오 주소 검색' } : null

  if (a && supportedCode(a.b_code) && a.main_address_no) {
    const lot = (a.mountain_yn === 'Y' ? '산' : '') + a.main_address_no + (a.sub_address_no ? '-'+a.sub_address_no : '')
    const road = r && [r.road_name, r.main_building_no + (r.sub_building_no ? '-'+r.sub_building_no : '')].filter(Boolean).join(' ')
    const eupMyeon = a.region_3depth_h_name && /[읍면]$/.test(a.region_3depth_h_name) ? a.region_3depth_h_name : ''
    const dongName = a.region_3depth_name?.startsWith(eupMyeon) ? a.region_3depth_name : [eupMyeon, a.region_3depth_name].filter(Boolean).join(' ')
    const built = buildAddress(a.b_code, lot, road, dongName)
    return {
      label: doc.road_address?.address_name || doc.address_name,
      subLabel: [dongName, lot, r?.building_name].filter(Boolean).join(' · '),
      queryValue: doc.road_address?.address_name || doc.address_name,
      lookup: { ...built, coords, source:'카카오 주소 검색' }
    }
  }

  const fullName = doc.address_name || ''
  if (!/천안시/.test(fullName)) return null
  const dongMatch = fullName.match(/([가-힣0-9]+(?:동|읍|면|리))(?:\s|$)/)?.[1] || ''
  const region = /동남구/.test(fullName) ? '44131' : '44133'
  return {
    label: doc.place_name ? `${doc.place_name}` : fullName,
    subLabel: fullName,
    queryValue: fullName,
    lookup: {
      name: doc.place_name ? `${fullName} (${doc.place_name})` : fullName,
      jibun: fullName,
      dong: dongMatch,
      region,
      parcel: null,
      coords,
      source: '카카오 지역 검색'
    }
  }
}

export async function resolveAddress(address, isAutocomplete = false) {
  const trimmed = address.trim()
  const cheonanQuery = /천안/.test(trimmed) ? trimmed : `충남 천안시 ${trimmed}`
  const local = fromPostOffice(trimmed)
  if (!isAutocomplete && local?.coords && !local?.ambiguous) return local

  try {
    const docs = await kakao('search/address',{ query:local?.name || cheonanQuery, page:1, size:15 })
    const matches = docs.filter(d => {
      const a = d.address
      return a && supportedCode(a.b_code) && a.main_address_no && ['ROAD_ADDR','REGION_ADDR'].includes(d.address_type)
    })

    // 버튼 클릭 시 정확히 1건 매칭되면 바로 점검 화면으로 이동
    if (!isAutocomplete && matches.length === 1) {
      const d=matches[0], a=d.address
      const lot=(a.mountain_yn === 'Y' ? '산' : '') + a.main_address_no + (a.sub_address_no ? '-'+a.sub_address_no : '')
      const road=d.road_address && [d.road_address.road_name,d.road_address.main_building_no+(d.road_address.sub_building_no ? '-'+d.road_address.sub_building_no:'')].join(' ')
      const eupMyeon = a.region_3depth_h_name && /[읍면]$/.test(a.region_3depth_h_name) ? a.region_3depth_h_name : ''
      const dongName = a.region_3depth_name?.startsWith(eupMyeon) ? a.region_3depth_name : [eupMyeon, a.region_3depth_name].filter(Boolean).join(' ')
      const result=buildAddress(a.b_code,lot,road,dongName)
      if (local && JSON.stringify(local.parcel)!==JSON.stringify(result.parcel)) return local
      const lat=Number(d.y),lon=Number(d.x)
      const coords=lat>=36.5 && lat<=37.1 && lon>=126.9 && lon<=127.5 ? {lat,lon,source:'카카오 주소 검색'} : null
      return local ? { ...local,coords } : { ...result,coords,source:'카카오 주소 검색' }
    }

    // "두정동 서" 처럼 [동/읍/면 + 뒤따르는 건물명 일부] 패턴 분리
    const partMatch = trimmed.match(/^(?:(?:충청남도|충남)\s*)?(?:천안시?\s*)?(?:(?:서북구|동남구)\s*)?([가-힣0-9]+(?:동|읍|면|리))\s+(.+)$/)
    const areaOnly = partMatch ? partMatch[1] : (trimmed.match(/([가-힣0-9]+(?:동|읍|면|리))$/)?.[1] || '')
    const nameFilter = partMatch ? partMatch[2].replace(/\s+/g, '') : ''

    // 카카오 키워드 검색을 병렬로 여러 갈래 호출해 최대 30개 후보 수집
    const queries = partMatch
        ? [`충남 천안시 ${areaOnly} ${partMatch[2]}`, `충남 천안시 ${areaOnly} ${partMatch[2]} 빌라`, `충남 천안시 ${areaOnly} ${partMatch[2]} 원룸`]
        : areaOnly
            ? [`${cheonanQuery} 원룸`, `${cheonanQuery} 아파트`, `${cheonanQuery} 빌라`]
            : [cheonanQuery, `${cheonanQuery} 빌라`, `${cheonanQuery} 원룸`]

    const keywordResults = await Promise.all(
        queries.map(q => kakao('search/keyword',{ query:q, page:1, size:15 }).catch(() => []))
    )

    const seen = new Set()
    const rawKeywordDocs = []
    for (const group of keywordResults) {
      for (const d of group) {
        const addrText = d.road_address_name || d.address_name || ''
        if (!/천안시/.test(addrText)) continue
        const key = `${d.place_name}|${addrText}`
        if (seen.has(key)) continue
        if (nameFilter && !(d.place_name || '').replace(/\s+/g,'').includes(nameFilter) && !addrText.replace(/\s+/g,'').includes(nameFilter)) continue
        seen.add(key)
        rawKeywordDocs.push(d)
        if (rawKeywordDocs.length >= 30) break
      }
      if (rawKeywordDocs.length >= 30) break
    }

    // 상위 후보들의 상세 지번/도로명 좌표를 병렬로 한 번에 변환 (속도 최적화)
    const converted = await Promise.all(
        rawKeywordDocs.map(async (d) => {
          const addrText = d.road_address_name || d.address_name || ''
          const detail = await kakao('search/address',{ query:addrText, page:1, size:1 }).catch(() => [])
          if (detail[0]) {
            return toCandidateFromDoc({
              ...detail[0],
              road_address: detail[0].road_address
                  ? { ...detail[0].road_address, building_name: d.place_name }
                  : null
            })
          }
          return toCandidateFromDoc({ place_name: d.place_name, address_name: addrText, y: d.y, x: d.x })
        })
    )

    const mergedCandidates = converted.filter(Boolean)

    // 도로명/지번 직접 입력 시의 주소 검색 결과도 함께 포함
    if (!areaOnly) {
      for (const d of docs) {
        if (mergedCandidates.length >= 30) break
        const c = toCandidateFromDoc(d)
        if (c && !mergedCandidates.some(m => m.queryValue === c.queryValue && m.subLabel === c.subLabel)) {
          mergedCandidates.push(c)
        }
      }
    }

    if (mergedCandidates.length > 0) {
      return { candidates: mergedCandidates.slice(0, 30) }
    }

    if (isAutocomplete) return { candidates: [] }
    if (local) return local
    throw Object.assign(new Error('천안시 주소를 찾지 못했습니다. 동·읍·면 또는 건물명을 확인하세요.'),{ status:422 })
  } catch (err) {
    if (isAutocomplete) return { candidates: [] }
    if (local) return local
    if (err.status) throw err
    throw Object.assign(new Error('천안시 주소를 찾지 못했습니다. 천안시의 동·읍·면 또는 도로명·지번을 확인하세요.'),{ status:422 })
  }
}

const safeResult = async operation => {
  try { return { items:await operation() } }
  catch (err) { return { error:err.message } }
}

export async function getBuildings(parcel) {
  if (!parcel) return { items:[], checked:new Date().toISOString() }
  const titles = await publicRows('BldRgstHubService/getBrTitleInfo',{ ...parcel,_type:'json' },process.env.BUILDING_KEY,10)
  return { items:titles.map((t,i) => {
      const flag = String(t.vltnBldYn ?? '').trim()
      const isViolation = flag === '1' || flag.toUpperCase() === 'Y' ? true : false
      const violation = isViolation
          ? '위반건축물 표기 있음'
          : (flag === '0' || flag.toUpperCase() === 'N' ? '표기 없음 (정상)' : '표기 없음 (대장 미기재)')
      return {
        id:String(t.mgmBldrgstPk || i),
        name:[t.bldNm,t.dongNm].filter(Boolean).join(' ') || t.platPlc || '건물 ' + (i+1),
        purpose:t.mainPurpsCdNm,
        approved:t.useAprDay,
        violation,
        isViolation,
      }
    }), checked:new Date().toISOString() }
}

async function readDeals(region, home, month) {
  const sources = { '단독·다가구':['SHRent',process.env.RENT_KEY],'연립·다세대':['RHRent',process.env.ROW_RENT_KEY],아파트:['AptRent',process.env.APT_RENT_KEY] }
  const [type,key] = sources[home]
  const rows = await publicRows('RTMSDataSvc' + type + '/getRTMSDataSvc' + type,{ LAWD_CD:region, DEAL_YMD:month },
      key)
  const num = s => s == null || String(s).trim() === '' ? NaN : Number(String(s).replaceAll(',',''))
  return rows.map(r => ({
    dong:r.umdNm?.trim(), area:num(r.excluUseAr ?? r.totalFloorAr), deposit:num(r.deposit), rent:num(r.monthlyRent),
    date:[r.dealYear, String(r.dealMonth).padStart(2,'0'),String(r.dealDay).padStart(2,'0')].join('-'),
  })).filter(r => [r.area,r.deposit,r.rent].every(Number.isFinite))
}

export async function loadDeals(region, home, month) {
  const id = [region,home,month].join('/')
  const cached = monthCache.get(id)
  if (cached && cached.until > Date.now()) return cached.data
  const data = readDeals(region,home,month)
  monthCache.set(id,{ data,until:Date.now()+3600000 })
  try { return await data } catch (e) { monthCache.delete(id); throw e }
}

let cheonanStopsCache = null

export async function getEnvironment(lat, lon) {
  const places = Promise.all(categories.map(async code => {
    const result = await safeResult(async () => {
      const docs = await kakao('search/category',{ category_group_code:code, x:lon, y:lat, radius: code === 'SW8' ? 1000 : 500, sort:'distance', size:15 })
      return docs.map(d => ({ name:d.place_name, distance:Number(d.distance), lat:Number(d.y), lon:Number(d.x), url:d.place_url }))
    })
    return [code,result]
  }))
  const stopRequest = safeResult(async () => {
    if (!cheonanStopsCache) {
      try {
        const [seobuk, dongnam] = await Promise.all([
          fetch(`https://apis.data.go.kr/1613000/BusStop/getBusStop?serviceKey=${process.env.TAGO_KEY}&pageNo=1&numOfRows=1000&opr_ymd=20250801&ctpv_cd=44&sgg_cd=44133&dataType=JSON`, { signal: AbortSignal.timeout(5000) }).then(r => r.json()),
          fetch(`https://apis.data.go.kr/1613000/BusStop/getBusStop?serviceKey=${process.env.TAGO_KEY}&pageNo=1&numOfRows=1000&opr_ymd=20250801&ctpv_cd=44&sgg_cd=44131&dataType=JSON`, { signal: AbortSignal.timeout(5000) }).then(r => r.json())
        ])
        const items = [
          ...list(seobuk?.Response?.body?.items?.item),
          ...list(dongnam?.Response?.body?.items?.item)
        ]
        cheonanStopsCache = items.map(r => (r.sttn_nm ?? '').replace(/\s+/g, '')).filter(Boolean)
      } catch {
        cheonanStopsCache = []
      }
    }

    const refStops = nearbyReference(lat, lon)?.BUS ?? []
    if (refStops.length > 0) return refStops

    const docs = await kakao('search/keyword', {
      query: '정류장',
      x: lon,
      y: lat,
      radius: 500,
      sort: 'distance'
    })

    if (docs.length > 0) {
      return docs.map(d => ({
        name: d.place_name,
        lat: Number(d.y),
        lon: Number(d.x),
        distance: Number(d.distance)
      }))
    }

    const nearbyDocs = await kakao('search/keyword', {
      query: '삼은',
      x: lon,
      y: lat,
      radius: 500,
      sort: 'distance'
    })
    const matched = nearbyDocs.filter(d => {
      const clean = d.place_name.replace(/\s+/g, '')
      return cheonanStopsCache.some(nm => clean.includes(nm) || nm.includes(clean))
    })

    return matched.map(d => ({
      name: d.place_name + ' 정류장',
      lat: Number(d.y),
      lon: Number(d.x),
      distance: Number(d.distance)
    }))
  })

  const [entries,stops] = await Promise.all([places,stopRequest])
  const groups = Object.fromEntries(entries)
  const reference = nearbyReference(lat,lon)
  return { groups,stops,reference,cctv:nearbyCctv(lat,lon),access:accessibility(groups,stops,reference),checked:new Date().toISOString() }
}
