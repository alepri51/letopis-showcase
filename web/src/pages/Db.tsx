import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Block, Chapter, Field, Grid, NativeSelect, Note, Problem } from '@/components/kit';
import { api, errText } from '@/lib/api';

type Tables = { tables: { name: string; rows: number; about: string }[]; classes: { class: string; n: number }[] };
type Rows = { columns: string[]; rows: Record<string, unknown>[]; more?: boolean; ms?: number };
const SAMPLE = `select class, data->>'number' as number, data->>'price' as price, rev, at
from entity
where class = 'Lot'
order by at desc
limit 20`;

export function Db() {
  const [t, setT] = useState<Tables | null>(null);
  const [table, setTable] = useState('entity');
  const [klass, setKlass] = useState('Lot');
  const [rows, setRows] = useState<Rows | null>(null);
  const [sql, setSql] = useState(SAMPLE);
  const [res, setRes] = useState<Rows | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [qError, setQError] = useState<string | null>(null);
  useEffect(() => { api<Tables>('/api/db/tables').then(setT, (e) => setError(errText(e))); }, []);
  useEffect(() => {
    api<Rows>(`/api/db/rows?table=${table}&limit=50${table !== 'secret_meta' && klass ? `&class=${encodeURIComponent(klass)}` : ''}`).then(setRows, (e) => setError(errText(e)));
  }, [table, klass]);
  const run = () => { setQError(null); api<Rows>('/api/db/query', { sql }).then(setRes, (e) => { setRes(null); setQError(errText(e)); }); };
  return (
    <Chapter n={null} title="База: как лежат данные" what={<>Дом letopis — схема <code>v2.showcase</code> в базе PostgreSQL 18. В ней три таблицы: <b>entity</b> — текущая версия каждой строки (лоты, ЖК, а ещё классы, аккаунты, квартиры, прописки и правила — тоже строки), <b>log</b> — все версии, <b>secret</b> — ключи, сессии, коды. Этот раздел смотрит глазами администратора базы: права жильцов (RLS) здесь не действуют, видно строки всех компаний. Только чтение: отдельная роль с правом SELECT, предел запроса 10 с, до 1000 строк. Секретов в разделе нет — таблица secret показана без них.</>}>
      <Problem text={error} />
      {t && (
        <div className="grid min-w-0 gap-4 md:grid-cols-3">
          {t.tables.map((x) => (
            <button key={x.name} onClick={() => setTable(x.name)} className={`min-w-0 rounded-xl border p-4 text-left hover:bg-muted ${table === x.name ? 'border-primary' : ''}`} data-table={x.name}>
              <div className="font-mono text-sm font-medium">{x.name}</div>
              <div className="text-2xl font-semibold tabular-nums">{x.rows.toLocaleString('ru-RU')}</div>
              <div className="text-xs leading-5 text-muted-foreground">{x.about}</div>
            </button>
          ))}
        </div>
      )}
      <Block title={`Строки ${table}`} about="Последние 50 строк; у entity и log — по классу.">
        {table !== 'secret_meta' && t && <div className="mb-3 max-w-xs"><Field id="db-class" label="Класс"><NativeSelect id="db-class" value={klass} onChange={setKlass} options={[['', 'все классы'], ...t.classes.map((c): [string, string] => [c.class, `${c.class} (${c.n})`])]} /></Field></div>}
        {rows ? <Grid columns={rows.columns} rows={rows.rows} maxHeight="max-h-[520px]" /> : <p className="text-sm text-muted-foreground">Загрузка…</p>}
      </Block>
      <Block title="Свой запрос" about="Одна команда SELECT / WITH; таблицы — entity, log, secret_meta (схема showcase_view).">
        <Field id="db-sql" label="SQL"><Textarea id="db-sql" value={sql} onChange={(e) => setSql(e.target.value)} rows={6} className="font-mono text-xs" /></Field>
        <Button className="mt-3 h-9" onClick={run}>Выполнить</Button>
        <div className="mt-3 flex flex-col gap-2">
          <Problem text={qError} />
          {res && <><Note>{res.more ? `Строк больше 1000 — показаны первые ${res.rows.length}` : `${res.rows.length} строк`} за {res.ms} мс</Note><Grid columns={res.columns} rows={res.rows} maxHeight="max-h-[520px]" /></>}
        </div>
      </Block>
      <Note>Полный доступ к базе — в панели Render (раздел базы витрины, строка внешнего подключения для psql или DBeaver).</Note>
    </Chapter>
  );
}
