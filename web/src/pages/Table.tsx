import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Block, Chapter, Field, NativeSelect, Problem, StatusBadge } from '@/components/kit';
import { api, errText, rub, STATUS, type Lot } from '@/lib/api';
import type { Ctx } from '@/App';

type Page = { rows: Lot[]; total: number; next: string | null };
const SORTS: [string, string][] = [['data.number', 'номер'], ['data.price', 'цена'], ['data.area', 'площадь'], ['data.floor', 'этаж'], ['data.rooms', 'комнаты']];

export function Table({ me }: Ctx) {
  const [complexes, setComplexes] = useState<{ id: string; name: string }[]>([]);
  const [f, setF] = useState({ q: '', status: '', rooms: '', minPrice: '', maxPrice: '', complex: '', sort: 'data.price', dir: 'asc' });
  const [rows, setRows] = useState<Lot[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [ms, setMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const qs = (after?: string) => new URLSearchParams(Object.entries({ ...f, ...(after ? { after } : {}) }).filter(([, v]) => v !== '')).toString();
  async function search(after?: string) {
    setError(null);
    const t0 = performance.now();
    try {
      const p = await api<Page>(`/api/lots?${qs(after)}`);
      setRows(after ? [...rows, ...p.rows] : p.rows); setTotal(p.total); setNext(p.next); setMs(Math.round(performance.now() - t0));
    } catch (e) { setError(errText(e)); }
  }
  useEffect(() => { api<{ complexes: { id: string; name: string }[] }>('/api/tree').then((t) => setComplexes(t.complexes), () => {}); }, [me?.login]);
  useEffect(() => { search(); }, [me?.login]);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  return (
    <Chapter n={5} title="Поиск и таблица" what={<>Фильтры — операторы цепочки (inList, between, ilike), сортировка — sort(поле), страницы — <b>курсором</b> after(cursorOf(последняя строка, поле)): при записи между страницами строки не теряются и не повторяются. Всё считается в базе под вашими правами. Поиск по части номера быстрый: номер лота отмечен в модели <b>search</b>, база ищет «содержит» по индексу и сама проверяет права каждой строки.</>}>
      <Block title="Фильтры">
        <form className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => { e.preventDefault(); search(); }}>
          <Field id="t-q" label="Номер содержит"><Input id="t-q" value={f.q} onChange={(e) => set('q')(e.target.value)} placeholder="например С1-01" /></Field>
          <Field id="t-complex" label="ЖК"><NativeSelect id="t-complex" value={f.complex} onChange={set('complex')} options={[['', 'все'], ...complexes.map((c): [string, string] => [c.id, c.name])]} /></Field>
          <Field id="t-status" label="Статус"><NativeSelect id="t-status" value={f.status} onChange={set('status')} options={[['', 'любой'], ...Object.entries(STATUS)]} /></Field>
          <Field id="t-rooms" label="Комнат"><NativeSelect id="t-rooms" value={f.rooms} onChange={set('rooms')} options={[['', 'любое'], ['0', 'студия'], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4']]} /></Field>
          <Field id="t-min" label="Цена от, ₽"><Input id="t-min" inputMode="numeric" value={f.minPrice} onChange={(e) => set('minPrice')(e.target.value)} /></Field>
          <Field id="t-max" label="Цена до, ₽"><Input id="t-max" inputMode="numeric" value={f.maxPrice} onChange={(e) => set('maxPrice')(e.target.value)} /></Field>
          <Field id="t-sort" label="Сортировка"><NativeSelect id="t-sort" value={f.sort} onChange={set('sort')} options={SORTS} /></Field>
          <Field id="t-dir" label="Порядок"><NativeSelect id="t-dir" value={f.dir} onChange={set('dir')} options={[['asc', 'по возрастанию'], ['desc', 'по убыванию']]} /></Field>
          <div className="flex items-end sm:col-span-2 lg:col-span-4"><Button type="submit" className="h-9">Найти</Button></div>
        </form>
      </Block>
      <Problem text={error} />
      <Block title={total === null ? 'Лоты' : `Найдено: ${total}`} about={ms !== null ? `показано ${rows.length}, ответ за ${ms} мс` : undefined}>
        {!rows.length ? <p className="text-sm text-muted-foreground">{total === 0 ? 'Ничего не найдено — ослабьте фильтры.' : 'Загрузка…'}</p> : (
          <div className="min-w-0 overflow-x-auto rounded-md border">
            <table className="w-full text-sm" data-rows={rows.length}>
              <thead className="bg-muted text-left"><tr><th className="px-3 py-2 font-medium">Номер</th><th className="px-3 py-2 text-right font-medium">Комнат</th><th className="px-3 py-2 text-right font-medium">Площадь, м²</th><th className="px-3 py-2 text-right font-medium">Этаж</th><th className="px-3 py-2 text-right font-medium">Цена</th><th className="px-3 py-2 font-medium">Статус</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id} className="border-t"><td className="whitespace-nowrap px-3 py-1.5 font-mono">{r.number}</td><td className="px-3 py-1.5 text-right tabular-nums">{r.rooms || 'студия'}</td><td className="px-3 py-1.5 text-right tabular-nums">{r.area}</td><td className="px-3 py-1.5 text-right tabular-nums">{r.floor}</td><td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{rub(r.price)}</td><td className="px-3 py-1.5"><StatusBadge status={r.status} /></td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {next && <Button variant="outline" className="mt-3 h-9" onClick={() => search(next)}>Показать ещё</Button>}
      </Block>
    </Chapter>
  );
}
