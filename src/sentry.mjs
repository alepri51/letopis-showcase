/**
 * Sentry сервера: включается, только если задан SENTRY_DSN; окружение — SENTRY_ENVIRONMENT (по умолчанию production),
 * версия — RENDER_GIT_COMMIT (Render задаёт её сам) или SHOWCASE_RELEASE.
 */
export async function initSentry(where) {
  if (!process.env.SENTRY_DSN) return null;
  const Sentry = await import('@sentry/node');
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.SENTRY_ENVIRONMENT ?? 'production',
    release: process.env.SHOWCASE_RELEASE ?? process.env.RENDER_GIT_COMMIT ?? 'dev',
    sendDefaultPii: false,
    initialScope: { tags: { part: where } },
  });
  return Sentry;
}
