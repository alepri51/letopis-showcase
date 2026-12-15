import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Block, Chapter, Grid, Note, Problem } from '@/components/kit';
import { api, errText } from '@/lib/api';
import type { Ctx } from '@/App';

type Ev = { ts: string; level: string; event: string; op: string | null; ms: number | null; chain: string | null; rows: number | null; code: string | null; key: string | null; msg: string | null; detail: unknown };

export function Maintain({ me }: Ctx) {
  const [res, setRes] = useState<Record<string, unknown> | null>(null);
  const [events, setEvents] = useState<Ev[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = () => api<Ev[]>('/api/journal?limit=80').then(setEvents, (e) => setError(errText(e)));
  useEffect(() => { load(); }, [me?.login]);
  const run = () => api<Record<string, unknown>>('/api/maintain', {}).then((r) => { setRes(r); load(); }, (e) => setError(errText(e)));
  return (
    <Chapter n={8} title="Обслуживание и журнал пакета" what={<>Истёкшие сессии, коды и приглашения копятся в таблице secret. <b>db.maintain()</b> консьержа убирает их порциями по 5000 строк своими транзакциями (с пределом времени). Журнал пакета — опция log у connect: события чтения, записи, входа и ошибок с длительностью и цепочкой; секреты в нём заменены на ***.</>}>
      <Problem text={error} />
      <Block title="Уборка" about="db.maintain({ timeout: '30s' }) → { skipped, sessions, codes, queue }">
        <Button className="h-9" onClick={run} disabled={me?.role === 'viewer'}>Запустить maintain()</Button>
        {me?.role === 'viewer' && <p className="mt-2 text-xs text-muted-foreground">Наблюдателю закрыто правилом API.</p>}
        {res && <div className="mt-3"><Note><span data-maintain>{Object.entries(res).map(([k, v]) => `${k}: ${v}`).join(' · ')}</span></Note></div>}
      </Block>
      <Block title={`Журнал пакета: ${events.length} последних событий`} about="Только события вашей компании и служебные (вход); события sql — в панели «Под капотом»." action={<Button variant="outline" size="sm" className="h-8" onClick={load}>Обновить</Button>}>
        <Grid columns={['ts', 'level', 'event', 'op', 'ms', 'chain', 'rows', 'code', 'key', 'detail']} rows={events.map((e) => ({ ...e, ts: new Date(e.ts).toLocaleTimeString('ru-RU'), ms: e.ms === null ? null : Math.round(e.ms) }))} maxHeight="max-h-[560px]" />
      </Block>
    </Chapter>
  );
}
