// The site is served directly from GitHub Pages. No secrets or proxy are required.
const apiName = 'TommyToolsMovieCast/1.0 (https://tommytools.dev/projects/are-they-still-alive/)'
export const isId = id => /^Q[1-9]\d{0,10}$/.test(id)
const idOf = item => item?.value?.split('/').pop()
export const fold = s => s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

// Wikimedia's Action APIs share a budget. The Wikidata query service has its own.
const paused = new Map()
export class ServicePaused extends Error {
  constructor(until) {
    super('Live requests paused until ' + new Date(until).toLocaleTimeString() + '.')
  }
}

function pause(key, retryAfter, status) {
  // Cross-origin responses may not expose Retry-After to browser scripts.
  const now = Date.now()
  const retry = /^\d+$/.test(retryAfter) ? now + Number(retryAfter)*1000 : Date.parse(retryAfter)
  const until = retry > now ? retry : now + (status === 429 ? 60000 : 10000)
  paused.set(key,until)
  try { sessionStorage.setItem(key,String(until)) } catch {}
  throw new ServicePaused(until)
}

async function request(base, params, signal, ms) {
  const key = base.endsWith('/sparql') ? 'film-wdqs-retry' : 'film-wiki-retry'
  let until = paused.get(key) || 0
  try { until = Math.max(until,Number(sessionStorage.getItem(key)) || 0) } catch {}
  if (until > Date.now()) throw new ServicePaused(until)
  const res = await fetch(base + '?' + new URLSearchParams(params), {
    signal: AbortSignal.any([signal, AbortSignal.timeout(ms)]),
    headers: {'Api-User-Agent': apiName}, credentials: 'omit'
  })
  if (res.status === 429 || res.status === 503) pause(key,res.headers.get('Retry-After'),res.status)
  if (!res.ok) throw new Error('Film service returned ' + res.status)
  const data = await res.json()
  if (data.error?.code === 'ratelimited') pause(key,res.headers.get('Retry-After'),429)
  if (data.error) throw new Error('Film service unavailable')
  return data
}

export function asMovie(page) {
  const desc = page.terms?.description?.[0] || ''
  const id = page.pageprops?.wikibase_item
  if (/disambiguation/i.test(desc)) return
  const suffix = /\s+\((?:(?:18|19|20)\d\d )?(?:[\w-]+ ){0,3}film\)$/i
  // Prefix results can include a film score, franchise, book or video game.
  const movieDescription = /^(?:18|19|20)\d\d\b.{0,75}?\b(?:film|movie)\b(?!\s+(?:series|score|soundtrack|franchise|festival|trilogy|poster|studio|award|adaptations)\b)/i
  if (!isId(id) || !(movieDescription.test(desc) || suffix.test(page.title))) return
  const year = desc.match(/^((?:18|19|20)\d\d)\b/)?.[1] || page.title.match(/\(((?:18|19|20)\d\d)\b/)?.[1]
  return {id, title: page.title.replace(suffix,''), year: Number(year) || null}
}

export function searchTerms(text) {
  const m = text.trim().match(/^(.+?)\s+\(?((?:18|19|20)\d\d)\)?$/)
  return m ? {term: m[1], year: +m[2]} : {term: text.trim(), year: null}
}

export function combine(movies, query) {
  const {term, year} = searchTerms(query)
  const norm = fold(term)
  const seen = new Set()
  const rank = ({title}) => fold(title) === norm ? 0 : fold(title).startsWith(norm) ? 1 : 2
  return movies.filter(m => {
    if (!m || seen.has(m.id) || (year && year !== m.year)) return false
    seen.add(m.id)
    return true
  }).sort((a,b) => rank(a) - rank(b)).slice(0,8)
}

export async function suggestions(query, signal) {
  const {term,year} = searchTerms(query)
  const params = {action:'query', generator:'prefixsearch', gpssearch:term, gpslimit:35,
    prop:'pageprops|pageterms', ppprop:'wikibase_item', wbptterms:'description',
    redirects:1, format:'json', formatversion:2, origin:'*'}
  let results
  try {
    const data = await request('https://en.wikipedia.org/w/api.php', params, signal, 5500)
    results = combine((data.query?.pages || []).sort((a,b) => a.index-b.index).map(asMovie), query)
    // Very short names such as Us get buried under matches for the same prefix.
    // Ask for the exact disambiguated title prefix before falling back to aliases.
    if (term.length <= 3 && !results.some(m => fold(m.title) === fold(term))) {
      const {gpslimit, gpssearch, ...common} = params
      const gsrsearch = 'intitle:"'+fold(term)+'" intitle:film' + (year ? ' intitle:'+year : '')
      const exact = await request('https://en.wikipedia.org/w/api.php',
        {...common,generator:'search',gsrsearch,gsrlimit:20},signal,5000)
      const more = (exact.query?.pages || []).sort((a,b)=>a.index-b.index).map(asMovie)
      results = combine([...results,...more.filter(m=>m && fold(m.title)===fold(term))],query)
    }
    if (results.length) return results
  } catch (error) {
    if (signal.aborted) throw error
    if (results?.length) return results
    if (error instanceof ServicePaused) throw error
  }
  // Also match aliases, articles omitted from a title and films without English Wikipedia pages.
  const data = await request('https://www.wikidata.org/w/api.php',
    {action:'wbsearchentities', search:term, limit:35, language:'en', format:'json', origin:'*'}, signal, 5500)
  return combine(data.search.map(item => asMovie({
    title: item.label || term, terms:{description:[item.description]}, pageprops:{wikibase_item:item.id}
  })), query)
}

// Separate film metadata from credits to avoid multiplying every cast member by
// every premiere date. BestRank keeps preferred statements and skips deprecated ones.
export function filmQuery(id) {
  if (!isId(id)) throw new Error('Invalid film identifier')
  return `SELECT ?filmLabel ?article ?release ?actor ?actorPage ?actorLabel ?dob ?precision ?end ?endPrecision ?hasDeath ?billing ?image WHERE {
    VALUES ?film { wd:${id} }
    {
      OPTIONAL { ?film wdt:P577 ?date. BIND(YEAR(?date) AS ?release) }
      OPTIONAL { ?article schema:about ?film; schema:isPartOf <https://en.wikipedia.org/>. }
    } UNION {
      ?film (p:P161|p:P725) ?s.
      ?s a wikibase:BestRank; (ps:P161|ps:P725) ?actor.
      ?actor wdt:P31 wd:Q5.
      OPTIONAL { ?actorPage schema:about ?actor; schema:isPartOf <https://en.wikipedia.org/>. }
      OPTIONAL { ?actor wdt:P18 ?image }
      OPTIONAL { ?s pq:P1545 ?billing }
      OPTIONAL { ?actor p:P569 ?b. ?b a wikibase:BestRank; psv:P569 ?bv.
        ?bv wikibase:timeValue ?dob; wikibase:timePrecision ?precision.
        FILTER(?precision >= 9) }
      OPTIONAL { ?actor p:P570 ?d. ?d a wikibase:BestRank; ps:P570 ?value.
        BIND(true AS ?hasDeath)
        OPTIONAL { ?d psv:P570 ?dv. ?dv wikibase:timeValue ?end; wikibase:timePrecision ?endPrecision. } }
    }
    SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }
  }`
}

const yearOf = value => /^\d{4}$/.test(value?.value) ? Number(value.value) : null
function dateOf(date, precision) {
  const level = Number(precision?.value)
  if (!(level >= 9) || !/^\d{4}-\d\d-\d\dT/.test(date?.value)) return ''
  return date.value.slice(0,level === 9 ? 4 : level === 10 ? 7 : 10)
}

export function displayDate(date, compact = false) {
  const [year,month,day] = date.split('-').map(Number)
  if (!month) return String(year)
  const monthName = new Date(2000,month-1,1).toLocaleString('en-GB',{month:'long'})
  const name = compact ? monthName.slice(0,3) : monthName
  if (!day) return name + ' ' + year
  const ordinal = (day >= 11 && day <= 13) ? 'th' : (['th','st','nd','rd'][day%10] || 'th')
  return day + ordinal + ' ' + name + ' ' + year
}

// Preserve the precision of the source. A missing day or month can leave two
// possible ages, depending on whether the birthday had passed.
function dateBounds(value) {
  if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(value)) return null
  const [year, month, day] = value.split('-').map(Number)
  if (month == null) return {year, first:101, last:1231}
  if (month < 1 || month > 12) return null
  const end = new Date(Date.UTC(year,month,0)).getUTCDate()
  if (day != null && (day < 1 || day > end)) return null
  return {year, first:month*100 + (day ?? 1), last:month*100 + (day ?? end)}
}

// A missing birth year can exclude someone from the percentage even when
// their death is documented. Never infer a death from age alone.
export function hasRecordedDeath(person, today = new Date().toISOString().slice(0,10)) {
  const death = dateBounds(person.deathDate)
  if (!person.died || !death || person.uncertainDeath || person.deathDate > today) return false
  const birth = dateBounds(person.birthDate)
  if (!birth) return !person.born || person.born <= death.year
  return birth.year < death.year || (birth.year === death.year && birth.first <= death.last)
}

export function ageAtDeath(person) {
  if (person.conflict || person.uncertainDeath) return null
  const birth = dateBounds(person.birthDate)
  const death = dateBounds(person.deathDate)
  if (!birth || !death) return null
  const years = death.year - birth.year
  const youngest = Math.max(0, years - (death.first < birth.last ? 1 : 0))
  const oldest = years - (death.last < birth.first ? 1 : 0)
  if (oldest < 0) return null
  return youngest === oldest ? String(oldest) : youngest + ' or ' + oldest
}

// Keep only the precision on which multiple sources agree.
function sharedDate(first, next) {
  if (!first || first === next) return next
  for (const length of [7,4]) {
    if (first.slice(0,length) === next.slice(0,length)) return next.slice(0,length)
  }
  return ''
}

export function parseFilm(id, rows) {
  const cast = new Map(), years = []
  let title = '', article = ''
  for (const row of rows) {
    const key = idOf(row.actor)
    if (row.filmLabel?.value && row.filmLabel.value !== id) title = row.filmLabel.value
    if (row.article) article = pageName(row.article.value)
    if (yearOf(row.release)) years.push(yearOf(row.release))
    if (!isId(key)) continue
    const person = cast.get(key) || {id:key, name:row.actorLabel?.value || key, born:null, died:null}
    if (row.actorPage) person.page = pageName(row.actorPage.value)
    if (row.image && !person.image) person.image = pageName(row.image.value.split('/Special:FilePath/').pop())
    const birthDate = dateOf(row.dob, row.precision)
    const deathDate = dateOf(row.end, row.endPrecision)
    if (birthDate) {
      person.birthDate = sharedDate(person.birthDate,birthDate)
      if (!person.birthDate) person.conflict = true
      person.born = +birthDate.slice(0,4)
    }
    if (row.hasDeath?.value === 'true') {
      if (deathDate && !person.uncertainDeath) {
        person.deathDate = sharedDate(person.deathDate,deathDate)
        if (!person.deathDate) person.uncertainDeath = true
      }
      person.died = +person.deathDate.slice(0,4) || 'unknown'
    }
    if (Number(row.billing?.value) > 0) person.order = Math.min(person.order ?? Infinity, +row.billing.value)
    cast.set(key,person)
  }
  if (!title && !cast.size) throw new Error('No record found')
  return {
    id, title: title || id, article, year:years.length ? Math.min(...years) : null,
    cast:[...cast.values()].sort((a,b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.name.localeCompare(b.name,'en')),
    checked: Date.now()
  }
}

function pageName(href) {
  const name = href.split('/wiki/').pop().replace(/^\.\//,'').split('#')[0]
  try { return decodeURIComponent(name).replaceAll('_',' ') } catch { return '' }
}

// Match article links rather than guessing prominence from billing or popularity.
export async function starring(article, signal) {
  if (!article) return []
  const data = await request('https://en.wikipedia.org/w/api.php', {action:'parse', page:article,
    prop:'text', section:0, format:'json', formatversion:2, redirects:1, origin:'*'}, signal, 6500)
  const template = document.createElement('template')
  template.innerHTML = data.parse.text
  for (const row of template.content.querySelectorAll('table.infobox tr')) {
    if (row.querySelector('th')?.textContent.trim() !== 'Starring') continue
    const links = [...row.querySelectorAll('td a[href]')].map(a=>a.getAttribute('href'))
    return [...new Set(links.filter(href=>/^(?:\.\/|\/wiki\/)[^:#]+$/.test(href)).map(pageName))]
  }
  return []
}

export async function addMainCast(film, signal) {
  const stars = await starring(film.article, signal)
  const pages = new Map(film.cast.filter(p=>p.page).map(p=>[p.page,p.id]))
  const missing = stars.filter(name=>!pages.has(name))
  // Links in older infoboxes may be redirects. Follow them to the stable Wikidata ID.
  if (missing.length && missing.length <= 50) {
    try {
      const {query} = await request('https://en.wikipedia.org/w/api.php', {action:'query',
        titles:missing.join('|'), redirects:1, prop:'pageprops', ppprop:'wikibase_item',
        format:'json', formatversion:2, origin:'*'}, signal, 4500)
      for (const item of query.pages) {
        const key = item.pageprops?.wikibase_item
        if (film.cast.some(p=>p.id === key)) pages.set(item.title,key)
      }
      for (const {from,to} of [...(query.normalized||[]), ...(query.redirects||[])].reverse()) {
        if (pages.has(to)) pages.set(from,pages.get(to))
      }
    } catch (e) { if (signal.aborted) throw e }
  }
  const main = [...new Set(stars.map(name=>pages.get(name)).filter(Boolean))]
  const unmatched = stars.filter(name=>!pages.has(name)).length
  return {...film, main, unmatched}
}

export async function getFilm(id, signal) {
  const data = await request('https://query.wikidata.org/sparql',
    {query:filmQuery(id), format:'json'}, signal, 16000)
  return parseFilm(id, data.results.bindings)
}

// Request small thumbnails and their credit lines together, ten files at a time.
export async function portraits(names, signal) {
  const {query} = await request('https://commons.wikimedia.org/w/api.php',{
    action:'query', titles:names.map(s=>'File:'+s).join('|'), prop:'imageinfo',
    redirects:1, iiprop:'url|extmetadata', iiurlwidth:160,
    iiextmetadatafilter:'Artist|Attribution|LicenseShortName|LicenseUrl',
    format:'json', formatversion:2, origin:'*'
  }, signal, 12000)
  const images = new Map()
  for (const page of query.pages) {
    const info = page.imageinfo?.[0]
    if (!/^https:\/\/(thumb|upload)\.wikimedia\.org\//.test(info?.thumburl) ||
        !info.descriptionurl?.startsWith('https://commons.wikimedia.org/')) continue
    const meta = info.extmetadata
    const tmp = document.createElement('template')
    tmp.innerHTML = meta?.Attribution?.value || meta?.Artist?.value || ''
    const author = tmp.content.textContent.trim().replace(/\s+/g,' ')
    const license = meta?.LicenseShortName?.value
    const url = meta?.LicenseUrl?.value
    if (!license || (!author && !/public domain|cc0/i.test(license))) continue
    images.set(page.title, {author, license, file:info.descriptionurl, src:info.thumburl,
      url:/^https?:\/\/creativecommons\.org\//.test(url) ? url : info.descriptionurl})
  }
  for (const {from,to} of [...(query.normalized||[]), ...(query.redirects||[])].reverse()) {
    if (images.has(to)) images.set(from,images.get(to))
  }
  return images
}

export function status(person, nowYear) {
  const {born,died,conflict} = person
  if (!born) return 'No birth year'
  if (conflict || born > nowYear || (Number.isInteger(died) && (died < born || died > nowYear))) return 'Unclear dates'
  if (died) return 'Deceased'
  if (nowYear - born >= 110) return 'Unverified age'
  return 'Presumed alive'
}

export function statistics(cast, nowYear = new Date().getFullYear()) {
  const rows = cast.map(person => {
    const label = status(person, nowYear)
    const group = label === 'Presumed alive' ? 'alive' : label === 'Deceased' ? 'dead' : 'excluded'
    return {...person, label, group}
  })
  const alive = rows.filter(p => p.group === 'alive').length
  const dead = rows.filter(p => p.group === 'dead').length
  const counted = alive + dead
  const percentDead = counted ? (100 * dead / counted) : null
  return {rows, alive, dead, counted, percentDead, excluded:rows.length - counted}
}
