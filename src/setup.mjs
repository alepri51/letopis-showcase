/**
 * Подготовка дома витрины — мастер-ключом (ADMIN_DSN), при каждом старте; повтор безопасен и отдаёт тот же пропуск.
 *
 * - База витрины — `letopis_showcase` на сервере из ADMIN_DSN (имя меняет SHOWCASE_DB): setup() создаёт её, если её
 *   нет (нужен CREATEDB), и строит в ней дом `showcase` (схема v2.showcase) с моделью src/models.mjs. Другие базы и роли
 *   сервера не трогаются: сервер может быть общим с другими приложениями.
 * - Засев демо: две компании (квартиры), их люди по приглашению (seedResident), матрица прав, топонимы, ЖК, строения и
 *   около 3000 лотов — загрузчиком letopis (COPY с проверкой строк), и несколько правок лотов для истории. Компания уже
 *   была — её данные не трогаются.
 * - Роль `showcase_viewer` для раздела «База»: только чтение таблиц дома (кроме secret), предел оператора 10 с.
 * - fresh — демо с нуля: demolish() дома и построение заново (база остаётся).
 *
 * Пропуск возвращается вызывающему (src/main.mjs держит его в памяти процесса): в файлы и журнал он не пишется.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { setup, demolish, connect } from 'letopis';
import * as model from 'letopis/model';
import { z } from 'zod';
import { showcaseModels } from './models.mjs';
import { ensureTenant, seedResident, isMain } from './shared/house.mjs';
import { showcasePostman } from './postman.mjs';
import { COMPANIES, ACL, PLACES, LIMITS } from './demo.mjs';

export const HOUSE = process.env.HOUSE ?? 'showcase';
export const VIEWER = 'showcase_viewer';
const CLI = fileURLToPath(new URL('../node_modules/letopis/dist/cli.js', import.meta.url));

/** Строка подключения администратора к базе витрины: та же учётка, база — SHOWCASE_DB (по умолчанию letopis_showcase). */
export function showcaseDsn(admin = process.env.ADMIN_DSN) {
  if (!admin) throw new Error('витрина: нет ADMIN_DSN — строки подключения учётки PostgreSQL с CREATEROLE и CREATEDB');
  const u = new URL(admin);
  u.pathname = `/${process.env.SHOWCASE_DB ?? 'letopis_showcase'}`;
  return u.toString();
}

/** Матрица компании — консьержем в её квартире одной транзакцией; повтор ничего не меняет. */
export async function applyAcl(room) {
  const tr = await room.begin({ reason: 'матрица компании' });
  try {
    for (const [verb, spec] of ACL) await tr.acl[verb](spec);
    await tr.commit();
  } catch (e) { await tr.rollback().catch(() => {}); throw e; }
}

/** Лоты строения пачкой загрузчиком letopis (командная строка, мастер-ключ): отчёт загрузки. */
// мастер-ключ — переменной LETOPIS_ADMIN_DSN, не флагом --dsn: аргументы процесса видны в списке процессов
export async function loadLots(dsn, house, tenant, lots, agent = 'витрина: засев') {
  const dir = mkdtempSync(path.join(tmpdir(), 'showcase-load-'));
  try {
    const file = path.join(dir, 'lots.ndjson');
    writeFileSync(file, lots.map((l) => JSON.stringify({ $class: 'Lot', ...l })).join('\n') + '\n');
    const { stdout } = await execFileAsync(process.execPath, [CLI, 'load', file, '--schema', house, '--tenant', tenant,
      '--existing', 'skip', '--agent', agent], { encoding: 'utf8', timeout: 120_000, env: { ...process.env, LETOPIS_ADMIN_DSN: dsn } });
    return JSON.parse(stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Лоты строения: номер «<корпус>-<этаж><кв>», комнаты, площадь, цена от класса ЖК; статус — по кругу. */
export function makeLots(building, { floors, perFloor, base }) {
  const out = [];
  for (let f = 1; f <= floors; f++) {
    for (let k = 1; k <= perFloor; k++) {
      const n = out.length;
      const rooms = [0, 1, 1, 2, 2, 3, 4][(n * 7 + f) % 7];
      const area = Math.round((22 + rooms * 17 + ((n * 13) % 9)) * 10) / 10;
      out.push({
        number: `${building.short}-${String(f).padStart(2, '0')}${String(k).padStart(2, '0')}`,
        rooms, area, floor: f, price: Math.round((area * base * (1 + f / 100)) / 1000) * 1000,
        status: ['free', 'free', 'free', 'reserved', 'sold'][(n * 3 + f) % 5],
        Building: building.id,
      });
    }
  }
  return out;
}

/** Топонимы квартиры деревом (Parent): id по ключу name. */
async function seedPlaces(room) {
  const ids = new Map();
  for (const p of PLACES) {
    const step = room.Place();
    const [row] = await (p.parent ? step.upsert({ name: p.name, kind: p.kind }).Parent.set(ids.get(p.parent)) : step.upsert({ name: p.name, kind: p.kind })).rows();
    ids.set(p.name, row.id);
  }
  return ids;
}

export const VIEW_SCHEMA = 'showcase_view';

/**
 * Раздел «База»: схема showcase_view с представлениями entity и log (все строки дома, как они лежат в таблицах) и
 * secret_meta (ключи и сессии без секретов: материал — только длиной). Владелец представлений — роль-владелец дома
 * (letopis_owner): RLS к владельцу таблиц не применяется, поэтому представления показывают строки всех компаний —
 * это взгляд администратора базы, а не жильца. Читает их роль showcase_viewer: только SELECT, предел оператора 10 с,
 * пароль — VIEWER_PASSWORD или случайный при каждом старте (держится в памяти процесса).
 */
async function viewerRole(dsn, schema, password) {
  const sql = postgres(dsn, { max: 1, onnotice: () => {} });
  try {
    const [{ n }] = await sql`select count(*)::int as n from pg_roles where rolname = ${VIEWER}`;
    if (!n) await sql.unsafe(`create role ${VIEWER} nologin`);
    // вход по своему паролю: сессия раздела «База» идёт под этой ролью с самого входа (session_user — она), поэтому
    // SET ROLE на роли установщика из запроса невозможен
    await sql.unsafe(`alter role ${VIEWER} login password '${password.replace(/'/g, "''")}' connection limit 2`);
    await sql.unsafe(`alter role ${VIEWER} set statement_timeout = '10s'`);
    await sql.unsafe(`alter role ${VIEWER} set search_path = ${VIEW_SCHEMA}`);
    const [{ owner }] = await sql`select pg_get_userbyid(relowner) as owner from pg_class where oid = ${`"${schema}".entity`}::regclass`;
    const q = `"${schema.replace(/"/g, '""')}"`;
    await sql.unsafe(`create schema if not exists ${VIEW_SCHEMA}`);
    await sql.unsafe(`grant usage on schema ${VIEW_SCHEMA} to ${VIEWER}`);
    await sql.unsafe(`grant create, usage on schema ${VIEW_SCHEMA} to "${owner}"`);
    await sql.begin(async (tx) => {
      await tx.unsafe(`set local role "${owner}"`);
      await tx.unsafe(`create or replace view ${VIEW_SCHEMA}.entity as select * from ${q}.entity`);
      await tx.unsafe(`create or replace view ${VIEW_SCHEMA}.log as select * from ${q}.log`);
      await tx.unsafe(`create or replace view ${VIEW_SCHEMA}.secret_meta as select id, account, tenant, kind,
        case when kind = 'IDENT' then ident else '***' end as ident,
        case when material is null then null else '*** ' || octet_length(material) || ' байт' end as material,
        case when kind in ('CONCIERGE', 'KEY') then null else meta end as meta, expires_at, created_at, deleted_at
        from ${q}.secret`);
      for (const v of ['entity', 'log', 'secret_meta']) await tx.unsafe(`grant select on ${VIEW_SCHEMA}.${v} to ${VIEWER}`);
    });
  } finally {
    await sql.end({ timeout: 2 });
  }
}

/** Убрать представления раздела «База» — до demolish(): они зависят от таблиц дома. */
async function dropViews(dsn) {
  const sql = postgres(dsn, { max: 1, onnotice: () => {} });
  try {
    await sql.unsafe(`drop schema if exists ${VIEW_SCHEMA} cascade`);
  } catch (e) {
    if (e.code !== '3D000') throw e; // базы ещё нет
  } finally {
    await sql.end({ timeout: 2 });
  }
}

/**
 * Загрузчик `letopis load` от мастер-ключа без суперпользователя (Render: роль с CREATEROLE и CREATEDB) отказывает
 * «permission denied for schema»: setup() выдаёт мастер-ключу роль владельца дома с `inherit false`, а загрузчик читает
 * схему до `set role`. Обход: мастер-ключу — наследование роли владельца схемы (`with inherit true`). Нового права это
 * не даёт: стать этой ролью (`set role`) мастер-ключ и так может. Суперпользователю не нужно. Воспроизведено на
 * letopis 4.0.0 и PostgreSQL 18.7 (16.12.2026).
 */
async function inheritOwner(dsn, house, log) {
  const sql = postgres(dsn, { max: 1, onnotice: () => {} });
  try {
    const [me] = await sql`select rolsuper from pg_roles where rolname = current_user`;
    if (me?.rolsuper) return;
    const [o] = await sql`select nspowner::regrole::text as owner from pg_namespace where nspname = ${`v2.${house}`}`;
    if (!o) return;
    const [m] = await sql`select m.inherit_option from pg_auth_members m join pg_roles r on r.oid = m.roleid
      join pg_roles u on u.oid = m.member where r.rolname = ${o.owner} and u.rolname = current_user and m.inherit_option`;
    if (m) return;
    await sql.unsafe(`grant ${o.owner} to current_user with inherit true`);
    log(`витрина: мастер-ключу — наследование роли владельца дома (${o.owner}) для загрузчика`);
  } finally {
    await sql.end({ timeout: 2 });
  }
}

/** Дом витрины: setup() с моделью, демо-компании с людьми и данными, роль раздела «База»; fresh — снести прежний. */
export async function prepare({ dsn = showcaseDsn(), house = HOUSE, fresh = process.env.FRESH === '1', log = console.log } = {}) {
  const t0 = Date.now();
  if (fresh) {
    await dropViews(dsn);
    await demolish(dsn, house, { quiet: true });
  }
  const r = await setup(dsn, house, { models: showcaseModels(model, z), signals: 'tenant', quiet: true, timeouts: LIMITS.timeouts });
  await inheritOwner(dsn, house, log);
  const box = showcasePostman({ log: false });
  const db = await connect(r.pass, { postman: box.postman, listen: false, cache: false, max: 2 });
  let lots = 0;
  try {
    for (const c of COMPANIES) {
      let created = await ensureTenant(db, c.name);
      let room = await db.in(c.name);
      // компания есть, а лотов нет — засев прервался (например, упал загрузчик): часть людей и ЖК уже записана, и
      // продолжить её нельзя без повторов; компания удаляется и засевается заново (на Render, 16.12.2026)
      if (!created && (await room.Lot().count()) === 0) {
        log(`витрина: «${c.name}» без лотов — засев прервался, компания засевается заново`);
        await room.deleteTenant();
        created = await ensureTenant(db, c.name);
        room = await db.in(c.name);
      }
      await applyAcl(room);
      if (!created) continue;
      const accounts = new Map();
      for (const p of c.people) {
        const account = await seedResident(db, box, c.name, { email: p.login, password: p.password, name: p.name, roles: [p.role] });
        await room.Profile().owner(account).upsert({ account, name: p.name, login: p.login }).rows();
        accounts.set(p.login, account);
      }
      const places = await seedPlaces(room);
      for (const cx of c.complexes) {
        const [complex] = await room.Complex().create({ name: cx.name, city: cx.city, klass: cx.klass, status: cx.status, note: cx.note }).Place.set(places.get(cx.place)).rows();
        for (const b of cx.buildings) {
          const [building] = await room.Complex(complex).Building().create({ name: b.name, floors: b.floors }).rows();
          const rep = await loadLots(dsn, house, c.name, makeLots({ id: building.id, short: b.short }, { floors: b.floors, perFloor: b.perFloor, base: cx.base }));
          lots += rep.loaded ?? 0;
        }
      }
      // история: менеджер правил цены и статусы нескольких лотов — у них по несколько версий
      const manager = c.people.find((p) => p.role === 'manager');
      const as = await db.as(accounts.get(manager.login), c.name);
      const some = await as.Lot({ status: 'free' }).sort('data.number').limit(5).rows();
      for (const [i, lot] of some.entries()) {
        await as.Lot(lot.id).update({ price: lot.data.price + 150_000 }, { reason: 'пересчёт цены по прайсу' }).rows();
        if (i % 2 === 0) await as.Lot(lot.id).update({ status: 'reserved' }, { reason: 'бронь клиента' }).rows();
      }
    }
  } finally {
    await db.close();
  }
  const viewerPassword = process.env.VIEWER_PASSWORD || randomBytes(24).toString('base64url');
  await viewerRole(dsn, r.schema, viewerPassword);
  log(`витрина: дом ${r.schema} готов (${r.created ? 'построен' : 'уже был'}${fresh ? ', заново' : ''}), лотов загружено сейчас: ${lots}, ${Date.now() - t0} мс`);
  return { ...r, viewerPassword };
}

if (isMain(import.meta.url)) await prepare();
