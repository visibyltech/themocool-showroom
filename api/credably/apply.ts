import crypto from 'node:crypto';
import { verifyIdToken } from '../../lib/firebaseAdmin.js';

type Req = import('node:http').IncomingMessage & { body?: any };
interface Res { setHeader(name:string,value:string):this; status(code:number):this; json(body:unknown):this; }

function findString(value:any, keys:string[]):string|undefined {
  if (!value || typeof value !== 'object') return;
  for (const k of keys) if (typeof value[k] === 'string' && value[k].trim()) return value[k].trim();
  for (const v of Object.values(value)) { const found=findString(v,keys); if(found)return found; }
}
function findBool(value:any, keys:string[]):boolean|undefined {
  if (!value || typeof value !== 'object') return;
  for (const k of keys) if (typeof value[k] === 'boolean') return value[k];
  for (const v of Object.values(value)) { const found=findBool(v,keys); if(found!==undefined)return found; }
}
function findArray(value:any):any[] {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  for (const k of ['data','items','results','products','customers']) if(Array.isArray(value[k])) return value[k];
  for (const v of Object.values(value)) { const found=findArray(v); if(found.length)return found; }
  return [];
}
function idem(uid:string, ref:string, action:string) { return crypto.createHash('sha256').update('thermocool:'+uid+':'+ref+':'+action).digest('hex'); }
function normalizeNigerianPhone(value:string):string {
  const raw=String(value||'').trim();
  const digits=raw.replace(/[^0-9]/g,'');
  if(raw.startsWith('+')) return '+'+digits;
  if(digits.startsWith('234') && digits.length===13) return '+'+digits;
  if(digits.startsWith('0') && digits.length===11) return '+234'+digits.slice(1);
  if(digits.length===10) return '+234'+digits;
  return raw;
}
async function api(path:string,key:string,origin:string,body?:Record<string,unknown>,idempotencyKey?:string) {
  const response=await fetch(new URL('/v1'+path,origin),{
    method:body?'POST':'GET',
    headers:{Authorization:'Bearer '+key,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{}),...(idempotencyKey?{'Idempotency-Key':idempotencyKey}:{})},
    ...(body?{body:JSON.stringify(body)}:{})
  });
  const raw=await response.text(); let data:any={}; try{data=raw?JSON.parse(raw):{};}catch{data={message:raw.slice(0,300)};}
  if(!response.ok){const e:any=new Error(data.message||data.error||'Credably request failed ('+response.status+')');e.status=response.status;throw e;}
  return data;
}
export default async function handler(req:Req,res:Res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({error:'Method not allowed.'});}
  try {
    const auth=typeof req.headers.authorization==='string'?req.headers.authorization:'';
    if(!auth.startsWith('Bearer '))return res.status(401).json({error:'Please sign in before applying for Credably.'});
    const user=await verifyIdToken(auth.slice(7).trim());
    const key=process.env.CREDIBLY_API_KEY;
    if(!key)return res.status(503).json({status:'awaiting_credentials',error:'CREDIBLY_API_KEY is not configured.'});
    const base=new URL(process.env.CREDIBLY_BASE_URL||'https://api.credably.ng');
    if(base.protocol!=='https:'||base.hostname!=='api.credably.ng')return res.status(503).json({error:'CREDIBLY_BASE_URL must be https://api.credably.ng/v1'});
    const {applicationNumber,customerName,customerEmail,customerPhone,items}=req.body||{};
    const normalizedPhone=normalizeNigerianPhone(String(customerPhone||''));
    if(!customerName||!customerEmail||!normalizedPhone||!Array.isArray(items)||items.length!==1)
      return res.status(400).json({error:'Credably financing currently requires one product per application and complete customer contact details.'});
    const item=items[0];
    if(!item.productId||!item.name||Number(item.quantity||1)!==1||!Number.isFinite(Number(item.unitPriceNgn))||Number(item.unitPriceNgn)<=0)
      return res.status(400).json({error:'Credably applications must contain one unit of one valid product.'});
    const ref=String(applicationNumber||('BNPL_'+Date.now()));
    const origin=base.origin;
    const catalog=await api('/products?page=1&limit=100',key,origin);
    const products=findArray(catalog);
    const sku=String(item.productId), name=String(item.name).trim().toLowerCase();
    const existing=products.find((p:any)=>String(p.sku||p.SKU||p.externalId||'').trim()===sku||String(p.name||p.title||'').trim().toLowerCase()===name);
    let productId=existing?findString(existing,['id','productId']):undefined;
    if(!productId){
      const created=await api('/products',key,origin,{
        name:String(item.name).trim(),description:String(item.name).trim(),brand:String(item.brand||'Thermocool'),
        category:String(item.category||'ELECTRONICS').toUpperCase(),sku,price:Number(item.unitPriceNgn),stockQuantity:1
      },idem('catalog',sku,'product-create'));
      productId=findString(created,['id','productId']);
      if(!productId){
        const refreshed=await api('/products?page=1&limit=100',key,origin);
        const match=findArray(refreshed).find((p:any)=>String(p.sku||p.SKU||p.externalId||'').trim()===sku||String(p.name||p.title||'').trim().toLowerCase()===name);
        productId=match?findString(match,['id','productId']):undefined;
      }
    }
    if(!productId)throw new Error('Credably did not return a product ID. No financing application was submitted.');
    let lookup:any;
    try{lookup=await api('/customers/lookup',key,origin,{phone:String(customerPhone)},idem(user.uid,ref,'customer-lookup'));}
    catch(e:any){if(e.status!==404&&!/customer not found|no customer/i.test(e.message||''))throw e;}
    let customerId=lookup?findString(lookup,['customerId','id']):undefined;
    let ready=lookup?findBool(lookup,['readyToApply','canApply']):undefined;
    let createdCustomer=false;
    if(!customerId){
      const parts=String(customerName).trim().split(/\s+/);
      const customer=await api('/customers',key,origin,{firstName:parts.shift()||String(customerName),lastName:parts.join(' ')||(parts[0]||String(customerName).trim()),email:String(customerEmail),phone:normalizedPhone},idem(user.uid,ref,'customer-create'));
      customerId=findString(customer,['customerId','id']); ready=findBool(customer,['readyToApply','canApply'])??false; createdCustomer=true;
    }
    if(!customerId)throw new Error('Credably did not return a customer ID.');
    if(ready===false){
      if(!createdCustomer)await api('/customers/'+encodeURIComponent(customerId)+'/resend-invite',key,origin,{},idem(user.uid,ref,'customer-invite'));
      return res.status(200).json({status:'customer_invited',reference:customerId,providerMessage:'Credably has sent a secure profile-completion invitation. Complete it before continuing; no approval has been assumed.'});
    }
    let started:any;
    try{started=await api('/installments',key,origin,{productId,downPayment:0,tenureMonths:6,customerId},idem(user.uid,ref,'installment-start'));}
    catch(e:any){if(/dateOfBirth/i.test(e.message||''))return res.status(200).json({status:'awaiting_credentials',reference:customerId,checkoutUrl:'https://customer.credably.ng',providerMessage:'Complete your identity profile securely on Credably. Your date of birth is not collected on this website.'});throw e;}
    const installmentId=findString(started,['installmentId','id']);
    const state=String(findString(started,['state','status'])||'').toLowerCase();
    if(!installmentId)throw new Error('Credably did not return an installment ID.');
    if(state==='declined')return res.status(422).json({status:'declined',reference:installmentId,providerMessage:findString(started,['reason','declineReason','message'])||'Credably declined this application.'});
    if(state==='requires_device')return res.status(409).json({status:'requires_device',reference:installmentId,providerMessage:'Credably requires the product serial number or IMEI. Contact the showroom to complete this step.'});
    const confirmed=await api('/installments/'+encodeURIComponent(installmentId)+'/confirm',key,origin,{tenureMonths:6,paymentInterval:'WEEKLY'},idem(user.uid,ref,'installment-confirm'));
    const checkout=findString(confirmed,['checkoutUrl','checkoutURL','checkout_url','paymentUrl','url']);
    if(!checkout)return res.status(200).json({status:findString(confirmed,['state','status'])||'pending',reference:installmentId,providerMessage:findString(confirmed,['message'])||'Credably received the application but has not returned a checkout link.'});
    const checkoutUrl=new URL(checkout);
    if(checkoutUrl.protocol!=='https:'||(checkoutUrl.hostname!=='credably.ng'&&!checkoutUrl.hostname.endsWith('.credably.ng')))throw new Error('Credably returned an untrusted checkout URL.');
    return res.status(200).json({status:'submitted',reference:installmentId,checkoutUrl:checkoutUrl.toString(),providerMessage:'Continue securely with Credably to complete your application.'});
  } catch(e:any) {
    console.error('Credably application error:',e);
    // Credably may validate dateOfBirth at application OR confirmation time.
    // Never invent or collect a customer's DOB here; route them to Credably's secure profile.
    if (/dateOfBirth/i.test(String(e?.message || ''))) {
      return res.status(200).json({
        status:'awaiting_credentials',
        checkoutUrl:'https://customer.credably.ng',
        providerMessage:'Credably needs you to complete your date of birth in your secure Credably profile before financing can continue. No date of birth is stored by this showroom.'
      });
    }
    return res.status(Number(e?.status)||502).json({error:e instanceof Error?e.message:'Credably application failed.'});
  }
}
