import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Qr } from '@/components/qr';
import { Block, Chapter, Field, Grid, Note, Problem } from '@/components/kit';
import { api, errText } from '@/lib/api';
import type { Ctx } from '@/App';

type Lock = { email: string; attempts: { n: number; result: string; ru?: string }[]; final: { result: string; key: string | null; until?: string | null } };
type Timeout = { code: string; key: string | null; ms: number; limit: string };
type Ev = { ts: string; event: string; op: string | null; chain: string | null; detail: unknown };

export function Security({ me, onMe }: Ctx) {
  const [lock, setLock] = useState<Lock | null>(null);
  const [timeout, setTo] = useState<Timeout | null>(null);
  const [busy, setBusy] = useState('');
  const [masked, setMasked] = useState<{ masked: Ev[]; auth: Ev[] } | null>(null);
  const [totp, setTotp] = useState<{ secret: string; url: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = async (name: string, fn: () => Promise<void>) => { setBusy(name); setError(null); try { await fn(); } catch (e) { setError(errText(e)); } finally { setBusy(''); } };
  const refreshMe = async () => onMe(await api('/api/me'));
  return (
    <Chapter n={9} title="Безопасность" what={<>Что библиотека делает сама: запирает вход паролем после пяти неудач, обрывает слишком долгие запросы пределом времени роли, маскирует секреты в журнале, хранит только хэши ключей и включает второй фактор (TOTP). Ключи меняются только вскоре после входа паролем или кодом.</>}>
      <Problem text={error} />
      <Block title="Пять неверных паролей" about="Сервер пробует войти как lock@sever.demo пять раз с неверным паролем, затем с верным.">
        <Button className="h-9" disabled={!!busy} onClick={() => run('lock', async () => setLock(await api<Lock>('/api/security/lock-demo', {})))}>{busy === 'lock' ? 'Пробую…' : 'Показать блокировку'}</Button>
        {lock && (
          <div className="mt-3 flex flex-col gap-2">
            <Grid columns={['n', 'result', 'ru']} rows={lock.attempts} />
            {/throttl/.test(lock.attempts[0]?.result ?? '') && <Note>Вход уже был заперт прошлым показом — поэтому отказ с первой попытки. Когда запрет истечёт, первые попытки снова покажут «неверный пароль».</Note>}
            <Note><span data-lock>Шестая попытка — <b>верным</b> паролем: {lock.final.key === 'sql-access.auth_throttled' ? <>отказ <code>{lock.final.key}</code>, вход паролем закрыт до {lock.final.until ? new Date(lock.final.until).toLocaleTimeString('ru-RU') : '—'}. Код из письма при этом работает.</> : <>{lock.final.result} {lock.final.key}</>}</span></Note>
          </div>
        )}
      </Block>
      <Block title="Предел времени запроса" about="Роль консьержа построена с пределом оператора 5 с (setup({ timeouts })): pg_sleep(8) будет оборван.">
        <Button className="h-9" disabled={!!busy} onClick={() => run('to', async () => setTo(await api<Timeout>('/api/security/timeout', {})))}>{busy === 'to' ? 'Жду до 5 с…' : 'Запустить долгий запрос'}</Button>
        {timeout && <div className="mt-3"><Note><span data-timeout>Ответ через {timeout.ms} мс: <code>{timeout.code}</code>{timeout.key && <> (<code>{timeout.key}</code>)</>}, предел {timeout.limit}. Транзакция откачена, приложение получает штатный отказ, а не зависший запрос.</span></Note></div>}
      </Block>
      <Block title="Маскировка в журнале" about="Фильтр по email (поле из redact) и события входа: паролей и адресов в журнале нет.">
        <Button className="h-9" variant="outline" onClick={() => run('m', async () => setMasked(await api('/api/security/masked')))}>Показать события</Button>
        {masked && (
          <div className="mt-3 flex flex-col gap-3">
            <h3 className="text-sm font-medium">С маской ***</h3>
            <Grid columns={['ts', 'event', 'op', 'chain', 'detail']} rows={masked.masked.map((e) => ({ ...e, ts: new Date(e.ts).toLocaleTimeString('ru-RU') }))} empty="Событий с маской пока нет" />
            <h3 className="text-sm font-medium">Входы</h3>
            <Grid columns={['ts', 'event', 'op', 'detail']} rows={masked.auth.map((e) => ({ ...e, ts: new Date(e.ts).toLocaleTimeString('ru-RU') }))} empty="Входов пока нет" />
          </div>
        )}
      </Block>
      <Block title={`Второй фактор: ${me?.totp ? 'включён' : 'выключен'}`} about="me.keys.enrollTotp() → QR для приложения-аутентификатора → me.keys.verifyTotp(код). После включения вход паролем или кодом просит ещё код из приложения.">
        {me?.via === 'key' ? <Note>Вход ключом API — ключи и второй фактор меняет только вошедший паролем или кодом.</Note> : (
          <div className="flex flex-col gap-3">
            {!me?.totp && !totp && <Button className="h-9 w-fit" onClick={() => run('t', async () => setTotp(await api('/api/security/totp/enroll', {})))}>Подключить TOTP</Button>}
            {totp && !me?.totp && (
              <div className="flex flex-wrap items-start gap-4">
                <Qr text={totp.url} />
                <div className="flex min-w-0 max-w-sm flex-col gap-2">
                  <p className="text-sm">Отсканируйте QR или введите секрет вручную: <code className="[overflow-wrap:anywhere]">{totp.secret}</code></p>
                  <Field id="s-code" label="Код из приложения"><Input id="s-code" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
                  <Button className="h-9 w-fit" onClick={() => run('v', async () => { await api('/api/security/totp/verify', { code }); setTotp(null); setCode(''); toast.success('Второй фактор включён'); await refreshMe(); })}>Включить</Button>
                </div>
              </div>
            )}
            {me?.totp && (
              <div className="flex max-w-sm flex-col gap-2">
                <Field id="s-off" label="Код из приложения — чтобы выключить"><Input id="s-off" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
                <Button variant="outline" className="h-9 w-fit" onClick={() => run('off', async () => { await api('/api/security/totp/disable', { code }); setCode(''); toast.success('Второй фактор выключен'); await refreshMe(); })}>Выключить</Button>
              </div>
            )}
          </div>
        )}
      </Block>
    </Chapter>
  );
}
