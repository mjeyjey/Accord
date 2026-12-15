import { useEffect, useRef, useState } from 'react';
import { api, FLOORS, floorLabel } from '../lib/api';
import { Modal, useUi } from './ui';

interface R { name: string; capacity: number; floor: string; building: string }

const floorOf = (raw: unknown, name: string) => {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s) {
    if (s.startsWith('g') || s.startsWith('b')) return 'Ground';
    const n = parseInt(s, 10);
    if (n >= 1 && n <= 5) return FLOORS[n];
    if (Number.isNaN(n)) return String(raw).trim();
  }
  const c = name.trim().charAt(0);
  return /[1-5]/.test(c) ? FLOORS[Number(c)] : 'Ground';
};

export default function ImportRooms({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const ui = useUi();
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<R[] | null>(null);
  const [buildings, setBuildings] = useState<any[]>([]);
  const [building, setBuilding] = useState('');
  const [skipped, setSkipped] = useState(0);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.list('buildings').then((b) => { setBuildings(b); setBuilding(b[0]?.id || ''); }); }, []);

  const read = async (f?: File) => {
    if (!f) return;
    setErr(''); setRows(null);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
      const data: any[] = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
      const out = new Map<string, R>();
      let skip = 0;
      for (const row of data) {
        const k: Record<string, any> = {};
        Object.keys(row).forEach((h) => { k[h.trim().toLowerCase()] = row[h]; });
        const name = String(k['room'] ?? k['room name'] ?? k['name'] ?? '').trim();
        const capacity = Math.floor(Number(k['capacity'] ?? k['cap'] ?? 0));
        const building = String(k['building'] ?? '').trim();
        if (!name || !(capacity > 0)) { skip++; continue; }
        out.set(`${building}|${name}`, { name, capacity, floor: floorOf(k['floor'], name), building });
      }
      if (!out.size) throw new Error('No rooms found. The first sheet needs the columns "Room" and "Capacity".');
      setRows([...out.values()]); setSkipped(skip);
    } catch (e: any) { setErr(e.message || 'Could not read that file'); }
  };

  const apply = async () => {
    setBusy(true); setErr('');
    try {
      const r: any = await api.action('import_rooms', { rooms: rows, building_id: building });
      ui.toast.success(`Rooms imported: ${r.added} added, ${r.updated} updated`);
      onDone(); onClose();
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <Modal wide title="Import rooms" onClose={onClose}
      footer={<>
        <button className="ghost" onClick={onClose}>Cancel</button>
        {rows && <button disabled={busy || !building} onClick={apply}>{busy ? 'Saving…' : `Add ${rows.length} rooms`}</button>}
      </>}>
      {err && <div className="alert error">{err}</div>}
      <label>Building (default) *<select value={building} onChange={(e) => setBuilding(e.target.value)}><option value="">Select building</option>{buildings.map((b) => <option key={b.id} value={b.id}>{b.code} - {b.name}</option>)}</select></label>
      <p className="muted">Upload an .xlsx or .csv with the columns <b>Room</b> and <b>Capacity</b>. Optional <b>Building</b> and <b>Floor</b> columns are supported; otherwise the selected default building and a guessed floor are used (101 = 1st floor, B01 = Ground). Custom floor names are added automatically. Existing rooms with the same name in that building are updated. Imported rooms are set to Unassigned.</p>
      <input ref={input} type="file" accept=".xlsx,.xls,.csv" onChange={(e) => read(e.target.files?.[0])} />
      {rows && (
        <>
          {skipped > 0 && <p className="hint">{skipped} row(s) were skipped (missing room or capacity).</p>}
          <div className="scroll" style={{ marginTop: 10, maxHeight: '40vh' }}>
            <table>
              <thead><tr><th>Room</th><th>Building</th><th>Floor</th><th>Capacity</th></tr></thead>
              <tbody>{rows.map((r) => <tr key={`${r.building}|${r.name}`}><td>{r.name}</td><td>{r.building || buildings.find((b) => b.id === building)?.code}</td><td>{floorLabel(r.floor)}</td><td>{r.capacity}</td></tr>)}</tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}