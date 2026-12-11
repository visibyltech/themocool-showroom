import crypto from 'node:crypto';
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
  const {email,amountNgn,orderId,planId,purpose}=req.body||{};
  const amount=Number(amountNgn);
  if(typeof email!=='string'||!/^\S+@\S+\.\S+$/.test(email)||!Number.isFinite(amount)||amount<=0||typeof orderId!=='string'||!orderId)
   return res.status(400).json({error:'A valid email, positive amount and order ID are required.'});
  const origin=(process.env.APP_URL||'https://themocool-showroom.vercel.app').replace(/\/$/,'');
  const reference='TSA-PS-'+Date.now()+'-'+crypto.randomBytes(5).toString('hex').toUpperCase();
  const response=await fetch('https://api.paystack.co/transaction/initialize',{
   method:'POST',headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},
   body:JSON.stringify({email,amount:Math.round(amount*100),currency:'NGN',reference,callback_url:origin+'/checkout?checkout_callback=paystack&orderId='+encodeURIComponent(orderId),metadata:{orderId,planId:planId||null,purpose:purpose||'order_payment'}})
  });
  const raw=await response.text();let data:any={};try{data=raw?JSON.parse(raw):{};}catch{}
  if(!response.ok||data.status!==true||!data.data?.authorization_url||!data.data?.reference)
   return res.status(502).json({error:data.message||'Paystack did not return a valid checkout link.'});
  return res.status(200).json({authorizationUrl:data.data.authorization_url,accessCode:data.data.access_code,reference:data.data.reference});
 }catch(e){console.error('Paystack initialize error',e);return res.status(502).json({error:'Paystack initialization could not be completed. Please retry.'});}
}