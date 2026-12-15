/**
 * Общий пароль витрины (SHOWCASE_PASSWORD): без него открыта только страница ввода, всё API закрыто (401 gate).
 *
 * - Пропуск — cookie `gate` с HMAC-SHA256 от пароля: сервер ничего не хранит, перезапуск пропуск не гасит, смена
 *   пароля гасит все пропуски. Cookie — HttpOnly, SameSite=Lax, Secure на https (Render отдаёт https через прокси).
 * - Пять неверных паролей с одного адреса — пауза 1 минута. Адрес клиента — req.ip: заголовку X-Forwarded-For сервер
 *   верит только на TRUST_PROXY последних прокси (на Render — 1; без переменной — 0, заголовок не читается), иначе
 *   подставной заголовок давал бы новый адрес на каждую попытку.
 * - Общий предел на всех: 30 неверных паролей за минуту с любых адресов — пауза 1 минута для всех.
 * - Пароля в окружении нет — витрина закрыта целиком (вход невозможен): так она не откроется случайно без пароля.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const TRIES = 5;
const PAUSE_MS = 60_000;
const DAY_S = 7 * 24 * 3600;
const ALL_TRIES = 30; // неверных паролей за минуту со всех адресов вместе

/**
 * Адрес клиента для счёта неудач. CLIENT_IP_HEADER — заголовок, который ставит сам прокси перед сервисом и который
 * клиент подменить не может (Render: перед сервисом Cloudflare, он перезаписывает `cf-connecting-ip`); без переменной —
 * req.ip (TRUST_PROXY). Проверено на Render 16.12.2026: req.ip при TRUST_PROXY 1 и 2 давал разные адреса одному клиенту.
 */
const IP_HEADER = (process.env.CLIENT_IP_HEADER ?? '').trim().toLowerCase();
function clientIp(req) {
  const h = IP_HEADER && req.headers[IP_HEADER];
  return (typeof h === 'string' && h.trim()) || req.ip || 'unknown';
}

export function createGate(password = process.env.SHOWCASE_PASSWORD ?? '') {
  const token = password ? createHmac('sha256', password).update('letopis-showcase:gate').digest('hex') : null;
  const fails = new Map(); // адрес → { n, until }
  let all = { n: 0, since: Date.now(), until: 0 }; // общий счётчик за минуту
  const cookieOf = (req) => /(?:^|;\s*)gate=([a-f0-9]{64})(?=;|$)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
  const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const isOpen = (req) => !!token && same(cookieOf(req), token);
  const secure = (req) => (req.secure ? '; Secure' : '');

  function enter(req, res, given) {
    if (!token) throw Object.assign(new Error('Витрина закрыта: пароль витрины не задан на сервере'), { status: 503, code: 'gate_off' });
    const ip = clientIp(req), f = fails.get(ip) ?? { n: 0, until: 0 }, now = Date.now();
    if (all.until > now) throw Object.assign(new Error(`Слишком много неверных паролей — подождите ${Math.ceil((all.until - now) / 1000)} с`), { status: 429, code: 'gate_pause' });
    if (f.until > Date.now()) throw Object.assign(new Error(`Пять неверных паролей подряд — подождите ${Math.ceil((f.until - Date.now()) / 1000)} с`), { status: 429, code: 'gate_pause' });
    if (!same(createHmac('sha256', given).update('letopis-showcase:gate').digest('hex'), token)) {
      const n = f.n + 1;
      if (now - all.since > PAUSE_MS) all = { n: 0, since: now, until: 0 };
      if (++all.n >= ALL_TRIES) all = { n: 0, since: now, until: now + PAUSE_MS };
      if (fails.size > 10_000) fails.clear();
      fails.set(ip, n >= TRIES ? { n: 0, until: Date.now() + PAUSE_MS } : { n, until: 0 });
      throw Object.assign(new Error(n >= TRIES ? 'Неверный пароль. Пять неудач подряд — пауза 1 минута' : `Неверный пароль (попытка ${n} из ${TRIES})`), { status: 401, code: 'gate_denied' });
    }
    fails.delete(ip);
    res.setHeader('Set-Cookie', `gate=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${DAY_S}${secure(req)}`);
    return { open: true };
  }
  function leave(req, res) { res.setHeader('Set-Cookie', `gate=; Max-Age=0; Path=/${secure(req)}`); }
  function require(req, res, next) {
    if (isOpen(req)) return next();
    res.status(401).json({ error: 'Нужен пароль витрины', code: 'gate' });
  }
  return { isOpen, enter, leave, require };
}
