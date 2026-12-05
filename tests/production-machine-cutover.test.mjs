import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {test} from 'node:test';
import {compile,lint} from '../packages/pac-compiler/spec.mjs';
import {compile as legacy,lint as legacyLint} from '../references/compiler-core/semantic/legacy-spec.mjs';
import {seed} from '../packages/pac-compiler/machine/host.mjs';
const repo=new URL('../',import.meta.url);
const bytes=path=>readFileSync(new URL(path,repo));
const digest=x=>createHash('sha256').update(x).digest('hex');
const basic={schema:'pac.machine/v1',id:'cutover',initial:'open',states:['open','approved','closed'],
 terminal:['closed'],edges:[['open','approve','approved'],['open','close','closed'],['approved','close','closed']]};
test('production generated artifact is reproducible, sealed by Studio, and independent of its legacy oracle',()=>{
 const oracle=bytes('references/compiler-core/semantic/legacy-spec.mjs');
 assert.equal(digest(oracle),'47996eb64f302889841d51f19794f01476f76e9b69ca934e66b41499bf3d701b');
 const source=bytes('references/compiler-core/semantic/semantic.pac.json');
 const artifact='packages/pac-compiler/machine/compiler.generated.mjs';
 const host='packages/pac-compiler/machine/host.mjs';
 assert.equal(bytes(artifact).toString(),seed(JSON.parse(source)));
 const lock=JSON.parse(bytes('references/pac-studio/compiler-lock.json'));
 for(const path of [artifact,host,'packages/pac-compiler/spec.mjs','references/compiler-core/semantic/semantic.pac.json']){
  assert.equal(digest(bytes(path)),lock.entries[path]);
 }
 assert(!bytes('packages/pac-compiler/spec.mjs').toString().includes('legacy-spec.mjs'));
});

test('production entry point matches the pinned oracle across valid permutations and layered diagnostic mutants',t=>{
 const candidates=[basic,null,[],true,{...basic,foo:1},{...basic,initial:5},{...basic,terminal:[null]},{...basic,edges:[null]}];
 for(let n=2;n<=16;n++){
  const states=Array.from({length:n},(_,i)=>'state_'+i);
  const edges=states.slice(0,-1).map((s,i)=>[s,'move',states[i+1]]);
  const graph={...basic,id:'bounded_'+n,initial:states[0],states,terminal:states.slice(-1),edges};
  const max={...graph,edges:[...edges,...Array.from({length:48-edges.length},(_,i)=>['state_0','extra_'+i,states.at(-1)])]};
  candidates.push(graph,max,{...graph,states:[...states].reverse(),edges:[...edges].reverse()},
   {...graph,edges:[...edges,edges[0]]},{...graph,initial:'missing'},
   {...graph,edges:[...edges,[states.at(-1),'out','missing']]},{...graph,terminal:['missing']},
   {...graph,states:[...states,'orphan']},{...graph,edges:[...edges,['missing','in',states[0]]]},
   {...graph,states:[...states,'cycle'],edges:[...edges,[states[0],'branch','cycle'],['cycle','retry','cycle']]});
 }
 for(const x of candidates){
  assert.deepEqual(lint(x),legacyLint(x));
  assert.deepEqual(compile(x),legacy(x));
 }
 const inputs=candidates.filter(x=>legacy(x).ok).slice(0,15);
 for(let i=0;i<12;i++)for(const x of inputs){legacy(x);compile(x);}
 const speed=fn=>{const start=performance.now();for(const x of inputs)fn(x);return performance.now()-start;};
 const old=[],fresh=[];
 for(let i=0;i<50;i++){if(i%2){fresh.push(speed(compile));old.push(speed(legacy));}else{old.push(speed(legacy));fresh.push(speed(compile));}}
 const median=xs=>+xs.sort((a,b)=>a-b)[Math.floor(xs.length/2)].toFixed(4);
 t.diagnostic(JSON.stringify({cases:candidates.length,timingRoots:inputs.length,legacyMedianMs:median(old),generatedMedianMs:median(fresh)}));
});
