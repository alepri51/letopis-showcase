import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Block, Chapter, Field, NativeSelect, Note, Problem, StatusBadge } from '@/components/kit';
import { api, errText, rub, STATUS, when, type Lot } from '@/lib/api';
import type { Ctx } from '@/App';

type Version = { rev: number; at: string; op: string; who: string; agent: string; reason: string; data: Record<string, unknown>; deleted: boolean };
type Detail = { lot: Lot; building: string | null; versions: Version[] };
const OPS: Record<string, string> = { create: 'создал(а)', update: 'изменил(а)', delete: 'удалил(а)', restore: 'вернул(а)' };
const LABEL: Record<string, string> = { price: 'цена', status: 'статус', area: 'площадь', rooms: 'комнат', floor: 'этаж', number: 'номер' };
const fmt = (k: string, v: unknown) => (v === undefined ? '—' : k === 'price' ? rub(Number(v)) : k === 'status' ? STATUS[String(v)] ?? String(v) : String(v));

export function History({ me }: Ctx) {
  const [lots, setLots] = useState<Lot[]>([]);
  const [id, setId] = useState('');
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [price, setPrice] = useState('');
  const [status, setStatus] = useState('free');
  const [reason, setReason] = useState('');
  const [asof, setAsof] = useState<{ at: string; lot: Lot | null } | null>(null);
  const [preview, setPreview] = useState<{ preview: { id: string; class: string; action: string; depth: number; label: string }[]; expect: unknown[] } | null>(null);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    api<{ rows: Lot[] }>('/api/lots?sort=data.number&statuses=free,reserved').then((r) => { setLots(r.rows); if (r.rows[0]) setId(r.rows[0].id); }, (e) => setError(errText(e)));
  }, [me?.login]);
  const load = (lotId = id) => lotId && api<Detail>(`/api/lots/${lotId}`).then((x) => { setD(x); setPrice(String(x.lot.price)); setStatus(x.lot.status); setAsof(null); }, (e) => setError(errText(e)));
  useEffect(() => { load(); }, [id]);
  const run = async (fn: () => Promise<void>) => { setError(null); try { await fn(); } catch (e) { setError(errText(e)); } };

  const save = () => run(async () => {
    await api(`/api/lots/${d!.lot.id}/update`, { price: Number(price), status, rev: d!.lot.rev, reason: reason || 'правка в витрине' });
    toast.success('Сохранено: новая версия в журнале'); setReason(''); await load();
  });
  const stale = () => run(async () => { await api(`/api/lots/${d!.lot.id}/update`, { price: Number(price) + 1, rev: d!.lot.rev - 1, reason: 'по устаревшей версии' }); });
  const askDelete = () => run(async () => setPreview(await api(`/api/lots/${d!.lot.id}/delete-preview`, {})));
  const doDelete = () => run(async () => {
    try { await api(`/api/lots/${d!.lot.id}/delete`, { expect: preview!.expect }); setGone(true); toast.success('Удалено ровно то, что было показано'); await load(); } finally { setPreview(null); }
  });
  const restore = () => run(async () => { await api('/api/lots/restore', {}); setGone(false); toast.success('Возвращено по ответу delete()'); await load(); });

  return (
    <Chapter n={3} title="Запись и история" what={<>Каждая правка — новая <b>версия</b> в журнале (таблица log): кто, когда, через кого и почему. По журналу видно прошлое: <b>срез на момент</b> (asOf) показывает строку такой, какой она была. Правка по устаревшей версии отклоняется (conflict). Удаление — только по предпросмотру, а вернуть можно по ответу удаления.</>}>
      <Problem text={error} />
      <Block title="Лот" about="Выберите лот — свободный или в брони.">
        <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,240px)_minmax(0,1fr)]">
          <Field id="h-lot" label="Номер лота"><NativeSelect id="h-lot" value={id} onChange={setId} options={lots.map((l) => [l.id, `${l.number} · ${l.rooms}-комн. · ${STATUS[l.status]}`])} /></Field>
          {d && (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
              <div><dt className="text-xs text-muted-foreground">Строение</dt><dd>{d.building ?? '—'}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Цена</dt><dd className="tabular-nums">{rub(d.lot.price)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Статус</dt><dd><StatusBadge status={d.lot.status} />{d.lot.deleted && <span className="ml-1 text-destructive">удалён</span>}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Версия (rev)</dt><dd className="tabular-nums" data-rev>{d.lot.rev}</dd></div>
            </dl>
          )}
        </div>
      </Block>
      {d && (
        <>
          <Block title="Правка" about={<>me.Lot(id).update(патч, {'{'} rev, reason {'}'}) — права проверяет база: наблюдателю запишет отказ.</>}>
            <div className="grid max-w-3xl gap-3 sm:grid-cols-3">
              <Field id="h-price" label="Цена, ₽"><Input id="h-price" inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
              <Field id="h-status" label="Статус"><NativeSelect id="h-status" value={status} onChange={setStatus} options={Object.entries(STATUS)} /></Field>
              <Field id="h-reason" label="Причина"><Input id="h-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="например: скидка по акции" /></Field>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button className="h-9" onClick={save} disabled={d.lot.deleted}>Сохранить</Button>
              <Button variant="outline" className="h-9" onClick={stale} disabled={d.lot.deleted || d.lot.rev < 2}>Сохранить по старой версии</Button>
              <Button variant="destructive" className="h-9" onClick={askDelete} disabled={d.lot.deleted}>Удалить…</Button>
              {gone && <Button variant="secondary" className="h-9" onClick={restore}>Вернуть удалённое</Button>}
            </div>
          </Block>
          <Block title={`Журнал версий: ${d.versions.length}`} about="me.Lot(id).versions() — от старой к новой. «Как было» — срез asOf на момент версии.">
            <ol className="flex flex-col divide-y rounded-md border">
              {d.versions.map((v, i) => {
                const before = i > 0 ? d.versions[i - 1].data : {};
                const changes = v.op === 'update' ? Object.keys({ ...before, ...v.data }).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(v.data[k])) : [];
                return (
                  <li key={v.rev} className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2 text-sm" data-version={v.rev}>
                    <span className="w-10 shrink-0 tabular-nums text-muted-foreground">rev {v.rev}</span>
                    <div className="min-w-0 flex-1">
                      <div><time className="text-muted-foreground">{when(v.at)}</time> — {v.who} {OPS[v.op] ?? v.op}{changes.length > 0 && <> {changes.map((k) => `${LABEL[k] ?? k}: ${fmt(k, before[k])} → ${fmt(k, v.data[k])}`).join(', ')}</>}</div>
                      {(v.reason || v.agent) && <div className="text-xs text-muted-foreground">{[v.reason && `причина: ${v.reason}`, v.agent && `исполнитель: ${v.agent}`].filter(Boolean).join(' · ')}</div>}
                    </div>
                    <Button size="sm" variant="ghost" className="h-8" onClick={() => api<{ at: string; lot: Lot | null }>(`/api/lots/${d.lot.id}/asof?at=${encodeURIComponent(v.at)}`).then(setAsof, (e) => setError(errText(e)))}>Как было</Button>
                  </li>
                );
              })}
            </ol>
            {asof && (
              <div className="mt-3"><Note>
                Срез на {when(asof.at)}: {asof.lot ? <>цена <b>{rub(asof.lot.price)}</b>, статус <b>{STATUS[asof.lot.status]}</b>, rev {asof.lot.rev}</> : 'строки тогда не было (или она была удалена)'}. Запрос — me.Lot(id).asOf(момент).first(): прошлое восстанавливается из журнала.
              </Note></div>
            )}
          </Block>
        </>
      )}
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Удалить лот?</DialogTitle>
            <DialogDescription>Предпросмотр — me.Lot(id).delete().rows(): уйдёт ровно это. Если за это время состав изменится, база откажет (conflict) и покажет новый предпросмотр. Удалять может только руководитель — у других откажет база.</DialogDescription>
          </DialogHeader>
          <ul className="flex flex-col gap-1 text-sm">{preview?.preview.map((p) => <li key={p.id}>{p.class} {p.label} — {p.action === 'delete' ? 'удалится' : p.action}</li>)}</ul>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Отмена</DialogClose>
            <Button variant="destructive" onClick={doDelete}>Удалить</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Chapter>
  );
}
