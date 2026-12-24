import {test} from 'node:test'
import assert from 'node:assert/strict'
import {statistics, parseFilm, asMovie, combine, displayDate, filmQuery} from '../projects/are-they-still-alive/data.mjs'
import {classics} from '../projects/are-they-still-alive/classics.mjs'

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
test('the twelve distinct film tiles use sourced poster thumbnails',()=>{
  assert.equal(classics.length,12)
  assert.equal(new Set(classics.map(f=>f.id)).size,12)
  for (const {poster} of classics) {
    assert.ok(poster.name)
    assert.match(poster.src,/^https:\/\/(thumb|upload)\.wikimedia\.org\/wikipedia\//)
  }
})
test('each featured film has a verified main cast inside the full cast',()=>{
  for (const film of classics) {
    assert.ok(film.main.length && !film.unmatched)
    assert.ok(film.main.every(id=>film.cast.some(p=>p.id===id)))
    assert.equal(new Set(film.cast.map(p=>p.id)).size,film.cast.length)
  }
})
