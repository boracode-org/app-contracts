import {openModel} from './model.mjs'
const display=document.querySelector('#result')
openModel({fixture:true,progress:s=>display.textContent=s}).then(model=>{
  window.pacLocalEval=(p,kind)=>model.testGenerate(p,kind)
  display.textContent='READY'
}).catch(e=>display.textContent='ERROR: '+e.message)
