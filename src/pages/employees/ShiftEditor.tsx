import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Pencil, Plus, Trash2 } from 'lucide-react';
import { supabase } from '../../supabaseClient';
import { Button, Input, Sheet } from '../../components/ui';
import { addDaysToDate, appWallTimeToISO, partsInAppTz, todayLocal } from '../../utils/dates';
import type { TimeEntry } from './types';
import { breakHours, formatBreak, paidHours } from './hours';

/**
 * Office staff fix a worker's clock-ins: change the times (e.g. a forgotten
 * clock-out), finish a shift that's still running, add a missed shift or
 * remove a duplicate. All times are Eastern Time.
 */

interface ShiftEditorProps {
  open: boolean;
  worker: { id: string; name: string } | null;
  /** This worker's shifts in the pay period being viewed. */
  entries: TimeEntry[];
  onClose: () => void;
  /** Called after any change so the payroll totals reload. */
  onChanged: () => void;
}

interface Draft {
  date: string; // clock-in day, YYYY-MM-DD (Eastern)
  timeIn: string; // HH:MM
  timeOut: string; // HH:MM, '' = still clocked in
}

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (iso: string) => {
  const p = partsInAppTz(new Date(iso));
  return `${pad(p.hour)}:${pad(p.minute)}`;
};
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const hoursBetween = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 36e5;

/** Turns the form into timestamps. A clock-out earlier than the clock-in means the next day. */
const toTimes = (d: Draft): { clockIn: string; clockOut: string | null; nextDay: boolean } | { error: string } => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return { error: 'Pick the day of the shift.' };
  if (!/^\d{2}:\d{2}$/.test(d.timeIn)) return { error: 'Enter the clock-in time.' };
  const [ih, im] = d.timeIn.split(':').map(Number);
  const clockIn = appWallTimeToISO(d.date, ih, im);
  if (!d.timeOut) return { clockIn, clockOut: null, nextDay: false };
  const [oh, om] = d.timeOut.split(':').map(Number);
  const nextDay = oh * 60 + om <= ih * 60 + im;
  const clockOut = appWallTimeToISO(nextDay ? addDaysToDate(d.date, 1) : d.date, oh, om);
  const hours = hoursBetween(clockIn, clockOut);
  if (hours <= 0) return { error: 'The clock-out must be after the clock-in.' };
  if (hours > 20) return { error: 'That shift is over 20 hours. Check the times.' };
  return { clockIn, clockOut, nextDay };
};

const fromEntry = (e: TimeEntry): Draft => ({
  date: partsInAppTz(new Date(e.clock_in)).ymd,
  timeIn: hhmm(e.clock_in),
  timeOut: e.clock_out ? hhmm(e.clock_out) : '',
});

const ShiftForm: React.FC<{
  draft: Draft;
  onChange: (d: Draft) => void;
  onSave: () => void;
  onCancel: () => void;
  saving: boolean;
  saveLabel: string;
  allowRunning?: boolean;
}> = ({ draft, onChange, onSave, onCancel, saving, saveLabel, allowRunning }) => {
  const result = toTimes(draft);
  const preview =
    'error' in result
      ? null
      : result.clockOut
        ? `${hoursBetween(result.clockIn, result.clockOut).toFixed(2)} hours clocked${result.nextDay ? ' · ends the next day' : ''}`
        : 'Still clocked in';
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <label className="text-xs font-semibold text-ink-soft space-y-1">
          <span>Day</span>
          <Input type="date" value={draft.date} onChange={e => onChange({ ...draft, date: e.target.value })} />
        </label>
        <label className="text-xs font-semibold text-ink-soft space-y-1">
          <span>Clocked in</span>
          <Input type="time" value={draft.timeIn} onChange={e => onChange({ ...draft, timeIn: e.target.value })} />
        </label>
        <label className="text-xs font-semibold text-ink-soft space-y-1">
          <span>Clocked out</span>
          <Input type="time" value={draft.timeOut} onChange={e => onChange({ ...draft, timeOut: e.target.value })} />
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`text-xs font-semibold ${'error' in result ? 'text-red-700' : 'text-muted'}`}>
          {'error' in result ? result.error : preview}
          {!('error' in result) && !draft.timeOut && !allowRunning ? ' — add a clock-out time to count the hours' : ''}
        </span>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onCancel} disabled={saving}>Cancel</Button>
          <Button onClick={onSave} loading={saving} disabled={'error' in result}>{saveLabel}</Button>
        </div>
      </div>
    </div>
  );
};

export const ShiftEditor: React.FC<ShiftEditorProps> = ({ open, worker, entries, onClose, onChanged }) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setEditingId(null);
      setDraft(null);
      setAdding(false);
      setError(null);
    }
  }, [open]);

  const sorted = useMemo(
    () => [...entries].sort((a, b) => new Date(a.clock_in).getTime() - new Date(b.clock_in).getTime()),
    [entries]
  );
  // Paid time: each shift minus its breaks (same as payroll).
  const totalHours = sorted.reduce((sum, e) => sum + paidHours(e), 0);

  const startEdit = (e: TimeEntry) => {
    setAdding(false);
    setError(null);
    setEditingId(e.id);
    // A forgotten clock-out: suggest ending the shift 8 hours after it started.
    const d = fromEntry(e);
    if (!e.clock_out) {
      const end = new Date(new Date(e.clock_in).getTime() + 8 * 36e5).toISOString();
      d.timeOut = hhmm(end);
    }
    setDraft(d);
  };

  const startAdd = () => {
    setEditingId(null);
    setError(null);
    setAdding(true);
    setDraft({ date: todayLocal(), timeIn: '08:00', timeOut: '16:00' });
  };

  const finish = () => {
    setEditingId(null);
    setAdding(false);
    setDraft(null);
    onChanged();
  };

  // Close any break left open on a shift that now has a clock-out. It's marked
  // auto_closed so a forgotten break isn't subtracted from the worker's pay.
  const closeOpenBreaks = async (entryId: string, clockOut: string) => {
    await supabase
      .from('time_breaks')
      .update({ break_end: clockOut, auto_closed: true })
      .eq('time_entry_id', entryId)
      .is('break_end', null);
  };

  const saveEdit = async () => {
    if (!draft || !editingId) return;
    const t = toTimes(draft);
    if ('error' in t) return setError(t.error);
    setSaving(true);
    setError(null);
    const { data, error: err } = await supabase
      .from('time_entries')
      .update({ clock_in: t.clockIn, clock_out: t.clockOut })
      .eq('id', editingId)
      .select('id');
    if (!err && data && data.length > 0 && t.clockOut) await closeOpenBreaks(editingId, t.clockOut);
    setSaving(false);
    if (err || !data || data.length === 0) {
      return setError(err?.message || "This shift couldn't be changed. Only office staff can edit hours.");
    }
    finish();
  };

  const saveNew = async () => {
    if (!draft || !worker) return;
    const t = toTimes(draft);
    if ('error' in t) return setError(t.error);
    if (!t.clockOut) return setError('Add a clock-out time for the new shift.');
    setSaving(true);
    setError(null);
    const { error: err } = await supabase
      .from('time_entries')
      .insert({ worker_id: worker.id, clock_in: t.clockIn, clock_out: t.clockOut });
    setSaving(false);
    if (err) return setError(err.message);
    finish();
  };

  const remove = async (e: TimeEntry) => {
    const label = `${fmtDay(e.clock_in)}, ${fmtTime(e.clock_in)}${e.clock_out ? ` – ${fmtTime(e.clock_out)}` : ''}`;
    if (!window.confirm(`Delete the shift on ${label}? Its hours will be removed from payroll.`)) return;
    setError(null);
    const { error: err } = await supabase.from('time_entries').delete().eq('id', e.id);
    if (err) return setError(err.message);
    finish();
  };

  return (
    <Sheet
      open={open && !!worker}
      onClose={onClose}
      size="lg"
      title={worker ? `${worker.name} — hours` : 'Hours'}
      description="Fix clock-in and clock-out times. Changes update payroll straight away."
    >
      <div className="space-y-3">
        {error && (
          <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800 font-semibold">
            {error}
          </div>
        )}

        {sorted.length === 0 && !adding && (
          <p className="text-sm text-muted py-4 text-center">No clock-ins in this pay period.</p>
        )}

        <ul className="divide-y divide-line border border-line rounded-xl overflow-hidden">
          {sorted.map(e => {
            const running = !e.clock_out;
            return (
              <li key={e.id} className={`p-3 ${running ? 'bg-amber-50/60' : 'bg-white'}`}>
                {editingId === e.id && draft ? (
                  <ShiftForm
                    draft={draft}
                    onChange={setDraft}
                    onSave={saveEdit}
                    onCancel={() => setEditingId(null)}
                    saving={saving}
                    saveLabel="Save shift"
                    allowRunning
                  />
                ) : (
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-navy">{fmtDay(e.clock_in)}</div>
                      <div className="text-sm text-ink-soft">
                        {fmtTime(e.clock_in)} →{' '}
                        {running ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                            <AlertTriangle size={13} /> Still clocked in
                          </span>
                        ) : (
                          fmtTime(e.clock_out!)
                        )}
                      </div>
                    </div>
                    <div className="text-right min-w-16">
                      <div className="text-sm font-bold text-navy tabular-nums">
                        {running ? '—' : `${paidHours(e).toFixed(2)}h`}
                      </div>
                      {!running && breakHours(e) > 0 && (
                        <div className="text-2xs text-muted whitespace-nowrap">after {formatBreak(breakHours(e))} break</div>
                      )}
                    </div>
                    <Button variant={running ? 'primary' : 'secondary'} size="sm" icon={Pencil} onClick={() => startEdit(e)}>
                      {running ? 'Clock out' : 'Edit'}
                    </Button>
                    <button
                      type="button"
                      onClick={() => remove(e)}
                      aria-label="Delete shift"
                      className="w-9 h-9 flex items-center justify-center rounded-lg text-subtle hover:text-red-600 hover:bg-red-50 border-none bg-transparent cursor-pointer"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                )}
              </li>
            );
          })}
          {adding && draft && (
            <li className="p-3 bg-canvas">
              <div className="text-sm font-semibold text-navy mb-2">New shift</div>
              <ShiftForm
                draft={draft}
                onChange={setDraft}
                onSave={saveNew}
                onCancel={() => setAdding(false)}
                saving={saving}
                saveLabel="Add shift"
              />
            </li>
          )}
        </ul>

        <div className="flex items-center justify-between pt-1">
          <Button variant="secondary" icon={Plus} onClick={startAdd} disabled={adding}>
            Add a missed shift
          </Button>
          <span className="text-sm text-muted">
            Total: <span className="font-bold text-navy">{totalHours.toFixed(2)} hours</span>
          </span>
        </div>
      </div>
    </Sheet>
  );
};
