import crypto from 'node:crypto';
import path from 'node:path';
import { verifyIdToken, requireAdmin } from '../../lib/firebaseAdmin.js';
import { putR2Object } from '../../lib/r2.js';

type Req = import('node:http').IncomingMessage;
interface Res { setHeader(name:string,value:string):this; status(code:number):this; json(body:unknown):this; }
export const config = { api: { bodyParser: false } };

function publicUrl(key: string) {
  const base = String(process.env.R2_PUBLIC_URL || process.env.R2_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('R2_PUBLIC_URL (or R2_PUBLIC_BASE_URL) is not configured.');
  return base + '/' + key.split('/').map(encodeURIComponent).join('/');
}
function cleanName(value: string) {
  return path.basename(value || 'product-image').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-100) || 'product-image';
}

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'PUT') { res.setHeader('Allow', 'PUT'); return res.status(405).json({ error: 'Method not allowed.' }); }
  try {
    const header = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const user = await verifyIdToken(token);
    requireAdmin(user);

    const productId = String(req.headers['x-product-id'] || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100);
    if (!productId) return res.status(400).json({ error: 'A product ID is required for this image.' });
    const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif'].includes(contentType))
      return res.status(400).json({ error: 'Upload a JPG, PNG, WEBP, AVIF or GIF image.' });

    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req as any) {
      const buffer = Buffer.from(chunk);
      total += buffer.length;
      if (total > 4 * 1024 * 1024) return res.status(413).json({ error: 'Each product image must be 4 MB or smaller.' });
      chunks.push(buffer);
    }
    if (!total) return res.status(400).json({ error: 'The selected image is empty.' });

    const key = 'product-images/' + productId + '/' + crypto.randomUUID() + '-' + cleanName(String(req.headers['x-file-name'] || 'product-image'));
    await putR2Object({ key, body: Buffer.concat(chunks), contentType, metadata: { productid: productId } });
    return res.status(200).json({ ok: true, url: publicUrl(key), key, storage: 'cloudflare-r2' });
  } catch (error: any) {
    console.error('R2 upload failed:', { code: error?.Code || error?.code || error?.name, status: error?.$metadata?.httpStatusCode, message: error?.message, requestId: error?.$metadata?.requestId });
    return res.status(Number(error?.status || error?.$metadata?.httpStatusCode) || 500).json({ error: error instanceof Error ? error.message : 'Cloudflare R2 upload failed.' });
  }
}
