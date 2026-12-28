import dotenv from 'dotenv';
import {z} from 'zod';
dotenv.config();
export const config=z.object({NODE_ENV:z.enum(['development','test','production']).default('development'),PORT:z.coerce.number().int().min(1).max(65535).default(4000),MONGODB_URI:z.string().min(1),SESSION_SECRET:z.string().min(32).refine(v=>!v.startsWith('replace-with')),TRUST_PROXY:z.enum(['0','1']).default('0'),APP_ORIGIN:z.string().url().refine(v=>{const u=new URL(v);return ['http:','https:'].includes(u.protocol)&&u.origin===v},'APP_ORIGIN must be an HTTP(S) origin without a trailing slash').default('http://127.0.0.1:5173'),SMTP_URL:z.string().optional(),MAIL_FROM:z.string().optional(),MEDIA_DIR:z.string().default('./data/media')}).parse(process.env);
