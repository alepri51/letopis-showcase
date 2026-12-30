/**
 * Сервер витрины «Летописи» — сюжет «Управляющая компания» в десяти главах.
 *
 * - Дом готовит src/main.mjs (src/setup.mjs, мастер-ключ); сервер знает только пропуск LETOPIS_PASS — консьержа.
 * - Вся витрина закрыта общим паролем SHOWCASE_PASSWORD (src/gate.mjs): без него открыта только страница ввода.
 * - Компании — квартиры letopis, люди входят паролем, кодом из письма (демо-почта) или ключом API; каждый запрос
 *   открывает корень квартиры по токену сессии из cookie (db.resume): права проверяет база (RLS и матрица).
 * - «Под капотом» (src/shared/trace.mjs): цепочки, запросы к базе, записанные версии и сигналы каждого действия.
 * - Глава 10 — ИИ-помощник (src/assistant.mjs): DeepSeek с инструментами MCP-сервера letopis в правах жильца.
 * - Раздел «База» (src/dbview.mjs): таблицы дома глазами администратора, только чтение.
 * - Выход с кодом 75 — сброс демо (кнопка, раз в сутки): src/main.mjs строит дом заново.
 */
import express from 'express';
import postgres from 'postgres';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { connect, LetopisError, inList, between, ilike, cursorOf } from 'letopis';
import { createMcpServer } from 'letopis/mcp';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { passFromEnv, passDsn, isMain } from './shared/house.mjs';
import { createTrace } from './shared/trace.mjs';
import { createSessions } from './shared/sessions.mjs';
import { eventStream } from './shared/events.mjs';
import { showcasePostman } from './postman.mjs';
import { COMPANIES, ROLE_RU, LIMITS } from './demo.mjs';
import { showcaseDsn, loadLots, makeLots, HOUSE } from './setup.mjs';
import { createGate } from './gate.mjs';
import { createDbView } from './dbview.mjs';
import { ask, manual, assistantInfo } from './assistant.mjs';
import { createJournal } from './journal.mjs';
import { initSentry } from './sentry.mjs';

const PORT = Number(process.env.PORT ?? 8090);
const HOST = process.env.HOST ?? '0.0.0.0';
const WEB_TTL = 8 * 3600;
const RESET_EVERY_MS = 24 * 3600_000;
const MAX_LOTS = 20_000; // лотов в компании — не больше: загрузки в главе 7 не раздувают общую бесплатную базу
const PAGE = 25;
const SORTS = new Set(['data.number', 'data.price', 'data.area', 'data.floor', 'data.rooms']);
const STATUSES = ['free', 'reserved', 'sold'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
class HttpError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }
const roleOf = (roles = []) => (roles.includes('owner') ? 'owner' : roles.includes('manager') ? 'manager' : 'viewer');
const lotView = (r) => ({ id: r.id, rev: r.rev, number: r.data.number, rooms: r.data.rooms, area: r.data.area, floor: r.data.floor, price: r.data.price, status: r.data.status, building: r.links?.Building ?? null, at: r.at, deleted: !!r.$deleted });

export async function createApp() {
  const sentry = await initSentry('server');
  const pass = passFromEnv('витрина');
  const journal = createJournal();
  let trace = null;
  const box = showcasePostman();
  const db = await connect(pass, { onQuery: (e) => trace?.onQuery(e), slowMs: 50, postman: box.postman, max: 2, log: journal.log, logLevel: journal.level, redact: ['login', 'email'] });
  const listener = postgres(passDsn(pass), { max: 1, onnotice: () => {} });
  trace = await createTrace({ listener, notify: (tag, s) => s?.db?.transaction ? s.db.transaction((q) => q.unsafe('select pg_notify($1, $2)', [db.schema, tag])) : null, schema: db.schema, size: 15 });
  const { act } = trace;
  const gate = createGate();
  const dbview = createDbView();
  const adminDsn = showcaseDsn();

  async function fieldsOf(room) {
    const self = (await room.acl.people()).find((p) => p.account === room.account);
    const p = await room.Profile({ account: room.account }).first().catch(() => null);
    return { account: room.account, name: self?.name || '—', login: p?.data.login ?? '', roles: self?.roles ?? [] };
  }
  const web = createSessions({ house: db, restore: fieldsOf, missing: { error: 'Нужен вход', code: 'session_ended' } });
  const { auth } = web;
  const pending = new Map();
  const totpOn = async (room) => (await room.keys.list()).some((k) => k.kind === 'TOTP' && k.meta?.confirmed === true);
  const me = async (s) => ({ name: s.name, login: s.login, role: roleOf(s.roles), roleRu: ROLE_RU[roleOf(s.roles)], company: s.db.tenantName, tenant: s.db.tenant, totp: await totpOn(s.db), via: s.via ?? 'password' });
  // запись входа в «Под капотом» новой сессии: у новой сессии свой журнал, вход — его первая строка
  const LOGIN_TRACE = {
    password: ['Вход паролем', 'db.open({ email, password, ttl }) — пароль сверяет база (хэш, счётчик неудач); ответ — корень квартиры и токен сессии'],
    code: ['Вход кодом из письма', 'db.requestCode({ email }) → письмо почтальону; db.tenantsOf({ email, code }) → db.open({ email, code, tenant }) — код одноразовый'],
    key: ['Вход ключом API', 'db.open({ apiKey }) — ключ открывает ровно одну квартиру; в базе хранится только хэш ключа'],
  };
  async function openSession(res, room, via) {
    const fields = await fieldsOf(room);
    const s = web.open(res, room, { ...fields, via });
    const [title, line] = LOGIN_TRACE[via] ?? ['Вход', 'db.open(…)'];
    await act(s, title, async (lines) => {
      lines.push(line);
      lines.push(`токен сессии — в cookie (HttpOnly); каждый запрос открывает корень по нему: db.resume(token); квартира «${room.tenantName}»`);
      await room.acl.people();
    });
    return me(s);
  }

  async function fail(req, res, e) {
    const code = e?.code;
    if (code === 'no_session' || code === 'tenant_denied') {
      await web.drop(web.tokenOf(req)).catch(() => {});
      web.forget(res);
      return res.status(401).json({ error: 'Сеанс завершён — войдите заново', code: 'session_ended' });
    }
    if (e instanceof HttpError || (e?.status && !(e instanceof LetopisError))) return res.status(e.status).json({ error: e.message, code: e.code });
    if (e?.key === 'sql-access.bind_denied') return res.status(403).json({ error: 'Ключи меняются только в первые 10 минут после входа паролем или кодом — выйдите и войдите снова', code: 'recent_login', key: e.key });
    const map = { acl_denied: 403, conflict: 409, exists: 409, invalid_data: 422, not_found: 404, target_not_found: 404, not_deleted: 409, timeout: 408, lock_timeout: 408, auth_failed: 401 };
    if (e instanceof LetopisError) return res.status(map[code] ?? 400).json({ error: `${code}: ${e.message}`, code, key: e.key, detail: code === 'auth_failed' ? e.detail : undefined });
    console.error(e);
    sentry?.captureException(e);
    return res.status(500).json({ error: e?.message ?? String(e) });
  }
  const route = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { await fail(req, res, e); } };
  const guard = (endpoint) => async (req, res, next) => {
    try {
      const d = await req.s.db.acl.check(endpoint);
      if (!d.allow) throw new HttpError(403, `Раздел недоступен вашей роли: нет правила для действия ${endpoint}`, 'acl_denied');
      next();
    } catch (e) { await fail(req, res, e); }
  };

  const app = express();
  // сколько прокси перед сервером: X-Forwarded-For читается только от них (Render — 1); без переменной — не читается
  app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 0));
  app.use(express.json({ limit: '200kb' }));
  app.get('/api/health', (_req, res) => res.json({ ok: true, house: db.schema }));

  // ---------- общий пароль витрины ----------
  app.get('/api/gate', (req, res) => res.json({ open: gate.isOpen(req) }));
  app.post('/api/gate', route(async (req, res) => res.json(gate.enter(req, res, String(req.body?.password ?? '')))));
  app.post('/api/gate/leave', (req, res) => { gate.leave(req, res); res.json({ ok: true }); });

  // ---------- MCP по HTTP для внешнего агента: только ключ API жильца (Bearer) ----------
  const keyRooms = new Map();
  async function keyRoom(key) {
    const cached = keyRooms.get(key);
    if (cached) {
      try { return await db.resume(cached.token); } catch (e) { if (e?.code !== 'auth_failed') throw e; keyRooms.delete(key); }
    }
    try {
      const room = await db.open({ apiKey: key });
      keyRooms.set(key, room);
      return room;
    } catch (e) {
      if (e?.code === 'auth_failed' || e?.code === 'invalid_data') return null;
      throw e;
    }
  }
  const mcp = createMcpHandler(async ({ authInfo }) => createMcpServer(authInfo.extra.db, { write: authInfo.extra.write === true, maxRows: 50 }));
  app.all('/mcp', route(async (req, res) => {
    const key = /^Bearer\s+(\S+)$/.exec(req.headers.authorization ?? '')?.[1];
    const room = key ? await keyRoom(key) : null;
    if (!room) return res.status(401).json({ error: 'Нужен действующий ключ API (заголовок Authorization: Bearer …)' });
    const roles = (await room.member({ User: room.account, Tenant: room.tenant }).first())?.data.roles ?? [];
    const headers = Object.entries(req.headers).filter(([h, v]) => typeof v === 'string' && !['host', 'connection', 'content-length'].includes(h));
    const request = new Request(`http://127.0.0.1${req.originalUrl}`, { method: req.method, headers, body: req.method === 'POST' ? JSON.stringify(req.body) : undefined });
    const response = await mcp.fetch(request, { authInfo: { token: key, clientId: 'showcase', scopes: [], extra: { db: room, write: roleOf(roles) !== 'viewer' } } });
    res.status(response.status);
    response.headers.forEach((v, h) => res.setHeader(h, v));
    if (!response.body) return res.end();
    Readable.fromWeb(response.body).pipe(res);
  }));

  // всё API дальше — только после общего пароля
  app.use('/api', gate.require);

  // ---------- сброс демо ----------
  app.post('/api/reset', route(async (_req, res) => {
    res.json({ ok: true, message: 'Демо сбрасывается: дом строится заново, это займёт до минуты' });
    setTimeout(() => process.exit(75), 300);
  }));
  const daily = setTimeout(() => { console.log('витрина: суточный сброс демо'); process.exit(75); }, RESET_EVERY_MS);
  daily.unref();

  // ---------- глава 1: вход ----------
  app.get('/api/demo-people', (_req, res) => res.json(COMPANIES.map((c) => ({ company: c.name, people: c.people.map((p) => ({ name: p.name, login: p.login, password: p.password ?? null, role: ROLE_RU[p.role] })) }))));
  app.get('/api/mailbox', (_req, res) => res.json(box.letters.map(({ id, at, to, subject, text }) => ({ id, at, to, subject, text }))));
  app.get('/api/me', route(async (req, res) => { const s = await web.get(req); res.json(s ? await me(s) : null); }));
  app.get('/logout', async (req, res) => { await web.logout(req, res); res.redirect('/'); });
  app.post('/api/logout', route(async (req, res) => { await web.logout(req, res); res.json({ ok: true }); }));

  app.post('/api/login', route(async (req, res) => {
    const email = String(req.body?.login ?? '').trim().toLowerCase(), password = String(req.body?.password ?? '');
    const code = req.body?.totp ? String(req.body.totp) : undefined;
    let room;
    try {
      room = await db.open({ email, password, ...(code ? { totp: code } : {}), ttl: WEB_TTL });
    } catch (e) {
      if (e.key === 'api.totp_required') return res.json({ needTotp: true });
      if (e.key === 'sql-access.auth_throttled') throw new HttpError(429, `Вход паролем закрыт после пяти неудачных попыток до ${new Date(e.detail?.until).toLocaleTimeString('ru-RU', { timeZone: 'Europe/Moscow' })} (МСК) — войдите кодом из письма`, 'auth_throttled');
      if (e.code === 'auth_failed' || e.code === 'invalid_data') throw new HttpError(401, code ? 'Неверный код из приложения' : 'Неверный email или пароль', 'auth_failed');
      throw e;
    }
    res.json(await openSession(res, room, 'password'));
  }));
  app.post('/api/otp/send', route(async (req, res) => {
    const email = String(req.body?.login ?? '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new HttpError(422, 'Нужен email');
    await db.requestCode({ email }, { ttl: 600 });
    res.json({ sent: true });
  }));
  app.post('/api/otp/verify', route(async (req, res) => {
    const email = String(req.body?.login ?? '').trim().toLowerCase(), code = String(req.body?.code ?? '');
    let tenant = req.body?.tenant ? String(req.body.tenant) : undefined;
    let room;
    try {
      if (!tenant) {
        const companies = await db.tenantsOf({ email, code });
        if (companies.length > 1) return res.json({ chooseTenant: true, tenants: companies });
        tenant = companies[0]?.id;
      }
      room = await db.open({ email, code, ...(tenant ? { tenant } : {}), ttl: WEB_TTL });
    } catch (e) {
      if (e.key === 'api.totp_required') {
        const id = randomBytes(16).toString('hex');
        pending.set(id, { login: email, code, tenant, until: Date.now() + 5 * 60_000 });
        return res.json({ needTotp: true, pending: id });
      }
      if (e.code === 'auth_failed' || e.code === 'invalid_data') throw new HttpError(401, 'Неверный или уже использованный код', 'auth_failed');
      throw e;
    }
    res.json(await openSession(res, room, 'code'));
  }));
  app.post('/api/login/totp', route(async (req, res) => {
    const p = pending.get(String(req.body?.pending ?? ''));
    if (!p || p.until < Date.now()) throw new HttpError(401, 'Вход устарел — начните заново');
    const room = await db.open({ email: p.login, code: p.code, ...(p.tenant ? { tenant: p.tenant } : {}), totp: String(req.body?.code ?? ''), ttl: WEB_TTL })
      .catch((e) => { throw e.code === 'auth_failed' ? new HttpError(401, 'Неверный код из приложения') : e; });
    pending.delete(String(req.body.pending));
    res.json(await openSession(res, room, 'code'));
  }));
  app.post('/api/login/key', route(async (req, res) => {
    const apiKey = String(req.body?.key ?? '').trim();
    let room;
    try { room = await db.open({ apiKey }); } catch (e) {
      if (e.code === 'auth_failed' || e.code === 'invalid_data') throw new HttpError(401, 'Ключ не подошёл: неверный, отозван или истёк', 'auth_failed');
      throw e;
    }
    res.json(await openSession(res, room, 'key'));
  }));
  app.post('/api/keys', auth, route(async (req, res) => {
    const s = req.s;
    const k = await act(s, 'Ключ API', async (lines) => {
      lines.push("me.keys.issueApiKey({ name, ttl: '1 day' }) — свой ключ: открывает только эту компанию, отдаётся один раз, в базе — только хэш");
      return s.db.keys.issueApiKey({ name: `витрина · ${s.db.tenantName}`, ttl: 86_400 });
    });
    res.json({ id: k.id, key: k.key });
  }));
  app.get('/api/keys', auth, route(async (req, res) => {
    res.json((await req.s.db.keys.list()).map((k) => ({ id: k.id, kind: k.kind, name: k.meta?.name ?? '', ident: k.kind === 'APIKEY' ? `${k.ident}…` : k.ident, expiresAt: k.expiresAt ?? null })));
  }));
  app.post('/api/keys/:id/revoke', auth, route(async (req, res) => {
    const ok = await act(req.s, 'Отзыв ключа', async (lines) => { lines.push('me.keys.revoke(id) — ключ и его сессии погашены сразу'); return req.s.db.keys.revoke(req.params.id); });
    res.json({ ok });
  }));

  // ---------- глава 2: квартиры и права ----------
  app.get('/api/rights', auth, route(async (req, res) => {
    const s = req.s, room = s.db;
    const out = await act(s, 'Что мне видно и что можно', async (lines) => {
      const people = await room.acl.people();
      lines.push(`me.acl.people() → ${people.length} чел.: видно тех, чью прописку разрешает матрица`);
      const checks = [];
      for (const cls of ['Complex', 'Building', 'Lot']) {
        const c = { class: cls };
        for (const op of ['READ', 'WRITE', 'DELETE']) c[op] = (await room.acl.checkData(cls, op)).allow;
        checks.push(c);
      }
      lines.push("me.acl.checkData(класс, 'READ' | 'WRITE' | 'DELETE') — что разрешает матрица по каждому классу");
      const byStatus = {};
      for (const st of STATUSES) byStatus[st] = await room.Lot({ status: st }).count();
      lines.push(`me.Lot({ status }).count() → ${JSON.stringify(byStatus)} — наблюдателю проданные не видны: запрет со счётом 54 перебивает разрешение 52`);
      // чужая компания: id лота другой квартиры знает консьерж; жилец по нему ничего не находит
      const other = COMPANIES.find((c) => c.name !== room.tenantName);
      const foreign = other ? await (await db.in(other.name)).Lot().sort('data.number').first() : null;
      const seen = foreign ? await room.Lot(foreign.id).first() : null;
      const touched = foreign ? await room.Lot(foreign.id).update({ price: 1 }, { reason: 'попытка правки чужого' }).rows().catch((e) => e.code) : null;
      lines.push(`me.Lot(<id лота «${other?.name}»>).first() → ${seen ? 'строка' : 'null'}; update() → ${Array.isArray(touched) ? `[${touched.length}]` : touched}: чужую квартиру отсекает RLS`);
      const raw = await room.transaction((q) => q.unsafe(`select tenant::text, count(*)::int as n from "${db.schema}".entity group by 1`));
      const names = new Map((await db.tenants()).map((t) => [t.id, t.name]));
      lines.push(`сырой SQL: select tenant, count(*) from entity group by tenant → своя квартира и служебные строки дома, чужих нет: RLS действует и на сырой SQL`);
      let rules = null;
      if (roleOf(s.roles) === 'owner') {
        rules = (await room.acl.list()).map((r) => ({ who: r.role ?? (r.everyone ? 'все жильцы' : r.group), op: r.op, target: r.target, condition: r.condition ?? null, permission: r.permission, weight: r.weight }));
        lines.push('me.acl.list() — правила квартиры (видит хозяин)');
      }
      return {
        people: people.map((p) => ({ name: p.name || '—', role: ROLE_RU[roleOf(p.roles)] ?? p.roles.join(', '), self: p.account === room.account })),
        checks, byStatus, foreign: foreign ? { company: other.name, number: foreign.data.number, seen: !!seen, update: Array.isArray(touched) ? touched.length : touched } : null,
        raw: raw.map((r) => ({ tenant: r.tenant === room.tenant ? `${room.tenantName} (своя)` : names.has(r.tenant) ? `${names.get(r.tenant)} (чужая!)` : 'служебная: классы и правила дома', own: r.tenant === room.tenant, foreign: r.tenant !== room.tenant && names.has(r.tenant), rows: r.n })), rules,
      };
    });
    res.json(out);
  }));
  app.get('/api/rights/raw-rules', auth, route(async (req, res) => {
    if (roleOf(req.s.roles) !== 'owner') throw new HttpError(403, 'Правила квартиры видит хозяин');
    res.json(await req.s.db.acl.list());
  }));

  // ---------- главы 3–5: лоты ----------
  const lotOf = async (room, id, withDeleted = false) => {
    if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw new HttpError(422, 'Неверный id');
    const step = room.Lot(String(id));
    const r = await (withDeleted ? step.withDeleted() : step).first();
    if (!r) throw new HttpError(404, 'Лот не найден или не виден вам');
    return r;
  };
  app.get('/api/lots', auth, route(async (req, res) => {
    const s = req.s, room = s.db, q = req.query;
    const filter = {};
    if (q.status && STATUSES.includes(String(q.status))) filter.status = String(q.status);
    if (q.statuses) filter.status = inList(String(q.statuses).split(',').filter((x) => STATUSES.includes(x)));
    if (q.rooms !== undefined && q.rooms !== '') filter.rooms = Number(q.rooms);
    const min = q.minPrice ? Number(q.minPrice) : 0, max = q.maxPrice ? Number(q.maxPrice) : 0;
    if (min || max) filter.price = between(min || 0, max || 1e12);
    if (q.q) filter.number = ilike(`%${String(q.q).replace(/[%_\\]/g, '\\$&')}%`);
    const field = SORTS.has(String(q.sort)) ? String(q.sort) : 'data.number';
    const dir = q.dir === 'desc' ? 'desc' : 'asc';
    let after = null;
    try { after = q.after ? JSON.parse(String(q.after)) : null; } catch { throw new HttpError(400, 'Неверный курсор'); }
    const base = () => (q.complex ? room.Complex(String(q.complex)).Building().Lot(filter) : room.Lot(filter));
    const out = await act(s, after ? 'Таблица лотов: следующая страница' : 'Таблица лотов', async (lines) => {
      const t0 = Date.now();
      let chain = base().sort(field, dir);
      if (after) chain = chain.after(after);
      const rows = await chain.limit(PAGE + 1).rows();
      const total = await base().count();
      lines.push(`me${q.complex ? '.Complex(id).Building()' : ''}.Lot(${JSON.stringify(Object.keys(filter))}).sort('${field}', '${dir}')${after ? '.after(курсор)' : ''}.limit(${PAGE + 1}).rows() и .count() → ${total}`);
      if (q.q) lines.push(q.complex
        ? 'поиск по части номера внутри ЖК — перебором лотов ЖК: индекс по части слова берётся только для первого шага цепочки'
        : 'номер лота отмечен в модели search: [\'number\'] — кандидатов «содержит» база находит по индексу pg_trgm и сама проверяет права каждой строки; ответ тот же, что перебором');
      lines.push(`страницы — курсором cursorOf(последняя строка, '${field}'): без пропусков и повторов при записи между страницами; ${Date.now() - t0} мс`);
      return { rows, total };
    });
    const page = out.rows.slice(0, PAGE);
    res.json({ rows: page.map(lotView), total: out.total, next: out.rows.length > PAGE ? JSON.stringify(cursorOf(page.at(-1), field)) : null });
  }));
  app.get('/api/lots/:id', auth, route(async (req, res) => {
    const s = req.s, room = s.db;
    const out = await act(s, 'Лот и его история', async (lines) => {
      const lot = await lotOf(room, req.params.id, true);
      const versions = await room.Lot(lot.id).versions();
      lines.push(`me.Lot(id).versions() → ${versions.length} верс.: автор, исполнитель (agent), причина и данные каждой`);
      const names = new Map((await room.acl.people()).map((p) => [p.account, p.name || 'Без имени']));
      const building = lot.links?.Building ? await room.Building(lot.links.Building).first() : null;
      return { lot, building, versions: versions.map((v) => ({ rev: v.rev, at: v.at, op: v.op, who: names.get(v.author) ?? (v.agent ? 'служебная запись' : 'другой сотрудник'), agent: !v.agent ? '' : names.get(v.agent) ?? (UUID.test(v.agent) ? 'служебный аккаунт сервера' : v.agent), reason: v.reason ?? '', data: v.data, deleted: !!v.$deleted })) };
    });
    res.json({ lot: lotView(out.lot), building: out.building?.data.name ?? null, versions: out.versions });
  }));
  app.get('/api/lots/:id/asof', auth, route(async (req, res) => {
    const at = String(req.query.at ?? '');
    if (Number.isNaN(Date.parse(at))) throw new HttpError(422, 'Нужна дата и время ISO 8601');
    const row = await act(req.s, 'Срез на момент', async (lines) => {
      lines.push(`me.Lot(id).asOf('${at}').first() — как строка выглядела в журнале на этот момент`);
      return req.s.db.Lot(String(req.params.id)).asOf(at).first();
    });
    res.json({ at, lot: row ? lotView(row) : null });
  }));
  app.post('/api/lots/:id/update', auth, route(async (req, res) => {
    const s = req.s, b = req.body ?? {};
    const patch = {};
    if (b.price !== undefined) patch.price = Number(b.price);
    if (b.status !== undefined) patch.status = String(b.status);
    const reason = String(b.reason ?? '').trim().slice(0, 200) || 'правка в витрине';
    const rows = await act(s, 'Правка лота', async (lines) => {
      lines.push(`me.Lot(id).update(${JSON.stringify(patch)}, { rev: ${b.rev}, reason }) — устаревшая версия даст conflict, права проверит база`);
      return s.db.Lot(String(req.params.id)).update(patch, { rev: Number(b.rev), reason }).rows();
    });
    if (!rows.length) throw new HttpError(404, 'Лот не найден или не виден вам');
    res.json(lotView(rows[0]));
  }));
  app.post('/api/lots/:id/delete-preview', auth, route(async (req, res) => {
    const s = req.s;
    const shown = await act(s, 'Удаление: предпросмотр', async (lines) => {
      lines.push('me.Lot(id).delete().rows() — только предпросмотр: что уйдёт ($action, $depth); ничего не удалено');
      return s.db.Lot(String(req.params.id)).delete().rows();
    });
    res.json({ preview: shown.map((r) => ({ id: r.id, rev: r.rev, class: r.class, action: r.$action, depth: r.$depth ?? 0, label: r.data?.number ?? r.data?.name ?? r.id.slice(0, 8) })), expect: shown.map((r) => ({ id: r.id, rev: r.rev, $action: r.$action })) });
  }));
  app.post('/api/lots/:id/delete', auth, route(async (req, res) => {
    const s = req.s, expect = Array.isArray(req.body?.expect) ? req.body.expect : [];
    const gone = await act(s, 'Удаление по предпросмотру', async (lines) => {
      lines.push(`me.Lot(id).delete({ confirm: true, expect: предпросмотр (${expect.length}) }) — удаляется ровно показанное; право delete проверяет база`);
      return s.db.Lot(String(req.params.id)).delete({ confirm: true, expect, reason: 'удалён в витрине' }).rows();
    });
    s.gone = gone;
    res.json({ gone: gone.map((r) => ({ id: r.id, rev: r.rev, class: r.class })) });
  }));
  app.post('/api/lots/restore', auth, route(async (req, res) => {
    const s = req.s, gone = s.gone ?? [];
    if (!gone.length) throw new HttpError(409, 'Нечего возвращать: в этой сессии ничего не удаляли');
    const back = await act(s, 'Возврат удалённого', async (lines) => {
      lines.push('me.Lot(ids).restore({ expect: ответ delete() }) — всё или отказ; сверка с надгробиями');
      return s.db.Lot(gone.filter((r) => r.class === 'Lot').map((r) => r.id)).restore({ expect: gone, reason: 'возвращён в витрине' }).rows();
    });
    s.gone = null;
    res.json({ back: back.map(lotView) });
  }));
  app.get('/api/deleted', auth, route(async (req, res) => {
    const rows = (await req.s.db.Lot().withDeleted().sort('at', 'desc').limit(200).rows()).filter((r) => r.$deleted);
    res.json(rows.map(lotView));
  }));

  // ---------- глава 4: связи и deep() ----------
  app.get('/api/tree', auth, route(async (req, res) => {
    const s = req.s, room = s.db;
    const out = await act(s, 'Дерево топонимов и ЖК', async (lines) => {
      const root = await room.Place({ name: 'Россия' }).first();
      const nodes = root ? await room.Place(root.id).Place().deep().rows() : [];
      lines.push(`me.Place(Россия).Place().deep().rows() → ${nodes.length} узлов любой глубины ($depth — уровень)`);
      const complexes = [];
      for (const c of await room.Complex().sort('data.name').rows()) {
        const place = await room.Complex(c.id).Place().first();
        const buildings = [];
        for (const b of await room.Complex(c.id).Building().sort('data.name').rows()) {
          buildings.push({ id: b.id, name: b.data.name, floors: b.data.floors, lots: await room.Building(b.id).Lot().countBy('data.status') });
        }
        complexes.push({ id: c.id, name: c.data.name, city: c.data.city, klass: c.data.klass, status: c.data.status, note: c.data.note ?? '', place: place?.data.name ?? null, buildings });
      }
      lines.push(`me.Complex(id).Place() — по концу к топониму; me.Complex(id).Building() — к строениям; me.Building(id).Lot().countBy('data.status') — сводка лотов`);
      return { root: root && { id: root.id, name: root.data.name }, nodes, complexes };
    });
    res.json({
      root: out.root,
      nodes: out.nodes.map((n) => ({ id: n.id, name: n.data.name, kind: n.data.kind, depth: n.$depth, parent: n.links?.Parent ?? null })),
      complexes: out.complexes,
    });
  }));
  app.get('/api/lots/:id/path', auth, route(async (req, res) => {
    const s = req.s, room = s.db;
    const out = await act(s, 'Путь лота вверх по связям', async (lines) => {
      const lot = await lotOf(room, req.params.id);
      const building = await room.Lot(lot.id).Building().first();
      const complex = await room.Lot(lot.id).Building().Complex().first();
      const chain = [];
      let place = complex ? await room.Complex(complex.id).Place().first() : null;
      while (place && chain.length < 10) {
        chain.push(place.data.name);
        place = place.links?.Parent ? await room.Place(place.links.Parent).first() : null;
      }
      lines.push('me.Lot(id).Building().Complex().first() — переход по концам вверх одной цепочкой; топонимы — по концу Parent');
      return { lot: lot.data.number, building: building?.data.name, complex: complex?.data.name, places: chain };
    });
    res.json(out);
  }));

  // ---------- глава 6: живые обновления ----------
  app.get('/api/events', auth, eventStream((s) => s.db, ['Lot', 'Building', 'Complex']));
  app.post('/api/lots/touch', auth, route(async (req, res) => {
    const s = req.s;
    const row = await act(s, 'Правка случайного лота', async (lines) => {
      const free = await s.db.Lot({ status: 'free' }).sort('data.number').limit(50).rows();
      if (!free.length) throw new HttpError(404, 'Нет свободных лотов');
      const pick = free[Math.floor(Math.random() * free.length)];
      lines.push(`me.Lot(${pick.data.number}).update({ price: +10 000 }) — подписчики (watch) этой компании получат событие changed`);
      return (await s.db.Lot(pick.id).update({ price: pick.data.price + 10_000 }, { reason: 'живое обновление' }).rows())[0];
    });
    res.json(lotView(row));
  }));

  // ---------- глава 7: массовая загрузка ----------
  app.post('/api/load', auth, guard('show.ops'), route(async (req, res) => {
    const s = req.s, room = s.db;
    const mode = req.body?.mode === 'batch' ? 'batch' : 'cli';
    const count = Math.round(Number(req.body?.count ?? 500));
    const cap = mode === 'batch' ? 300 : 5000;
    if (!(count >= 10 && count <= cap)) throw new HttpError(422, `Количество — от 10 до ${cap}`);
    if ((await room.Lot().count()) + count > MAX_LOTS) throw new HttpError(409, `В компании будет больше ${MAX_LOTS} лотов — сбросьте демо`);
    const complex = await room.Complex().sort('data.name').first();
    const short = `З${randomBytes(3).toString('hex').toUpperCase()}`;
    const name = `Загрузка ${short}`;
    const floors = Math.min(100, Math.ceil(count / 50));
    const out = await act(s, mode === 'cli' ? `Загрузчик: ${count} лотов` : `Пачка me.batch: ${count} лотов`, async (lines) => {
      const [building] = await room.Complex(complex.id).Building().create({ name, floors }).rows();
      lines.push(`me.Complex(${JSON.stringify(complex.data.name)}).Building().create({ name: '${name}' })`);
      const lots = makeLots({ id: building.id, short }, { floors, perFloor: 50, base: 120_000 }).slice(0, count);
      const t0 = Date.now();
      let report;
      if (mode === 'cli') {
        report = await loadLots(adminDsn, HOUSE, room.tenantName, lots, 'витрина: загрузка');
        lines.push(`letopis load lots.ndjson --tenant '${room.tenantName}' --existing skip --agent 'витрина: загрузка' — COPY одной транзакцией, строки проверяет библиотека; мастер-ключ — только у сервера`);
      } else {
        const b = room.batch('пачка лотов', { reason: 'пачка в витрине' });
        for (const l of lots) { const { Building: _, ...data } = l; b.Building(building.id).Lot().create(data); }
        const rows = await b.run();
        report = { rows: rows.length, loaded: rows.length };
        lines.push(`me.batch('пачка лотов').Building(id).Lot().create(…) × ${count}; b.run() — одной транзакцией, права жильца`);
      }
      const ms = Date.now() - t0;
      const sample = await room.Building(building.id).Lot().sort('data.number').first();
      const versions = sample ? await room.Lot(sample.id).versions() : [];
      return { building: { id: building.id, name }, report: report && typeof report.ms === 'number' ? { ...report, ms: Math.round(report.ms) } : report, ms, sample: sample && { number: sample.data.number, versions: versions.map((v) => ({ rev: v.rev, op: v.op, agent: v.agent ?? '', reason: v.reason ?? '', at: v.at })) } };
    });
    res.json({ mode, count, ...out, perSecond: Math.round(count / Math.max(out.ms, 1) * 1000) });
  }));

  // ---------- глава 8: обслуживание и журнал пакета ----------
  app.post('/api/maintain', auth, guard('show.ops'), route(async (req, res) => {
    const r = await act(req.s, 'Обслуживание maintain()', async (lines) => {
      lines.push("db.maintain({ timeout: '30s' }) — консьерж убирает истёкшие сессии, коды и приглашения порциями по 5000 строк");
      return db.maintain({ timeout: '30s' });
    });
    res.json(r);
  }));
  app.get('/api/log-level', route(async (_req, res) => res.json(journal.state())));
  app.post('/api/log-level', route(async (req, res) => {
    try { res.json(journal.setLevel(String(req.body?.level ?? ''), req.body?.minutes)); } catch (e) { throw new HttpError(422, e.message); }
  }));
  app.get('/api/journal', auth, route(async (req, res) => res.json(journal.recent(req.s.db.tenant, Number(req.query.limit ?? 60)))));

  // ---------- глава 9: безопасность ----------
  app.post('/api/security/lock-demo', auth, route(async (_req, res) => {
    const email = 'lock@sever.demo', right = COMPANIES[0].people.find((p) => p.login === email).password;
    const attempts = [];
    for (let i = 1; i <= 5; i++) {
      try { await db.open({ email, password: `неверный-${i}` }); attempts.push({ n: i, result: 'вошёл (не ожидалось)' }); } catch (e) { attempts.push({ n: i, result: e.key ?? e.code, ru: /throttl/.test(e.key ?? '') ? 'отказ сразу: вход паролем заперт' : /auth/.test(e.key ?? e.code ?? '') ? 'неверный пароль' : (e.message ?? '') }); }
    }
    let final;
    try { const r = await db.open({ email, password: right }); await r.close(); final = { result: 'вошёл', key: null }; } catch (e) { final = { result: e.code, key: e.key, until: e.detail?.until ?? null }; }
    res.json({ email, attempts, final });
  }));
  app.post('/api/security/timeout', auth, route(async (req, res) => {
    const t0 = Date.now();
    let result;
    try {
      await act(req.s, 'Долгий запрос: предел времени', async (lines) => {
        lines.push(`me.transaction(q => q.unsafe('select pg_sleep(8)')) — предел оператора роли консьержа ${LIMITS.timeouts.statement} (setup({ timeouts }))`);
        return req.s.db.transaction((q) => q.unsafe('select pg_sleep(8)'));
      });
      result = { code: 'ok', key: null };
    } catch (e) { result = { code: e.code, key: e.key ?? null, message: e.message }; }
    res.json({ ...result, ms: Date.now() - t0, limit: LIMITS.timeouts.statement });
  }));
  app.get('/api/security/masked', auth, route(async (req, res) => {
    // чтение справочника по email: фильтр по персональному полю журнал маскирует (connect({ redact: ['login', 'email'] }))
    await req.s.db.Profile({ login: req.s.login || 'нет@адреса' }).first();
    res.json({ masked: journal.masked(Number(req.query.limit ?? 6)), auth: journal.auth(6) });
  }));
  app.post('/api/security/totp/enroll', auth, route(async (req, res) => {
    const s = req.s;
    const t = await act(s, 'Подключение TOTP', async (lines) => {
      lines.push(`me.keys.enrollTotp({ issuer, label }) — секрет base32 и адрес otpauth:// для QR; второй фактор — в этой компании`);
      return s.db.keys.enrollTotp({ issuer: `Летопись ${s.db.tenantName}`, label: s.login || s.name });
    });
    res.json({ secret: t.secret, url: t.uri });
  }));
  app.post('/api/security/totp/verify', auth, route(async (req, res) => {
    const ok = await act(req.s, 'Проверка кода TOTP', async (lines) => { lines.push('me.keys.verifyTotp(code) — первый верный код включает фактор'); return req.s.db.keys.verifyTotp(String(req.body?.code ?? '')); });
    if (!ok) throw new HttpError(422, 'Неверный код — фактор не включён');
    res.json({ enabled: true });
  }));
  app.post('/api/security/totp/disable', auth, route(async (req, res) => {
    const s = req.s;
    if (!(await s.db.keys.verifyTotp(String(req.body?.code ?? '')))) throw new HttpError(422, 'Неверный код — второй фактор не отключён');
    for (const k of (await s.db.keys.list()).filter((x) => x.kind === 'TOTP')) await s.db.keys.revoke(k.id);
    res.json({ enabled: false });
  }));

  // ---------- глава 10: ИИ-помощник ----------
  const canWrite = (s) => roleOf(s.roles) !== 'viewer';
  app.get('/api/assistant', auth, route(async (req, res) => res.json({ ...assistantInfo(), write: canWrite(req.s) })));
  app.post('/api/assistant/ask', auth, route(async (req, res) => {
    const s = req.s, question = String(req.body?.question ?? '').trim().slice(0, 2000);
    if (!question) throw new HttpError(422, 'Пустой вопрос');
    const history = Array.isArray(req.body?.history) ? req.body.history.filter((m) => ['user', 'assistant'].includes(m?.role)) : [];
    const out = await act(s, 'Помощник: вопрос', async (lines) => {
      lines.push(`createMcpServer(корень вошедшего, { write: ${canWrite(s)} }) → инструменты letopis_* → функции модели ${assistantInfo().model}`);
      const r = await ask(s.db, canWrite(s), history, question);
      for (const st of r.steps) lines.push(`${st.tool}(${JSON.stringify(st.args).slice(0, 200)})${st.error ? ' — отказ' : ''}`);
      return r;
    });
    res.json({ ...out, usage: assistantInfo() });
  }));
  app.post('/api/assistant/tool', auth, route(async (req, res) => {
    const s = req.s, name = req.body?.name ? String(req.body.name) : '';
    const out = await act(s, name ? `MCP вручную: ${name}` : 'MCP: список инструментов', async (lines) => {
      lines.push(`клиент MCP в памяти → createMcpServer(корень вошедшего, { write: ${canWrite(s)} })${name ? `.${name}(${JSON.stringify(req.body?.arguments ?? {}).slice(0, 200)})` : '.listTools()'}`);
      return manual(s.db, canWrite(s), name, req.body?.arguments);
    });
    res.json(out);
  }));

  // ---------- раздел «База» ----------
  app.get('/api/db/tables', route(async (_req, res) => res.json(await dbview.tables())));
  app.get('/api/db/rows', route(async (req, res) => res.json(await dbview.rows(String(req.query.table ?? ''), req.query.limit, req.query.class ? String(req.query.class) : undefined))));
  app.post('/api/db/query', route(async (req, res) => res.json(await dbview.query(req.body?.sql))));

  app.get('/api/trace', auth, trace.serve);

  const webDist = new URL('../web/dist/', import.meta.url);
  app.use(express.static(fileURLToPath(webDist)));
  app.get(/^\/(?!api\/|mcp).*/, (_req, res) => res.sendFile(fileURLToPath(new URL('index.html', webDist))));
  if (sentry) sentry.setupExpressErrorHandler(app);
  app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));

  const sweep = setInterval(() => { for (const [id, p] of pending) if (p.until < Date.now()) pending.delete(id); }, 60_000);
  sweep.unref();
  return {
    app, schema: db.schema,
    close: async () => { clearInterval(sweep); await web.dropAll(); await mcp.close(); await dbview.close(); await db.close(); await listener.end({ timeout: 2 }); },
  };
}

if (isMain(import.meta.url)) {
  const { app, schema } = await createApp();
  // запущен из src/main.mjs после сброса демо: порт держит временный сервер — сообщить «готов» и ждать, пока он
  // освободит порт (подготовка здесь на Render — секунды, а без этого их видно как 502)
  if (process.env.SHOWCASE_HANDOVER === '1' && process.send) {
    await new Promise((go) => {
      const on = (m) => { if (m === 'listen') { process.off('message', on); go(); } };
      process.on('message', on);
      process.send('ready');
    });
    process.disconnect?.();
  }
  app.listen(PORT, HOST, () => console.log(`витрина: http://${HOST}:${PORT}/ (дом ${schema})`));
}
