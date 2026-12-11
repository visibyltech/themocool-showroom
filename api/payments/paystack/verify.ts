import { verifyIdToken } from '../../../lib/firebaseAdmin.js';
type Req = import('node:http').IncomingMessage & { body?: any };
interface Res { setHeader(name:string,value:string):this; status(code:number):this; json(body:unknown):this; }
async function authenticated(req:Req,res:Res){
 const h=typeof req.headers.authorization==='string'?req.headers.authorization:'';
 if(!h.startsWith('Bearer ')){res.status(401).json({error:'Please sign in to continue.'});return false;}
 try{await verifyIdToken(h.slice(7).trim());return true;}
 catch{res.status(401).json({error:'Your session expired. Please sign in again.'});return false;}
}

export default async function handler(req:Req,res:Res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({error:'Method not allowed.'});}
 try{
  if(!await authenticated(req,res))return;
  const secret=process.env.PAYSTACK_SECRET_KEY;
  if(!secret)return res.status(503).json({error:'PAYSTACK_SECRET_KEY is missing from this deployment.'});
  const {reference,orderId}=req.body||{};
  if(typeof reference!=='string'||!reference||typeof orderId!=='string'||!orderId)return res.status(400).json({error:'Payment reference and order ID are required.'});
  const response=await fetch('https://api.paystack.co/transaction/verify/'+encodeURIComponent(reference),{headers:{Authorization:'Bearer '+secret,Accept:'application/json'}});
  const raw=await response.text();let data:any={};try{data=raw?JSON.parse(raw):{};}catch{}
  const payment=data.data;
  if(!response.ok||data.status!==true||payment?.status!=='success')return res.status(400).json({verified:false,error:payment?.gateway_response||data.message||'Paystack has not confirmed this payment as successful.'});
  const paidAmount=Math.round(Number(payment.amount||0)/100);
  if(!Number.isFinite(paidAmount)||paidAmount<=0)return res.status(400).json({verified:false,error:'Paystack returned an invalid payment amount.'});
  const meta=payment.metadata||{};
  if(String(meta.orderId||'')!==orderId)return res.status(400).json({verified:false,error:'This payment reference does not belong to the supplied order.'});
  return res.status(200).json({verified:true,duplicate:false,reference,amount:paidAmount,receipt:'PAYSTACK-'+reference,channel:payment.channel,paidAt:payment.paid_at});
 }catch(e){console.error('Paystack verification error',e);return res.status(502).json({verified:false,error:'Could not verify payment with Paystack. Please retry.'});}
}
