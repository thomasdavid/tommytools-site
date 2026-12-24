import {catalogue, sampleMovies} from './catalogue.mjs?v=6'
import {getFilm, addMainCast, suggestions, searchTerms, combine, fold, isId, displayDate, ageAtDeath, hasRecordedDeath, statistics, portraits, ServicePaused} from './data.mjs?v=7'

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
const featured = new Map(catalogue.map(movie => [movie.id, movie]))
const originalTitle = document.title
const notice = $('#notice')
const input = $('#query')
const menu = $('.dropdown')
const list = $('#matches')
const summary = $('#details')
let film, stats
let load, portraitRequest
const cache = new Map(catalogue.filter(movie=>movie.cast).map(movie=>[movie.id,movie]))
const photoCache = new Map()
const searchCache = new Map()

function cover(id) {
  const {poster} = featured.get(id)
  const frame = make('span',null,'poster')
  const img = make('img')
  img.alt = ''
  img.decoding = 'async'
  img.onerror = () => {
    frame.replaceChildren(make('span','Poster unavailable'))
  }
  img.src = poster.src
  frame.append(img)
  return frame
}
function posterCredits(movies) {
  $('#posters').hidden = !movies.length
  const list = $('#posters ul')
  list.replaceChildren()
  for (const movie of movies) {
    const item = make('li')
    item.append(link(movie.title,article('File:' + movie.poster.name)))
    list.append(item)
  }
}
function showSamples() {
  let previous = []
  try { previous = JSON.parse(sessionStorage.getItem('last-film-tiles')) } catch {}
  const films = sampleMovies(Array.isArray(previous) ? previous : [])
  try { sessionStorage.setItem('last-film-tiles',JSON.stringify(films.map(m=>m.id))) } catch {}
  $('#films').replaceChildren()
  for (const movie of films) {
    const tile = make('a')
    tile.href = '#' + movie.id
    tile.append(cover(movie.id),make('strong',movie.title),make('span',movie.year))
    $('#films').append(tile)
  }
  posterCredits(films)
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
function runSearch(submitted = false) {
  hideSearch()
  const query = input.value.trim()
  $('#clear').hidden = !input.value
  if (!query || (query.length < 2 && submitted !== true)) return
  const key = query.toLowerCase()
  if (searchCache.has(key)) {
    const saved = searchCache.get(key)
    showMatches(saved, saved.length ? '' : 'No movies found. Try a shorter title.')
    return
  }
  const norm = fold(searchTerms(query).term)
  const local = combine(catalogue.filter(m=>(' '+fold(m.title)).includes(' '+norm)),query)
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
    } catch (error) {
      if (!controller.signal.aborted) showMatches(local,error instanceof ServicePaused ? error.message : 'Live search is unavailable. Try again in a moment.')
    } finally {
      if (!controller.signal.aborted) waiting = autoPick = false
    }
  },320)
}
input.oninput = () => runSearch()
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
  if (selected >= 0) choose(matches[selected])
  else if (waiting && fold(matches[0]?.title || '') !== fold(searchTerms(input.value).term)) autoPick = true
  else if (matches.length) choose(matches[0])
  else {
    input.focus()
    if (!input.value.trim()) showMatches([],'Enter a movie title to search.')
    else { runSearch(true); autoPick = true; if (matches.length && !waiting) choose(matches[0]) }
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
function render(movie) {
  film = movie
  document.title = movie.title + (movie.year ? ' (' + movie.year + ')' : '') + ' · Are they still alive?'
  summary.hidden = false
  $('.sources').hidden = false
  $('#share').hidden = false
  $('#title').replaceChildren(movie.title, make('span',movie.year || 'Year unknown'))
  $('#cover').hidden = !featured.has(movie.id)
  $('#cover').replaceChildren(...(featured.has(movie.id) ? [cover(movie.id)] : []))
  $('#source').href = record(movie.id)
  $('#updated').textContent = 'Checked ' + new Date(movie.checked).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})
  // The starring list determines display order only. All people enter the same calculation.
  const main = (film.main || []).map(id=>film.cast.find(p=>p.id === id)).filter(Boolean)
  const people = [...main,...film.cast.filter(p=>!main.includes(p))]
  stats = statistics(people)
  const percent = stats.percentDead
  $('#percent').textContent = percent == null ? '—' :
    (percent > 0 && percent < 1 ? '<1' : percent > 99 && percent < 100 ? '>99' : Math.round(percent)) + '%'
  $('#estimate').textContent = percent == null ? 'Not enough data' : 'are dead'
  $('.score').classList.toggle('empty',percent == null)
  $('#breakdown').textContent = !people.length ? 'No cast records found for this movie.' :
    (stats.counted ? stats.dead + ' of ' + stats.counted + (stats.dead === 1 ? ' has died. ' : ' have died. ') + stats.alive + ' presumed alive.' : '') +
    (stats.excluded ? ' ' + stats.excluded + ' excluded for missing or uncertain dates.' : '')
  $('#credits').hidden = !people.length
  $('.sources .wiki')?.remove()
  if (film.article) {
    const wiki = link('Wikipedia',article(film.article))
    wiki.className = 'wiki'
    $('#source').after(wiki)
  }
  $('#announce').textContent = film.title + '. ' + $('.score').textContent + '. ' + $('#breakdown').textContent
  showPeople()
}
function detailsFor(p) {
  if (p.died) {
    const date = p.deathDate ? 'Died ' + displayDate(p.deathDate,true) : 'Died · date unknown'
    if (p.group === 'excluded') return [date,'Age unknown · excluded']
    const age = ageAtDeath(p)
    return [date, age == null ? 'Age unknown' : 'Aged ' + age]
  }
  if (p.group === 'excluded') return ['Status unknown','Excluded from estimate']
  return [p.label]
}
function showPeople() {
  portraitRequest?.abort()
  portraitRequest = new AbortController()
  const people = $('#people')
  people.replaceChildren()
  const slots = []
  for (const p of stats.rows) {
    const card = make('li',null,p.group)
    const avatar = make('span',p.name.split(' ').slice(0,2).map(s=>s[0]).join(''),'portrait')
    avatar.setAttribute('aria-hidden','true')
    if (p.image) {
      if (hasRecordedDeath(p)) avatar.classList.add('deceased')
      slots.push({avatar,p})
    }
    const meta = make('div')
    const [status,detail] = detailsFor(p)
    const line = make('strong',status)
    if (p.deathDate) line.title = 'Died ' + displayDate(p.deathDate)
    meta.append(link(p.name,record(p.id)),line)
    if (detail) meta.append(make('small',detail))
    card.append(avatar,meta)
    people.append(card)
  }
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
        // A successful batch can also tell us that a usable portrait is unavailable.
        for (const file of needed) photoCache.set(file,photos.get('File:'+file) ?? null)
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
  const [id] = location.hash.slice(1).split('-')
  const valid = isId(id)
  const controller = load = new AbortController()
  film = null
  document.title = originalTitle
  document.body.classList.toggle('viewing',valid)
  $('#result').hidden = !valid
  $('#films').hidden = valid
  $('.sources').hidden = true
  $('#photos').hidden = true
  $('#share').hidden = true
  summary.hidden = true
  scrollTo(0,0)
  if (!valid) return showSamples()
  posterCredits(featured.has(id) ? [featured.get(id)] : [])
  const saved = cache.get(id)
  if (saved && !force) {
    render(saved)
    if (Date.now() - saved.checked < 12*3600000) { message(''); return }
  }
  const selected = featured.get(id)
  message(saved && !force ? 'Checking for updated credits…' :
    selected ? 'Looking up the cast of ' + selected.title + '…' : 'Looking up the cast…')
  try {
    let next = await getFilm(id,controller.signal)
    try { next = await addMainCast(next,controller.signal) }
    catch {
      if (saved?.main?.length) {
        next.main = saved.main.filter(actor=>next.cast.some(p=>p.id === actor))
      }
    }
    if (controller.signal.aborted) return
    if (saved?.cast.length && !next.cast.length) throw Error('Empty response')
    cache.set(id,next)
    render(next)
    message('')
  } catch (error) {
    if (controller.signal.aborted) return
    if (saved && force) render(saved)
    if (error instanceof ServicePaused) message(error.message + (saved ? ' Showing saved credits.' : ''),true)
    else message(saved ? 'Live update unavailable. Showing saved credits.' : 'The cast could not be loaded. Please try again.',true)
  }
}
$('#refresh').onclick = () => { $('dialog').close(); navigate(true) }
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
