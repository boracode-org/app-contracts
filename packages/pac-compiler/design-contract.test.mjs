import assert from 'node:assert/strict'
import {existsSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import test from 'node:test'
import {compileDesign} from './design-contract.mjs'

const source=n=>readFileSync(new URL('./design-examples/'+n+'/DESIGN.md',import.meta.url),'utf8')
const paper=source('paper')
test('two themes resolve to distinct roles and repeatable DTCG output',()=>{
 const a=compileDesign(paper),b=compileDesign(source('night'))
 assert.deepEqual(a,compileDesign(paper))
 assert.notEqual(a.sourceSha256,b.sourceSha256)
 assert.equal(a.roles.panel.color,'#182721')
 assert.equal(b.roles.panel.color,'#f0f2ff')
 assert.ok(Object.keys(a.dtcg).length)
})
test('missing references and accessible contrast regressions block compilation',()=>{
 assert.throws(()=>compileDesign(paper.replace('{colors.surface}','{colors.missing}')),/broken-ref/)
 assert.throws(()=>compileDesign(paper.replace('#FFFFFF','#163C34')),/contrast-ratio/)
})
test('rejects alpha, missing roles, unknown keys, and oversize input',()=>{
 assert.throws(()=>compileDesign(paper.replace('#173D35','#173D3580')),/opaque|contrast/)
 assert.throws(()=>compileDesign(paper.replace('  panel:', '  other:')),/panel requires/)
 assert.throws(()=>compileDesign(paper.replace('name:','customSetting: 123\nname:')),/Unsupported/)
 assert.throws(()=>compileDesign('x'.repeat(16385)),/16 KiB/)
})
test('CLI remains headless by default and gates design before writing any output',()=>{
 const dir=mkdtempSync(join(tmpdir(),'pac-design-cli-'))
 const run=(o,...extra)=>spawnSync(process.execPath,[new URL('./cli.mjs',import.meta.url).pathname,'--example',join(dir,o),...extra],{encoding:'utf8'})
 assert.equal(run('headless').status,0)
 assert.equal(existsSync(join(dir,'headless/pac.theme.json')),false)
 const design=new URL('./design-examples/paper/DESIGN.md',import.meta.url).pathname
 const valid=run('valid','--design',design);assert.equal(valid.status,0,valid.stderr)
 assert.equal(JSON.parse(readFileSync(join(dir,'valid/pac.theme.json'),'utf8')).profile,'pac.design/v1')
 assert.deepEqual(JSON.parse(readFileSync(join(dir,'valid/design.tokens.json'),'utf8')),compileDesign(paper).dtcg)
 const bad=join(dir,'bad.md');writeFileSync(bad,paper.replace('#FFFFFF','#163C34'),{flag:'wx'})
 assert.equal(run('bad','--design',bad).status,1)
 assert.equal(existsSync(join(dir,'bad')),false)
})
