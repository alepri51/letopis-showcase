/**
 * Точка входа витрины: подготовка дома мастер-ключом, затем сервер — отдельным процессом с пропуском в окружении.
 *
 * - Пропуск консьержа живёт только в памяти этого процесса и в окружении дочернего: в файлы и журнал он не пишется.
 * - Сервер выходит с кодом 75 — «сбросить демо»: кнопка «Сбросить демо» и раз в сутки. Тогда дом сносится (demolish),
 *   строится заново с демо-данными, и сервер запускается снова. Другой код выхода — падение: процесс витрины
 *   завершается с тем же кодом (Render перезапустит его сам).
 * - Пока после сброса дом строится заново (на Render ~40 с), порт держит временный сервер: проверка здоровья
 *   `/api/health` отвечает 200 (иначе Render перезапускает экземпляр и минуту отдаёт 502), API — 503 «демо
 *   пересобирается», страницы — сообщение с автообновлением. Порт он отдаёт, когда сервер подготовился (сообщение
 *   «ready»): иначе подготовка сервера (на Render — секунды) видна как 502. При первом запуске его нет: подготовка
 *   упала — выкладка не проходит, Render оставляет прежнюю версию.
 */
import { fork } from 'node:child_process';
import { createServer } from 'node:http';
import { prepare } from './setup.mjs';

const PORT = Number(process.env.PORT ?? 8090);
const HOST = process.env.HOST ?? '0.0.0.0';
const PAGE = '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta http-equiv="refresh" content="10">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Летопись — демо пересобирается</title></head>' +
  '<body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:1rem;text-align:center">' +
  '<div><h1 style="font-size:1.25rem">Демо пересобирается</h1><p>Дом строится заново, это займёт до минуты. Страница обновится сама.</p></div></body></html>';

/** Временный сервер на время пересборки дома; возвращает функцию, которая освобождает порт. */
function standby() {
  const srv = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (path === '/api/health') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, preparing: true }));
    if (path.startsWith('/api/')) {
      return res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'retry-after': '30' })
        .end(JSON.stringify({ error: 'Демо пересобирается — попробуйте через минуту', code: 'preparing' }));
    }
    res.writeHead(503, { 'content-type': 'text/html; charset=utf-8', 'retry-after': '30' }).end(PAGE);
  });
  // порт не занялся — витрина работает дальше без временного сервера (как до него), ошибка — в журнал
  const up = new Promise((done) => {
    srv.once('listening', done);
    srv.once('error', (e) => { console.error('витрина: временный сервер на время сброса не поднялся:', e.message); done(); });
  });
  srv.listen(PORT, HOST);
  // закрывает только поднявшийся сервер: иначе порт занялся бы уже после close() и помешал основному
  return async () => {
    await up;
    if (!srv.listening) return;
    srv.closeAllConnections();
    await new Promise((done) => srv.close(() => done()));
  };
}

const RESET = 75;
let fresh = process.env.FRESH === '1';
let hold = null;
for (;;) {
  let ready;
  try {
    ready = await prepare({ fresh });
  } catch (e) {
    if (hold) await hold();
    throw e;
  }
  const { pass, viewerPassword } = ready;
  const child = fork(new URL('./server.mjs', import.meta.url), { env: { ...process.env, LETOPIS_PASS: pass, VIEWER_PASSWORD: viewerPassword, SHOWCASE_HANDOVER: '1' } });
  // сервер подготовился («ready») — освободить порт и разрешить ему слушать; сервер упал раньше — порт тоже освободить
  const release = hold;
  hold = null;
  const handover = async () => { if (release) await release(); };
  const onReady = async (m) => {
    if (m !== 'ready') return;
    child.off('message', onReady);
    await handover();
    if (child.connected) child.send('listen');
  };
  child.on('message', onReady);
  child.once('exit', () => { handover(); });
  const stop = (sig) => () => child.kill(sig);
  const handlers = ['SIGTERM', 'SIGINT'].map((sig) => [sig, stop(sig)]);
  for (const [sig, h] of handlers) process.once(sig, h);
  const code = await new Promise((done) => child.once('exit', (c, sig) => done(c ?? (sig ? 1 : 0))));
  for (const [sig, h] of handlers) process.off(sig, h);
  if (code !== RESET) process.exit(code);
  console.log('витрина: сброс демо — дом строится заново');
  hold = standby();
  fresh = true;
}
