/** Мелкие общие блоки витрины: глава, пояснение, ошибка, поле, выпадающий список, таблица значений. */
import type { ReactNode } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { STATUS } from '@/lib/api';

export function Chapter({ n, title, what, children }: { n: number | null; title: string; what: ReactNode; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-labelledby="chapter-title">
      <header className="flex min-w-0 flex-col gap-1">
        {n !== null && <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Глава {n} из 10</p>}
        <h1 id="chapter-title" className="text-2xl font-semibold leading-tight">{title}</h1>
        <div className="max-w-3xl text-sm leading-6 text-muted-foreground">{what}</div>
      </header>
      {children}
    </section>
  );
}

export function Block({ title, about, children, action }: { title: string; about?: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
          <div className="min-w-0"><CardTitle>{title}</CardTitle>{about && <CardDescription className="mt-1 leading-5">{about}</CardDescription>}</div>
          {action}
        </div>
      </CardHeader>
      <CardContent className="min-w-0">{children}</CardContent>
    </Card>
  );
}

export function Problem({ text }: { text: string | null }) {
  if (!text) return null;
  return <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive [overflow-wrap:anywhere]">{text}</p>;
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="rounded-md bg-muted px-3 py-2 text-sm leading-6 [overflow-wrap:anywhere]">{children}</p>;
}

export function Field({ id, label, children, hint }: { id: string; label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function NativeSelect({ id, value, onChange, options, className = '' }: { id: string; value: string; onChange: (v: string) => void; options: [string, string][]; className?: string }) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}
      className={`h-8 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 ${className}`}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const variant = status === 'sold' ? 'destructive' : status === 'reserved' ? 'secondary' : 'outline';
  return <Badge variant={variant as 'outline'}>{STATUS[status] ?? status}</Badge>;
}

/** Таблица значений из массива объектов: прокрутка только внутри своего контейнера; длинное — переносится. */
export function Grid({ columns, rows, empty = 'Нет строк', maxHeight = 'max-h-[480px]' }: { columns: string[]; rows: Record<string, unknown>[]; empty?: string; maxHeight?: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  const show = (v: unknown) => (v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  return (
    <div className={`min-w-0 overflow-auto rounded-md border ${maxHeight}`}>
      <table className="w-max min-w-full border-collapse text-xs">
        <thead className="sticky top-0 bg-muted">
          <tr>{columns.map((c) => <th key={c} scope="col" className="whitespace-nowrap px-2 py-1.5 text-left font-medium">{c}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t align-top">
              {columns.map((c) => {
                const t = show(r[c]);
                return <td key={c} className={`max-w-[28rem] px-2 py-1.5 font-mono ${t.length <= 40 ? 'whitespace-nowrap' : 'min-w-[16rem] [overflow-wrap:anywhere]'}`} title={t.length > 200 ? t : undefined}>{t.length > 400 ? `${t.slice(0, 400)}…` : t}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
