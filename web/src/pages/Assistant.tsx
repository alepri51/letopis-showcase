import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Block, Chapter, Field, NativeSelect, Note, Problem } from '@/components/kit';
import { api, errText } from '@/lib/api';
import type { Ctx } from '@/App';

type Info = { configured: boolean; model: string; used: number; limit: number; maxSteps: number; write: boolean };
type Step = { tool: string; args: unknown; error: boolean; result: string };
type Msg = { role: 'user' | 'assistant'; content: string; steps?: Step[] };
type Tool = { name: string; description: string; schema: unknown };
const EXAMPLES: Record<string, string> = {
  letopis_model: '{"class": "Lot"}',
  letopis_query: '{"class": "Lot", "filter": {"status": "free", "rooms": 2}, "sort": {"field": "data.price", "dir": "asc"}, "limit": 5}',
  letopis_history: '{"class": "Lot", "id": "<id лота>"}',
  letopis_write: '{"op": "update", "class": "Lot", "id": "<id лота>", "rev": 1, "data": {"price": 9000000}}',
};

export function Assistant({ me }: Ctx) {
  const [info, setInfo] = useState<Info | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState('Сколько свободных двухкомнатных лотов и какая самая дешёвая?');
  const [busy, setBusy] = useState(false);
  const [tools, setTools] = useState<Tool[]>([]);
  const [tool, setTool] = useState('letopis_query');
  const [args, setArgs] = useState(EXAMPLES.letopis_query);
  const [out, setOut] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Info>('/api/assistant').then(setInfo, (e) => setError(errText(e)));
    api<{ tools: Tool[] }>('/api/assistant/tool', {}).then((r) => setTools(r.tools), () => {});
  }, [me?.login]);
  async function ask() {
    setBusy(true); setError(null);
    const history = msgs.map(({ role, content }) => ({ role, content }));
    setMsgs((m) => [...m, { role: 'user', content: q }]);
    try {
      const r = await api<{ answer: string; steps: Step[]; usage: Info }>('/api/assistant/ask', { question: q, history });
      setMsgs((m) => [...m, { role: 'assistant', content: r.answer, steps: r.steps }]);
      setInfo((i) => (i ? { ...i, used: r.usage.used } : i));
      setQ('');
    } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  }
  async function call() {
    setError(null);
    let a: unknown;
    try { a = JSON.parse(args); } catch { setError('Аргументы — не JSON'); return; }
    try { setOut(JSON.stringify(await api('/api/assistant/tool', { name: tool, arguments: a }), null, 2)); } catch (e) { setError(errText(e)); }
  }
  return (
    <Chapter n={10} title="ИИ-помощник через MCP" what={<>Помощник — языковая модель, которая работает с данными <b>только</b> через MCP-сервер letopis, открытый на вашей сессии (createMcpServer(корень жильца)). Поэтому у него ровно ваши права: наблюдатель через помощника не увидит проданных лотов и не сможет ничего записать. Внешний агент подключается так же — ключом API (глава 1) к адресу /mcp.</>}>
      <Problem text={error} />
      {info && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant={info.configured ? 'secondary' : 'outline'} data-assistant={info.configured ? 'on' : 'off'}>{info.configured ? `модель ${info.model}` : 'модель не настроена'}</Badge>
          <Badge variant="outline">обращений сегодня: {info.used} из {info.limit}</Badge>
          <Badge variant="outline">запись: {info.write ? 'да' : 'нет'}</Badge>
        </div>
      )}
      <Block title="Спросить помощника" about={`До ${info?.maxSteps ?? 6} обращений к модели на вопрос; каждый вызов инструмента виден в ответе и в «Под капотом».`}>
        {info && !info.configured && <div className="mb-3"><Note>Ключ модели на сервере не задан — помощник отвечать не будет. Ниже работает режим «инструменты вручную»: те же инструменты MCP, что получила бы модель.</Note></div>}
        <div className="flex flex-col gap-3">
          {msgs.map((m, i) => (
            <div key={i} className={`min-w-0 rounded-lg border p-3 text-sm ${m.role === 'user' ? 'bg-muted' : ''}`}>
              <div className="mb-1 text-xs text-muted-foreground">{m.role === 'user' ? 'Вы' : 'Помощник'}</div>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.content}</p>
              {!!m.steps?.length && (
                <details className="mt-2 text-xs"><summary className="cursor-pointer text-muted-foreground">Вызовы инструментов: {m.steps.length}</summary>
                  <ol className="mt-1 flex flex-col gap-1">{m.steps.map((s, j) => <li key={j} className="[overflow-wrap:anywhere]"><code>{s.tool}({JSON.stringify(s.args)})</code>{s.error && <span className="text-destructive"> — отказ</span>}</li>)}</ol>
                </details>
              )}
            </div>
          ))}
          <Field id="a-q" label="Вопрос"><Textarea id="a-q" value={q} onChange={(e) => setQ(e.target.value)} rows={3} /></Field>
          <Button className="h-9 w-fit" onClick={ask} disabled={busy || !q.trim() || !info?.configured}>{busy ? 'Думаю…' : 'Спросить'}</Button>
        </div>
      </Block>
      <Block title="Инструменты вручную" about="Клиент MCP в памяти сервера → createMcpServer(ваша сессия). Аргументы — JSON, фильтры с операторами $gt, $in, $ilike…">
        <div className="grid min-w-0 gap-3">
          <Field id="a-tool" label="Инструмент"><NativeSelect id="a-tool" value={tool} onChange={(v) => { setTool(v); setArgs(EXAMPLES[v] ?? '{}'); }} options={tools.map((t) => [t.name, t.name])} /></Field>
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{tools.find((t) => t.name === tool)?.description.slice(0, 400)}</p>
          <Field id="a-args" label="Аргументы (JSON)"><Textarea id="a-args" value={args} onChange={(e) => setArgs(e.target.value)} rows={4} className="font-mono text-xs" /></Field>
          <Button className="h-9 w-fit" onClick={call}>Вызвать</Button>
          {out && <pre className="max-h-[420px] min-w-0 overflow-auto rounded-md bg-muted p-3 text-xs" data-tool-result>{out}</pre>}
        </div>
      </Block>
    </Chapter>
  );
}
