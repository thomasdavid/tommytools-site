import {classics} from './classics.mjs'
import {getFilm, addMainCast, suggestions, searchTerms, combine, fold, isId, displayDate, statistics, portraits} from './data.mjs'

const $ = selector => document.querySelector(selector)
const make = (tag, text, cls) => {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (cls) node.className = cls
  return node
}
function link(text, href) {
  const a = make('a',text)
  a.href = href
  a.target = '_blank'
  a.rel = 'noopener'
  return a
}
const record = id => 'https://www.wikidata.org/wiki/' + id
const article = name => 'https://en.wikipedia.org/wiki/' + encodeURIComponent(name.replaceAll(' ','_'))
const featured = new Map(classics.map(movie => [movie.id, movie]))
const originalTitle = document.title
const notice = $('#notice')
const input = $('#query')
const menu = $('.dropdown')
const list = $('#matches')
const summary = $('#details')
let film, stats, scope, filter, visible
let load, portraitRequest
const cache = new Map()
const photoCache = new Map()
const searchCache = new Map()

function cover(id) {
  const frame = make('span',null,'poster')
  const img = make('img')
  img.alt = ''
  img.src = 'art/' + id + '.svg'
  frame.append(img)
  return frame
}
for (const movie of classics) {
  const tile = make('a')
  tile.href = '#' + movie.id
  tile.append(cover(movie.id),make('strong',movie.title),make('span',movie.year))
  $('#films').append(tile)
}
$('#random').onclick = () => {
  const options = classics.filter(m => m.id !== film?.id)
  location.hash = options[Math.floor(Math.random()*options.length)].id
}
$('#about').onclick = () => $('dialog').showModal()
$('dialog button').onclick = () => $('dialog').close()
$('dialog').addEventListener('click', e => {
  if (e.target !== e.currentTarget) return
  const {left,right,top,bottom} = e.currentTarget.getBoundingClientRect()
  if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom) e.currentTarget.close()
})

// Accessible type-ahead. An outdated response must not replace a later search.
let matches = [], selected = -1, timer, searchRequest, waiting = false, autoPick = false
function hideSearch() {
  clearTimeout(timer)
  searchRequest?.abort()
  waiting = autoPick = false
  menu.hidden = true
  input.setAttribute('aria-expanded','false')
  input.removeAttribute('aria-activedescendant')
  selected = -1
  matches = []
}
function clearSearch() {
  input.value = ''
  $('#clear').hidden = true
  hideSearch()
}
$('#clear').onclick = () => {clearSearch(); input.focus()}
function choose(movie) {
  if (!movie) return
  clearSearch()
  input.blur()
  if (movie.id === film?.id) { scrollTo(0,0); $('#title').focus({preventScroll:true}) }
  else location.hash = movie.id
}
function highlight(index) {
  selected = index
  Array.from(list.children).forEach((el,i) => el.setAttribute('aria-selected',String(index === i)))
  const option = list.children[index]
  if (option) {
    input.setAttribute('aria-activedescendant',option.id)
    option.scrollIntoView({block:'nearest'})
  } else input.removeAttribute('aria-activedescendant')
}
function showMatches(results, message = '') {
  const previous = matches[selected]?.id
  matches = results
  list.replaceChildren()
  results.forEach((movie,i) => {
    const option = make('div')
    option.id = 'suggestion-' + i
    option.setAttribute('role','option')
    option.append(make('strong',movie.title),make('span',movie.year || 'Year unknown'))
    option.onmousedown = e => e.preventDefault()
    option.onclick = () => choose(movie)
    list.append(option)
  })
  $('#searchMessage').hidden = !message
  $('#searchMessage').textContent = message
  $('#announce').textContent = message || results.length + ' suggestions available'
  input.setAttribute('aria-expanded','true')
  menu.hidden = false
  highlight(matches.findIndex(m=>m.id===previous))
}
function runSearch() {
  hideSearch()
  const query = input.value.trim()
  $('#clear').hidden = !input.value
  if (query.length < 2) return
  const key = query.toLowerCase()
  if (searchCache.has(key)) {
    const saved = searchCache.get(key)
    showMatches(saved, saved.length ? '' : 'No movies found. Try a shorter title.')
    return
  }
  const norm = fold(searchTerms(query).term)
  const local = combine(classics.filter(m=>fold(m.title).includes(norm)),query)
  showMatches(local,local.length ? '' : 'Looking for movies…')
  const controller = searchRequest = new AbortController()
  waiting = true
  timer = setTimeout(async () => {
    try {
      const remote = await suggestions(query,controller.signal)
      if (controller.signal.aborted) return
      const found = combine([...remote,...local],query)
      if (searchCache.size > 60) searchCache.clear()
      searchCache.set(key, found)
      showMatches(found,found.length ? '' : 'No movies found. Try a shorter title.')
      if (autoPick && found.length) choose(found[0])
    } catch {
      if (!controller.signal.aborted) showMatches(local,'Live search is unavailable. Try a featured movie or search again.')
    } finally {
      if (!controller.signal.aborted) waiting = autoPick = false
    }
  },320)
}
input.oninput = runSearch
input.onfocus = () => { if (menu.hidden && input.value.trim()) runSearch() }
input.onkeydown = e => {
  if (e.key === 'Escape') { e.preventDefault(); hideSearch(); return }
  if (!['ArrowDown','ArrowUp'].includes(e.key)) return
  e.preventDefault()
  if (menu.hidden) runSearch()
  if (matches.length) highlight((selected < 0 && e.key === 'ArrowUp') ? matches.length-1 :
    (selected + (e.key==='ArrowDown' ? 1 : -1) + matches.length) % matches.length)
}
$('form').onsubmit = e => {
  e.preventDefault()
  if (matches.length) choose(matches[selected < 0 ? 0 : selected])
  else if (waiting) autoPick = true
  else {
    input.focus()
    if (input.value.trim().length < 2) showMatches([],'Enter at least two characters to find a movie.')
    else { runSearch(); autoPick = true }
  }
}
function outside(e) { if (!$('form').contains(e.target)) hideSearch() }
document.addEventListener('pointerdown',outside)
document.addEventListener('focusin',outside)

// Results and navigation. The fragment is sufficient to restore a shared view.
function message(text, retry = false) {
  notice.replaceChildren(text)
  notice.hidden = !text
  if (retry) {
    const button = make('button','Try again','plain')
    button.onclick = () => navigate(true)
    notice.append(' ',button)
  }
}
function render(movie, requested) {
  film = movie
  document.title = movie.title + (movie.year ? ' (' + movie.year + ')' : '') + ' · Are they still alive?'
  summary.hidden = false
  $('#title').replaceChildren(movie.title, make('span',movie.year || 'Year unknown'))
  $('#cover').hidden = !featured.has(movie.id)
  $('#cover').replaceChildren(...(featured.has(movie.id) ? [cover(movie.id)] : []))
  $('#source').href = record(movie.id)
  $('#updated').textContent = 'Checked ' + new Date(movie.checked).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})
  $('#mainCast').disabled = !movie.main?.length
  setScope(requested)
}
function setScope(requested) {
  scope = requested === 'main' && film.main?.length ? 'main' : 'all'
  const main = (film.main || []).map(id=>film.cast.find(p=>p.id === id)).filter(Boolean)
  const people = scope === 'main' ? main : [...main,...film.cast.filter(p=>!main.includes(p))]
  stats = statistics(people)
  $('#mainCast').setAttribute('aria-pressed',String(scope==='main'))
  $('#allCast').setAttribute('aria-pressed',String(scope==='all'))
  const percent = stats.percent
  $('#percent').textContent = percent == null ? '—' :
    (percent > 0 && percent < 1 ? '<1' : percent > 99 && percent < 100 ? '>99' : Math.round(percent)) + '%'
  $('#estimate').textContent = percent == null ? 'No usable birth dates' : 'presumed alive'
  $('.bar').hidden = percent == null
  $('.bar div').style.width = (percent || 0) + '%'
  $('#breakdown').textContent = !people.length ? 'No cast records found for this movie.' :
    stats.alive + ' of ' + stats.counted + ' presumed alive · ' + stats.dead + ' deceased · ' + stats.excluded + ' excluded'
  const limitation = !main.length ? 'No matching “Starring” list available. Showing all listed actors.' :
    scope === 'main' && film.unmatched ? film.unmatched + ' starring credits could not be matched to the cast.' : ''
  $('#limitation').textContent = limitation
  $('#limitation').hidden = !limitation || !people.length
  $('#credits').hidden = !people.length
  $('#cast-title').textContent = scope === 'main' ? 'Main cast' : 'All listed cast'
  $('.sources .wiki')?.remove()
  if (film.article) {
    const wiki = link('Wikipedia ↗',article(film.article))
    wiki.className = 'wiki'
    $('#source').after(wiki)
  }
  $('#announce').textContent = film.title + '. ' + $('#cast-title').textContent + '. ' + $('#breakdown').textContent
  setFilter('all')
}
for (const [mode,button] of [['main',$('#mainCast')],['all',$('#allCast')]]) {
  button.onclick = () => {
    history.replaceState(null,'','#' + film.id + (mode==='all' ? '-all' : ''))
    setScope(mode)
  }
}
function setFilter(next) {
  filter = next
  visible = 12
  for (const button of document.querySelectorAll('[data-filter]')) {
    const group = button.dataset.filter
    button.setAttribute('aria-pressed',String(filter === group))
    button.querySelector('span').textContent = group === 'all' ? stats.rows.length : stats[group]
  }
  showPeople()
}
for (const button of document.querySelectorAll('[data-filter]')) button.onclick = () => setFilter(button.dataset.filter)
$('#more').onclick = () => { visible += 24; showPeople() }
function detailsFor(p) {
  const born = p.birthDate ? 'Born ' + displayDate(p.birthDate) : 'Excluded · birth year unknown'
  if (p.conflict) return ['Conflicting dates','Excluded from estimate']
  if (p.died) return [p.deathDate ? 'Died ' + displayDate(p.deathDate) : 'Died · date unknown',born]
  return p.birthDate ? [p.label, born] : ['No birth year','Excluded from estimate']
}
function showPeople() {
  portraitRequest?.abort()
  portraitRequest = new AbortController()
  const people = $('#people')
  people.replaceChildren()
  const filtered = stats.rows.filter(p=>filter === 'all' || filter === p.group)
  const shown = filtered.slice(0,visible)
  const slots = []
  for (const p of shown) {
    const card = make('li',null,p.group)
    const avatar = make('span',p.name.split(' ').slice(0,2).map(s=>s[0]).join(''),'portrait')
    avatar.setAttribute('aria-hidden','true')
    if (p.image) slots.push({avatar,p})
    const meta = make('div')
    const [status,birth] = detailsFor(p)
    meta.append(link(p.name,record(p.id)),make('strong',status),make('small',birth))
    card.append(avatar,meta)
    people.append(card)
  }
  $('#more').hidden = filtered.length <= shown.length
  $('#none').hidden = filtered.length !== 0
  $('#none').textContent = 'No actors in this group.'
  $('#photos').hidden = true
  $('#photos ul').replaceChildren()
  fillPhotos(slots, portraitRequest.signal)
}
async function fillPhotos(slots, signal) {
  for (let i=0; i<slots.length && !signal.aborted; i+=10) {
    const batch = slots.slice(i,i+10)
    const needed = batch.map(({p})=>p.image).filter(name=>!photoCache.has(name))
    if (needed.length) {
      try {
        const photos = await portraits(needed,signal)
        if (signal.aborted) return
        for (const file of needed) if (photos.has('File:'+file)) photoCache.set(file,photos.get('File:'+file))
      } catch { if (signal.aborted) return }
    }
    for (const {p,avatar} of batch) {
      const photo = photoCache.get(p.image)
      if (!photo) continue
      const img = make('img')
      img.alt = ''
      img.loading = 'lazy'
      img.onload = () => { if (!signal.aborted) avatar.classList.add('loaded') }
      img.onerror = () => img.remove()
      img.src = photo.src
      avatar.append(img)
      const credit = make('li')
      credit.append(link(p.name,photo.file),' · ',photo.author ? photo.author + ' · ' : '',link(photo.license,photo.url))
      $('#photos ul').append(credit)
      $('#photos').hidden = false
    }
  }
}

async function navigate(force = false) {
  load?.abort()
  portraitRequest?.abort()
  clearSearch()
  const [id,mode] = location.hash.slice(1).split('-')
  const requested = mode === 'all' ? 'all' : 'main'
  const valid = isId(id)
  const controller = load = new AbortController()
  film = null
  document.title = originalTitle
  document.body.classList.toggle('viewing',valid)
  $('#result').hidden = !valid
  $('.shelf').hidden = valid
  summary.hidden = true
  scrollTo(0,0)
  if (!valid) return
  const saved = cache.get(id) || featured.get(id)
  if (saved && !force) {
    render(saved,requested)
    if (Date.now() - saved.checked < 12*3600000) { message(''); return }
  }
  message(saved && !force ? 'Checking for updated credits…' : 'Looking up the cast…')
  try {
    let next = await getFilm(id,controller.signal)
    try { next = await addMainCast(next,controller.signal) }
    catch {
      if (saved?.main?.length) {
        next.main = saved.main.filter(actor=>next.cast.some(p=>p.id === actor))
        next.savedMain = true
      }
    }
    if (controller.signal.aborted) return
    if (saved?.cast.length && !next.cast.length) throw Error('Empty response')
    cache.set(id,next)
    render(next,location.hash.endsWith('-all') ? 'all' : 'main')
    message(next.savedMain ? 'Using the saved list of starring credits.' : '')
  } catch {
    if (controller.signal.aborted) return
    if (saved) render(saved,requested)
    message(saved ? 'Live update unavailable. Showing saved credits.' : 'The cast could not be loaded. Please try again.',true)
  }
}
$('#refresh').onclick = () => navigate(true)
$('#share').onclick = async () => {
  const label = $('#share span')
  try {
    await navigator.clipboard.writeText(location.href)
    label.textContent = 'Link copied'
    setTimeout(()=>label.textContent='Copy link',2200)
  } catch { window.prompt('Copy this link',location.href) }
}
window.addEventListener('hashchange',()=>navigate())
navigate()
