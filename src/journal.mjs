/**
 * Журнал пакета letopis (опция log у connect): последние события — в памяти для глав 8 и 9, в stdout — по уровню.
 *
 * - Библиотека пишет события с уровня debug; в память (главы 8 и 9) — все, кроме sql. LOG_LEVEL=debug | info —
 *   что идёт в stdout сервиса: по умолчанию события warn и выше, при debug — все. На ходу, без выкладки и перезапуска,
 *   уровень меняет POST /api/log-level { level, minutes } (за паролем витрины): подробный журнал сам выключается
 *   через minutes (по умолчанию 30, не больше 240).
 * - Маскировку секретов делает сама библиотека: пароли, токены, ключи — '***' в любом месте detail.
 * - Вкладке отдаются только события её квартиры (и события без квартиры — вход, служебные).
 */
const KEEP = 400;
const RANK = { debug: 0, info: 1, warn: 2, error: 3 };

export function createJournal() {
  const base = RANK[process.env.LOG_LEVEL] !== undefined ? process.env.LOG_LEVEL : 'info';
  let level = base, until = null, timer = null;
  let loud = level === 'debug' ? 0 : 2;
  const events = [];
  function setLevel(next, minutes = 30) {
    if (RANK[next] === undefined) throw new Error(`уровень — один из ${Object.keys(RANK).join(', ')}`);
    clearTimeout(timer);
    level = next; loud = next === 'debug' ? 0 : 2; until = null;
    if (next !== base) {
      const ms = Math.min(Math.max(Number(minutes) || 30, 1), 240) * 60_000;
      until = new Date(Date.now() + ms).toISOString();
      timer = setTimeout(() => setLevel(base), ms); timer.unref?.();
    }
    console.log(JSON.stringify({ ts: new Date().toISOString(), level: 'warn', event: 'showcase.log_level', detail: { level, until } }));
    return { level, until };
  }
  // в память — с уровня debug (чтения цепочек видны в главе 8), кроме событий sql: их много, они — в «Под капотом»
  function log(e) {
    if ((RANK[e.level] ?? 1) >= loud) console.log(JSON.stringify(e));
    if (e.event === 'sql') return;
    events.unshift(e);
    if (events.length > KEEP) events.length = KEEP;
  }
  const pick = (e) => ({ ts: e.ts, level: e.level, event: e.event, op: e.op ?? null, ms: e.ms ?? null, chain: e.chain ?? null, rows: e.rows ?? null, code: e.code ?? null, key: e.key ?? null, msg: e.msg ?? null, detail: e.detail ?? null });
  return {
    log, level: 'debug', setLevel, state: () => ({ level, until, base }),
    recent: (tenant, limit = 60) => events.filter((e) => !e.tenant || e.tenant === tenant).filter((e) => e.event !== 'sql').slice(0, Math.min(Math.max(limit, 1), 200)).map(pick),
    masked: (limit = 8) => events.filter((e) => /\*\*\*/.test(JSON.stringify([e.detail, e.chain, e.msg]))).slice(0, limit).map(pick),
    auth: (limit = 8) => events.filter((e) => String(e.event).startsWith('auth.')).slice(0, limit).map(pick),
  };
}
