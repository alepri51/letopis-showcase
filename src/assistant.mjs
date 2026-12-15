/**
 * ИИ-помощник витрины (глава 10): модель DeepSeek (API в формате OpenAI, вызов инструментов) работает с данными только
 * через MCP-сервер letopis, открытый на корне вошедшего жильца — права те же, что у него (createMcpServer(room)).
 *
 * - Инструменты MCP (letopis_model, letopis_query, letopis_history, letopis_write — последний только с правом записи)
 *   передаются модели как функции; модель зовёт их, сервер исполняет через клиента MCP в памяти процесса.
 * - Цикл — не больше MAX_STEPS обращений к модели на один вопрос.
 * - Предел трат: ASSISTANT_DAILY_LIMIT обращений к модели в сутки (UTC) на всю витрину; сверх — понятный отказ.
 * - Ключ — DEEPSEEK_API_KEY; без него глава работает в режиме «инструменты вручную».
 * - Модель — DEEPSEEK_MODEL (по умолчанию deepseek-flash, без режима размышления: thinking disabled).
 */
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { createMcpServer } from 'letopis/mcp';

const API = (process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com').replace(/\/$/, '');
const MODEL = process.env.DEEPSEEK_MODEL ?? 'deepseek-flash';
const MAX_STEPS = 6;
const LIMIT = Math.max(0, Number.parseInt(process.env.ASSISTANT_DAILY_LIMIT ?? '300', 10) || 0);
const SYSTEM = [
  'Ты — помощник управляющей компании в витрине библиотеки «Летопись». Отвечай по-русски, коротко и по делу.',
  'Данные — только через инструменты letopis_*: классы Place (топонимы), Complex (ЖК), Building (строения), Lot (лоты:',
  'number, rooms, area, floor, price, status free|reserved|sold), Profile (люди). Начни с letopis_model, если не знаешь',
  'полей. Фильтры — JSON с операторами $gt, $lt, $in, $ilike и т. п. Права пользователя проверяет база: если',
  'инструмент вернул пустой ответ или отказ, честно скажи, что данных не видно или прав нет. Ничего не выдумывай.',
].join(' ');

const usage = { day: '', used: 0 };
const today = () => new Date().toISOString().slice(0, 10);
function spend() {
  if (usage.day !== today()) Object.assign(usage, { day: today(), used: 0 });
  if (usage.used >= LIMIT) {
    throw Object.assign(new Error(`Дневной предел помощника исчерпан: ${LIMIT} обращений к модели в сутки. Счётчик обнулится в 00:00 UTC; пока работает режим «инструменты вручную».`), { status: 429, code: 'assistant_limit' });
  }
  usage.used += 1;
}

export const assistantInfo = () => {
  if (usage.day !== today()) Object.assign(usage, { day: today(), used: 0 });
  return { configured: !!process.env.DEEPSEEK_API_KEY, model: MODEL, used: usage.used, limit: LIMIT, maxSteps: MAX_STEPS };
};

/** Клиент MCP в памяти, подключённый к серверу letopis на корне жильца room: { client, close }. */
export async function mcpFor(room, write) {
  const server = await createMcpServer(room, { write, maxRows: 50 });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'letopis-showcase', version: '1' });
  await client.connect(clientSide);
  return { client, close: async () => { await client.close().catch(() => {}); await server.close?.().catch(() => {}); } };
}

/** Ответ инструмента для модели и для экрана: текст и структурированные данные, обрезанные до разумного размера. */
const brief = (res) => {
  const text = JSON.stringify(res.structuredContent ?? res.content ?? res);
  return text.length > 12_000 ? `${text.slice(0, 12_000)}… (обрезано)` : text;
};

async function chat(messages, tools) {
  spend();
  const r = await fetch(`${API}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}` },
    body: JSON.stringify({ model: MODEL, messages, tools, thinking: { type: 'disabled' }, max_tokens: 1500 }),
    signal: AbortSignal.timeout(60_000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`DeepSeek ответил ${r.status}: ${data?.error?.message ?? r.statusText}`), { status: 502, code: 'assistant_upstream' });
  return data.choices?.[0]?.message ?? { role: 'assistant', content: '' };
}

/**
 * Вопрос пользователя: history — прежние реплики [{ role: 'user'|'assistant', content }]; ответ — текст и шаги
 * (какие инструменты модель звала, с какими аргументами и что получила).
 */
export async function ask(room, write, history, question) {
  if (!process.env.DEEPSEEK_API_KEY) throw Object.assign(new Error('Помощник не настроен: нет ключа модели. Работает режим «инструменты вручную».'), { status: 503, code: 'assistant_off' });
  const { client, close } = await mcpFor(room, write);
  const steps = [];
  try {
    const { tools } = await client.listTools();
    const fns = tools.map((t) => ({ type: 'function', function: { name: t.name, description: (t.description ?? '').slice(0, 1000), parameters: t.inputSchema ?? { type: 'object' } } }));
    const messages = [{ role: 'system', content: SYSTEM }, ...history.slice(-10).map((m) => ({ role: m.role, content: String(m.content).slice(0, 4000) })), { role: 'user', content: question }];
    for (let i = 0; i < MAX_STEPS; i++) {
      const msg = await chat(messages, fns);
      messages.push(msg);
      if (!msg.tool_calls?.length) return { answer: msg.content || '(пустой ответ модели)', steps };
      for (const call of msg.tool_calls) {
        let args = {};
        try { args = JSON.parse(call.function.arguments || '{}'); } catch { /* модель прислала не JSON — инструмент ответит отказом */ }
        // удаление через помощника не подтверждается в этом клиенте: инструмент ответит confirmation_required
        const res = await client.callTool({ name: call.function.name, arguments: args }).catch((e) => ({ isError: true, content: [{ type: 'text', text: e.message }] }));
        const out = brief(res);
        steps.push({ tool: call.function.name, args, error: !!res.isError, result: out.slice(0, 2000) });
        messages.push({ role: 'tool', tool_call_id: call.id, content: out });
      }
    }
    return { answer: `Остановился после ${MAX_STEPS} обращений к модели — уточните вопрос.`, steps };
  } finally {
    await close();
  }
}

/** Режим «инструменты вручную»: список инструментов MCP или вызов одного с аргументами. */
export async function manual(room, write, name, args) {
  const { client, close } = await mcpFor(room, write);
  try {
    const tools = (await client.listTools()).tools;
    if (!name) return { tools: tools.map((t) => ({ name: t.name, description: t.description ?? '', schema: t.inputSchema })) };
    // инструмента нет у этой роли (например, запись у наблюдателя) — понятный отказ, а не ошибка сервера
    if (!tools.some((t) => t.name === name)) throw Object.assign(new Error(`Инструмента ${name} у вашей роли нет`), { status: 404, code: 'tool_missing' });
    const res = await client.callTool({ name, arguments: args ?? {} });
    return { error: !!res.isError, result: res.structuredContent ?? res.content };
  } finally {
    await close();
  }
}
