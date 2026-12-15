import { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Block, Chapter, Grid, Note, Problem } from '@/components/kit';
import { api, errText, STATUS } from '@/lib/api';
import type { Ctx } from '@/App';

type Rights = {
  people: { name: string; role: string; self: boolean }[];
  checks: { class: string; READ: boolean; WRITE: boolean; DELETE: boolean }[];
  byStatus: Record<string, number>;
  foreign: { company: string; number: string; seen: boolean; update: number | string } | null;
  raw: { tenant: string; rows: number; own: boolean; foreign: boolean }[];
  rules: { who: string; op: string; target: string; condition: unknown; permission: string; weight: number }[] | null;
};
const CLS: Record<string, string> = { Complex: 'ЖК', Building: 'Строения', Lot: 'Лоты' };
const Yes = ({ ok }: { ok: boolean }) => (ok ? <Check className="size-4 text-emerald-600" aria-label="можно" /> : <X className="size-4 text-destructive" aria-label="нельзя" />);

export function Rights({ me }: Ctx) {
  const [r, setR] = useState<Rights | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => api<Rights>('/api/rights').then(setR, (e) => setError(errText(e)));
  useEffect(() => { load(); }, [me?.login, me?.company]);
  return (
    <Chapter n={2} title="Квартиры и права" what={<>Права решает <b>база</b>: политики RLS отсекают чужие квартиры, а матрица правил со счётом — что можно в своей. Руководителю можно всё, менеджер читает и пишет, но не удаляет, наблюдатель только читает и не видит проданных лотов: запрет с условием по данным (счёт 54) перебивает разрешение (52). Войдите разными людьми в главе 1 и сравните.</>}>
      <Problem text={error} />
      {!r ? <p className="text-sm text-muted-foreground">Загрузка…</p> : (
        <>
          <div className="grid min-w-0 gap-4 xl:grid-cols-2">
            <Block title={`Вы — ${me?.roleRu}, «${me?.company}»`} about="me.acl.checkData(класс, действие) — что разрешает матрица.">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-muted-foreground"><th className="py-1 font-medium">Класс</th><th className="font-medium">Читать</th><th className="font-medium">Писать</th><th className="font-medium">Удалять</th></tr></thead>
                <tbody>{r.checks.map((c) => <tr key={c.class} className="border-t"><td className="py-1.5">{CLS[c.class] ?? c.class}</td><td><Yes ok={c.READ} /></td><td><Yes ok={c.WRITE} /></td><td><Yes ok={c.DELETE} /></td></tr>)}</tbody>
              </table>
            </Block>
            <Block title="Сколько лотов вам видно" about="me.Lot({ status }).count() — считает база под вашими правами.">
              <dl className="grid grid-cols-3 gap-3">
                {Object.entries(r.byStatus).map(([k, v]) => <div key={k} className="rounded-md border p-3"><dt className="text-xs text-muted-foreground">{STATUS[k]}</dt><dd className="text-xl font-semibold tabular-nums" data-count={k}>{v}</dd></div>)}
              </dl>
              {me?.role === 'viewer' && <p className="mt-2 text-xs text-muted-foreground">Проданных 0 — не потому что их нет, а потому что база их вам не показывает.</p>}
            </Block>
          </div>
          {r.foreign && (
            <Block title={`Чужая компания: «${r.foreign.company}»`} about="Сервер подставил id лота другой компании — как если бы его подобрали в адресе запроса.">
              <ul className="flex flex-col gap-1 text-sm">
                <li>me.Lot(id лота {r.foreign.number}).first() → <b data-foreign-seen>{r.foreign.seen ? 'строка (ошибка!)' : 'null — не найдено'}</b></li>
                <li>me.Lot(id).update({'{'} price: 1 {'}'}) → <b>{typeof r.foreign.update === 'number' ? `${r.foreign.update} строк изменено` : r.foreign.update}</b></li>
              </ul>
              <div className="mt-3"><Grid columns={['tenant', 'rows']} rows={r.raw} /></div>
              <p className="mt-2 text-xs text-muted-foreground">Сырой SQL «select tenant, count(*) from entity group by tenant» под вашей сессией: своя квартира и служебные строки дома (классы, правила), чужой нет.</p>
            </Block>
          )}
          <Block title="Люди компании" about="me.acl.people() — видно тех, чью прописку разрешает матрица; наблюдатель видит только себя.">
            <ul className="flex flex-wrap gap-2">{r.people.map((p) => <li key={p.name + p.role} className="rounded-md border px-3 py-1.5 text-sm">{p.name} <span className="text-muted-foreground">· {p.role}{p.self ? ' · вы' : ''}</span></li>)}</ul>
          </Block>
          {r.rules ? (
            <Block title={`Матрица компании: ${r.rules.length} правил`} about="me.acl.list() — видит хозяин. Правила консьержа и хозяина (вес 1 000 000 и 100 000) жилец не снимет.">
              <Grid columns={['who', 'op', 'target', 'condition', 'permission', 'weight']} rows={r.rules} maxHeight="max-h-[360px]" />
            </Block>
          ) : <Note>Список правил видит только руководитель — войдите им, чтобы посмотреть матрицу.</Note>}
          <Button variant="outline" className="w-fit" onClick={load}>Проверить ещё раз</Button>
        </>
      )}
    </Chapter>
  );
}
