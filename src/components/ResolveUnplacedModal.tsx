import { useEffect, useState } from 'react';
import { api, floorLabel } from '../lib/api';
import { Badge, Modal, useUi } from './ui';
import Icon from './icons';

export default function ResolveUnplacedModal({ schedule, onClose, onDone }: { schedule: any; onClose: () => void; onDone: () => void }) {
  const ui = useUi();
  const [rooms, setRooms] = useState<any[] | null>(null);
  const [room, setRoom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [used, setUsed] = useState<Set<string>>(new Set());
  useEffect(() => {
    api.list('schedules').then((all: any[]) => setUsed(new Set(all.filter((x) => x.period_id === schedule.period_id && x.section_id === schedule.section_id && x.room_id).map((x) => x.room_id)))).catch(() => {});
  }, []);
  useEffect(() => {
    api.list('rooms').then((r) => {
      const sorted = [...r].sort((a, b) => b.capacity - a.capacity || a.name.localeCompare(b.name, undefined, { numeric: true }));
      setRooms(sorted); setRoom(sorted[0]?.id || '');
    }).catch((e) => { setError(e.message); setRooms([]); });
  }, []);
  const resolve = async () => {
    const selected = rooms?.find((r) => r.id === room);
    if (!selected) return;
    if (selected.capacity < schedule.section?.student_count) {
      const yes = await ui.confirm({ title: 'Room is too small',
        message: `Room ${selected.name} holds ${selected.capacity} but the section has ${schedule.section.student_count} students. Use anyway?`,
        confirmLabel: 'Use anyway', danger: true });
      if (!yes) return;
    }
    setBusy(true); setError('');
    try {
      const result: any = await api.action('resolve_unplaced', { schedule_id: schedule.id, room_id: room });
      ui.toast.success(`${result.placed} exam(s) placed in ${selected.name}`); onDone(); onClose();
    } catch (e: any) { setError(e.message); }
    setBusy(false);
  };
  return <Modal title="Resolve unplaced exams" onClose={onClose} footer={<>
    <button className="ghost" onClick={onClose}>Cancel</button>
    <button disabled={busy || !room || !rooms?.length} onClick={resolve}>{busy ? 'Placing…' : 'Place in selected room'}</button>
  </>}>
    <p className="muted" style={{ marginTop: 0 }}>Choose a room for the remaining unplaced subjects. Largest rooms appear first. Any assigned room will be used even if it is below the section size.</p>
    {error && <div className="alert error">{error}</div>}
    {rooms === null ? <p className="muted">Loading rooms…</p> : !rooms.length ? <p className="muted">No rooms are available. Add a room first.</p> :
      <>
      {rooms.length > 0 && rooms.every((r) => r.capacity < (schedule.section?.student_count || 0)) && <div className="alert warn"><Icon name="alert" size={14} /> No free room can hold this section. You can still pick one; you will be asked to confirm the override.</div>}
      <div className="plist room-options">{rooms.map((r) => {
        const fits = r.capacity >= (schedule.section?.student_count || 0);
        return <label key={r.id} className={`pick ${room === r.id ? 'on' : ''} ${fits ? '' : 'over'}`}>
          <input type="radio" name="resolve-room" checked={room === r.id} onChange={() => setRoom(r.id)} />
          <span>{r.building?.code ? `${r.building.code} · ` : ''}{r.name} {room === r.id && <Badge tone="green">Selected</Badge>} {used.has(r.id) && <Badge tone="blue"><Icon name="door" size={12} /> Used by this section</Badge>}</span>
          <span className="muted">{floorLabel(r.floor)} · capacity {r.capacity}</span>
          {!fits && <Badge tone="amber"><Icon name="alert" size={12} /> Override: too small</Badge>}
        </label>;
      })}</div></>}
  </Modal>;
}
