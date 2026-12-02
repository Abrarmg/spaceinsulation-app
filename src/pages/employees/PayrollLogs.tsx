import React, { useMemo, useState } from 'react';
import { Button, Input } from '../../components/ui';
import { StatStrip } from '../../components/ui/list';
import { AlertTriangle, Calendar, Pencil } from 'lucide-react';
import type { TimeEntry, Profile } from './types';
import { ShiftEditor } from './ShiftEditor';
import { breakHours, formatBreak, paidHours } from './hours';

interface PayrollLogsProps {
  timeEntries: TimeEntry[];
  profiles: Profile[];
  loading: boolean;
  startDate: string;
  endDate: string;
  onDateChange: (start: string, end: string) => void;
  /** Reload time entries after the office edits someone's hours. */
  onEntriesChanged: () => void;
}

export const PayrollLogs: React.FC<PayrollLogsProps> = ({
  timeEntries,
  profiles,
  loading,
  startDate,
  endDate,
  onDateChange,
  onEntriesChanged
}) => {
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);

  const payrollData = useMemo(() => {
    // Group time entries by worker
    const workerStats: Record<string, {
      workerId: string,
      openShifts: number,
      name: string, 
      rate: number, 
      totalHours: number, 
      breakHours: number,
      regularHours: number, 
      overtimeHours: number,
      grossPay: number
    }> = {};

    timeEntries.forEach(entry => {
      const workerId = entry.worker_id;

      if (!workerStats[workerId]) {
        const profile = profiles.find(p => p.id === workerId);
        workerStats[workerId] = {
          workerId,
          openShifts: 0,
          name: entry.profiles?.full_name || profile?.full_name || 'Unknown',
          rate: profile?.profile_wages?.hourly_rate || 0,
          totalHours: 0,
          breakHours: 0,
          regularHours: 0,
          overtimeHours: 0,
          grossPay: 0
        };
      }

      // A shift with no clock-out doesn't count yet; it's flagged so the office can fix it.
      if (!entry.clock_out) {
        workerStats[workerId].openShifts += 1;
        return;
      }

      // Paid time: the shift minus its breaks.
      workerStats[workerId].totalHours += paidHours(entry);
      workerStats[workerId].breakHours += breakHours(entry);
    });

    let overallTotalHours = 0;
    let overallTotalPay = 0;
    let overallRegHours = 0;
    let overallOTHours = 0;

    const rows = Object.values(workerStats).map(stat => {
      // Very basic OT calc: anything over 80 hours in period is OT (assuming 2 week period). 
      // But standard is 40 per week. For simplicity in this demo, let's just do a 40 hr threshold if date range is ~1 week, or just show total if it's dynamic.
      // We will do a generic calculation: if totalHours > 40, overtime is totalHours - 40.
      
      const isTwoWeeks = (new Date(endDate).getTime() - new Date(startDate).getTime()) / (1000*60*60*24) > 10;
      const otThreshold = isTwoWeeks ? 80 : 40;

      if (stat.totalHours > otThreshold) {
        stat.regularHours = otThreshold;
        stat.overtimeHours = stat.totalHours - otThreshold;
      } else {
        stat.regularHours = stat.totalHours;
        stat.overtimeHours = 0;
      }

      const regPay = stat.regularHours * stat.rate;
      const otPay = stat.overtimeHours * (stat.rate * 1.5);
      stat.grossPay = regPay + otPay;

      overallTotalHours += stat.totalHours;
      overallRegHours += stat.regularHours;
      overallOTHours += stat.overtimeHours;
      overallTotalPay += stat.grossPay;

      return stat;
    });

    return {
      rows: rows.sort((a,b) => b.totalHours - a.totalHours),
      summary: {
        totalHours: overallTotalHours.toFixed(1),
        totalPay: overallTotalPay.toFixed(2),
        regHours: overallRegHours.toFixed(1),
        otHours: overallOTHours.toFixed(1)
      }
    };
  }, [timeEntries, profiles, startDate, endDate]);

  if (loading) {
    return (
      <div className="bg-white rounded-xl shadow-card border border-line p-10 flex justify-center items-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand"></div>
      </div>
    );
  }

  return (
    <div className="space-y-4 md:space-y-5">
      
      {/* Pay period */}
      <div className="bg-white rounded-xl p-4 border border-line shadow-card flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="m-0 text-base font-semibold text-navy">Pay period</h3>
          <p className="m-0 text-xs text-muted">Hours and pay are worked out from clock-ins in this range, minus breaks.</p>
        </div>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          <Input type="date" value={startDate} onChange={e => onDateChange(e.target.value, endDate)} aria-label="Start date" />
          <span className="text-muted text-sm">to</span>
          <Input type="date" value={endDate} onChange={e => onDateChange(startDate, e.target.value)} aria-label="End date" />
        </div>
      </div>

      {payrollData.rows.some(r => r.openShifts > 0) && (
        <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
          <div className="flex items-start gap-2 flex-1 text-sm text-amber-900">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <span>
              <strong>Not clocked out:</strong>{' '}
              {payrollData.rows.filter(r => r.openShifts > 0).map(r => r.name).join(', ')}. Their open shift isn't counted in payroll until a clock-out time is added.
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {payrollData.rows.filter(r => r.openShifts > 0).map(r => (
              <Button key={r.workerId} size="sm" onClick={() => setEditing({ id: r.workerId, name: r.name })}>
                Fix {r.name.split(' ')[0]}
              </Button>
            ))}
          </div>
        </div>
      )}

      <StatStrip
        items={[
          { label: 'Total payroll', value: `$${payrollData.summary.totalPay}`, tone: 'green' },
          { label: 'Total hours', value: payrollData.summary.totalHours },
          { label: 'Regular hours', value: payrollData.summary.regHours },
          { label: 'Overtime hours', value: payrollData.summary.otHours, tone: Number(payrollData.summary.otHours) > 0 ? 'amber' : 'default' },
        ]}
      />

      {/* Desktop Table View */}
      <div className="hidden md:block bg-white rounded-xl border border-line shadow-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[800px]">
            <thead>
              <tr className="bg-canvas border-b border-line">
                <th className="py-4 px-6 text-2xs font-bold text-muted uppercase tracking-wide">Employee</th>
                <th className="py-4 px-6 text-2xs font-bold text-muted uppercase tracking-wide text-right">Reg. Hours</th>
                <th className="py-4 px-6 text-2xs font-bold text-muted uppercase tracking-wide text-right">OT Hours</th>
                <th className="py-4 px-6 text-2xs font-bold text-muted uppercase tracking-wide text-right">Rate</th>
                <th className="py-4 px-6 text-2xs font-bold text-muted uppercase tracking-wide text-right">Gross Pay</th>
                <th className="py-4 px-6 text-2xs font-bold text-muted uppercase tracking-wide text-center">Status</th>
                <th className="py-4 px-4"><span className="sr-only">Edit</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {payrollData.rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center">
                    <div className="flex flex-col items-center justify-center text-subtle">
                      <Calendar size={32} className="mb-2 opacity-50" />
                      <p className="text-sm font-semibold">No payroll data found for this period.</p>
                    </div>
                  </td>
                </tr>
              ) : (
                payrollData.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-canvas transition-colors">
                    <td className="py-4 px-6">
                      <div className="text-sm font-bold text-navy">{row.name}</div>
                      {row.breakHours > 0 && (
                        <div className="text-xs text-muted">{formatBreak(row.breakHours)} of breaks taken off</div>
                      )}
                    </td>
                    <td className="py-4 px-6 text-right">
                      <div className="text-sm font-semibold text-navy">{row.regularHours.toFixed(1)}</div>
                    </td>
                    <td className="py-4 px-6 text-right">
                      <div className={`text-sm font-semibold ${row.overtimeHours > 0 ? 'text-[#D97706]' : 'text-subtle'}`}>
                        {row.overtimeHours.toFixed(1)}
                      </div>
                    </td>
                    <td className="py-4 px-6 text-right">
                      <div className="text-sm font-semibold text-muted">${row.rate.toFixed(2)}</div>
                    </td>
                    <td className="py-4 px-6 text-right">
                      <div className="text-sm font-bold text-navy">${row.grossPay.toFixed(2)}</div>
                    </td>
                    <td className="py-4 px-6 text-center">
                      {row.openShifts > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-2xs font-bold uppercase tracking-wider bg-amber-50 text-amber-800 border border-amber-200">
                          <AlertTriangle size={11} /> Not clocked out
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-2xs font-bold uppercase tracking-wider bg-mist text-muted border border-line">
                          Pending
                        </span>
                      )}
                    </td>
                    <td className="py-4 px-4 text-right">
                      <Button variant="secondary" size="sm" icon={Pencil} onClick={() => setEditing({ id: row.workerId, name: row.name })}>
                        Edit hours
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mobile Card View */}
      <div className="md:hidden flex flex-col gap-4">
        {payrollData.rows.length === 0 ? (
          <div className="bg-white rounded-xl border border-line shadow-card py-12 text-center flex flex-col items-center justify-center text-subtle">
            <Calendar size={32} className="mb-2 opacity-50" />
            <p className="text-sm font-semibold">No payroll data found for this period.</p>
          </div>
        ) : (
          payrollData.rows.map((row, idx) => (
            <div key={idx} className="bg-white rounded-xl border border-line shadow-card p-4 flex flex-col gap-3">
              <div className="flex items-start justify-between border-b border-mist pb-3">
                <div>
                  <div className="text-sm font-bold text-navy">{row.name}</div>
                  {row.breakHours > 0 && (
                    <div className="text-xs text-muted">{formatBreak(row.breakHours)} of breaks taken off</div>
                  )}
                </div>
                {row.openShifts > 0 ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-2xs font-bold uppercase tracking-wider bg-amber-50 text-amber-800 border border-amber-200">
                    <AlertTriangle size={11} /> Not clocked out
                  </span>
                ) : (
                  <span className="inline-flex items-center px-2 py-0.5 rounded text-2xs font-bold uppercase tracking-wider bg-mist text-muted border border-line">
                    Pending
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-y-3 gap-x-4">
                <div>
                  <div className="text-2xs font-bold text-subtle uppercase tracking-wider mb-0.5">Reg. Hours</div>
                  <div className="text-sm font-semibold text-navy">{row.regularHours.toFixed(1)}</div>
                </div>
                <div>
                  <div className="text-2xs font-bold text-subtle uppercase tracking-wider mb-0.5">OT Hours</div>
                  <div className={`text-sm font-semibold ${row.overtimeHours > 0 ? 'text-[#D97706]' : 'text-subtle'}`}>
                    {row.overtimeHours.toFixed(1)}
                  </div>
                </div>
                <div>
                  <div className="text-2xs font-bold text-subtle uppercase tracking-wider mb-0.5">Rate</div>
                  <div className="text-sm font-semibold text-muted">${row.rate.toFixed(2)}/hr</div>
                </div>
                <div>
                  <div className="text-2xs font-bold text-subtle uppercase tracking-wider mb-0.5">Gross Pay</div>
                  <div className="text-sm font-bold text-navy">${row.grossPay.toFixed(2)}</div>
                </div>
              </div>
              <Button variant="secondary" block icon={Pencil} onClick={() => setEditing({ id: row.workerId, name: row.name })}>
                Edit hours
              </Button>
            </div>
          ))
        )}
      </div>

      <ShiftEditor
        open={!!editing}
        worker={editing}
        entries={editing ? timeEntries.filter(e => e.worker_id === editing.id) : []}
        onClose={() => setEditing(null)}
        onChanged={onEntriesChanged}
      />
    </div>
  );
};
