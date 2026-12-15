/**
 * Точка входа витрины: подготовка дома мастер-ключом, затем сервер — отдельным процессом с пропуском в окружении.
 *
 * - Пропуск консьержа живёт только в памяти этого процесса и в окружении дочернего: в файлы и журнал он не пишется.
 * - Сервер выходит с кодом 75 — «сбросить демо»: кнопка «Сбросить демо» и раз в сутки. Тогда дом сносится (demolish),
 *   строится заново с демо-данными, и сервер запускается снова. Другой код выхода — падение: процесс витрины
 *   завершается с тем же кодом (Render перезапустит его сам).
 */
import { fork } from 'node:child_process';
import { prepare } from './setup.mjs';

const RESET = 75;
let fresh = process.env.FRESH === '1';
for (;;) {
  const { pass, viewerPassword } = await prepare({ fresh });
  const child = fork(new URL('./server.mjs', import.meta.url), { env: { ...process.env, LETOPIS_PASS: pass, VIEWER_PASSWORD: viewerPassword } });
  const stop = (sig) => () => child.kill(sig);
  const handlers = ['SIGTERM', 'SIGINT'].map((sig) => [sig, stop(sig)]);
  for (const [sig, h] of handlers) process.once(sig, h);
  const code = await new Promise((done) => child.once('exit', (c, sig) => done(c ?? (sig ? 1 : 0))));
  for (const [sig, h] of handlers) process.off(sig, h);
  if (code !== RESET) process.exit(code);
  console.log('витрина: сброс демо — дом строится заново');
  fresh = true;
}
