import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Message } from '../components/ui/view';
import { dbApi, type Rows } from './dbApi';
import { Grid, type CellAt } from './Grid';
import { ValuePane } from './TableTab';

const lasts = (s: number) => (s < 0 ? 'Never expires' : s < 120 ? `Expires in ${s} s` : s < 7200 ? `Expires in ${Math.round(s / 60)} min` : `Expires in ${Math.round(s / 3600)} h`);

/** One Redis key, read the way its type needs. Changing it is done with commands. */
export function KeyTab({ serverId, name, visible }: { serverId: string; name: string; visible: boolean }) {
  const [data, setData] = useState<(Rows & { type: string; ttl: number }) | null>(null);
  const [error, setError] = useState('');
  const [active, setActive] = useState<CellAt | null>(null);
  const load = useCallback(async () => {
    const r = await dbApi.key(serverId, name);
    if (r.ok) { setData(r); setError(''); setActive(r.rows.length ? { row: 0, col: r.columns.length - 1 } : null); } else setError(r.error);
  }, [serverId, name]);
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="min-h-0 flex-1 flex-col" style={{ display: visible ? 'flex' : 'none' }}>
      <div className="wb-panel-bar text-xs">
        <button type="button" className="wb-icon-btn" title="Read again" aria-label="Reload key" onClick={() => void load()}><RefreshCw size={13} /></button>
        {data && <><span>{data.type}</span><span className="text-text-muted">{lasts(data.ttl)}</span><span className="text-text-muted">{data.rows.length} {data.rows.length === 1 ? 'value' : 'values'}{data.rows.length >= 1000 && ' or more'}</span></>}
      </div>
      {error && <div className="p-2"><Message>{error}</Message></div>}
      {data && (
        <div className="flex min-h-0 flex-1">
          <Grid label={name} columns={data.columns} rows={data.rows} active={active} onActive={setActive} />
          <ValuePane key={active ? `${active.row}:${active.col}:${JSON.stringify(data.rows[active.row]?.[active.col])}` : 'none'} name={active ? data.columns[active.col]?.name : undefined} value={active ? data.rows[active.row]?.[active.col] : undefined} />
        </div>
      )}
    </div>
  );
}
