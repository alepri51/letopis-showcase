/**
 * Сценарий проверки витрины по API — все десять глав и раздел «База» на живом сервере:
 *
 *   SHOWCASE_URL=http://127.0.0.1:8090 SHOWCASE_PASSWORD=… node scenario.mjs
 *
 * Ожидаемое (по плану витрины, одобренному владельцем 15.12.2026): без пароля витрины API закрыто; вход паролем, кодом
 * из демо-почты и ключом API; наблюдатель не видит проданных лотов и чужой компании; правка даёт новую версию, срез на
 * дату — прежнее значение; удаление по предпросмотру и возврат; deep() по топонимам; таблица с фильтром и курсором;
 * событие SSE после правки; загрузка пачкой; maintain(); блокировка после пяти неверных паролей; предел времени
 * запроса; маскировка секретов в журнале; TOTP; MCP-инструмент вручную; «База»: SELECT — строки, INSERT — отказ.
 * Сценарий меняет демо-данные (лот, загрузка, блокировка тестового входа): после него — «Сбросить демо».
 */
import { totpCode } from 'letopis';

const BASE = (process.env.SHOWCASE_URL ?? 'http://127.0.0.1:8090').replace(/\/$/, '');
const GATE = process.env.SHOWCASE_PASSWORD ?? '';
let failed = 0, passed = 0;
const check = (ok, what, extra) => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? '  ok ' : 'FAIL '} ${what}${!ok && extra !== undefined ? ` — ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
};
const chapter = (t) => console.log(`\n== ${t}`);

/** Браузер на минималках: свои cookie, JSON в обе стороны. */
function agent() {
  const jar = new Map();
  async function call(path, body, method) {
    const r = await fetch(BASE + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { 'content-type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, v] = kv.split('='); if (v) jar.set(k, v); else jar.delete(k); }
    const data = await r.json().catch(() => null);
    return { status: r.status, data };
  }
  return { call, jar };
}
const people = { boss: ['boss@sever.demo', 'Sever-Boss-2026'], manager: ['manager@sever.demo', 'Sever-Manager-2026'], viewer: ['viewer@sever.demo', 'Sever-Viewer-2026'] };
async function login(who) {
  const a = agent();
  await a.call('/api/gate', { password: GATE });
  const r = await a.call('/api/login', { login: people[who][0], password: people[who][1] });
  if (r.status !== 200) throw new Error(`вход ${who}: ${r.status} ${JSON.stringify(r.data)}`);
  return a;
}

chapter('Пароль витрины');
const anon = agent();
check((await anon.call('/api/demo-people')).status === 401, 'без пароля витрины API закрыто (401)');
check((await anon.call('/api/gate', { password: 'не-тот' })).status === 401, 'неверный пароль витрины — 401');
check((await anon.call('/api/gate', { password: GATE })).status === 200 && (await anon.call('/api/demo-people')).status === 200, 'верный пароль — API открыто');

chapter('Глава 1. Вход');
const boss = await login('boss');
const meBoss = (await boss.call('/api/me')).data;
check(meBoss?.role === 'owner' && meBoss.company === 'Север', 'вход паролем: руководитель «Севера»', meBoss);
const guest = agent();
await guest.call('/api/gate', { password: GATE });
check((await guest.call('/api/otp/send', { login: 'guest@sever.demo' })).status === 200, 'код на почту отправлен');
const letter = (await guest.call('/api/mailbox')).data.find((l) => l.to === 'guest@sever.demo');
const code = /(\d{6})/.exec(letter?.text ?? '')?.[1];
check(!!code, 'письмо с кодом — в демо-почте');
const viaCode = await guest.call('/api/otp/verify', { login: 'guest@sever.demo', code });
check(viaCode.status === 200 && viaCode.data?.via === 'code', 'вход кодом из письма', viaCode.data);
const key = (await boss.call('/api/keys', {})).data;
check(/^\S{20,}$/.test(key?.key ?? ''), 'ключ API выпущен (отдан один раз)');
const byKey = agent();
await byKey.call('/api/gate', { password: GATE });
const kr = await byKey.call('/api/login/key', { key: key.key });
check(kr.status === 200 && kr.data?.via === 'key' && kr.data.company === 'Север', 'вход ключом API', kr.data);

chapter('Глава 2. Квартиры и права');
const viewer = await login('viewer');
const rv = (await viewer.call('/api/rights')).data;
const rb = (await boss.call('/api/rights')).data;
check(rv.byStatus.sold === 0 && rb.byStatus.sold > 0, `наблюдатель не видит проданных: ${rv.byStatus.sold} против ${rb.byStatus.sold} у руководителя`);
check(rv.foreign && rv.foreign.seen === false && rv.foreign.update === 0, `лот «${rv.foreign?.company}» по id не виден и не правится`, rv.foreign);
check(rv.raw.some((r) => r.own) && !rv.raw.some((r) => r.foreign), 'сырой SQL по entity: своя квартира и служебные строки, чужой нет', rv.raw);
const lotCheck = rv.checks.find((c) => c.class === 'Lot');
check(lotCheck.READ === true && lotCheck.WRITE === false && lotCheck.DELETE === false, 'наблюдателю: Lot — только чтение', lotCheck);
check(Array.isArray(rb.rules) && rb.rules.length > 0, `хозяин видит правила квартиры: ${rb.rules?.length}`);

chapter('Глава 3. Запись и история');
const manager = await login('manager');
const list = (await manager.call('/api/lots?status=free&sort=data.number')).data;
const lot = list.rows[0];
const t0 = new Date().toISOString();
await new Promise((r) => setTimeout(r, 1200));
const upd = await manager.call(`/api/lots/${lot.id}/update`, { price: lot.price + 100_000, rev: lot.rev, reason: 'сценарий: новая цена' });
check(upd.status === 200 && upd.data.rev === lot.rev + 1, `правка цены: rev ${lot.rev} → ${upd.data?.rev}`, upd.data);
const stale = await manager.call(`/api/lots/${lot.id}/update`, { price: 1, rev: lot.rev });
check(stale.status === 409 && stale.data.code === 'conflict', 'правка по устаревшей версии — conflict', stale.data);
const hist = (await manager.call(`/api/lots/${lot.id}`)).data;
check(hist.versions.length >= 2 && hist.versions.at(-1).reason === 'сценарий: новая цена', `versions(): ${hist.versions.length} верс., причина последней записана`);
const asof = (await manager.call(`/api/lots/${lot.id}/asof?at=${encodeURIComponent(t0)}`)).data;
check(asof.lot?.price === lot.price, `asOf(до правки): цена ${asof.lot?.price} = прежней ${lot.price}`);
const denied = await manager.call(`/api/lots/${lot.id}/delete`, { expect: (await manager.call(`/api/lots/${lot.id}/delete-preview`, {})).data.expect });
check(denied.status === 403 && denied.data.code === 'acl_denied', 'менеджеру удалять нельзя — acl_denied от базы', denied.data);
const prev = (await boss.call(`/api/lots/${lot.id}/delete-preview`, {})).data;
check(prev.preview.length === 1 && prev.preview[0].action === 'delete', 'предпросмотр удаления: 1 строка');
const del = await boss.call(`/api/lots/${lot.id}/delete`, { expect: prev.expect });
check(del.status === 200 && del.data.gone.length === 1, 'удалено ровно показанное');
const dead = await boss.call(`/api/lots/${lot.id}/update`, { price: 1, rev: lot.rev + 1 });
check(dead.status === 404, 'удалённый лот не правится (не найден)', dead);
const back = await boss.call('/api/lots/restore', {});
check(back.status === 200 && back.data.back[0]?.id === lot.id, 'возврат по ответу delete()', back.data);

chapter('Глава 4. Связи и deep()');
const tree = (await boss.call('/api/tree')).data;
check(tree.nodes.length === 6 && Math.max(...tree.nodes.map((n) => n.depth)) === 4, `deep(): ${tree.nodes.length} узлов, глубина до ${Math.max(...tree.nodes.map((n) => n.depth))}`, tree.nodes);
const lotsSever = tree.complexes.flatMap((c) => c.buildings).reduce((a, b) => a + Object.values(b.lots).reduce((x, y) => x + y, 0), 0);
check(tree.complexes.length === 2 && lotsSever >= 2000, `ЖК «Севера»: ${tree.complexes.length}, лотов по countBy: ${lotsSever}`);
const path = (await boss.call(`/api/lots/${lot.id}/path`)).data;
check(path.complex && path.places?.at(-1) === 'Россия', `путь лота вверх: ${path.lot} → ${path.building} → ${path.complex} → ${path.places?.join(' → ')}`);

chapter('Глава 5. Поиск и таблица');
const all = (await boss.call('/api/lots')).data;
const f = (await boss.call('/api/lots?status=free&rooms=2&sort=data.price&dir=desc')).data;
check(all.total >= 2000 && f.total > 0 && f.total < all.total, `всего ${all.total}, свободных двухкомнатных ${f.total}`);
check(f.rows.every((r) => r.status === 'free' && r.rooms === 2) && f.rows.every((r, i) => i === 0 || f.rows[i - 1].price >= r.price), 'фильтр и сортировка по цене соблюдены');
const p2 = (await boss.call(`/api/lots?status=free&rooms=2&sort=data.price&dir=desc&after=${encodeURIComponent(f.next)}`)).data;
const ids = new Set(f.rows.map((r) => r.id));
check(p2.rows.length > 0 && p2.rows.every((r) => !ids.has(r.id)) && p2.rows[0].price <= f.rows.at(-1).price, `курсор: вторая страница ${p2.rows.length} строк без повторов`);
const q = (await boss.call('/api/lots?q=С1-01')).data;
check(q.total === 25, `поиск по номеру «С1-01»: ${q.total} лотов`);
const qt = (await boss.call('/api/trace')).data?.find((x) => x.title === 'Таблица лотов');
check(qt?.lines?.some((l) => l.includes('pg_trgm')), 'поиск по части номера — по индексу pg_trgm с проверкой прав (Под капотом)');

chapter('Глава 6. Живые обновления');
const sse = await (async () => {
  const ac = new AbortController();
  const r = await fetch(`${BASE}/api/events`, { headers: { cookie: [...viewer.jar].map(([k, v]) => `${k}=${v}`).join('; ') }, signal: ac.signal });
  const reader = r.body.getReader(), dec = new TextDecoder();
  let buf = '', touched = false;
  const timer = setTimeout(() => ac.abort(), 15_000);
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value);
      if (!touched && buf.includes('event: ready')) { touched = true; await manager.call('/api/lots/touch', {}); }
      if (buf.includes('event: changed')) return buf;
    }
  } catch { /* время вышло */ } finally { clearTimeout(timer); ac.abort(); }
  return buf;
})();
check(/event: changed\ndata: \{"op":"update","class":"Lot"\}/.test(sse), 'правка менеджера → событие changed у наблюдателя (SSE)', sse.slice(0, 200));
const tr = (await manager.call('/api/trace')).data?.find((x) => x.title === 'Правка случайного лота');
check(tr && tr.signals.includes('Lot') && tr.versionsTotal >= 1 && !tr.lines.some((l) => l.includes('не прочитаны')), `«Под капотом» правки: сигналы ${JSON.stringify(tr?.signals)}, версий ${tr?.versionsTotal}`, tr);

chapter('Глава 7. Массовая загрузка');
const ld = await manager.call('/api/load', { mode: 'cli', count: 1000 });
check(ld.status === 200 && ld.data.report.loaded === 1000, `загрузчик: ${ld.data?.report?.loaded} лотов за ${ld.data?.ms} мс (${ld.data?.perSecond}/с)`, ld.data);
check(ld.data?.sample?.versions?.[0]?.agent === 'витрина: загрузка', 'версия загруженного лота помечена агентом загрузки');
const bt = await manager.call('/api/load', { mode: 'batch', count: 100 });
check(bt.status === 200 && bt.data.report.loaded === 100, `пачка me.batch: ${bt.data?.report?.loaded} лотов за ${bt.data?.ms} мс`, bt.data);
check((await viewer.call('/api/load', { mode: 'cli', count: 100 })).status === 403, 'наблюдателю загрузка закрыта правилом API');

chapter('Глава 8. Обслуживание и журнал');
const mt = await boss.call('/api/maintain', {});
check(mt.status === 200 && typeof mt.data.sessions === 'number', `maintain(): ${JSON.stringify(mt.data)}`);
const jr = (await boss.call('/api/journal')).data;
check(jr.length > 10 && jr.some((e) => e.event === 'write' || e.op === 'update'), `журнал пакета: ${jr.length} событий`);
const noGate = await agent().call('/api/log-level', { level: 'debug' });
check(noGate.status === 401 || noGate.status === 403, `уровень журнала без пароля витрины не меняется (${noGate.status})`);
const lv = await boss.call('/api/log-level', { level: 'debug', minutes: 1 });
check(lv.status === 200 && lv.data.level === 'debug' && !!lv.data.until, `LOG_LEVEL на ходу: debug до ${lv.data?.until}`, lv.data);
const lvBack = await boss.call('/api/log-level', { level: 'info' });
check(lvBack.data?.level === 'info' && lvBack.data.until === null, 'уровень вернулся к info', lvBack.data);

chapter('Глава 9. Безопасность');
const lk = (await boss.call('/api/security/lock-demo', {})).data;
check(lk.final.key === 'sql-access.auth_throttled' && lk.final.until, `после 5 неверных паролей верный не пускает: ${lk.final.key}`, lk);
const to = (await boss.call('/api/security/timeout', {})).data;
check(to.code === 'timeout' && to.ms < 7000, `pg_sleep(8) оборван пределом ${to.limit}: ${to.code} за ${to.ms} мс`, to);
const ms = (await boss.call('/api/security/masked')).data;
check(ms.masked.length > 0 && JSON.stringify(ms.masked).includes('***') && !JSON.stringify(ms).includes('boss@sever.demo'), `маскировка: ${ms.masked.length} событий с ***, email в журнале скрыт`, ms.masked);
check(ms.auth.length > 0 && !/неверный-|Sever-/.test(JSON.stringify(ms.auth)), `события входа (${ms.auth.length}) без паролей`);
const en = (await manager.call('/api/security/totp/enroll', {})).data;
check(/^otpauth:\/\/totp\//.test(en.url ?? ''), 'TOTP: секрет и адрес otpauth://');
check((await manager.call('/api/security/totp/verify', { code: totpCode(en.secret) })).status === 200, 'TOTP включён верным кодом');
const m2 = agent();
await m2.call('/api/gate', { password: GATE });
check((await m2.call('/api/login', { login: people.manager[0], password: people.manager[1] })).data?.needTotp === true, 'вход менеджера теперь просит код TOTP');
check((await manager.call('/api/security/totp/disable', { code: totpCode(en.secret, Date.now() + 30_000) })).status === 200, 'TOTP выключен (код следующего шага)');

chapter('Глава 10. Помощник и MCP');
const info = (await viewer.call('/api/assistant')).data;
check(info.limit > 0 && info.write === false, `помощник: модель ${info.model}, настроен: ${info.configured}, предел ${info.limit}/сутки, запись наблюдателю — нет`);
const tools = (await viewer.call('/api/assistant/tool', {})).data;
check(tools.tools.some((t) => t.name === 'letopis_query') && !tools.tools.some((t) => t.name === 'letopis_write'), `инструменты наблюдателя: ${tools.tools.map((t) => t.name).join(', ')}`);
const mq = (await viewer.call('/api/assistant/tool', { name: 'letopis_query', arguments: { class: 'Lot', filter: { status: 'sold' }, terminal: 'count' } })).data;
check(mq.error === false && mq.result?.data?.count === 0, 'MCP вручную: проданных лотов наблюдателю — 0 (права те же)', mq);
const mb = (await boss.call('/api/assistant/tool', { name: 'letopis_query', arguments: { class: 'Lot', filter: { status: 'sold' }, terminal: 'count' } })).data;
check(mb.result?.data?.count > 0, `MCP вручную: руководителю проданных — ${mb.result?.data?.count}`);
if (info.configured) {
  const a = await viewer.call('/api/assistant/ask', { question: 'Сколько свободных лотов в ЖК «Северное сияние»?' });
  check(a.status === 200 && a.data.steps.length > 0, `DeepSeek: ${a.data?.steps?.length} вызов(ов) инструментов, ответ: ${String(a.data?.answer).slice(0, 120)}`, a.data);
} else {
  const a = await viewer.call('/api/assistant/ask', { question: 'привет' });
  check(a.status === 503 && a.data.code === 'assistant_off', 'без ключа модели помощник честно отвечает «не настроен»');
}

chapter('Раздел «База»');
const tb = (await anon.call('/api/db/tables')).data;
check(tb.tables.find((t) => t.name === 'entity')?.rows > 2000 && tb.classes.some((c) => c.class === 'Lot'), `таблицы: ${tb.tables.map((t) => `${t.name}=${t.rows}`).join(', ')}`);
const rows = (await anon.call('/api/db/rows?table=log&limit=5')).data;
check(rows.rows.length === 5 && rows.columns.includes('seq'), 'строки журнала log');
const sel = await anon.call('/api/db/query', { sql: "select class, count(*) from entity group by class order by 2 desc" });
check(sel.status === 200 && sel.data.rows.length > 3, `SELECT: ${sel.data?.rows?.length} строк за ${sel.data?.ms} мс`);
const ins = await anon.call('/api/db/query', { sql: 'insert into entity(id) values (gen_random_uuid())' });
check(ins.status === 422, 'INSERT — отказ до базы', ins.data);
const sneaky = await anon.call('/api/db/query', { sql: 'select * from entity limit 1 for update' });
check(sneaky.status === 400 && /25006|42501|0A000/.test(sneaky.data.error), 'блокировка строк (FOR UPDATE) — отказ базы: только чтение', sneaky.data);
const sec = await anon.call('/api/db/query', { sql: 'select * from "v2.showcase".secret' });
check(sec.status === 400 && /42501/.test(sec.data.error), 'таблица secret роли просмотра закрыта', sec.data);
const role = await anon.call('/api/db/query', { sql: "select set_config('role', 'letopis_owner', true)" });
check(role.status === 400, 'сменить роль из запроса нельзя', role.data);

console.log(`\nИтог: прошло ${passed}, не прошло ${failed}`);
process.exit(failed ? 1 : 0);
