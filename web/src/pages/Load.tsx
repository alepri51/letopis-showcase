import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Block, Chapter, Field, Grid, NativeSelect, Note, Problem } from '@/components/kit';
import { api, errText, when } from '@/lib/api';
import type { Ctx } from '@/App';

type Result = { mode: string; count: number; ms: number; perSecond: number; building: { name: string }; report: Record<string, unknown>; sample: { number: string; versions: { rev: number; op: string; agent: string; reason: string; at: string }[] } | null };

export function Load({ me }: Ctx) {
  const [mode, setMode] = useState('cli');
  const [count, setCount] = useState('1000');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true); setError(null);
    try { setRes(await api<Result>('/api/load', { mode, count: Number(count) })); } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  }
  return (
    <Chapter n={7} title="Массовая загрузка" what={<>Два способа записать много строк. <b>Загрузчик</b> letopis (командная строка с мастер-ключом) пишет файл NDJSON одной транзакцией через COPY, проверяя каждую строку описанием класса. <b>Пачка</b> me.batch — цепочки жильца одной транзакцией, с его правами. Загрузка создаёт новое строение в первом ЖК компании.</>}>
      {me?.role === 'viewer' && <Note>Наблюдателю загрузка закрыта правилом API (show.ops) — войдите руководителем или менеджером.</Note>}
      <Block title="Загрузить лоты">
        <div className="grid max-w-xl gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
          <Field id="ld-mode" label="Способ"><NativeSelect id="ld-mode" value={mode} onChange={(v) => { setMode(v); if (v === 'batch' && Number(count) > 300) setCount('300'); }} options={[['cli', 'загрузчик letopis load (до 5000)'], ['batch', 'пачка me.batch (до 300)']]} /></Field>
          <Field id="ld-count" label="Сколько лотов"><Input id="ld-count" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} /></Field>
        </div>
        <Button className="mt-3 h-9" onClick={run} disabled={busy}>{busy ? 'Загружаю…' : 'Загрузить'}</Button>
      </Block>
      <Problem text={error} />
      {res && (
        <Block title={`Загружено: ${res.report.loaded ?? res.count} за ${res.ms} мс (${res.perSecond} строк/с)`} about={`Строение «${res.building.name}»`}>
          <h3 className="mb-2 text-sm font-medium">Отчёт</h3>
          <Grid columns={Object.keys(res.report)} rows={[res.report]} />
          {res.sample && (
            <>
              <h3 className="mb-2 mt-4 text-sm font-medium">Журнал лота {res.sample.number}</h3>
              <Grid columns={['rev', 'op', 'agent', 'reason', 'at']} rows={res.sample.versions.map((v) => ({ ...v, at: when(v.at) }))} />
              <p className="mt-2 text-xs text-muted-foreground">{res.mode === 'cli' ? 'Версию записал служебный аккаунт загрузки: исполнитель (agent) — «витрина: загрузка».' : 'Версию записал вошедший жилец, причина — у пачки.'}</p>
            </>
          )}
        </Block>
      )}
    </Chapter>
  );
}
