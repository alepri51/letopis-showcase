import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { BookOpen, Database, LogOut, Mail, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { UnderHood, type Trace } from '@shared/UnderHood';
import { Field, NativeSelect, Problem } from '@/components/kit';
import { api, errText, VIA, type Me } from '@/lib/api';
import { Login } from '@/pages/Login';
import { Rights } from '@/pages/Rights';
import { History } from '@/pages/History';
import { Links } from '@/pages/Links';
import { Table } from '@/pages/Table';
import { Live } from '@/pages/Live';
import { Load } from '@/pages/Load';
import { Maintain } from '@/pages/Maintain';
import { Security } from '@/pages/Security';
import { Assistant } from '@/pages/Assistant';
import { Db } from '@/pages/Db';

export const CHAPTERS: [string, string][] = [
  ['1', 'Вход'], ['2', 'Квартиры и права'], ['3', 'Запись и история'], ['4', 'Связи и deep()'], ['5', 'Поиск и таблица'],
  ['6', 'Живые обновления'], ['7', 'Массовая загрузка'], ['8', 'Обслуживание и журнал'], ['9', 'Безопасность'], ['10', 'ИИ-помощник'],
];

export default function App() {
  const [open, setOpen] = useState<boolean | null>(null);
  useEffect(() => { api<{ open: boolean }>('/api/gate').then((r) => setOpen(r.open), () => setOpen(false)); }, []);
  if (open === null) return <p className="p-8 text-sm text-muted-foreground">Загрузка…</p>;
  return open ? <Shell /> : <Gate onOpen={() => setOpen(true)} />;
}

function Gate({ onOpen }: { onOpen: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try { await api('/api/gate', { password }); onOpen(); } catch (err) { setError(errText(err)); } finally { setBusy(false); }
  }
  return (
    <main className="flex min-h-svh items-center justify-center p-4">
      <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-4 rounded-xl border bg-card p-6 shadow-sm">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">Летопись — витрина</h1>
          <p className="text-sm leading-6 text-muted-foreground">Приложение показывает все возможности библиотеки на живом PostgreSQL 18. Вход — по паролю витрины.</p>
        </div>
        <Field id="gate" label="Пароль витрины"><Input id="gate" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus /></Field>
        <Problem text={error} />
        <Button type="submit" size="lg" disabled={busy || !password}>{busy ? 'Проверяю…' : 'Войти'}</Button>
      </form>
    </main>
  );
}

const route = () => (location.hash.replace(/^#\/?/, '') || '1');

function Shell() {
  const [page, setPage] = useState(route());
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [trace, setTrace] = useState<Trace[]>([]);
  const [mail, setMail] = useState(false);
  const [reset, setReset] = useState(false);
  useEffect(() => { const on = () => setPage(route()); window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on); }, []);
  const refreshMe = useCallback(() => api<Me | null>('/api/me').then(setMe, () => setMe(null)), []);
  useEffect(() => { refreshMe(); const on = () => { setMe(null); toast.info('Сеанс завершён — войдите заново'); }; window.addEventListener('session-ended', on); return () => window.removeEventListener('session-ended', on); }, [refreshMe]);
  const refreshTrace = useCallback(() => { if (me) api<Trace[]>('/api/trace').then(setTrace, () => {}); else setTrace([]); }, [me]);
  useEffect(() => { refreshTrace(); }, [refreshTrace, page]);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = () => { clearTimeout(t); t = setTimeout(refreshTrace, 250); };
    window.addEventListener('api-done', on);
    return () => { clearTimeout(t); window.removeEventListener('api-done', on); };
  }, [refreshTrace]);
  const go = (p: string) => { location.hash = `/${p}`; };
  const logout = async () => { await api('/api/logout', {}).catch(() => {}); setMe(null); setTrace([]); go('1'); };
  async function doReset() {
    try { const r = await api<{ message: string }>('/api/reset', {}); toast.success(r.message); setReset(false); setTimeout(() => location.reload(), 15_000); } catch (e) { toast.error(errText(e)); }
  }
  if (me === undefined) return null;
  const ctx = { me, onMe: (m: Me | null) => { setMe(m); }, refresh: refreshTrace };
  const needLogin = page !== '1' && page !== 'db' && !me;
  const pages: Record<string, ReactNode> = {
    '1': <Login {...ctx} openMail={() => setMail(true)} />, '2': <Rights {...ctx} />, '3': <History {...ctx} />, '4': <Links {...ctx} />,
    '5': <Table {...ctx} />, '6': <Live {...ctx} />, '7': <Load {...ctx} />, '8': <Maintain {...ctx} />, '9': <Security {...ctx} />,
    '10': <Assistant {...ctx} />, db: <Db />,
  };
  const n = Number(page);
  return (
    <div className="min-h-svh">
      <header className="sticky top-0 z-20 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-2 px-4 py-2">
          <a href="#/1" className="mr-auto flex min-w-0 items-center gap-2 font-semibold"><BookOpen className="size-5 shrink-0" /><span className="truncate">Летопись — витрина</span></a>
          {me && (
            <div className="flex min-w-0 items-center gap-2 text-sm" data-me>
              <span className="truncate" title={`${me.name}, ${me.company}`}>{me.name}</span>
              <Badge variant="secondary" className="shrink-0">{me.roleRu}</Badge>
              <Badge variant="outline" className="hidden shrink-0 sm:inline-flex">{me.company}</Badge>
              <span className="hidden text-xs text-muted-foreground lg:inline">вошёл {VIA[me.via]}</span>
            </div>
          )}
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" className="max-md:size-11" onClick={() => setMail(true)} aria-label="Демо-почта"><Mail /><span className="hidden md:inline">Почта</span></Button>
            <Button variant={page === 'db' ? 'secondary' : 'ghost'} size="sm" className="max-md:size-11" onClick={() => go('db')} aria-label="База"><Database /><span className="hidden md:inline">База</span></Button>
            <Button variant="ghost" size="sm" className="max-md:size-11" onClick={() => setReset(true)} aria-label="Сбросить демо"><RotateCcw /><span className="hidden md:inline">Сбросить демо</span></Button>
            {me && <Button variant="ghost" size="sm" className="max-md:size-11" onClick={logout} aria-label="Выйти"><LogOut /><span className="hidden md:inline">Выйти</span></Button>}
          </div>
        </div>
      </header>
      <div className="mx-auto grid max-w-[1600px] gap-6 px-4 py-6 lg:grid-cols-[220px_minmax(0,1fr)] 2xl:grid-cols-[220px_minmax(0,1fr)_420px]">
        <nav aria-label="Главы" className="min-w-0">
          <div className="lg:hidden">
            <Field id="chapter" label="Глава">
              <NativeSelect id="chapter" value={page} onChange={go} options={[...CHAPTERS.map(([k, t]): [string, string] => [k, `${k}. ${t}`]), ['db', 'База: как лежат данные']]} className="h-11" />
            </Field>
          </div>
          <ol className="hidden flex-col gap-1 lg:sticky lg:top-16 lg:flex">
            {CHAPTERS.map(([k, t]) => (
              <li key={k}><a href={`#/${k}`} aria-current={page === k ? 'page' : undefined}
                className={`flex gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted ${page === k ? 'bg-muted font-medium' : 'text-muted-foreground'}`}>
                <span className="w-5 shrink-0 text-right tabular-nums">{k}.</span><span className="min-w-0">{t}</span></a></li>
            ))}
            <li className="mt-2 border-t pt-2"><a href="#/db" aria-current={page === 'db' ? 'page' : undefined} className={`flex gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted ${page === 'db' ? 'bg-muted font-medium' : 'text-muted-foreground'}`}><Database className="size-4 shrink-0" />База</a></li>
          </ol>
        </nav>
        <main className="flex min-w-0 flex-col gap-6">
          {needLogin ? <NeedLogin go={go} /> : pages[page] ?? <NeedLogin go={go} />}
          {n >= 1 && n <= 10 && (
            <div className="flex justify-between gap-2 border-t pt-4">
              <Button variant="outline" disabled={n <= 1} onClick={() => go(String(n - 1))}>← Назад</Button>
              <Button variant="outline" disabled={n >= 10} onClick={() => go(String(n + 1))}>Дальше →</Button>
            </div>
          )}
        </main>
        {page !== 'db' && (
          <aside className="min-w-0 lg:col-start-2 2xl:col-start-3 2xl:row-start-1" aria-label="Под капотом">
            <div className="2xl:sticky 2xl:top-16">
              <UnderHood trace={trace} height="h-[420px] 2xl:h-[calc(100svh-8rem)]" description="Что сделало каждое ваше действие: цепочки letopis, запросы к базе, записанные версии и сигналы."
                empty={me ? 'Сделайте что-нибудь в главе — здесь появится, что произошло в базе.' : 'Войдите в главе 1 — здесь появится, что делает каждое действие.'} />
            </div>
          </aside>
        )}
      </div>
      <MailSheet open={mail} onOpenChange={setMail} />
      <Dialog open={reset} onOpenChange={setReset}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Сбросить демо?</DialogTitle>
            <DialogDescription>Дом сносится и строится заново: все правки, загрузки и ключи пропадут, демо-данные вернутся к исходным. Витрина будет недоступна до минуты. Сброс касается всех, кто сейчас смотрит витрину.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Отмена</DialogClose>
            <Button variant="destructive" onClick={doReset}>Сбросить</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function NeedLogin({ go }: { go: (p: string) => void }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-xl border p-6">
      <h1 className="text-xl font-semibold">Сначала войдите</h1>
      <p className="text-sm text-muted-foreground">Эта глава работает от имени сотрудника компании: права проверяет база. Войдите в главе 1 — там есть демо-люди с паролями.</p>
      <Button onClick={() => go('1')}>К главе 1</Button>
    </div>
  );
}

type Letter = { id: number; at: string; to: string; subject: string; text: string };
function MailSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [letters, setLetters] = useState<Letter[]>([]);
  useEffect(() => {
    if (!open) return;
    const load = () => api<Letter[]>('/api/mailbox').then(setLetters, () => {});
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [open]);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Демо-почта</SheetTitle>
          <SheetDescription>Письма почтальона витрины: letopis сам ничего не отправляет, а отдаёт письмо функции приложения. Здесь оно никуда не уходит.</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4">
          {!letters.length && <p className="text-sm text-muted-foreground">Писем нет. Запросите код входа в главе 1.</p>}
          {letters.map((l) => (
            <article key={l.id} className="rounded-lg border p-3" data-letter={l.to}>
              <div className="flex min-w-0 items-baseline justify-between gap-2 text-xs text-muted-foreground"><span className="truncate" title={l.to}>{l.to}</span><time className="shrink-0">{new Date(l.at).toLocaleTimeString('ru-RU')}</time></div>
              <h3 className="mt-1 text-sm font-medium">{l.subject}</h3>
              <p className="mt-1 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{l.text}</p>
            </article>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export type Ctx = { me: Me | null; onMe: (m: Me | null) => void; refresh: () => void };
