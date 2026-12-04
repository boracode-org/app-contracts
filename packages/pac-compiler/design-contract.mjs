import {createHash} from 'node:crypto'
import {contrastRatio,DtcgEmitterHandler,lint} from '@google/design.md/linter'

const blockWarnings=new Set(['contrast-ratio','token-like-ignored','unknown-key','broken-ref'])
export function compileDesign(source){
 if(typeof source!=='string'||!source.isWellFormed()||Buffer.byteLength(source)>16384)throw Error('DESIGN.md must be well-formed text, at most 16 KiB')
 // Portable theme packs have no file, network, or script resolution.
 const {findings,designSystem}=lint(source)
 const blocked=findings.filter(x=>x.severity==='error'||blockWarnings.has(x.rule))
 if(blocked.length)throw Error(JSON.stringify(blocked))
 if(designSystem.unknownKeys.length)throw Error('Unsupported top-level DESIGN.md key in PAC theme')
 const roles={}
 for(const role of ['panel','button-primary']){
  const component=designSystem.components.get(role)
  const get=k=>component?.properties.get(k)
  const bg=get('backgroundColor'),fg=get('textColor')
  if(![bg,fg].every(c=>c?.type==='color'&&/^#[0-9a-f]{6}$/i.test(c.hex)&&(c.a===undefined||c.a===1)))
    throw Error(role+' requires opaque text and background colors')
  if(contrastRatio(bg,fg)<4.5)throw Error(role+' requires at least 4.5:1 contrast')
  roles[role]={background:bg.hex,color:fg.hex}
 }
 const spacing=designSystem.spacing.get('md'), rounded=designSystem.rounded.get('md')
 for(const token of [spacing,rounded])if(token?.type!=='dimension'||token.unit!=='px'||!Number.isFinite(token.value)||token.value<0||token.value>48)
   throw Error('spacing.md and rounded.md require 0–48px')
 const tokens=new DtcgEmitterHandler().execute(designSystem)
 if(!tokens.success)throw Error('DTCG export failed')
 return {profile:'pac.design/v1',sourceFormat:'design.md@0.4.0',sourceSha256:createHash('sha256').update(source).digest('hex'),roles,spacingPx:spacing.value,radiusPx:rounded.value,dtcg:tokens.data}
}
