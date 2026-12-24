import {test} from 'node:test'
import assert from 'node:assert/strict'
import {statistics, parseFilm, asMovie, combine, displayDate, ageAtDeath, hasRecordedDeath, filmQuery} from '../projects/are-they-still-alive/data.mjs'
import {classics} from '../projects/are-they-still-alive/classics.mjs'
import {catalogue,samplePool,sampleMovies} from '../projects/are-they-still-alive/catalogue.mjs'

test('portrait stamps need a dated death record, independently of birth year eligibility',()=>{
  const marked = person => hasRecordedDeath(person,'2025-01-15')
  assert.ok(marked({died:2010,deathDate:'2010'}))
  assert.ok(marked({died:2010,deathDate:'2010-03-25',conflict:true}))
  assert.ok(marked({died:2025,deathDate:'2025-01-15'}))
  assert.ok(!marked({born:1885}))
  assert.ok(!marked({born:1961,died:null}))
  assert.ok(!marked({died:'unknown'}))
  assert.ok(!marked({died:2010,deathDate:'2010-04',uncertainDeath:true}))
  assert.ok(!marked({died:2025,deathDate:'2025-01-16'}))
  assert.ok(!marked({died:1999,deathDate:'1999-02-29'}))
  assert.ok(!marked({died:1932,deathDate:'1932-02',birthDate:'1932-04-04'}))
})
test('age at death uses completed birthdays',()=>{
  const at = deathDate => ageAtDeath({birthDate:'1954-12-18', deathDate})
  assert.equal(at('2022-05-26'),'67')
  assert.equal(at('2022-12-17'),'67')
  assert.equal(at('2022-12-18'),'68')
  assert.equal(at('2022-12-19'),'68')
  assert.equal(at('1954-12-17'),null)
  assert.equal(at('2022-02-29'),null)
  assert.equal(ageAtDeath({birthDate:'1940-02-29',deathDate:'2020-02-29'}),'80')
})
test('partial dates show only the ages supported by the record',()=>{
  assert.equal(ageAtDeath({birthDate:'1954',deathDate:'2022'}),'67 or 68')
  assert.equal(ageAtDeath({birthDate:'1954-12',deathDate:'2022-05'}),'67')
  assert.equal(ageAtDeath({birthDate:'1954-05',deathDate:'2022-05-26'}),'67 or 68')
  assert.equal(ageAtDeath({birthDate:'1954-01-01',deathDate:'2022'}),'68')
  assert.equal(ageAtDeath({deathDate:'2022'}),null)
  assert.equal(ageAtDeath({birthDate:'1954'}),null)
  assert.equal(ageAtDeath({birthDate:'1954',deathDate:'2022',conflict:true}),null)
})
test('denominator excludes both living and deceased actors without a DOB',()=>{
  const results = statistics([{born:1961},{born:1955,died:2005},{born:null},{born:null,died:2010}],2026)
  assert.equal(results.counted,2)
  assert.equal(results.excluded,2)
  assert.equal(results.percentDead,50)
})
test('unverified ages, conflicting and future dates do not create false positives',()=>{
  const cast=[{born:1885},{born:2030},{born:1920,died:1919},{born:1960,conflict:true}]
  assert.equal(statistics(cast,2026).percentDead,null)
  assert.equal(statistics([],2026).percentDead,null)
  assert.equal(statistics([{born:1880,died:1960}],2026).percentDead,100)
})
test('the headline includes every eligible actor and reports the deceased fraction',()=>{
  const results = statistics([{born:1941,died:2004},{born:1953},{born:1961},{born:1960},{born:null}],2026)
  assert.equal(results.percentDead,25)
  assert.equal(results.dead,1)
  assert.equal(results.excluded,1)
})
test('different credits for the same person are merged by ID and dates respect source precision',()=>{
  const field=value=>({value})
  const row={actor:field('http://www.wikidata.org/entity/Q9'),actorLabel:field('Sam'),
    dob:field('1922-01-01T00:00:00Z'),precision:field('9'),hasDeath:field('true'),
    end:field('1989-05-07T00:00:00Z'),endPrecision:field('11')}
  const film=parseFilm('Q1',[row,row,{...row,actor:field('http://www.wikidata.org/entity/Q10')}])
  assert.equal(film.cast.length,2)
  assert.equal(displayDate(film.cast[0].birthDate),'1922')
  assert.equal(displayDate(film.cast[0].deathDate),'7th May 1989')
  assert.equal(displayDate('1940-11-11'),'11th November 1940')
  assert.equal(displayDate('1980-03'),'March 1980')
  assert.equal(displayDate('1982-03-22'),'22nd March 1982')
  assert.equal(displayDate('2025-09-23',true),'23rd Sep 2025')
  assert.equal(displayDate('2000-09',true),'Sep 2000')
  assert.equal(displayDate('2000-12-26',true),'26th Dec 2000')
  assert.equal(displayDate('1989-05-07',true),'7th May 1989')
  assert.equal(displayDate('1989',true),'1989')
})
test('a disputed birthday can still have a reliable birth year',()=>{
  const row = {actor:{value:'http://www.wikidata.org/entity/Q9'},precision:{value:'11'}}
  const film = parseFilm('Q1',['1979-09-11','1979-12-11'].map(d=>({...row,dob:{value:d+'T00:00:00Z'}})))
  assert.equal(film.cast[0].birthDate,'1979')
  assert.equal(statistics(film.cast).counted,1)
  const disputed = parseFilm('Q1',['1897-08-10','1898-08-10'].map(d=>({...row,dob:{value:d+'T00:00:00Z'}})))
  assert.equal(statistics(disputed.cast).excluded,1)
})
test('suggestions distinguish movie adaptations from music and franchises',()=>{
  const item=(title,desc)=>asMovie({title,pageprops:{wikibase_item:'Q44'},terms:{description:[desc]}})
  assert.equal(item('Jaws (franchise)','American horror film series'),undefined)
  assert.equal(item('Titanic','soundtrack album for the 1997 film Titanic'),undefined)
  const film=item('Titanic (1997 film)','1997 film directed by James Cameron')
  assert.equal(film.title,'Titanic')
  assert.equal(combine([film,film],'Titanic (1997)').length,1)
  assert.equal(combine([film],'Titanic 1953').length,0)
  assert.throws(()=>filmQuery('Q44 ?s ?p ?o'))
})
test('140 rotating films and extra search results have distinct IDs and sourced posters',()=>{
  assert.equal(samplePool.length,140)
  assert.equal(new Set(catalogue.map(f=>f.id)).size,catalogue.length)
  assert.ok(samplePool.some(f=>f.year>=1940 && f.year<1950))
  assert.ok(samplePool.some(f=>f.year>=1950 && f.year<1960))
  for (const {poster} of catalogue) {
    assert.ok(poster.name)
    assert.match(poster.src,/^https:\/\/(thumb|upload)\.wikimedia\.org\/wikipedia\//)
  }
})
test('one to three pre-1950 titles spread across rows with no immediate repeats',()=>{
  let previous = []
  for (const [roll,expected] of [[0,1],[.69,1],[.70,2],[.949,2],[.95,3],[.99,3]]) {
    let first = true
    const films = sampleMovies(previous,()=>{
      if (!first) return Math.random()
      first=false
      return roll
    })
    const ids = films.map(f=>f.id)
    assert.equal(films.length,12)
    assert.equal(new Set(ids).size,12)
    assert.ok(ids.every(id=>!previous.includes(id)))
    assert.equal(films.filter(f=>f.year<1950).length,expected)
    assert.ok(films.slice(0,6).filter(f=>f.year<1950).length<=1)
    for (let i=0;i<12;i+=3) assert.ok(films.slice(i,i+3).filter(f=>f.year<1970).length<=1)
    for (let decade=1970;decade<=2010;decade+=10) {
      const count = films.filter(f=>f.year>=decade && f.year<decade+10).length
      assert.ok(count === 1 || count === 2)
    }
    previous=ids
  }
})
test('rate limits pause matching requests and leave the other service available',async t=>{
  const {suggestions,portraits,getFilm,ServicePaused} = await import('../projects/are-they-still-alive/data.mjs?throttle-test')
  const signal = new AbortController().signal
  let now = Date.UTC(2026,1,1)
  t.mock.method(Date,'now',()=>now)
  const fetch = t.mock.method(globalThis,'fetch',async url=>{
    if (url.startsWith('https://query.wikidata.org')) return new Response('',{status:429})
    return new Response('',{status:429,headers:{'Retry-After':'12'}})
  })
  await assert.rejects(suggestions('example',signal),ServicePaused)
  now += 11999
  await assert.rejects(portraits(['portrait.jpg'],signal),ServicePaused)
  assert.equal(fetch.mock.callCount(),1)
  await assert.rejects(getFilm('Q123',signal),ServicePaused)
  assert.equal(fetch.mock.callCount(),2)
  now += 1
  await assert.rejects(suggestions('example',signal),ServicePaused)
  await assert.rejects(getFilm('Q123',signal),ServicePaused)
  assert.equal(fetch.mock.callCount(),3)
  now += 60000
  await assert.rejects(getFilm('Q123',signal),ServicePaused)
  assert.equal(fetch.mock.callCount(),4)
})
test('each featured film has a verified main cast inside the full cast',()=>{
  for (const film of classics) {
    assert.ok(film.main.length && !film.unmatched)
    assert.ok(film.main.every(id=>film.cast.some(p=>p.id===id)))
    assert.equal(new Set(film.cast.map(p=>p.id)).size,film.cast.length)
  }
})
