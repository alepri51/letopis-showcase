import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Block, Chapter, Field, Note, Problem } from '@/components/kit';
import { api, errText, VIA, type Me } from '@/lib/api';
import type { Ctx } from '@/App';

type Person = { name: string; login: string; password: string | null; role: string };
type Company = { company: string; people: Person[] };

export function Login({ me, onMe, openMail }: Ctx & { openMail: () => void }) {
  const [people, setPeople] = useState<Company[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [login, setLogin] = useState('boss@sever.demo');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [needTotp, setNeedTotp] = useState(false);
  const [codeLogin, setCodeLogin] = useState('guest@sever.demo');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [tenants, setTenants] = useState<{ id: string; name: string }[]>([]);
  const [key, setKey] = useState('');
  const [issued, setIssued] = useState<string | null>(null);
  useEffect(() => { api<Company[]>('/api/demo-people').then(setPeople, () => {}); }, []);

  const done = (m: Me) => { onMe(m); setError(null); setNeedTotp(false); setTenants([]); toast.success(`Вы вошли ${VIA[m.via]}: ${m.name}, «${m.company}»`); };
  const run = async (fn: () => Promise<void>) => { setError(null); try { await fn(); } catch (e) { setError(errText(e)); } };
  const byPassword = (l = login, p = password) => run(async () => {
    const r = await api<Me & { needTotp?: boolean }>('/api/login', { login: l, password: p, ...(needTotp ? { totp } : {}) });
    if (r.needTotp) { setNeedTotp(true); setLogin(l); setPassword(p); return; }
    done(r);
  });
  const sendCode = () => run(async () => { await api('/api/otp/send', { login: codeLogin }); setSent(true); openMail(); });
  const byCode = (tenant?: string) => run(async () => {
    const r = await api<Me & { chooseTenant?: boolean; tenants?: { id: string; name: string }[] }>('/api/otp/verify', { login: codeLogin, code, ...(tenant ? { tenant } : {}) });
    if (r.chooseTenant) { setTenants(r.tenants ?? []); return; }
    done(r);
  });
  const issue = () => run(async () => { const r = await api<{ key: string }>('/api/keys', {}); setIssued(r.key); setKey(r.key); });
  const byKey = () => run(async () => done(await api<Me>('/api/login/key', { key })));

  return (
    <Chapter n={1} title="Вход: пароль, код из письма, ключ API" what={<>Компания в letopis — <b>квартира</b>: её данные изолированы базой. Человек входит своим ключом: паролем, кодом из письма или ключом API. Ключ открывает ровно одну компанию, код из письма — любую из компаний человека (тогда он выбирает). Токен сессии — в cookie, каждый запрос открывает квартиру заново по нему.</>}>
      {me && <Note>Сейчас вы — <b>{me.name}</b> ({me.roleRu}) в компании «{me.company}», вошли {VIA[me.via]}. Можно войти другим человеком — сессия сменится.</Note>}
      <Block title="Демо-люди" about="Все данные придуманные. «Войти» — вход паролем этого человека. У Анны Гостевой пароля нет — она входит кодом из письма.">
        <div className="grid min-w-0 gap-4 md:grid-cols-2">
          {people.map((c) => (
            <div key={c.company} className="min-w-0">
              <h3 className="mb-2 text-sm font-medium">«{c.company}»</h3>
              <ul className="flex flex-col divide-y rounded-md border">
                {c.people.map((p) => (
                  <li key={p.login} className="flex min-w-0 items-center gap-2 px-3 py-2" data-person={p.login}>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium" title={p.name}>{p.name}</div>
                      <div className="truncate text-xs text-muted-foreground" title={`${p.login} · ${p.role}${p.password ? ` · ${p.password}` : ''}`}>{p.role} · {p.login}{p.password ? ` · ${p.password}` : ' · без пароля'}</div>
                    </div>
                    {p.password
                      ? <Button size="sm" variant="outline" className="h-9 shrink-0" onClick={() => byPassword(p.login, p.password!)}>Войти</Button>
                      : <Button size="sm" variant="outline" className="h-9 shrink-0" onClick={() => setCodeLogin(p.login)}>Кодом</Button>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Block>
      <Problem text={error} />
      <Block title="Три способа войти" about="Под капотом: db.open({ email, password }), db.requestCode → письмо почтальону → db.tenantsOf → db.open({ email, code }), db.open({ apiKey }).">
        <Tabs defaultValue="password">
          <TabsList className="w-full flex-wrap sm:w-auto"><TabsTrigger value="password">Паролем</TabsTrigger><TabsTrigger value="code">Кодом из письма</TabsTrigger><TabsTrigger value="key">Ключом API</TabsTrigger></TabsList>
          <TabsContent value="password" className="pt-4">
            <form className="grid max-w-md gap-3" onSubmit={(e) => { e.preventDefault(); byPassword(); }}>
              <Field id="l-login" label="Email"><Input id="l-login" value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" /></Field>
              <Field id="l-pass" label="Пароль" hint="Пять неверных паролей подряд закрывают вход паролем на 15 минут (глава 9)."><Input id="l-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></Field>
              {needTotp && <Field id="l-totp" label="Код из приложения-аутентификатора" hint="У этого человека включён второй фактор (глава 9)."><Input id="l-totp" inputMode="numeric" value={totp} onChange={(e) => setTotp(e.target.value)} /></Field>}
              <Button type="submit" className="h-9 w-fit">Войти</Button>
            </form>
          </TabsContent>
          <TabsContent value="code" className="pt-4">
            <div className="grid max-w-md gap-3">
              <Field id="c-login" label="Email"><Input id="c-login" value={codeLogin} onChange={(e) => setCodeLogin(e.target.value)} /></Field>
              <Button variant="outline" className="h-9 w-fit" onClick={sendCode}>Прислать код</Button>
              {sent && <p className="text-sm text-muted-foreground">Код ушёл в <button className="underline" onClick={openMail}>демо-почту</button>. Ответ одинаков для любого адреса — по нему не узнать, есть ли такой человек.</p>}
              <Field id="c-code" label="Код из письма"><Input id="c-code" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
              <Button className="h-9 w-fit" onClick={() => byCode()} disabled={!code}>Войти кодом</Button>
              {tenants.length > 0 && (
                <div className="flex flex-wrap items-center gap-2"><span className="text-sm">Человек в нескольких компаниях — выберите:</span>
                  {tenants.map((t) => <Button key={t.id} size="sm" variant="outline" onClick={() => byCode(t.id)}>{t.name}</Button>)}
                </div>
              )}
            </div>
          </TabsContent>
          <TabsContent value="key" className="pt-4">
            <div className="grid max-w-xl gap-3">
              <p className="text-sm leading-6 text-muted-foreground">Ключ API выпускает сам жилец после входа паролем или кодом (me.keys.issueApiKey): он открывает только его компанию с его правами, отдаётся один раз — в базе лежит только хэш. Срок — сутки.</p>
              <Button variant="outline" className="h-9 w-fit" disabled={!me || me.via === 'key'} onClick={issue}>Выпустить ключ API{!me ? ' (сначала войдите)' : ''}</Button>
              {issued && <code className="block rounded-md bg-muted p-2 text-xs [overflow-wrap:anywhere]" data-issued-key>{issued}</code>}
              <Field id="k-key" label="Ключ API"><Input id="k-key" value={key} onChange={(e) => setKey(e.target.value)} className="font-mono" /></Field>
              <Button className="h-9 w-fit" onClick={byKey} disabled={!key}>Войти ключом</Button>
              <p className="text-xs text-muted-foreground">Тем же ключом внешний ИИ-агент подключается к MCP-серверу витрины: адрес <code>/mcp</code>, заголовок <code>Authorization: Bearer &lt;ключ&gt;</code>.</p>
            </div>
          </TabsContent>
        </Tabs>
      </Block>
    </Chapter>
  );
}
