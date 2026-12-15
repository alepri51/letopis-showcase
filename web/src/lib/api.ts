/** JSON API витрины: GET без тела, POST с телом; ошибка — Error с кодом ответа, кодом и телом ответа (data). */
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  // любое действие главы — повод перечитать «Под капотом»
  if (!path.startsWith('/api/trace') && !path.startsWith('/api/me') && !path.startsWith('/api/mailbox')) window.dispatchEvent(new Event('api-done'));
  if (r.status === 401 && data.code === 'gate') location.reload();
  if (r.status === 401 && data.code === 'session_ended') window.dispatchEvent(new Event('session-ended'));
  if (!r.ok) throw Object.assign(new Error(data.error ?? r.statusText), { status: r.status, code: data.code as string | undefined, data });
  return data as T;
}

export type Me = { name: string; login: string; role: 'owner' | 'manager' | 'viewer'; roleRu: string; company: string; tenant: string; totp: boolean; via: 'password' | 'code' | 'key' };
export type Lot = { id: string; rev: number; number: string; rooms: number; area: number; floor: number; price: number; status: 'free' | 'reserved' | 'sold'; building: string | null; at: string; deleted: boolean };
export const STATUS: Record<string, string> = { free: 'свободна', reserved: 'бронь', sold: 'продана' };
export const VIA: Record<string, string> = { password: 'паролем', code: 'кодом из письма', key: 'ключом API' };
export const rub = (n: number) => `${new Intl.NumberFormat('ru-RU').format(n)} ₽`;
export const when = (iso: string) => new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
