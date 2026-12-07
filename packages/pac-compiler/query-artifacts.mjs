import {compileQueryProfile} from './query-profile.mjs';
import {renderQueryEnvelope,renderQueryOperation} from './query-emission/targets.generated.mjs';

const json=value=>JSON.stringify(value,null,2)+'\n';
export function compileQueryArtifacts(source) {
  const plan=compileQueryProfile(source);
  const api=JSON.parse(renderQueryEnvelope({id:plan.id})['query-envelope.json']);
  // Each admitted operation gets a separate bounded evaluation. A legal large
  // profile must not consume the budget of its neighbors.
  for(const query of plan.queries){
    Object.assign(api.paths,JSON.parse(renderQueryOperation({query,exactId:!!query.requireId,none:null})['query-operation.json']));
  }
  return {plan,artifacts:{'query-plan.json':json(plan),'query-openapi.json':json(api)}};
}
