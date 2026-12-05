import generated from './machine/compiler.generated.mjs';

// The public API is stable. Authored semantic and emission decisions are supplied
// by the sealed generated module, not a runtime fallback to the old compiler.
export const example={schema:'pac.machine/v1',id:'review',initial:'draft',states:['draft','review','approved','declined'],terminal:['approved','declined'],edges:[['draft','submit','review'],['review','approve','approved'],['review','decline','declined']]};
export const lint=generated.lintMachine;
export const compile=generated.emitMachine;
export function simulate(s,state,event){
 return s.edges.find(x=>x[0]===state&&x[1]===event)?.[2]??null;
}
