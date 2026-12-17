export function money(value){if(!value||typeof value!=='object'||value.amount===null||value.amount===undefined||String(value.amount).trim()===''||!Number.isFinite(Number(value.amount))||!/^[A-Z]{3}$/.test(value.currency||''))return null;return{amount:Number(value.amount)/100,currency:value.currency};}
export function amountFields(amounts,reference,line){
 if(amounts?.parentOrderMap?.parentOrderSn!==reference)throw Error('TEMU · Montants d’une autre commande');
 const matches=(amounts.orderList||[]).filter(x=>String(x.orderSn)===String(line.source_payload?.temuOrderSn||line.source_line));
 if(matches.length!==1)throw Error('TEMU · Montant de la ligne absent ou ambigu');
 const a=matches[0],q=Number(line.quantity);if(!(q>0)||a.quantity!=null&&Number(a.quantity)!==q)throw Error('TEMU · Quantité du montant différente de la commande');
 const total=money(a.basePrice),unit=money(a.unitBasePrice),base=total||unit&&{...unit,amount:unit.amount*q};
 if(!base||base.amount<0)throw Error('TEMU · Prix de vente absent ou invalide');
 if(total&&unit&&(total.currency!==unit.currency||Math.abs(total.amount-unit.amount*q)>0.02))throw Error('TEMU · Prix total et unitaire incohérents');
 const out={'Total du prix de base après réduction':'','Prix de base total':base.amount+' '+base.currency};
 const shipTtc=money(a.shipAmountTotalTaxIncl),shipTax=money(a.shipTaxAmount);
 if(shipTtc&&shipTax){if(shipTtc.currency!==base.currency||shipTax.currency!==base.currency||shipTax.amount>shipTtc.amount)throw Error('TEMU · Contribution livraison incohérente');out["Total de l'expédition (hors taxes)"]=(shipTtc.amount-shipTax.amount)+' '+base.currency;out["Taxe d'expédition"]=shipTax.amount+' '+base.currency;}
 if(amounts.v3CommercialBasis?.source==='temu_estimated_revenue'){out['Prix de vente (hors taxes)']=base.amount+' '+base.currency;const tax=money(a.productTaxAmount);if(tax)out['Taxe sur les produits']=tax.amount+' '+tax.currency;return out;}
 const retail=money(a.unitRetailPriceVatExcl),retailTtc=money(a.unitRetailPriceVatIncl);
 if(retail&&retail.currency===base.currency){out['Prix de vente (hors taxes)']=retail.amount*q+' '+base.currency;if(retailTtc&&retailTtc.currency===base.currency)out['Taxe sur les produits']=(retailTtc.amount-retail.amount)*q+' '+base.currency;}
 return out;
}
export async function readOrderAmounts(api,reference){let amounts;try{amounts=await api.read('bg.order.amount.query',{parentOrderSn:reference});}catch(e){if(String(e.message).includes('3000032'))throw Error('TEMU · Boutique à réautoriser dans Seller Center : accès aux montants de commande absent (3000032)');throw e;}if(amounts?.parentOrderMap?.parentOrderSn!==reference||!Array.isArray(amounts.orderList)||!amounts.orderList.length)throw Error('TEMU · Réponse montants incomplète ou incohérente');return{data:amounts,at:new Date().toISOString()};}
// Recovered jobs written by older versions stored the estimate in amount.
export function temuParcelCost(parcel){
 const actual=parcel.amount!=null&&String(parcel.amount).trim()!==''&&parcel.costEstimated!==true&&Number(parcel.shippingLabelStatus)!==2;
 if(actual)return {amount:parcel.amount,currency:parcel.currency,estimated:false};
 const amount=parcel.estimatedAmount??(parcel.costEstimated===true?parcel.amount:null);
 if(amount==null||String(amount).trim()==='')return null;
 return {amount,currency:parcel.estimatedCurrencyCode||parcel.currency,estimated:true};
}

export function quoteCost(job,vat){
 const parcels=job?.result?.packageInfoResultList||[];
 let price=job?.plan,estimated=true,purchaseQuote=false,source='Devis TEMU final';
 const purchasedPackages=job?.packages;
 const acceptedPurchaseQuote=job?.attempt_id&&price&&Array.isArray(purchasedPackages)&&purchasedPackages.length===parcels.length&&
  (price.request?.sendRequestList?.length??1)===parcels.length&&new Set(purchasedPackages).size===parcels.length&&
  parcels.every(p=>purchasedPackages.includes(p.packageSn)&&Number(p.shippingLabelStatus)===1&&p.trackingNumber);
 if(parcels.length){
  const refs=[...new Set(parcels.flatMap(p=>(p.orderSendInfoList||[]).map(l=>l.parentOrderSn)))];
  if(refs.length>1)throw Error('TEMU · Répartition du coût du colis groupé à renseigner');
  const seen=new Set(),costs=[];
  for(const parcel of parcels){
   if(!parcel.packageSn||seen.has(parcel.packageSn))throw Error('TEMU · Colis absent ou dupliqué dans le coût d’étiquette');
   seen.add(parcel.packageSn);
   const cost=temuParcelCost(parcel);
   if(!cost)continue;
   if(cost.currency!=='EUR')throw Error('TEMU · Conversion du coût d’étiquette '+(cost.currency||'sans devise')+' à renseigner');
   const amount=String(cost.amount).trim().replace(/(?:EUR|€)/g,'').trim();
   if(!/^\d+(?:[.,]\d{1,2})?$/.test(amount))throw Error('TEMU · Coût TTC du colis à renseigner');
   costs.push({cents:Math.round(Number(amount.replace(',','.'))*100),estimated:cost.estimated});
  }
  if(costs.length===parcels.length){
   price={amount:costs.reduce((sum,cost)=>sum+cost.cents,0)/100,currency:'EUR'};
   estimated=costs.some(cost=>cost.estimated);
   source=estimated?'Coût étiquette TEMU estimé':'Coût réel étiquette TEMU';
  }else if(acceptedPurchaseQuote){
   purchaseQuote=true;
   source='Prix du devis accepté lors de l’achat TEMU';
  }else if((price?.request?.sendRequestList?.length??1)!==parcels.length)price=null;
 }
 if(!price)return null;
 if(price.amount===null||price.amount===undefined||!Number.isFinite(Number(price.amount))||Number(price.amount)<0)throw Error('TEMU · Coût TTC de l’étiquette invalide');
 if(price.currency!=='EUR')throw Error('TEMU · Conversion du coût d’étiquette '+price.currency+' à renseigner');
 if(!Number.isFinite(vat)||vat<0||vat>1)throw Error('TEMU · TVA de l’étiquette à renseigner');
 return {ttc:Number(price.amount),ht:Number(price.amount)/(1+vat),vat,currency:'EUR',source,estimated,purchaseQuote};
}
