/**
 * Почтальон витрины: письма (приглашения, коды входа) никуда не отправляются — ложатся в демо-почту, которую видно
 * в витрине (её закрывает общий пароль витрины). Адреса @showcase.local — служебные (аккаунты ключей API): их письма
 * забирает сам сервис.
 */
import { createPostman } from './shared/postman.mjs';
import { ROLE_RU } from './demo.mjs';

const INTERNAL = /@showcase\.local$/i;

export function showcasePostman({ log = true } = {}) {
  return createPostman({
    service: 'витрина', log, keep: 30, quiet: (address) => INTERNAL.test(address),
    compose: ({ message: m }) => {
      if (m.kind === 'invite') {
        const role = m.roles.map((r) => ROLE_RU[r] ?? r).join(', ');
        return { subject: `Приглашение в «${m.tenantName}»`, text: `${m.from?.name ?? 'Управляющая компания'} приглашает вас (роль: ${role}).` };
      }
      if (m.kind === 'code') return { subject: 'Код входа', text: `Ваш код: ${m.code}. Действует 10 минут, подходит один раз, к любой вашей компании.` };
      return { subject: 'Смена адреса', text: `Код подтверждения: ${m.code}.` };
    },
  });
}
