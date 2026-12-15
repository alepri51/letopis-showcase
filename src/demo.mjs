/**
 * Демо-данные витрины: компании (квартиры), их люди, матрица прав, топонимы, ЖК и строения. Пароли демо-людей
 * известны и показаны на странице входа: витрина закрыта общим паролем (SHOWCASE_PASSWORD), данные придуманные.
 */

/** Пределы времени роли консьержа: оператор 5 с (глава 9 показывает отказ timeout), блокировка 5 с, простой 1 мин. */
export const LIMITS = { timeouts: { statement: '5s', lock: '5s', idleInTransaction: '1min' } };

export const ROLE_RU = { owner: 'руководитель', manager: 'менеджер', viewer: 'наблюдатель' };

export const COMPANIES = [
  {
    name: 'Север',
    people: [
      { name: 'Пётр Северов', login: 'boss@sever.demo', password: 'Sever-Boss-2026', role: 'owner' },
      { name: 'Ирина Менеджерова', login: 'manager@sever.demo', password: 'Sever-Manager-2026', role: 'manager' },
      { name: 'Олег Наблюдателев', login: 'viewer@sever.demo', password: 'Sever-Viewer-2026', role: 'viewer' },
      // без пароля: входит кодом из письма (демо-почта)
      { name: 'Анна Гостева', login: 'guest@sever.demo', role: 'viewer' },
      // для главы 9: на нём показывают блокировку входа после пяти неверных паролей
      { name: 'Тест Блокировкин', login: 'lock@sever.demo', password: 'Sever-Lock-2026', role: 'viewer' },
    ],
    complexes: [
      {
        name: 'ЖК «Северное сияние»', city: 'Иркутск', klass: 'comfort', status: 'building', place: 'Октябрьский район', base: 135_000,
        note: 'Три корпуса у набережной, сдача — IV квартал 2027.',
        buildings: [
          { name: 'Корпус 1', short: 'С1', floors: 16, perFloor: 25 },
          { name: 'Корпус 2', short: 'С2', floors: 16, perFloor: 25 },
          { name: 'Корпус 3', short: 'С3', floors: 16, perFloor: 25 },
        ],
      },
      {
        name: 'ЖК «Ангара Парк»', city: 'Иркутск', klass: 'business', status: 'ready', place: 'Свердловский район', base: 210_000,
        note: 'Клубный дом у парка, сдан.',
        buildings: [
          { name: 'Корпус А', short: 'АП', floors: 20, perFloor: 25 },
          { name: 'Корпус Б', short: 'БП', floors: 20, perFloor: 20 },
        ],
      },
    ],
  },
  {
    name: 'Байкал',
    people: [
      { name: 'Марина Байкалова', login: 'boss@baikal.demo', password: 'Baikal-Boss-2026', role: 'owner' },
      { name: 'Семён Озёров', login: 'manager@baikal.demo', password: 'Baikal-Manager-2026', role: 'manager' },
    ],
    complexes: [
      {
        name: 'ЖК «Байкальский берег»', city: 'Листвянка', klass: 'econom', status: 'project', place: 'Листвянка', base: 98_000,
        note: 'Малоэтажный квартал у озера, проект.',
        buildings: [
          { name: 'Дом 1', short: 'Б1', floors: 5, perFloor: 50 },
          { name: 'Дом 2', short: 'Б2', floors: 5, perFloor: 50 },
          { name: 'Дом 3', short: 'Б3', floors: 5, perFloor: 50 },
        ],
      },
    ],
  },
];

/** Топонимы деревом: у каждой компании свои строки (квартиры изолированы), дерево одно. */
export const PLACES = [
  { name: 'Россия', kind: 'country' },
  { name: 'Сибирский округ', kind: 'district', parent: 'Россия' },
  { name: 'Иркутская область', kind: 'region', parent: 'Сибирский округ' },
  { name: 'Иркутск', kind: 'city', parent: 'Иркутская область' },
  { name: 'Октябрьский район', kind: 'area', parent: 'Иркутск' },
  { name: 'Свердловский район', kind: 'area', parent: 'Иркутск' },
  { name: 'Листвянка', kind: 'city', parent: 'Иркутская область' },
];

/**
 * Матрица компании (db.acl): руководителю всё даёт правило хозяина квартиры (createTenant). Менеджер — читает всё и
 * пишет ЖК, строения, лоты (удалять не может: права delete нет); наблюдатель читает, но проданные лоты ему не видны —
 * запрет с условием по данным перебивает разрешение счётом (54 против 52). Разделы приложения — действия API show.*.
 */
export const ACL = [
  ['grant', { role: 'manager', read: ['Place', 'Complex', 'Building', 'Lot', 'Profile', 'member'], write: ['Complex', 'Building', 'Lot'] }],
  ['grant', { role: 'manager', api: 'show.ops' }],
  ['grant', { role: 'viewer', read: ['Place', 'Complex', 'Building', 'Lot'] }],
  ['deny', { role: 'viewer', read: { class: 'Lot', data: { status: 'sold' } } }],
];
