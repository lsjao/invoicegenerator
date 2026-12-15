// Cloudflare Pages Function: every /api/* request. Bind a D1 database as DB and set the ADMIN_TOKENS secret (see README).
import { handleApi } from '../../server/api.mjs';
export const onRequest = ctx => handleApi(ctx.request, ctx.env);
