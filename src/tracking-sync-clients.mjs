import {trackingClient} from './carrier-tracking.mjs';
import {erplainAccount} from './erplain-accounts.mjs';
import {erplainLifecycleGateway} from './erplain-lifecycle-gateway.mjs';
import {connectTemuShops} from './temu-shop-clients.mjs';
import {trackingSyncConfig} from './tracking-sync-config.mjs';

export function trackingSyncClients(directory,{connect=connectTemuShops,clock=Date.now}={}){
 const loadConfig=file=>trackingSyncConfig(directory,file);
 let connection,expires=0;
 const temuFor=async target=>{
  const id=String(target.mallId||'');
  if(!id)throw Error('TEMU : identifiant boutique absent');
  if(!connection||clock()>=expires){
   expires=clock()+15*60000;
   connection=connect(directory,{configLoader:()=>loadConfig('temu-production.json'),allowUnavailableApplications:true})
    .then(({clients})=>({clients,verified:new Map()}))
    .catch(error=>{connection=null;throw error;});
  }
  const {clients,verified}=await connection;
  const api=clients.get(id);
  if(!api)throw Error('TEMU : accès manquant pour la boutique de cette commande');
  if(!verified.has(id)){
   verified.set(id,api.read('bg.open.accesstoken.info.get',{}).then(identity=>{
    if(String(identity.mallId)!==id)throw Error('TEMU : identité de boutique incohérente');
    return api;
   }).catch(error=>{verified.delete(id);throw error;}));
  }
  return verified.get(id);
 };
 return {carrier:trackingClient(directory,{loadConfig}),temuFor,
  gateway:erplainLifecycleGateway(erplainAccount(directory,'live',{loadConfig:()=>loadConfig('erplain-live.json')}))};
}
