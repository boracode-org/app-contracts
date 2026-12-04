const q=JSON.stringify
export function orderInventoryModel(ops){
 const branches=ops.lifecycle.edges.map(([from,id,to],i)=>{
  const a=ops.actions[id]
  const actorDomain=a.scope==='owner'?'Shoppers':'{'+q(a.role)+'}'
  return 'Step'+i+' ==\n  \\E who \\in '+actorDomain+', o \\in Shoppers :\n    /\\ phase[o] = '+q(from)+'\n'+
   (a.scope==='owner'?'    /\\ who = o\n':'')+"    /\\ phase' = [phase EXCEPT ![o] = "+q(to)+"]\n    /\\ stock' = "+(a.effect==='restock'?'stock+1':'stock')
 })
 const model='---- MODULE OrderInventory ----\nEXTENDS Integers, FiniteSets\nVARIABLES stock, phase\nShoppers == {"a","b"}\nInitial == 1\nInit == /\\ stock = Initial /\\ phase = [o \\in Shoppers |-> "unplaced"]\n'+
 "Place == \\E o \\in Shoppers : /\\ phase[o] = \"unplaced\" /\\ stock > 0 /\\ phase' = [phase EXCEPT ![o] = "+q(ops.lifecycle.initial)+"] /\\ stock' = stock-1\n"+
 branches.join('\n')+'\nNext == \\/ Place\n'+branches.map((_,i)=>'        \\/ Step'+i).join('\n')+
 '\nSpec == Init /\\ [][Next]_<<stock,phase>>\nConserved == stock + Cardinality({o \\in Shoppers : phase[o] \\notin {"unplaced", '+ops.lifecycle.terminal.map(q).join(', ')+'}}) = Initial\nStockBound == stock \\in 0..Initial\n====\n'
 return {'OrderInventory.tla':model,'OrderInventory.cfg':'SPECIFICATION Spec\nINVARIANT Conserved\nINVARIANT StockBound\nCHECK_DEADLOCK FALSE\n'}
}
