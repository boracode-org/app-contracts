import {engine} from './app-semantics/validator.generated.mjs';
import {renderApp} from './emission/app-targets.generated.mjs';
export const valid=engine.valid;
export function compileApp(source){
 const {machine:m,emitted}=engine.validate(source);
 const data={title:source.title,actions:source.actions,events:emitted};
 return {plan:{...structuredClone(source),machine:m.spec},artifacts:{...m.artifacts,...renderApp(data)}};
}
