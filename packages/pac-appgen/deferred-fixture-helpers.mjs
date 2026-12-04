// Contracts and synthetic operator setup only; never copied into generated servers.
import {join} from 'node:path';
import {builtCreate, setupCreate} from './create-fixture-helpers.mjs';
import {repo,read} from './view-fixture-helpers.mjs';

export const cases={
  catalog:{
    command:'create_stock_order',entity:'purchase_order',scope:'store',actor:{id:'qualification_desk',role:'payment_service',tenant:'north'},
    otherTenant:'south',pending:'awaiting_decision',settled:'confirmed',opposite:'declined',
    decision:'confirm',deny:'decline',route:'/queries/my_created_order',inspect:'Summit Field Jacket',
    login:'Open trail catalog',submit:'Create order request',title:'Order request queued',focus:'Your saved order',
    input:{records:{item:{id:'h',revision:0}},key:'pending_fixture',input:{quantity:2}}
  },
  crm:{
    command:'create_account_contact',entity:'contact',scope:'workspace',actor:{id:'qualification_desk',role:'manager',tenant:'alpha'},
    otherTenant:'beta',pending:'awaiting_review',settled:'qualified',opposite:'archived',
    decision:'qualify',deny:'archive',route:'/queries/my_created_contact',inspect:'Aster Energy',
    login:'Open accounts',submit:'Save contact',title:'Contact queued for review',focus:'Saved contact',
    input:{records:{account:{id:'shared',revision:0}},key:'pending_fixture',input:{name:'Riley Sample',note:'Implementation lead'}}
  }
};
function author(kind,state) {
  const {command,defer,release}=read(join(repo,'packages/pac-appgen/deferred-fixtures',kind+'.decision.json'));
  const setup=cases[kind],entity=state.typed.entities[setup.entity], contract=state.command.commands[command];
  if(!state.typed.roles.includes(setup.actor.role))state.typed.roles.push(setup.actor.role);
  if(kind==='catalog')state.typed.entities.product.access[setup.actor.role]={read:['sku','on_hand'],where:[{field:'published',value:true}]};
  entity.fields.decision_desk={type:'id'};
  entity.access[setup.actor.role]={read:['id','status'],where:[{field:'decision_desk',actor:'id'}]};
  contract.create.fields.decision_desk={value:setup.actor.id};
  contract.create.fields.status={value:defer.pending};
  contract.defer=defer;
  state.release.commandEffects[command].create.fields.push('decision_desk');
  state.release.commandEffects[command].defer=release;
  state.view.action.success=setup.title;
  if(kind==='crm'){
    state.typed.queries.my_created_contact.select.status='status';
  }
}
export const setupDeferred=(kind,edit=()=>{})=>setupCreate(kind,state=>{author(kind,state);edit(state);});
export const builtDeferred=(kind,edit=()=>{})=>builtCreate(kind,state=>{author(kind,state);edit(state);});
