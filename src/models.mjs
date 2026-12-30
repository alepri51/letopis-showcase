/**
 * Модель витрины «Управляющая компания» — классы дома, общие для всех компаний (квартир letopis).
 *
 * - Place — топонимы деревом (страна → округ → область → город → район): конец Parent на тот же класс, по нему ходит
 *   deep() (глава 4).
 * - Complex — жилой комплекс (ЖК) с необязательным концом Place.
 * - Building — строение ЖК: ключ — конец Complex и название; удалили ЖК — строения уходят каскадом.
 * - Lot — квартира-лот строения: ключ — конец Building и номер; статус, цена, площадь, комнаты, этаж.
 * - Profile — справочник людей компании (имя и email по аккаунту): контакт знает только консьерж.
 *
 * Функция получает конструкторы из `letopis/model` и `zod`, чтобы одну модель брали сервер и подготовка дома.
 */
export function showcaseModels({ hub, one }, z) {
  const Place = hub('Place', { name: z.string(), kind: z.enum(['country', 'district', 'region', 'city', 'area']) }, {
    key: ['name'],
    ends: { Parent: one('Place').optional() },
  });
  const Complex = hub('Complex', {
    name: z.string().min(2).max(120), city: z.string(), klass: z.enum(['econom', 'comfort', 'business']),
    status: z.enum(['project', 'building', 'ready']), note: z.string().max(2000).optional(),
  }, { key: ['name'], ends: { Place: one(Place).optional() } });
  const Building = hub('Building', { name: z.string().min(1).max(60), floors: z.number().int().min(1).max(100) }, {
    key: ['Complex', 'name'],
    ends: { Complex: one(Complex).onDelete('cascade') },
  });
  const Lot = hub('Lot', {
    number: z.string(), rooms: z.number().int().min(0).max(6), area: z.number().min(10).max(500),
    floor: z.number().int().min(1).max(100), price: z.number().int().min(0),
    status: z.enum(['free', 'reserved', 'sold']),
  }, { key: ['Building', 'number'], ends: { Building: one(Building).onDelete('cascade') }, search: ['number'] });
  const Profile = hub('Profile', { account: z.string(), name: z.string(), login: z.string() }, { key: ['account'] });
  return [Place, Complex, Building, Lot, Profile];
}
