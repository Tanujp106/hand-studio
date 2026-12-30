const test = require('node:test')
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {join} = require('node:path')
const vm = require('node:vm')

const context = vm.createContext({})
for (const file of ['glyphs.js','model.js']) {
  vm.runInContext(readFileSync(join(__dirname,'..',file),'utf8'),context)
}
const {D,defaults,geometry,specimen,glyph,validate}=vm.runInContext(
  '({D,defaults,geometry,specimen,glyph,validate})',context)

test('proof omits missing characters and maps uppercase to the same paths',()=>{
  const p={...defaults,text:'A🙂🙂a'}
  const preview=specimen(p,D,false,true)
  assert.equal(preview.missing.join(''),'🙂')
  assert.match(preview.body,/stroke="#ccc"/)
  assert.equal(specimen(p,D,false,false).body,specimen({...p,text:'aa'},D,false,false).body)
  assert.equal(specimen({...p,text:'🙂'},D,false,false).body,'')
})

test('all sample paths render and local overrides keep the source intact',()=>{
  const before=JSON.stringify(D)
  const p=structuredClone(defaults)
  for (const [c,variants] of Object.entries(D)) {
    for (const n of variants.keys()) {
      p.S.alts[c]=n
      const [advance,body]=glyph(p,D,c)
      assert.ok(advance>0)
      assert.match(body,/d="M/)
      assert.doesNotMatch(body,/NaN|Infinity/)
    }
  }
  const a=glyph(p,D,'a')[1], b=glyph(p,D,'b')[1]
  p.S.letters.a={weight:101}
  p.S.points.a2=[[[50,-80],[100,-120]]]
  assert.notEqual(glyph(p,D,'a')[1],a)
  assert.equal(glyph(p,D,'b')[1],b)
  assert.equal(JSON.stringify(D),before)
  assert.deepEqual(validate(JSON.parse(JSON.stringify(p)),D),p)
})

test('pointer coordinates invert slant, ascenders, baseline and descenders',()=>{
  const geo=geometry('g',420,{...defaults.S.global,slant:15,base:31})
  for (const y of [-900,-400,-20,0,350]) {
    const [a,b]=geo.inverse(geo.map([200,y]))
    assert.ok(Math.abs(a-200)<1e-8 && Math.abs(b-y)<1e-8)
  }
})

test('invalid project data is rejected before drawing',()=>{
  for (const bad of [{alts:{a:12}}, {letters:{a:{weight:'80'}}}, {points:{a1:[[[0,null]]]}}]) {
    assert.throws(()=>validate({...defaults,S:{...defaults.S,...bad}},D))
  }
  assert.throws(()=>validate({...defaults,ink:'" onload="alert()'},D))
})
