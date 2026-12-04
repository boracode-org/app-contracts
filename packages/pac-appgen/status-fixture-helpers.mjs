// Synthetic contract source composition only. Nothing here ships in a generated app.
import {join} from 'node:path';
import {builtDeferred,setupDeferred} from './deferred-fixture-helpers.mjs';
import {repo,read} from './view-fixture-helpers.mjs';
function withTracking(kind,state) {
  state.view.action.followup.tracking=read(join(repo,'packages/pac-appgen/status-fixtures',kind+'.tracking.json'));
  if(kind==='catalog'){
    state.typed.queries.my_created_order.select.product='item.name';
    state.view.action.followup.fields=state.view.action.followup.fields.map(field=>
      field.alias==='quantity'?{...field,label:'Units requested'}:field);
  }
}
export const builtStatus=(kind,edit=()=>{})=>builtDeferred(kind,state=>{withTracking(kind,state);edit(state);});
export const setupStatus=(kind,edit=()=>{})=>setupDeferred(kind,state=>{withTracking(kind,state);edit(state);});
