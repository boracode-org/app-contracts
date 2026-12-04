const token=/^[a-z][a-z0-9_]{0,47}$/
export function projectSurface(input, allowedActions){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='action,label,title'||!['title','label'].every(k=>typeof input[k]==='string'&&input[k].isWellFormed()&&input[k].trim().length&&[...input[k]].length<=80)||typeof input.action!=='string'||!token.test(input.action)||!allowedActions.has(input.action))throw Error('Surface exceeds the approved component/action contract')
 const {title,label,action}=input, j=JSON.stringify
 return {
  a2ui:[{version:'v0.9',createSurface:{surfaceId:'pac',catalogId:'https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json'}},{version:'v0.9',updateComponents:{surfaceId:'pac',components:[
   {id:'root',component:'Column',children:['title','action']},{id:'title',component:'Text',text:title},
   {id:'action',component:'Button',child:'label',action:{event:{name:action}}},{id:'label',component:'Text',text:label}
  ]}}],
  openui:'root = PACScreen('+j(title)+', '+j(label)+', '+j(action)+')\n',
  jsonRender:{root:'root',elements:{root:{type:'Stack',props:{},children:['title','action']},title:{type:'Text',props:{text:title}},action:{type:'Button',props:{label},on:{press:{action}}}}},
 }
}
export function viewPrompt(brief, allowedActions){
 if(typeof brief!=='string'||!brief.trim()||brief.length>500||!(allowedActions instanceof Set)||allowedActions.size<1||allowedActions.size>8||[...allowedActions].some(a=>!token.test(a)))throw Error('Invalid view request')
 return 'Return JSON only with title, label, action. Preserve the requested title and button wording exactly. Action is its exact lower_snake_case identifier. Valid actions: '+[...allowedActions].join(', ')+'. User request: '+brief
}

// Free-form text can suggest presentation; the user-selected operation is not
// a model output. Even an otherwise allowlisted substitute is rejected.
export function bindSurfaceCopy(copy,selectedAction,approvedActions){
 if(!copy||typeof copy!=='object'||Array.isArray(copy)||Object.keys(copy).sort().join(',')!=='label,title')throw Error('Model can draft surface copy only')
 const intent={...copy,action:selectedAction}
 return {intent,projections:projectSurface(intent,approvedActions)}
}
