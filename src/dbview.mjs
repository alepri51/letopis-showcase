/**
 * Раздел «База»: как данные лежат в PostgreSQL. Только чтение — роль showcase_viewer (SELECT на представления схемы
 * showcase_view: entity, log, secret_meta), транзакция READ ONLY, предел оператора 10 с, не больше 1000 строк.
 * Представления принадлежат роли-владельцу дома, поэтому показывают строки всех компаний: RLS (права жильцов) здесь не
 * действует — это взгляд администратора базы. Секретов (хэшей паролей, ключей, пропуска) в представлениях нет.
 * Подключение — одно, своей учёткой showcase_viewer (вход по паролю): сменить роль из запроса она не может.
 */
import postgres from 'postgres';
import { VIEWER, VIEW_SCHEMA, showcaseDsn } from './setup.mjs';

/** Строка подключения роли просмотра: сервер и база витрины, учётка showcase_viewer (пароль — VIEWER_PASSWORD). */
function viewerDsn() {
  const u = new URL(showcaseDsn());
  u.username = VIEWER;
  u.password = encodeURIComponent(process.env.VIEWER_PASSWORD ?? '');
  return u.toString();
}

export const TABLES = {
  entity: { order: 'at desc', about: 'текущая версия каждой строки: сущности, связи, классы, аккаунты, квартиры, прописки, правила' },
  log: { order: 'seq desc', about: 'журнал: каждая версия каждой строки (история, срез на дату, подписки)' },
  secret_meta: { order: 'created_at desc', about: 'ключи, сессии, коды, приглашения — без секретов: материал показан только длиной' },
};
const MAX_ROWS = 1000;

const plain = (v) => (typeof v === 'bigint' ? String(v) : v instanceof Date ? v.toISOString() : Buffer.isBuffer(v) ? `\\x${v.toString('hex').slice(0, 64)}…` : v);

export function createDbView() {
  const sql = postgres(viewerDsn(), { max: 1, idle_timeout: 60, onnotice: () => {} });
  const inViewer = (fn) => sql.begin('read only', async (tx) => {
    await tx.unsafe(`set local search_path = ${VIEW_SCHEMA}`);
    await tx.unsafe(`set local statement_timeout = '10s'`);
    return fn(tx);
  });
  const shape = (rows) => ({ columns: rows.columns?.map((c) => c.name) ?? Object.keys(rows[0] ?? {}), rows: rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, plain(v)]))) });

  async function tables() {
    return inViewer(async (tx) => {
      const out = [];
      for (const [name, t] of Object.entries(TABLES)) {
        const [{ n }] = await tx.unsafe(`select count(*)::int as n from ${name}`);
        out.push({ name, rows: n, about: t.about });
      }
      const classes = await tx.unsafe(`select class, count(*)::int as n from entity group by class order by n desc`);
      return { tables: out, classes };
    });
  }

  async function rows(table, limit = 50, klass) {
    const t = TABLES[table];
    if (!t) throw Object.assign(new Error('Такой таблицы в разделе нет'), { status: 404 });
    const n = Math.min(Math.max(Number(limit) || 50, 1), 200);
    return inViewer(async (tx) => shape(klass && table !== 'secret_meta'
      ? await tx.unsafe(`select * from ${table} where class = $1 order by ${t.order} limit ${n}`, [String(klass)])
      : await tx.unsafe(`select * from ${table} order by ${t.order} limit ${n}`)));
  }

  /** Свой запрос: одна команда SELECT / WITH / TABLE / VALUES; строк — не больше MAX_ROWS. */
  async function query(text) {
    const q = String(text ?? '').trim().replace(/;\s*$/, '');
    if (!q) throw Object.assign(new Error('Пустой запрос'), { status: 422 });
    if (q.length > 5000) throw Object.assign(new Error('Запрос длиннее 5000 знаков'), { status: 422 });
    if (q.includes(';')) throw Object.assign(new Error('Только одна команда: без «;» внутри'), { status: 422 });
    if (!/^(select|with|table|values)\b/i.test(q)) throw Object.assign(new Error('Только чтение: запрос начинается с SELECT, WITH, TABLE или VALUES'), { status: 422 });
    const t0 = Date.now();
    try {
      const res = await inViewer((tx) => tx.unsafe(`select * from (${q}) as q limit ${MAX_ROWS + 1}`));
      const out = shape(res);
      const more = out.rows.length > MAX_ROWS;
      return { ...out, rows: out.rows.slice(0, MAX_ROWS), more, ms: Date.now() - t0 };
    } catch (e) {
      // ошибка PostgreSQL — человеку: код и текст (запрос его собственный, данных чужих в тексте нет)
      throw Object.assign(new Error(`PostgreSQL ${e.code ?? ''}: ${e.message}`), { status: 400, code: e.code });
    }
  }

  return { tables, rows, query, close: () => sql.end({ timeout: 2 }) };
}
