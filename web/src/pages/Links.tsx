import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Block, Chapter, Field, NativeSelect, Note, Problem } from '@/components/kit';
import { api, errText, STATUS, type Lot } from '@/lib/api';
import type { Ctx } from '@/App';

type Node = { id: string; name: string; kind: string; depth: number; parent: string | null };
type Complex = { id: string; name: string; city: string; klass: string; status: string; note: string; place: string | null; buildings: { id: string; name: string; floors: number; lots: Record<string, number> }[] };
const KIND: Record<string, string> = { country: 'страна', district: 'округ', region: 'область', city: 'город', area: 'район' };
const KLASS: Record<string, string> = { econom: 'эконом', comfort: 'комфорт', business: 'бизнес' };
const CX: Record<string, string> = { project: 'проект', building: 'строится', ready: 'сдан' };

export function Links({ me }: Ctx) {
  const [tree, setTree] = useState<{ root: { name: string } | null; nodes: Node[]; complexes: Complex[] } | null>(null);
  const [lots, setLots] = useState<Lot[]>([]);
  const [lot, setLot] = useState('');
  const [path, setPath] = useState<{ lot: string; building: string; complex: string; places: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<typeof tree>('/api/tree').then(setTree, (e) => setError(errText(e)));
    api<{ rows: Lot[] }>('/api/lots?sort=data.price&dir=desc').then((r) => { setLots(r.rows); setLot(r.rows[0]?.id ?? ''); }, () => {});
  }, [me?.login]);
  // дерево: порядок обхода — от корня, дети под родителем
  const ordered: Node[] = [];
  if (tree) {
    const kids = (p: string | null) => tree.nodes.filter((n) => n.parent === p).sort((a, b) => a.name.localeCompare(b.name));
    const rootId = tree.nodes.find((n) => n.depth === 1)?.parent ?? null;
    const walk = (p: string | null) => { for (const n of kids(p)) { ordered.push(n); walk(n.id); } };
    walk(rootId);
  }
  return (
    <Chapter n={4} title="Связи и обход дерева" what={<>Связь в letopis — <b>конец</b> класса: у строения конец на ЖК, у лота — на строение. Цепочка идёт по концам в обе стороны: от ЖК к его строениям и лотам, от лота вверх к ЖК. <b>deep()</b> обходит дерево любой глубины по концу на тот же класс — здесь топонимы через конец Parent.</>}>
      <Problem text={error} />
      {tree && (
        <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
          <Block title="Топонимы: deep()" about={`me.Place(${tree.root?.name ?? '—'}).Place().deep() → ${tree.nodes.length} узлов`}>
            <ul className="flex flex-col gap-1 text-sm">
              <li className="font-medium">{tree.root?.name}</li>
              {ordered.map((n) => <li key={n.id} style={{ paddingLeft: `${n.depth * 16}px` }} className="min-w-0 break-words" title={`${n.name} — ${KIND[n.kind]}, $depth ${n.depth}`}>{n.name} <span className="text-xs text-muted-foreground">· {KIND[n.kind]} · уровень {n.depth}</span></li>)}
            </ul>
          </Block>
          <div className="flex min-w-0 flex-col gap-4">
            {tree.complexes.map((c) => (
              <Block key={c.id} title={c.name} about={`${c.city}${c.place ? ` · ${c.place}` : ''} · ${KLASS[c.klass]} · ${CX[c.status]}. ${c.note}`}>
                <div className="min-w-0 overflow-x-auto">
                  <table className="w-full table-fixed text-sm">
                    <thead><tr className="text-left text-muted-foreground"><th className="w-[40%] py-1 font-medium">Строение</th><th className="text-right font-medium">Этажей</th>{Object.keys(STATUS).map((s) => <th key={s} className="text-right font-medium">{STATUS[s]}</th>)}</tr></thead>
                    <tbody>{c.buildings.map((b) => (
                      <tr key={b.id} className="border-t"><td className="truncate py-1.5 pr-2" title={b.name}>{b.name}</td><td className="text-right tabular-nums">{b.floors}</td>{Object.keys(STATUS).map((s) => <td key={s} className="text-right tabular-nums">{b.lots[s] ?? 0}</td>)}</tr>
                    ))}</tbody>
                  </table>
                </div>
              </Block>
            ))}
            <p className="text-xs text-muted-foreground">Сводка — me.Building(id).Lot().countBy('data.status'): считает база, под вашими правами (наблюдателю проданных 0).</p>
          </div>
        </div>
      )}
      <Block title="Путь лота вверх" about="me.Lot(id).Building().Complex().first() — одна цепочка по концам; дальше топонимы по концу Parent.">
        <div className="flex max-w-xl flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1"><Field id="p-lot" label="Лот"><NativeSelect id="p-lot" value={lot} onChange={setLot} options={lots.map((l) => [l.id, `${l.number} · ${l.rooms}-комн.`])} /></Field></div>
          <Button className="h-9" onClick={() => api<typeof path>(`/api/lots/${lot}/path`).then(setPath, (e) => setError(errText(e)))} disabled={!lot}>Показать путь</Button>
        </div>
        {path && <div className="mt-3"><Note><span data-path>{[path.lot, path.building, path.complex, ...path.places].join(' → ')}</span></Note></div>}
      </Block>
    </Chapter>
  );
}
