import { useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Block, Chapter, Note, Problem } from '@/components/kit';
import { api, errText, rub, type Lot } from '@/lib/api';
import type { Ctx } from '@/App';

type Ev = { at: string; op: string; class: string };

export function Live({ me }: Ctx) {
  const [state, setState] = useState<'connecting' | 'ready' | 'closed'>('connecting');
  const [events, setEvents] = useState<Ev[]>([]);
  const [mine, setMine] = useState<Lot[]>([]);
  const [error, setError] = useState<string | null>(null);
  const src = useRef<EventSource | null>(null);
  useEffect(() => {
    const es = new EventSource('/api/events');
    src.current = es;
    es.addEventListener('ready', () => setState('ready'));
    es.addEventListener('changed', (m) => setEvents((x) => [{ at: new Date().toISOString(), ...JSON.parse((m as MessageEvent).data) }, ...x].slice(0, 30)));
    es.addEventListener('failed', (m) => setError(JSON.parse((m as MessageEvent).data).error));
    es.onerror = () => setState('closed');
    return () => es.close();
  }, [me?.login]);
  const touch = () => api<Lot>('/api/lots/touch', {}).then((l) => setMine((x) => [l, ...x].slice(0, 10)), (e) => setError(errText(e)));
  return (
    <Chapter n={6} title="Живые обновления" what={<>Подписка <b>me.watch({'{'} classes {'}'})</b> читает журнал под правами сессии: событие приходит, только если строку вам видно. Сервер отдаёт события во вкладку потоком SSE. Откройте эту главу во второй вкладке (можно другим человеком той же компании) и меняйте лоты здесь.</>}>
      <Problem text={error} />
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={state === 'ready' ? 'secondary' : 'outline'} data-sse={state}>{state === 'ready' ? 'подписка готова' : state === 'connecting' ? 'подключаюсь…' : 'поток закрыт — обновите страницу'}</Badge>
        <Button className="h-9" onClick={touch} disabled={me?.role === 'viewer'}>Изменить случайный лот (+10 000 ₽)</Button>
        <a href="#/6" target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-sm hover:bg-muted">Вторая вкладка <ExternalLink className="size-4" /></a>
      </div>
      {me?.role === 'viewer' && <Note>Наблюдатель лоты не меняет — откройте вторую вкладку руководителем или менеджером, а здесь смотрите события.</Note>}
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <Block title={`События: ${events.length}`} about="changed { op, class } — вкладка перечитала бы данные">
          {!events.length ? <p className="text-sm text-muted-foreground">Пока тихо. Измените лот здесь или во второй вкладке.</p> : (
            <ol className="flex flex-col gap-1 text-sm" data-events={events.length}>{events.map((e, i) => <li key={i}><time className="tabular-nums text-muted-foreground">{new Date(e.at).toLocaleTimeString('ru-RU')}</time> — {e.class}: {e.op}</li>)}</ol>
          )}
        </Block>
        <Block title="Что изменили вы" about="me.Lot(id).update({ price }) — запись в журнал и сигнал подписчикам">
          {!mine.length ? <p className="text-sm text-muted-foreground">Ещё ничего.</p> : (
            <ol className="flex flex-col gap-1 text-sm">{mine.map((l, i) => <li key={i}>{l.number}: {rub(l.price)} · rev {l.rev}</li>)}</ol>
          )}
        </Block>
      </div>
    </Chapter>
  );
}
