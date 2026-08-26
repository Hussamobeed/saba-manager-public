import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient, type User } from 'npm:@supabase/supabase-js@2';
import QRCode from 'npm:qrcode@1.5.4';
import { decryptSecret, encryptSecret, randomToken, sha256Hex } from './crypto.ts';
import { RouterOSService, RouterServiceError } from './routerosService.ts';

// The frontend is intentionally deployed as a static site and may move between approved hosts.
// Authentication remains enforced by currentUser() on every protected route; CORS only permits browsers to send those authenticated requests.
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-saba-router-session',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Expose-Headers': 'content-disposition, content-type',
};
const routerService = new RouterOSService();
const sessionLifetimeMs = 24 * 60 * 60 * 1000;

class ApiError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

function response(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify({ data }), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8', ...headers } });
}

function noContent(): Response {
  return new Response(null, { status: 204, headers: corsHeaders });
}

function errorResponse(error: unknown): Response {
  const status = error instanceof ApiError || error instanceof RouterServiceError ? Number((error as { status?: number }).status || 500) : 500;
  const message = error instanceof ApiError || error instanceof RouterServiceError
    ? error.message
    : 'Unexpected server error. Review the Edge Function logs for details.';
  if (status >= 500) console.error(error);
  return new Response(JSON.stringify({ error: message }), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' } });
}

function value(record: Record<string, unknown> | null | undefined, key: string, fallback = ''): string {
  const candidate = record?.[key];
  return candidate === undefined || candidate === null ? fallback : String(candidate);
}

function publicConnection(connection: Record<string, unknown>) {
  const { encrypted_password: _encryptedPassword, password: _password, user_id: _userId, ...safe } = connection;
  return safe;
}

function blockedRouterHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (['localhost', 'localhost.localdomain', 'metadata.google.internal'].includes(normalized) || normalized.endsWith('.local')) return true;
  const ipv6 = normalized.includes(':');
  if (ipv6 && (normalized === '::' || normalized === '::1' || normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('::ffff:127.'))) return true;
  const ipv4 = normalized.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;
  const octets = ipv4.slice(1).map(Number);
  if (octets.some((part) => part > 255)) return true;
  const [first, second] = octets;
  return first === 0 || first === 10 || first === 127 || (first === 169 && second === 254) || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168) || first >= 224;
}

function normalizeConnection(input: Record<string, unknown>) {
  const host = String(input.host || '').trim();
  const username = String(input.username || '').trim();
  const password = String(input.password || '');
  const name = String(input.name || `${username}@${host}`).trim();
  const port = Number(input.port || (input.tls ? 8729 : 8728));
  const hotspotUrl = String(input.hotspotUrl || '').trim().replace(/\/$/, '');
  if (!host || !/^[A-Za-z0-9.:-]+$/.test(host)) throw new ApiError('Enter a valid RouterOS hostname or IP address.');
  if (blockedRouterHost(host)) throw new ApiError('لا يمكن استخدام عنوان محلي أو عنوان خدمة داخلية كجهاز MikroTik. استخدم عنوان الراوتر العام أو اسم نطاقه.');
  if (!username || username.length > 128 || !password || password.length > 256) throw new ApiError('RouterOS username and password are required.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ApiError('RouterOS API port must be between 1 and 65535.');
  if (hotspotUrl) {
    try {
      const parsed = new URL(hotspotUrl);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('unsupported');
    } catch {
      throw new ApiError('Hotspot URL must begin with http:// or https://.');
    }
  }
  return { name: name || `${username}@${host}`, host, username, password, port, tls: Boolean(input.tls), hotspotUrl };
}

function routeFrom(request: Request): string {
  const pathname = new URL(request.url).pathname;
  const marker = pathname.lastIndexOf('/api');
  const trimmed = marker >= 0 ? pathname.slice(marker + 4) : pathname;
  return trimmed.replace(/^\/+|\/+$/g, '');
}

function match(route: string, pattern: RegExp): RegExpMatchArray | null {
  return route.match(pattern);
}

async function body(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get('content-type')?.includes('application/json')) return {};
  try {
    const parsed = await request.json();
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  } catch {
    throw new ApiError('Request body must be valid JSON.');
  }
}

function serviceClient() {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('Supabase service environment is not configured.');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function currentUser(request: Request): Promise<User> {
  const authorization = request.headers.get('authorization') || '';
  const token = authorization.replace(/^Bearer\s+/i, '').trim();
  if (!token) throw new ApiError('Sign in is required.', 401);
  const { data, error } = await serviceClient().auth.getUser(token);
  if (error || !data.user) throw new ApiError('Your sign-in session has expired. Please sign in again.', 401);
  return data.user;
}

async function catalogKey(connection: Record<string, unknown>): Promise<string> {
  return sha256Hex(`${connection.host}|${connection.port}|${connection.username}|${value(connection.router as Record<string, unknown> | undefined, 'majorVersion', 'unknown')}`);
}

async function saveRouterSession(user: User, connection: Record<string, unknown>, connectionId: string | null = null): Promise<string> {
  const token = randomToken();
  const admin = serviceClient();
  const { error } = await admin.from('router_sessions').insert({
    user_id: user.id,
    connection_id: connectionId,
    token_hash: await sha256Hex(token),
    encrypted_connection: await encryptSecret(JSON.stringify(connection)),
    expires_at: new Date(Date.now() + sessionLifetimeMs).toISOString(),
  });
  if (error) throw new Error(`Unable to create router session: ${error.message}`);
  return token;
}

async function routerConnection(request: Request, user: User): Promise<Record<string, unknown>> {
  const token = request.headers.get('x-saba-router-session') || '';
  if (!token) throw new ApiError('Your router session has expired. Please connect again.', 401);
  const admin = serviceClient();
  const { data, error } = await admin.from('router_sessions')
    .select('id, encrypted_connection, expires_at')
    .eq('user_id', user.id)
    .eq('token_hash', await sha256Hex(token))
    .maybeSingle();
  if (error || !data || new Date(data.expires_at).getTime() <= Date.now()) {
    if (data?.id) await admin.from('router_sessions').delete().eq('id', data.id);
    throw new ApiError('Your router session has expired. Please connect again.', 401);
  }
  return JSON.parse(await decryptSecret(data.encrypted_connection));
}

async function saveConnection(user: User, input: ReturnType<typeof normalizeConnection>, router?: Record<string, unknown>) {
  const admin = serviceClient();
  const encryptedPassword = await encryptSecret(input.password);
  const row = {
    user_id: user.id, name: input.name, host: input.host, port: input.port, username: input.username,
    encrypted_password: encryptedPassword, tls: input.tls, hotspot_url: input.hotspotUrl,
    router_version: router?.version || null, board_name: router?.boardName || null,
    major_version: router?.majorVersion || null, user_manager_mode: router?.userManagerMode || null,
  };
  const { data, error } = await admin.from('router_connections').upsert(row, { onConflict: 'user_id,name' }).select().single();
  if (error) throw new ApiError(`Unable to save the router connection: ${error.message}`, 500);
  return data as Record<string, unknown>;
}

async function savedConnection(user: User, id: string): Promise<Record<string, unknown>> {
  const { data, error } = await serviceClient().from('router_connections').select('*').eq('user_id', user.id).eq('id', id).maybeSingle();
  if (error || !data) throw new ApiError('Saved connection was not found.', 404);
  return { ...data, password: await decryptSecret(data.encrypted_password), hotspotUrl: data.hotspot_url, router: data.major_version ? { version: data.router_version, boardName: data.board_name, majorVersion: data.major_version, userManagerMode: data.user_manager_mode } : undefined };
}

async function savedConnectionForBatch(user: User, batch: Record<string, unknown>): Promise<Record<string, unknown>> {
  const preferredId = String(batch.connection_id || '');
  if (preferredId) return savedConnection(user, preferredId);
  const { data, error } = await serviceClient().from('router_connections').select('*').eq('user_id', user.id).order('created_at', { ascending: false });
  if (error) throw new ApiError('Unable to read saved MikroTik devices.', 500);
  for (const record of data || []) {
    const connection = { ...record, password: await decryptSecret(record.encrypted_password), hotspotUrl: record.hotspot_url, router: record.major_version ? { version: record.router_version, boardName: record.board_name, majorVersion: record.major_version, userManagerMode: record.user_manager_mode } : undefined } as Record<string, unknown>;
    if (String(batch.router_key) === await catalogKey(connection)) return connection;
  }
  throw new ApiError('No saved MikroTik device matches this batch. Connect to the original saved device and try again.', 404);
}

function normalizeElements(input: unknown): unknown[] {
  if (!Array.isArray(input) || !input.length || input.length > 8) throw new ApiError('A print template requires at least one text element.');
  return input.map((item) => {
    const element = (item || {}) as Record<string, unknown>;
    const key = String(element.key || '').trim().slice(0, 32);
    if (!key) throw new ApiError('Each print element requires a key.');
    const bounded = (raw: unknown, min: number, max: number, fallback: number) => Math.max(min, Math.min(max, Number(raw) || fallback));
    const nonNegative = (raw: unknown, fallback: number) => {
      const numeric = Number(raw);
      return Number.isFinite(numeric) && numeric >= 0 ? numeric : fallback;
    };
    return {
      key, x: bounded(element.x, 0, 100, 0), y: bounded(element.y, 0, 100, 0), size: nonNegative(element.size, 14),
      color: /^#[0-9a-f]{6}$/i.test(String(element.color || '')) ? String(element.color) : '#111827',
      weight: ['400', '500', '600', '700', '800'].includes(String(element.weight)) ? String(element.weight) : '600',
      align: ['left', 'center', 'right'].includes(String(element.align)) ? String(element.align) : 'left',
      rotation: bounded(element.rotation, -180, 180, 0), visible: element.visible !== false,
    };
  });
}

function normalizeTemplate(input: Record<string, unknown>) {
  const name = String(input.name || '').trim();
  if (!name || name.length > 80) throw new ApiError('Print template name must contain 1 to 80 characters.');
  const bounded = (raw: unknown, min: number, max: number, fallback: number) => Math.max(min, Math.min(max, Number(raw) || fallback));
  const borderColor = /^#[0-9a-f]{6}$/i.test(String(input.borderColor || '')) ? String(input.borderColor) : '#000000';
  return {
    name, profile: String(input.profile || '').trim().slice(0, 63), custom_text: String(input.customText || '').trim().slice(0, 160),
    background: String(input.background || '#ffffff').trim().slice(0, 512), background_image_path: String(input.backgroundImagePath || '').trim().slice(0, 512),
    background_scale: bounded(input.backgroundScale, 10, 400, 100), background_x: bounded(input.backgroundX, 0, 100, 50), background_y: bounded(input.backgroundY, 0, 100, 50),
    print_columns: bounded(input.printColumns, 1, 6, 4), print_rows: bounded(input.printRows, 1, 18, 18), card_spacing: bounded(input.cardSpacing, 0, 20, 1),
    show_border: input.showBorder !== false, border_width: bounded(input.borderWidth, 0, 12, 2), border_color: borderColor, elements: normalizeElements(input.elements),
  };
}

function publicTemplate(row: Record<string, unknown>) {
  return {
    id: row.id, name: row.name, profile: row.profile, customText: row.custom_text, background: row.background,
    backgroundImagePath: row.background_image_path, backgroundScale: row.background_scale, backgroundX: row.background_x, backgroundY: row.background_y,
    printColumns: row.print_columns, printRows: row.print_rows, cardSpacing: row.card_spacing, showBorder: row.show_border,
    borderWidth: row.border_width, borderColor: row.border_color, elements: row.elements, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function normalizeBatch(input: Record<string, unknown>, routerKey: string) {
  const name = String(input.name || '').trim().slice(0, 80) || `Batch ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
  const profile = String(input.profile || input.template || '').trim().slice(0, 63);
  const customer = String(input.customer || 'admin').trim().slice(0, 63) || 'admin';
  const comment = String(input.comment || '').trim().slice(0, 120);
  const rawUsers = Array.isArray(input.users) ? input.users.slice(0, 2000) : [];
  const seen = new Set<string>();
  const users = rawUsers.map((raw) => {
    const item = (raw || {}) as Record<string, unknown>;
    const username = String(item.username || '').trim().slice(0, 64);
    const password = String(item.password ?? '').trim().slice(0, 128);
    if (!/^[A-Za-z0-9_.@-]{4,64}$/.test(username) || (password && !/^\S{4,128}$/.test(password))) throw new ApiError('Batch credentials contain unsupported characters or lengths.');
    if (seen.has(username)) throw new ApiError('A saved batch cannot contain duplicate card numbers.');
    seen.add(username);
    return { username, password };
  });
  if (!profile || !users.length) throw new ApiError('A router, User Manager profile, and 1 to 2,000 credentials are required for a saved batch.');
  const num = (raw: unknown, min: number, max: number, fallback: number) => Math.max(min, Math.min(max, Number(raw) || fallback));
  const options = (input.printOptions || {}) as Record<string, unknown>;
  return {
    router_key: routerKey, name, router_version: String(input.routerVersion || '').slice(0, 32), profile, customer, comment,
    print_template_id: String(input.printTemplateId || '') || null,
    print_options: { serial: options.serial !== false, serialStart: num(options.serialStart, 1, 9999999, 1), date: options.date !== false, custom: Boolean(options.custom), password: options.password !== false, profile: options.profile !== false, rows: num(options.rows, 1, 12, 4), columns: num(options.columns, 1, 6, 2), cardPrefix: String(options.cardPrefix || '').trim().slice(0, 20), createdLocalDate: /^\d{4}-\d{2}-\d{2}$/.test(String(options.createdLocalDate || '')) ? String(options.createdLocalDate) : '' },
    users,
  };
}

function publicBatch(row: Record<string, unknown>, count?: number) {
  return {
    id: row.id, name: row.name, routerKey: row.router_key, routerVersion: row.router_version, profile: row.profile, customer: row.customer, comment: row.comment,
    printTemplateId: row.print_template_id || '', printOptions: row.print_options, importStatus: row.import_status, importProgress: row.import_progress,
    importAttemptedAt: row.import_attempted_at, importError: row.import_error, importedAt: row.imported_at, importedCount: row.imported_count,
    scriptFile: row.script_path, pdfFile: row.pdf_path, createdAt: row.created_at, updatedAt: row.updated_at, count: count ?? 0,
  };
}

async function batchWithUsers(user: User, id: string) {
  const { data, error } = await serviceClient().from('um_batches').select('*').eq('user_id', user.id).eq('id', id).maybeSingle();
  if (error || !data) throw new ApiError('Saved batch was not found for this router.', 404);
  return { row: data as Record<string, unknown>, users: JSON.parse(await decryptSecret(data.encrypted_users)) as Array<{ username: string; password: string }> };
}

async function updateBatch(user: User, id: string, patch: Record<string, unknown>) {
  const { data, error } = await serviceClient().from('um_batches').update(patch).eq('user_id', user.id).eq('id', id).select().single();
  if (error) throw new Error(`Unable to update saved batch: ${error.message}`);
  const users = JSON.parse(await decryptSecret(data.encrypted_users));
  return publicBatch(data, users.length);
}

const backgroundImportBudgetMs = 115_000;
const oldCardDeleteChunkSize = 5;

function normalizeOldCardDeleteNames(input: unknown): string[] {
  const raw = Array.isArray(input) ? input : [];
  if (!raw.length || raw.length > 2000) throw new ApiError('اختر من كرت واحد إلى 2000 كرت للحذف.', 400);
  const names = [...new Set(raw.map((item) => String(item || '').trim()))];
  if (names.some((name) => !name || name.length > 64 || /[\r\n]/.test(name))) throw new ApiError('تحتوي قائمة الكروت المحددة على اسم غير صالح.', 400);
  return names;
}

function publicOldCardDeleteJob(row: Record<string, unknown>) {
  return {
    id: row.id, status: row.status, progress: row.progress, error: row.error,
    attemptedAt: row.attempted_at, completedAt: row.completed_at, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

async function oldCardDeleteJobWithNames(user: User, id: string) {
  const { data, error } = await serviceClient().from('old_card_delete_jobs').select('*').eq('user_id', user.id).eq('id', id).maybeSingle();
  if (error || !data) throw new ApiError('لم يتم العثور على مهمة حذف الكروت القديمة.', 404);
  const names = JSON.parse(await decryptSecret(data.encrypted_names)) as string[];
  return { row: data as Record<string, unknown>, names };
}

async function updateOldCardDeleteJob(user: User, id: string, patch: Record<string, unknown>) {
  const { data, error } = await serviceClient().from('old_card_delete_jobs').update(patch).eq('user_id', user.id).eq('id', id).select().single();
  if (error) throw new Error(`تعذر حفظ تقدم حذف الكروت القديمة: ${error.message}`);
  return publicOldCardDeleteJob(data as Record<string, unknown>);
}

async function runOldCardDeleteInBackground(user: User, jobId: string) {
  try {
    const { row, names } = await oldCardDeleteJobWithNames(user, jobId);
    if (row.status === 'completed') return;
    const connection = await savedConnectionForBatch(user, row);
    if (String(row.router_key) !== await catalogKey(connection)) throw new RouterServiceError('هذه المهمة تخص جهاز MikroTik مختلفاً. افتح الجهاز الأصلي ثم استأنف الحذف.', 409);

    const previous = (row.progress || {}) as Record<string, unknown>;
    const totalChunks = Math.ceil(names.length / oldCardDeleteChunkSize);
    let completedChunks = Math.max(0, Math.min(totalChunks, Number(previous.completedChunks || 0)));
    let completedCards = Math.max(0, Number(previous.completedCards || 0));
    let deletedCount = Math.max(0, Number(previous.deletedCount || 0));
    let missingCount = Math.max(0, Number(previous.missingCount || 0));
    const startedAt = Date.now();
    await updateOldCardDeleteJob(user, jobId, {
      status: 'deleting', error: null, attempted_at: new Date().toISOString(),
      progress: { phase: 'deleting', totalCards: names.length, totalChunks, completedChunks, completedCards, deletedCount, missingCount, currentChunk: completedChunks + 1, updatedAt: new Date().toISOString() },
    });

    for (let chunkIndex = completedChunks; chunkIndex < totalChunks; chunkIndex += 1) {
      const chunk = names.slice(chunkIndex * oldCardDeleteChunkSize, (chunkIndex + 1) * oldCardDeleteChunkSize);
      const result = await routerService.deleteOldUserManagerCards(connection, chunk);
      completedChunks = chunkIndex + 1;
      completedCards += chunk.length;
      deletedCount += result.deleted.length;
      missingCount += result.missing.length;
      await updateOldCardDeleteJob(user, jobId, {
        status: 'deleting',
        progress: { phase: 'deleting', totalCards: names.length, totalChunks, completedChunks, completedCards, deletedCount, missingCount, currentChunk: completedChunks < totalChunks ? completedChunks + 1 : null, updatedAt: new Date().toISOString() },
      });
      if (Date.now() - startedAt >= backgroundImportBudgetMs) throw new RouterServiceError('تم إيقاف حذف الكروت مؤقتاً لحماية وقت التشغيل. افتح الكروت القديمة واضغط استئناف الحذف لإكمال المهمة من آخر جزء محفوظ.', 408);
    }

    await updateOldCardDeleteJob(user, jobId, {
      status: 'completed', completed_at: new Date().toISOString(), error: null,
      progress: { phase: 'completed', totalCards: names.length, totalChunks, completedChunks, completedCards, deletedCount, missingCount, currentChunk: null, updatedAt: new Date().toISOString() },
    });
  } catch (error) {
    const message = String((error as Error).message || error).slice(0, 300);
    await updateOldCardDeleteJob(user, jobId, { status: 'failed', error: message }).catch(() => {});
    console.error(`Background old-card deletion failed for ${jobId}: ${message}`);
  }
}

async function runSavedBatchImportInBackground(user: User, batchId: string) {
  try {
    const { row, users } = await batchWithUsers(user, batchId);
    if (row.import_status === 'imported') return;
    const connection = await savedConnectionForBatch(user, row);
    if (String(row.router_key) !== await catalogKey(connection)) throw new RouterServiceError('This saved batch belongs to a different MikroTik device. Open that device before importing.', 409);

    const previous = (row.import_progress || {}) as Record<string, unknown>;
    const startedAt = Date.now();
    const initialProgress = {
      phase: 'preparing', totalChunks: Number(previous.totalChunks || 0), completedChunks: Number(previous.completedChunks || 0), currentChunk: null,
      totalUsers: users.length, completedUsers: Number(previous.completedUsers || 0), updatedAt: new Date().toISOString(),
    };
    const importing = await updateBatch(user, batchId, { import_status: 'importing', import_progress: initialProgress, import_error: null, import_attempted_at: new Date().toISOString() });
    const result = await routerService.importUserManagerUsers(connection, { template: row.profile, customer: row.customer, comment: row.comment, createdLocalDate: (row.print_options as Record<string, unknown> | null)?.createdLocalDate, users }, {
      batchId: row.id,
      startChunk: Number((importing.importProgress as Record<string, unknown>)?.completedChunks || 0),
      onProgress: async (progress: unknown) => {
        await updateBatch(user, batchId, { import_status: 'importing', import_progress: progress });
        if (Date.now() - startedAt >= backgroundImportBudgetMs) {
          throw new RouterServiceError('تم إيقاف المهمة مؤقتاً لحماية وقت التشغيل. افتح الملفات المحفوظة واضغط استئناف الاستيراد لإكمال الدفعة من آخر جزء محفوظ.', 408);
        }
      },
    });
    await updateBatch(user, batchId, { import_status: 'imported', imported_count: result.imported, imported_at: new Date().toISOString(), import_error: null });
  } catch (error) {
    const message = String((error as Error).message || error).slice(0, 300);
    await updateBatch(user, batchId, { import_status: 'failed', import_error: message }).catch(() => {});
    console.error(`Background User Manager import failed for ${batchId}: ${message}`);
  }
}

function startBackgroundTask(task: Promise<unknown>) {
  const runtime = globalThis as unknown as { EdgeRuntime?: { waitUntil?: (promise: Promise<unknown>) => void } };
  if (!runtime.EdgeRuntime?.waitUntil) throw new ApiError('Background import is unavailable in this function runtime.');
  runtime.EdgeRuntime.waitUntil(task);
}

function routerScript(batch: Record<string, unknown>, users: Array<{ username: string; password: string }>): string {
  const marker = `SABA-IMPORT:${batch.id}`;
  const q = (raw: unknown) => `"${String(raw ?? '').replace(/[\r\n]+/g, ' ').replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('$', '\\$')}"`;
  const legacy = Number(batch.router_version) === 6;
  const lines = [`# SABA fast User Manager import ${marker}`];
  for (const user of users) {
    const comment = q(`${batch.comment || ''}${batch.comment ? ' | ' : ''}${marker}`);
    if (legacy) {
      lines.push(`/tool user-manager user add customer=${q(batch.customer)} username=${q(user.username)} password=${q(user.password)} disabled=no shared-users=1 comment=${comment}`);
      lines.push(`/tool user-manager user create-and-activate-profile customer=${q(batch.customer)} profile=${q(batch.profile)} numbers=${q(user.username)}`);
    } else {
      lines.push(`/user-manager user add name=${q(user.username)} password=${q(user.password)} disabled=no comment=${comment}`);
      lines.push(`/user-manager user-profile add user=${q(user.username)} profile=${q(batch.profile)}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

function scriptArtifactPath(user: User, batch: Record<string, unknown>) {
  // Storage keys must not depend on a user-facing batch name: Arabic text, slashes, and encoded characters can be rejected by Storage.
  const batchId = String(batch.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) throw new ApiError('تعذر تجهيز مسار آمن لملف سكربت الاستيراد.', 500);
  return `${user.id}/batches/${batchId}/import.rsc`;
}

async function persistScript(user: User, batch: Record<string, unknown>, users: Array<{ username: string; password: string }>) {
  const path = scriptArtifactPath(user, batch);
  const { error } = await serviceClient().storage.from('saba-artifacts').upload(path, new TextEncoder().encode(routerScript(batch, users)), { contentType: 'text/plain', upsert: true });
  if (error) throw new ApiError(`Unable to save import script: ${error.message}`, 500);
  return path;
}

async function signedArtifact(user: User, batch: Record<string, unknown>, type: string): Promise<Response> {
  const path = type === 'script' ? String(batch.script_path || '') : String(batch.pdf_path || '');
  if (!path) throw new ApiError('Saved artifact was not found.', 404);
  if (!path.startsWith(`${user.id}/`)) throw new ApiError('Saved artifact was not found.', 404);
  const { data, error } = await serviceClient().storage.from('saba-artifacts').download(path);
  if (error || !data) throw new ApiError('Saved artifact was not found.', 404);
  const filename = `${String(batch.name || 'saba-batch').replace(/[\\/\r\n"]/g, '-')}.${type === 'script' ? 'rsc' : 'pdf'}`;
  return new Response(data, { headers: { ...corsHeaders, 'Content-Type': type === 'script' ? 'text/plain' : 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"` } });
}

function dataImage(value: string): { bytes: Uint8Array; extension: string; mime: string } | null {
  if (!value) return null;
  const match = value.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/i);
  if (!match || value.length > 2_800_000) throw new ApiError('Voucher background image must be a PNG, JPEG, or WebP file no larger than 2 MB.');
  const binary = atob(match[2]);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  if (bytes.length > 2 * 1024 * 1024) throw new ApiError('Voucher background image must be no larger than 2 MB.');
  return { bytes, extension: match[1] === 'jpeg' ? 'jpg' : match[1].toLowerCase(), mime: `image/${match[1].toLowerCase()}` };
}

async function saveTemplateBackground(user: User, templateId: string, dataUrl: string | undefined, previousPath = ''): Promise<string> {
  if (dataUrl === undefined) return previousPath;
  const image = dataImage(dataUrl);
  if (!image) {
    if (previousPath) await serviceClient().storage.from('saba-artifacts').remove([previousPath]);
    return '';
  }
  const path = `${user.id}/templates/${templateId}/background.${image.extension}`;
  const { error } = await serviceClient().storage.from('saba-artifacts').upload(path, image.bytes, { contentType: image.mime, upsert: true });
  if (error) throw new ApiError(`Unable to save voucher background image: ${error.message}`, 500);
  if (previousPath && previousPath !== path) await serviceClient().storage.from('saba-artifacts').remove([previousPath]);
  return path;
}

async function hydrateTemplate(row: Record<string, unknown>) {
  const template = publicTemplate(row) as Record<string, unknown>;
  const path = String(row.background_image_path || '');
  if (path) {
    const { data } = await serviceClient().storage.from('saba-artifacts').createSignedUrl(path, 3600);
    template.backgroundImage = data?.signedUrl || '';
  } else template.backgroundImage = '';
  return template;
}

async function printDataForBatch(user: User, batch: Record<string, unknown>, users: Array<{ username: string; password: string }>) {
  const admin = serviceClient();
  let template: Record<string, unknown> | null = null;
  if (batch.print_template_id) {
    const { data } = await admin.from('print_templates').select('*').eq('user_id', user.id).eq('id', batch.print_template_id).maybeSingle();
    template = data as Record<string, unknown> | null;
  }
  if (!template && batch.profile) {
    const { data } = await admin.from('print_templates').select('*').eq('user_id', user.id).eq('profile', batch.profile).order('updated_at', { ascending: false }).limit(1).maybeSingle();
    template = data as Record<string, unknown> | null;
  }
  const fallback = {
    background: '#ffffff', backgroundImagePath: '', backgroundScale: 100, backgroundX: 50, backgroundY: 50, printColumns: 4, printRows: 18,
    cardSpacing: 1, showBorder: true, borderWidth: 2, borderColor: '#000000', customText: '',
    elements: [
      { key: 'cardNumber', x: 8, y: 25, size: 22, color: '#111827', weight: '800', align: 'left', rotation: 0, visible: true },
      { key: 'password', x: 8, y: 46, size: 14, color: '#111827', weight: '600', align: 'left', rotation: 0, visible: true },
      { key: 'profile', x: 8, y: 64, size: 12, color: '#334155', weight: '500', align: 'left', rotation: 0, visible: true },
    ],
  };
  return { batch: publicBatch(batch, users.length), users, template: template ? await hydrateTemplate(template) : fallback };
}

async function handle(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
  const route = routeFrom(request);
  if (request.method === 'GET' && route === 'health') return response({ status: 'ok' });
  const user = await currentUser(request);
  const admin = serviceClient();

  if (request.method === 'GET' && route === 'connections') {
    const { data, error } = await admin.from('router_connections').select('*').eq('user_id', user.id).order('created_at', { ascending: false });
    if (error) throw new ApiError(error.message, 500);
    return response((data || []).map((item) => publicConnection(item)));
  }
  const connectionDelete = match(route, /^connections\/([0-9a-f-]{36})$/i);
  if (request.method === 'DELETE' && connectionDelete) {
    const { error, count } = await admin.from('router_connections').delete({ count: 'exact' }).eq('user_id', user.id).eq('id', connectionDelete[1]);
    if (error) throw new ApiError(error.message, 500);
    if (!count) throw new ApiError('Saved connection was not found.', 404);
    return noContent();
  }

  if (request.method === 'GET' && route === 'auth/status') {
    try {
      const active = await routerConnection(request, user);
      return response({ authenticated: true, connection: publicConnection(active) });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return response({ authenticated: false, connection: null });
      throw error;
    }
  }
  if (request.method === 'POST' && route === 'auth/connect') {
    const requestBody = await body(request);
    const input = normalizeConnection(requestBody);
    const tested = await routerService.testConnection(input);
    const active = { ...input, router: { version: tested.version, boardName: tested.boardName, majorVersion: tested.majorVersion, userManagerMode: tested.userManagerMode } };
    const saved = requestBody.remember ? await saveConnection(user, input, active.router) : null;
    const sessionToken = await saveRouterSession(user, active, saved ? String(saved.id) : null);
    return response({ connection: publicConnection(active), identity: tested.identity, saved: saved ? publicConnection(saved) : null, routerSessionToken: sessionToken });
  }
  const savedConnect = match(route, /^auth\/connect-saved\/([0-9a-f-]{36})$/i);
  if (request.method === 'POST' && savedConnect) {
    const stored = await savedConnection(user, savedConnect[1]);
    const tested = await routerService.testConnection(stored);
    const active = { ...stored, router: { version: tested.version, boardName: tested.boardName, majorVersion: tested.majorVersion, userManagerMode: tested.userManagerMode } };
    const sessionToken = await saveRouterSession(user, active, String(stored.id));
    return response({ connection: publicConnection(active), identity: tested.identity, routerSessionToken: sessionToken });
  }
  if (request.method === 'POST' && (route === 'auth/logout' || route === 'auth/disconnect')) {
    const token = request.headers.get('x-saba-router-session');
    if (token) await admin.from('router_sessions').delete().eq('user_id', user.id).eq('token_hash', await sha256Hex(token));
    return noContent();
  }

  const acknowledgeBackgroundStatus = match(route, /^userman\/library\/([0-9a-f-]{36})\/acknowledge-background-status$/i);
  if (request.method === 'POST' && acknowledgeBackgroundStatus) {
    const { row } = await batchWithUsers(user, acknowledgeBackgroundStatus[1]);
    if (!['pending', 'imported'].includes(String(row.import_status))) throw new ApiError('لا يمكن إخفاء التنويه قبل اكتمال الاستيراد أو قبل حفظ الدفعة للمراجعة.', 409);
    const previous = (row.import_progress || {}) as Record<string, unknown>;
    const updated = await updateBatch(user, String(row.id), { import_progress: { ...previous, noticeAcknowledgedAt: new Date().toISOString() } });
    return response(updated);
  }
  if (request.method === 'GET' && route === 'userman/library/background-status') {
    const { data, error } = await admin.from('um_batches')
      .select('id, name, import_status, import_progress, import_error, import_attempted_at, imported_at, imported_count, created_at, updated_at')
      .eq('user_id', user.id)
      .in('import_status', ['pending', 'importing', 'failed', 'imported'])
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new ApiError(error.message, 500);
    const progress = (data?.import_progress || {}) as Record<string, unknown>;
    const count = Number(progress.totalUsers || data?.imported_count || 0);
    return response({ batch: data ? publicBatch(data as Record<string, unknown>, count) : null });
  }
  if (request.method === 'GET' && route === 'userman/old-cards/delete-background-status') {
    const { data, error } = await admin.from('old_card_delete_jobs')
      .select('id, status, progress, error, attempted_at, completed_at, created_at, updated_at')
      .eq('user_id', user.id)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new ApiError(error.message, 500);
    return response({ job: data ? publicOldCardDeleteJob(data as Record<string, unknown>) : null });
  }
  const acknowledgeOldCardDelete = match(route, /^userman\/old-cards\/delete-background\/([0-9a-f-]{36})\/acknowledge$/i);
  if (request.method === 'POST' && acknowledgeOldCardDelete) {
    const { row } = await oldCardDeleteJobWithNames(user, acknowledgeOldCardDelete[1]);
    if (row.status !== 'completed') throw new ApiError('لا يمكن إخفاء تنويه حذف الكروت قبل اكتمال المهمة.', 409);
    const previous = (row.progress || {}) as Record<string, unknown>;
    return response(await updateOldCardDeleteJob(user, String(row.id), { progress: { ...previous, noticeAcknowledgedAt: new Date().toISOString() } }));
  }
  const active = await routerConnection(request, user);
  if (request.method === 'GET' && route === 'dashboard') return response(await routerService.dashboard(active));
  if (request.method === 'GET' && route === 'vouchers') return response(await routerService.listVouchers(active));
  if (request.method === 'POST' && route === 'vouchers') return response(await routerService.createVoucher(active, await body(request)), 201);
  if (request.method === 'POST' && route === 'vouchers/batch') return response(await routerService.createVoucherBatch(active, await body(request)), 201);
  const voucherDelete = match(route, /^vouchers\/([^/]+)$/);
  if (request.method === 'DELETE' && voucherDelete) return response(await routerService.deleteVoucher(active, decodeURIComponent(voucherDelete[1])));
  const voucherQr = match(route, /^vouchers\/([^/]+)\/qr$/);
  if (request.method === 'GET' && voucherQr) {
    const voucher = await routerService.getVoucherQrData(active, decodeURIComponent(voucherQr[1]));
    if (!active.hotspotUrl) throw new ApiError('Set the hotspot login URL on the router connection to generate a QR code.');
    const login = new URL('/login', String(active.hotspotUrl));
    login.searchParams.set('username', voucher.name); login.searchParams.set('password', voucher.password);
    return response({ ...voucher, url: login.toString(), qrDataUrl: await QRCode.toDataURL(login.toString(), { width: 260, margin: 2 }) });
  }

  if (request.method === 'GET' && route === 'profiles') return response(await routerService.listProfiles(active));
  if (request.method === 'POST' && route === 'profiles') return response(await routerService.createProfile(active, await body(request)), 201);
  const profileDelete = match(route, /^profiles\/([^/]+)$/);
  if (request.method === 'DELETE' && profileDelete) return response(await routerService.deleteProfile(active, decodeURIComponent(profileDelete[1])));
  if (request.method === 'GET' && route === 'clients') return response(await routerService.listClients(active));
  const clientDelete = match(route, /^clients\/([^/]+)$/);
  if (request.method === 'DELETE' && clientDelete) return response(await routerService.removeClient(active, decodeURIComponent(clientDelete[1])));
  const activeDelete = match(route, /^active\/([^/]+)$/);
  if (request.method === 'DELETE' && activeDelete) return response(await routerService.disconnectActive(active, decodeURIComponent(activeDelete[1])));

  if (request.method === 'GET' && route === 'userman/templates') return response(await routerService.listUserManagerTemplates(active));
  if (request.method === 'POST' && route === 'userman/templates') return response(await routerService.createUserManagerTemplate(active, await body(request)), 201);
  const templateDelete = match(route, /^userman\/templates\/([^/]+)$/);
  if (request.method === 'DELETE' && templateDelete) return response(await routerService.deleteUserManagerTemplate(active, decodeURIComponent(templateDelete[1])));

  const routerKey = await catalogKey(active);
  if (request.method === 'GET' && route === 'userman/catalog') {
    const { data } = await admin.from('um_catalogs').select('*').eq('user_id', user.id).eq('router_key', routerKey).maybeSingle();
    if (data) return response({ profiles: data.profiles, customers: data.customers, cachedAt: data.cached_at, source: 'cache' });
    const [profiles, customers] = await Promise.all([routerService.listUserManagerTemplates(active), routerService.listUserManagerCustomers(active)]);
    const { data: saved, error } = await admin.from('um_catalogs').upsert({ router_key: routerKey, user_id: user.id, profiles, customers }).select().single();
    if (error) throw new ApiError(error.message, 500);
    return response({ profiles: saved.profiles, customers: saved.customers, cachedAt: saved.cached_at, source: 'router' });
  }
  if (request.method === 'POST' && route === 'userman/catalog/sync') {
    const [profiles, customers] = await Promise.all([routerService.listUserManagerTemplates(active), routerService.listUserManagerCustomers(active)]);
    const { data, error } = await admin.from('um_catalogs').upsert({ router_key: routerKey, user_id: user.id, profiles, customers, cached_at: new Date().toISOString() }).select().single();
    if (error) throw new ApiError(error.message, 500);
    return response({ profiles: data.profiles, customers: data.customers, cachedAt: data.cached_at, source: 'router' });
  }

  if (request.method === 'GET' && route === 'userman/library') {
    const { data, error } = await admin.from('um_batches').select('*').eq('user_id', user.id).eq('router_key', routerKey).order('created_at', { ascending: false });
    if (error) throw new ApiError(error.message, 500);
    const list = await Promise.all((data || []).map(async (row) => publicBatch(row, JSON.parse(await decryptSecret(row.encrypted_users)).length)));
    return response(list);
  }
  if (request.method === 'POST' && route === 'userman/library') {
    const raw = await body(request);
    const batch = normalizeBatch(raw, routerKey);
    const encryptedUsers = await encryptSecret(JSON.stringify(batch.users));
    const { data, error } = await admin.from('um_batches').insert({
      user_id: user.id, connection_id: active.id || null, router_key: batch.router_key, name: batch.name, router_version: value(active.router as Record<string, unknown> | undefined, 'majorVersion', String(batch.router_version)),
      profile: batch.profile, customer: batch.customer, comment: batch.comment, print_template_id: batch.print_template_id, print_options: batch.print_options, encrypted_users: encryptedUsers,
    }).select().single();
    if (error) throw new ApiError(error.message, 500);
    const scriptPath = await persistScript(user, data, batch.users);
    const updated = await updateBatch(user, data.id, { script_path: scriptPath });
    return response(updated, 201);
  }
  const artifact = match(route, /^userman\/library\/([0-9a-f-]{36})\/artifact\/(pdf|script)$/i);
  if (request.method === 'GET' && artifact) {
    const { row, users } = await batchWithUsers(user, artifact[1]);
    if (String(row.router_key) !== routerKey) throw new ApiError('Saved batch was not found for this router.', 404);
    if (artifact[2] === 'script' && !row.script_path) {
      const scriptPath = await persistScript(user, row, users);
      row.script_path = scriptPath;
      await updateBatch(user, String(row.id), { script_path: scriptPath });
    }
    return signedArtifact(user, row, artifact[2]);
  }
  const printData = match(route, /^userman\/library\/([0-9a-f-]{36})\/print-data$/i);
  if (request.method === 'GET' && printData) {
    const { row, users } = await batchWithUsers(user, printData[1]);
    if (String(row.router_key) !== routerKey) throw new ApiError('Saved batch was not found for this router.', 404);
    return response(await printDataForBatch(user, row, users));
  }
  const batchDelete = match(route, /^userman\/library\/([0-9a-f-]{36})$/i);
  if (request.method === 'DELETE' && batchDelete) {
    const { row } = await batchWithUsers(user, batchDelete[1]);
    if (String(row.router_key) !== routerKey) throw new ApiError('Saved batch was not found for this router.', 404);
    for (const path of [row.script_path, row.pdf_path]) if (path) await admin.storage.from('saba-artifacts').remove([String(path)]);
    await admin.from('um_batches').delete().eq('user_id', user.id).eq('id', batchDelete[1]);
    return noContent();
  }
  const batchBackgroundImport = match(route, /^userman\/library\/([0-9a-f-]{36})\/import-background$/i);
  if (request.method === 'POST' && batchBackgroundImport) {
    const { row, users } = await batchWithUsers(user, batchBackgroundImport[1]);
    if (String(row.router_key) !== routerKey) throw new ApiError('Saved batch was not found for this router.', 404);
    if (row.import_status === 'imported') throw new ApiError('This saved batch was already imported. To avoid duplicate cards, create a new batch instead.', 409);
    if (row.import_status === 'importing') throw new ApiError('This saved batch is already importing in the background.', 409);
    const previous = (row.import_progress || {}) as Record<string, unknown>;
    const queued = await updateBatch(user, String(row.id), {
      import_status: 'importing', import_error: null, import_attempted_at: new Date().toISOString(),
      import_progress: { phase: 'queued', totalChunks: Number(previous.totalChunks || 0), completedChunks: Number(previous.completedChunks || 0), currentChunk: null, totalUsers: users.length, completedUsers: Number(previous.completedUsers || 0), updatedAt: new Date().toISOString() },
    });
    startBackgroundTask(runSavedBatchImportInBackground(user, String(row.id)));
    return response(queued, 202);
  }

  const batchImportStream = match(route, /^userman\/library\/([0-9a-f-]{36})\/import-stream$/i);
  if (request.method === 'POST' && batchImportStream) {
    const { row, users } = await batchWithUsers(user, batchImportStream[1]);
    if (String(row.router_key) !== routerKey) throw new ApiError('Saved batch was not found for this router.', 404);
    if (row.import_status === 'imported') throw new ApiError('This saved batch was already imported. To avoid duplicate cards, create a new batch instead.', 409);
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (type: string, data: unknown) => controller.enqueue(encoder.encode(`${JSON.stringify({ type, data })}\n`));
        queueMicrotask(async () => {
          try {
            const initialProgress = { phase: 'preparing', totalChunks: Number((row.import_progress as Record<string, unknown>)?.totalChunks || 0), completedChunks: Number((row.import_progress as Record<string, unknown>)?.completedChunks || 0), currentChunk: null, totalUsers: users.length, completedUsers: Number((row.import_progress as Record<string, unknown>)?.completedUsers || 0), updatedAt: new Date().toISOString() };
            const importing = await updateBatch(user, row.id as string, { import_status: 'importing', import_progress: initialProgress, import_error: null, import_attempted_at: new Date().toISOString() });
            send('progress', importing);
            const result = await routerService.importUserManagerUsers(active, { template: row.profile, customer: row.customer, comment: row.comment, createdLocalDate: (row.print_options as Record<string, unknown> | null)?.createdLocalDate, users }, {
              batchId: row.id,
              startChunk: Number((importing.importProgress as Record<string, unknown>)?.completedChunks || 0),
              onProgress: async (progress: unknown) => {
                const updated = await updateBatch(user, row.id as string, { import_status: 'importing', import_progress: progress });
                send('progress', updated);
              },
            });
            const imported = await updateBatch(user, row.id as string, { import_status: 'imported', imported_count: result.imported, imported_at: new Date().toISOString(), import_error: null });
            send('complete', imported);
          } catch (error) {
            const message = String((error as Error).message || error).slice(0, 300);
            const failed = await updateBatch(user, row.id as string, { import_status: 'failed', import_error: message }).catch(() => null);
            send('error', { ...(failed || {}), message });
          } finally {
            controller.close();
          }
        });
      },
    });
    return new Response(stream, { headers: { ...corsHeaders, 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform' } });
  }
  const batchImport = match(route, /^userman\/library\/([0-9a-f-]{36})\/import$/i);
  if (request.method === 'POST' && batchImport) {
    const { row, users } = await batchWithUsers(user, batchImport[1]);
    if (String(row.router_key) !== routerKey) throw new ApiError('Saved batch was not found for this router.', 404);
    if (row.import_status === 'imported') throw new ApiError('This saved batch was already imported. To avoid duplicate cards, create a new batch instead.', 409);
    const beginning = await updateBatch(user, row.id as string, { import_status: 'importing', import_error: null, import_attempted_at: new Date().toISOString() });
    try {
      const result = await routerService.importUserManagerUsers(active, { template: row.profile, customer: row.customer, comment: row.comment, createdLocalDate: (row.print_options as Record<string, unknown> | null)?.createdLocalDate, users }, {
        batchId: row.id, startChunk: (beginning.importProgress as Record<string, unknown>)?.completedChunks || 0,
        onProgress: async (progress: unknown) => { await updateBatch(user, row.id as string, { import_status: 'importing', import_progress: progress }); },
      });
      return response(await updateBatch(user, row.id as string, { import_status: 'imported', imported_count: result.imported, imported_at: new Date().toISOString(), import_error: null }));
    } catch (error) {
      await updateBatch(user, row.id as string, { import_status: 'failed', import_error: String((error as Error).message || error).slice(0, 300) });
      throw error;
    }
  }

  if (request.method === 'POST' && route === 'userman/generate') return response(await routerService.generateUserManagerUsers(active, await body(request)), 201);
  if (request.method === 'GET' && route === 'userman/sessions') return response(await routerService.listUserManagerSessions(active));
  if (request.method === 'GET' && route === 'userman/report') {
    const rows = await routerService.userManagerReport(active);
    return response(rows);
  }
  if (request.method === 'GET' && route === 'userman/old-cards') {
    const query = Object.fromEntries(new URL(request.url).searchParams.entries());
    return response(await routerService.listOldUserManagerCards(active, query));
  }
  if (request.method === 'POST' && route === 'userman/old-cards/delete-background') {
    if (!active.id) throw new ApiError('احفظ جهاز MikroTik أولاً حتى يمكن متابعة حذف الكروت في الخلفية.', 400);
    const names = normalizeOldCardDeleteNames((await body(request)).names);
    const totalChunks = Math.ceil(names.length / oldCardDeleteChunkSize);
    const { data, error } = await admin.from('old_card_delete_jobs').insert({
      user_id: user.id, connection_id: active.id, router_key: routerKey,
      router_version: value(active.router as Record<string, unknown> | undefined, 'majorVersion', ''),
      encrypted_names: await encryptSecret(JSON.stringify(names)), status: 'queued',
      progress: { phase: 'queued', totalCards: names.length, totalChunks, completedChunks: 0, completedCards: 0, deletedCount: 0, missingCount: 0, currentChunk: null, updatedAt: new Date().toISOString() },
    }).select().single();
    if (error) throw new ApiError(error.message, 500);
    startBackgroundTask(runOldCardDeleteInBackground(user, String(data.id)));
    return response(publicOldCardDeleteJob(data as Record<string, unknown>), 202);
  }
  const resumeOldCardDelete = match(route, /^userman\/old-cards\/delete-background\/([0-9a-f-]{36})\/resume$/i);
  if (request.method === 'POST' && resumeOldCardDelete) {
    const { row } = await oldCardDeleteJobWithNames(user, resumeOldCardDelete[1]);
    if (String(row.router_key) !== routerKey) throw new ApiError('مهمة الحذف تخص جهاز MikroTik مختلفاً.', 404);
    if (row.status === 'completed') throw new ApiError('اكتمل حذف هذه الكروت بالفعل.', 409);
    if (row.status === 'deleting') throw new ApiError('هذه المهمة تعمل في الخلفية بالفعل.', 409);
    const previous = (row.progress || {}) as Record<string, unknown>;
    const queued = await updateOldCardDeleteJob(user, String(row.id), { status: 'queued', error: null, attempted_at: new Date().toISOString(), progress: { ...previous, phase: 'queued', currentChunk: null, updatedAt: new Date().toISOString() } });
    startBackgroundTask(runOldCardDeleteInBackground(user, String(row.id)));
    return response(queued, 202);
  }
  if (request.method === 'DELETE' && route === 'userman/old-cards') return response(await routerService.deleteOldUserManagerCards(active, (await body(request)).names));

  if (request.method === 'GET' && route === 'print-templates') {
    const { data, error } = await admin.from('print_templates').select('*').eq('user_id', user.id).order('name');
    if (error) throw new ApiError(error.message, 500);
    return response(await Promise.all((data || []).map((item) => hydrateTemplate(item))));
  }
  if (request.method === 'POST' && route === 'print-templates') {
    const raw = await body(request);
    const template = normalizeTemplate(raw);
    const id = crypto.randomUUID();
    const backgroundImagePath = await saveTemplateBackground(user, id, typeof raw.backgroundImage === 'string' ? raw.backgroundImage : undefined);
    const { data, error } = await admin.from('print_templates').insert({ id, user_id: user.id, ...template, background_image_path: backgroundImagePath }).select().single();
    if (error?.code === '23505') throw new ApiError('A print template with this name already exists.', 409);
    if (error) throw new ApiError(error.message, 500);
    return response(await hydrateTemplate(data), 201);
  }
  const printTemplate = match(route, /^print-templates\/([0-9a-f-]{36})$/i);
  if (request.method === 'PUT' && printTemplate) {
    const raw = await body(request);
    const template = normalizeTemplate(raw);
    const { data: existing, error: existingError } = await admin.from('print_templates').select('background_image_path').eq('user_id', user.id).eq('id', printTemplate[1]).maybeSingle();
    if (existingError) throw new ApiError(existingError.message, 500);
    if (!existing) throw new ApiError('Print template was not found.', 404);
    const backgroundImagePath = await saveTemplateBackground(user, printTemplate[1], typeof raw.backgroundImage === 'string' ? raw.backgroundImage : undefined, String(existing.background_image_path || ''));
    const { data, error } = await admin.from('print_templates').update({ ...template, background_image_path: backgroundImagePath }).eq('user_id', user.id).eq('id', printTemplate[1]).select().maybeSingle();
    if (error) throw new ApiError(error.message, 500);
    if (!data) throw new ApiError('Print template was not found.', 404);
    return response(await hydrateTemplate(data));
  }
  if (request.method === 'DELETE' && printTemplate) {
    const { count, error } = await admin.from('print_templates').delete({ count: 'exact' }).eq('user_id', user.id).eq('id', printTemplate[1]);
    if (error) throw new ApiError(error.message, 500);
    if (!count) throw new ApiError('Print template was not found.', 404);
    return noContent();
  }
  throw new ApiError('API route was not found.', 404);
}

Deno.serve(async (request) => {
  try {
    return await handle(request);
  } catch (error) {
    return errorResponse(error);
  }
});
