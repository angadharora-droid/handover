import { useEffect, useState } from 'react';
import { AlertTriangle, Info, Check, ClipboardList, Download, LockOpen } from 'lucide-react';
import {
  useChecklist,
  useEntries,
  useFinalSignoff,
  useFinalise,
  useUnlockFinal,
  useHandover,
  useCustomItems,
  useUsers,
} from '../lib/queries';
import { getItems, isImmediateAction, buildNameLookup } from '../lib/checklist';
import { STATUS_LABEL, STATUS_SECTION, STATUS_COLOR } from '../lib/statusStyles';
import { useAuth } from '../context/AuthContext';
import { formatDateTime } from '../lib/format';
import { downloadSignoffReport } from '../lib/signoffReport';
import { apiError } from '../lib/api';
import { PageHeader, LoadingScreen, EmptyState } from '../components/ui';
import { ErrorBox } from './Home';

// Accepted / dropped items are not Hariganga's outstanding scope.
const HGA_SCOPE = new Set(['pending-install', 'docs-pending', 'damaged', 'phase2', 'next-visit']);

function collect(checklist, entries, keywords, customItems) {
  const nameLookup = {};
  Object.keys(checklist).forEach((area) => {
    getItems(checklist, area).forEach((it) => {
      nameLookup[`${area}::${it.id}`] = it.name;
    });
  });
  (customItems || []).forEach((c) => {
    nameLookup[`${c.area}::${c.id}`] = c.name;
  });

  const byStatus = {};
  const immediate = [];
  (entries || []).forEach((e) => {
    if (!e.status) return;
    const rec = { ...e, item: nameLookup[`${e.area}::${e.itemId}`] || e.itemId };
    (byStatus[e.status] ||= []).push(rec);
    if (e.remarks && isImmediateAction(e.remarks, keywords)) immediate.push(rec);
  });
  return { byStatus, immediate };
}

// Group the entries for the report two ways, so either layout can be exported:
//  - statuses: status (accepted, pending-install, …) -> area -> items
//  - areas:    area -> status -> items (the area-wise report)
// Areas follow the checklist's canonical order and statuses follow statusOrder,
// with any unexpected extras appended at the end.
function collectReportGroups(checklist, entries, keywords, customItems, statusOrder) {
  const nameLookup = buildNameLookup(checklist, customItems);

  const areaOrder = Object.keys(checklist);
  const areaIndex = {};
  areaOrder.forEach((a, i) => {
    areaIndex[a] = i;
  });
  const statusIndex = {};
  (statusOrder || []).forEach((s, i) => {
    statusIndex[s] = i;
  });

  const byStatus = {}; // status -> area -> items
  const byArea = {}; // area -> status -> items
  const immediate = [];
  (entries || []).forEach((e) => {
    if (!e.status) return;
    const rec = { ...e, item: nameLookup[`${e.area}::${e.itemId}`] || e.itemId };
    ((byStatus[e.status] ||= {})[e.area] ||= []).push(rec);
    ((byArea[e.area] ||= {})[e.status] ||= []).push(rec);
    if (e.remarks && isImmediateAction(e.remarks, keywords)) immediate.push(rec);
  });

  const sortItems = (list) =>
    list.slice().sort((a, b) => {
      const ra = a.room || '';
      const rb = b.room || '';
      if (ra !== rb) return ra.localeCompare(rb, undefined, { numeric: true });
      return String(a.itemId).localeCompare(String(b.itemId), undefined, { numeric: true });
    });
  const byAreaOrder = (a, b) =>
    (areaIndex[a] ?? 999) - (areaIndex[b] ?? 999) || a.localeCompare(b);
  const byStatusOrder = (a, b) =>
    (statusIndex[a] ?? 999) - (statusIndex[b] ?? 999) || a.localeCompare(b);

  const statuses = Object.keys(byStatus)
    .sort(byStatusOrder)
    .map((status) => {
      const areas = Object.keys(byStatus[status])
        .sort(byAreaOrder)
        .map((area) => ({ area, items: sortItems(byStatus[status][area]) }));
      const count = areas.reduce((n, a) => n + a.items.length, 0);
      return { status, areas, count };
    });

  const areas = Object.keys(byArea)
    .sort(byAreaOrder)
    .map((area) => {
      const groups = Object.keys(byArea[area])
        .sort(byStatusOrder)
        .map((status) => ({ status, items: sortItems(byArea[area][status]) }));
      const count = groups.reduce((n, g) => n + g.items.length, 0);
      return { area, statuses: groups, count };
    });

  return { statuses, areas, immediate };
}

// Keep only entries last updated within [from, to] (inclusive, local time),
// limited to the chosen user, statuses and areas. Empty bounds = unbounded; an
// empty status/area list = every status/area.
function filterEntries(entries, { from, to, userId, statuses, areas }) {
  const start = from ? new Date(`${from}T00:00:00`) : null;
  const end = to ? new Date(`${to}T23:59:59.999`) : null;
  const statusSet = statuses && statuses.length ? new Set(statuses) : null;
  const areaSet = areas && areas.length ? new Set(areas) : null;
  return (entries || []).filter((e) => {
    if (statusSet && !statusSet.has(e.status)) return false;
    if (areaSet && !areaSet.has(e.area)) return false;
    if (userId && String(e.updatedBy || '') !== String(userId)) return false;
    if (start || end) {
      const t = e.updatedAt ? new Date(e.updatedAt) : null;
      if (!t || Number.isNaN(t.getTime())) return false;
      if (start && t < start) return false;
      if (end && t > end) return false;
    }
    return true;
  });
}

function formatDay(value) {
  const d = new Date(`${value}T00:00:00`);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

// Today's local date as a YYYY-MM-DD string (matches the <input type="date"> value).
function todayStr() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

// A small pill-style single-choice control (report type, report layout).
function Segmented({ label, value, onChange, options }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs font-medium text-stone-500">{label}</span>
      <div
        role="radiogroup"
        aria-label={label}
        className="inline-flex rounded-full border border-stone-200 p-0.5"
      >
        {options.map((opt) => {
          const on = value === opt.val;
          return (
            <button
              key={opt.val}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(opt.val)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                on ? 'bg-maroon text-white' : 'text-stone-600 hover:text-maroon'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// A checkbox group for the report filters. Nothing ticked means "no
// restriction", which is why the empty state reads as "All … included" rather
// than as an empty selection.
function CheckboxFilter({ label, options, selected, onChange, allLabel }) {
  const none = selected.length === 0;
  const allValues = options.map((o) => o.val);

  const toggle = (val) =>
    onChange(selected.includes(val) ? selected.filter((v) => v !== val) : [...selected, val]);

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="input-label mb-0">{label}</span>
        <button
          type="button"
          onClick={() => onChange(none ? allValues : [])}
          className="text-[11px] font-medium text-maroon hover:underline"
        >
          {none ? 'Select all' : 'Clear'}
        </button>
      </div>
      <div className="max-h-44 overflow-y-auto rounded-lg border border-stone-300 bg-white p-2.5">
        <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
          {options.map((o) => (
            <label
              key={o.val}
              className="flex cursor-pointer items-center gap-2 text-xs text-stone-700"
            >
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0 cursor-pointer accent-[#6f0e13]"
                checked={selected.includes(o.val)}
                onChange={() => toggle(o.val)}
              />
              {o.color && (
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: o.color }} />
              )}
              <span className="truncate">{o.label}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="mt-1 text-[11px] text-stone-500">
        {none ? `${allLabel} included` : `${selected.length} of ${options.length} selected`}
      </div>
    </div>
  );
}

function RowLine({ rec }) {
  return (
    <div className="py-2.5">
      <div className="flex flex-wrap items-baseline gap-x-1.5 text-xs">
        <span className="font-semibold text-ink">
          {rec.area}
          {rec.room ? ` · Room ${rec.room}` : ''}
        </span>
        <span className="text-stone-300">—</span>
        <span className="text-stone-600">{rec.item}</span>
      </div>
      {rec.remarks && <div className="mt-0.5 text-xs italic text-stone-500">“{rec.remarks}”</div>}
      {rec.updatedAt && (
        <div className="mt-0.5 text-[10px] text-stone-400">{formatDateTime(rec.updatedAt)}</div>
      )}
    </div>
  );
}

export default function Signoff() {
  const { data: cl, isLoading: l1, error: e1 } = useChecklist();
  const { data: entries, isLoading: l2, error: e2 } = useEntries();
  const { data: finalData } = useFinalSignoff();
  const { data: handover } = useHandover();
  const { data: customItems } = useCustomItems();
  const finalise = useFinalise();
  const unlock = useUnlockFinal();
  const { user } = useAuth();

  const isAdmin = user?.role === 'admin';
  const { data: users } = useUsers({ enabled: isAdmin });

  const finalised = !!handover?.finalised;
  const existing = finalData?.finalSignoff;
  const isViewer = user?.role === 'viewer';

  const [hga, setHga] = useState({ name: '', designation: '' });
  const [cph, setCph] = useState({ name: '', designation: '' });
  const [formError, setFormError] = useState('');
  const [touched, setTouched] = useState(false);

  // Report type:
  //  - 'current': where every item stands now — its latest status, whoever set
  //    it and whenever. Only the status/area filters apply.
  //  - 'changes': only the items updated within the chosen dates. Non-admins are
  //    locked to their own entries; admins may pick any user (or all). Empty
  //    date bounds mean "all dates".
  const [reportMode, setReportMode] = useState('current');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [reportUserId, setReportUserId] = useState('');
  // Statuses / areas to include; empty = everything.
  const [reportStatuses, setReportStatuses] = useState([]);
  const [reportAreas, setReportAreas] = useState([]);
  // Report layout: 'status' (status -> area) or 'area' (area-wise: area -> status).
  const [reportGroupBy, setReportGroupBy] = useState('status');

  // Prefill from the existing record or the logged-in user (once).
  useEffect(() => {
    if (touched) return;
    if (existing) {
      setHga({ name: existing.hariganga?.name || '', designation: existing.hariganga?.designation || '' });
      setCph({ name: existing.cph?.name || '', designation: existing.cph?.designation || '' });
    } else if (user) {
      if (user.role === 'hariganga' || user.role === 'admin') {
        setHga((p) => (p.name ? p : { name: user.name, designation: user.designation || '' }));
      }
      if (user.role === 'cph' || user.role === 'admin') {
        setCph((p) => (p.name ? p : { name: user.name, designation: user.designation || '' }));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existing, user]);

  if (l1 || l2) return <LoadingScreen />;
  if (e1 || e2) return <ErrorBox error={e1 || e2} />;

  const checklist = cl.checklist;
  const { byStatus, immediate } = collect(checklist, entries, cl.immediateKeywords, customItems);
  const nextVisit = byStatus['next-visit'] || [];
  const hasAny = Object.values(byStatus).some((l) => l.length);

  const currentMode = reportMode === 'current';
  const hasReportFilters =
    reportStatuses.length > 0 ||
    reportAreas.length > 0 ||
    (!currentMode && !!(fromDate || toDate || reportUserId));

  const onDownload = () => {
    // Current status: every entry's latest status, whoever set it and whenever.
    // Changes: only entries updated within the dates; non-admins always export
    // their own work, admins choose (blank = everyone).
    const filtered = filterEntries(
      entries,
      currentMode
        ? { statuses: reportStatuses, areas: reportAreas }
        : {
            from: fromDate,
            to: toDate,
            userId: isAdmin ? reportUserId : user?.id,
            statuses: reportStatuses,
            areas: reportAreas,
          }
    );
    const {
      statuses: repStatuses,
      areas: repAreas,
      immediate: repImmediate,
    } = collectReportGroups(checklist, filtered, cl.immediateKeywords, customItems, cl.statusOrder);

    // Keep the chosen statuses/areas in the checklist's canonical order so the
    // heading reads the same way the sheet itself is ordered.
    const statusLabel = reportStatuses.length
      ? cl.statusOrder
          .filter((s) => reportStatuses.includes(s))
          .map((s) => STATUS_LABEL[s] || s)
          .join(', ')
      : 'All statuses';

    const areaLabel = reportAreas.length
      ? Object.keys(checklist)
          .filter((a) => reportAreas.includes(a))
          .join(', ')
      : 'All areas';

    let filterSummary;
    if (currentMode) {
      // Today's date goes into the title, so the saved PDF says which day the
      // snapshot was taken.
      filterSummary = { mode: 'current', dateLabel: formatDay(todayStr()), statusLabel, areaLabel };
    } else {
      // "Updated on" for a single day, "Updated" otherwise, so the heading reads
      // as "items changed in this window" rather than as the status on a date.
      let dateLabel = 'All dates';
      let dateHeading = 'Updated';
      if (fromDate && toDate) {
        if (fromDate === toDate) {
          dateLabel = formatDay(fromDate);
          dateHeading = 'Updated on';
        } else {
          dateLabel = `${formatDay(fromDate)} – ${formatDay(toDate)}`;
        }
      } else if (fromDate) dateLabel = `From ${formatDay(fromDate)}`;
      else if (toDate) dateLabel = `Up to ${formatDay(toDate)}`;

      let userLabel = 'All users';
      if (!isAdmin) userLabel = user?.name || 'Your entries';
      else if (reportUserId) {
        userLabel =
          (users || []).find((u) => String(u.id) === String(reportUserId))?.name || 'Selected user';
      }

      filterSummary = { mode: 'changes', dateLabel, dateHeading, userLabel, statusLabel, areaLabel };
    }

    downloadSignoffReport({
      handover,
      groupBy: reportGroupBy,
      statuses: repStatuses,
      areas: repAreas,
      immediate: repImmediate,
      existing,
      finalised,
      filterSummary,
      generatedAt: formatDateTime(new Date()),
    });
  };

  const onFinalise = async () => {
    setFormError('');
    if (!hga.name.trim() || !cph.name.trim()) {
      setFormError('Please fill in both signatory names before finalising.');
      return;
    }
    try {
      await finalise.mutateAsync({ hariganga: hga, cph });
    } catch (err) {
      setFormError(apiError(err, 'Could not finalise'));
    }
  };

  const onUnlock = async () => {
    setFormError('');
    if (
      !confirm(
        'Unlock the finalised record? The checklist becomes editable again and the record will need to be finalised once more.'
      )
    ) {
      return;
    }
    try {
      await unlock.mutateAsync();
    } catch (err) {
      setFormError(apiError(err, 'Could not unlock the record'));
    }
  };

  return (
    <div>
      <PageHeader title="Visit Sign-Off Sheet" subtitle="Centre Point Amravati · Official Record" />

      <div className="space-y-4">
        {/* Download report */}
        <div className="card p-5">
          <div className="text-sm font-semibold text-ink">Download Report</div>
          <p className="mb-4 mt-0.5 text-xs text-stone-500">
            Export the sign-off sheet as a printable PDF, grouped by status or area-wise (one
            section per area).
          </p>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <Segmented
              label="Report"
              value={reportMode}
              onChange={setReportMode}
              options={[
                { val: 'current', label: 'Current status' },
                { val: 'changes', label: 'Changes by date' },
              ]}
            />
            <Segmented
              label="Group by"
              value={reportGroupBy}
              onChange={setReportGroupBy}
              options={[
                { val: 'status', label: 'Status' },
                { val: 'area', label: 'Area' },
              ]}
            />
          </div>
          <div className="mb-4 flex items-start gap-2 rounded-lg bg-stone-50 px-3 py-2 text-xs text-stone-600">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
            <span>
              {currentMode
                ? 'Where every item stands right now: its latest status, whoever set it and whenever. Tick statuses and areas to narrow it, or leave them blank for the full record.'
                : isAdmin
                  ? 'Only the items updated within the dates you pick, each shown with the status it has now. Narrow it by user, status and area, or leave them blank.'
                  : 'Only the items you updated within the dates you pick, each shown with the status it has now. Narrow it by status and area, or leave them blank.'}
            </span>
          </div>

          {/* Date range + user — only for the "Changes by date" report. */}
          {!currentMode && (
            <div className="mb-4">
              {(() => {
                const today = todayStr();
                const isToday = fromDate === today && toDate === today;
                return (
                  <button
                    type="button"
                    onClick={() => {
                      setFromDate(today);
                      setToDate(today);
                    }}
                    className={`mb-3 rounded-full border px-3 py-1 text-xs font-medium transition ${
                      isToday
                        ? 'border-maroon bg-maroon text-white'
                        : 'border-stone-200 text-stone-600 hover:border-maroon/40 hover:text-maroon'
                    }`}
                  >
                    Today
                  </button>
                );
              })()}
              <div className="grid items-end gap-4 sm:grid-cols-3">
                <div>
                  <div className="input-label">From date</div>
                  <input
                    type="date"
                    className="field"
                    value={fromDate}
                    max={toDate || undefined}
                    onChange={(e) => setFromDate(e.target.value)}
                  />
                </div>
                <div>
                  <div className="input-label">To date</div>
                  <input
                    type="date"
                    className="field"
                    value={toDate}
                    min={fromDate || undefined}
                    onChange={(e) => setToDate(e.target.value)}
                  />
                </div>
                {isAdmin ? (
                  <div>
                    <div className="input-label">User</div>
                    <select
                      className="field"
                      value={reportUserId}
                      onChange={(e) => setReportUserId(e.target.value)}
                    >
                      <option value="">All users</option>
                      {(users || []).map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <div className="input-label">User</div>
                    <input
                      className="field bg-stone-50 text-stone-500"
                      value={user?.name || ''}
                      disabled
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Status + area filters — nothing ticked means everything is included. */}
          <div className="grid gap-4 sm:grid-cols-2">
            <CheckboxFilter
              label="Statuses"
              allLabel="All statuses"
              selected={reportStatuses}
              onChange={setReportStatuses}
              options={cl.statusOrder.map((sv) => ({
                val: sv,
                label: STATUS_LABEL[sv] || sv,
                color: STATUS_COLOR[sv],
              }))}
            />
            <CheckboxFilter
              label="Areas"
              allLabel="All areas"
              selected={reportAreas}
              onChange={setReportAreas}
              options={Object.keys(checklist).map((a) => ({ val: a, label: a }))}
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            {hasReportFilters ? (
              <button
                onClick={() => {
                  setFromDate('');
                  setToDate('');
                  setReportUserId('');
                  setReportStatuses([]);
                  setReportAreas([]);
                }}
                className="text-xs font-medium text-maroon hover:underline"
              >
                Clear filters
              </button>
            ) : (
              <span />
            )}
            <button onClick={onDownload} className="btn btn-primary">
              <Download className="h-4 w-4" /> Download
            </button>
          </div>
        </div>

        {/* Immediate actions */}
        {immediate.length > 0 && (
          <div className="overflow-hidden rounded-2xl border border-maroon/20 bg-maroon-light">
            <div className="flex items-center gap-2 border-b border-maroon/10 px-4 py-3 text-sm font-semibold text-maroon">
              <AlertTriangle className="h-4 w-4" />
              Immediate Action Needed by Hariganga
              <span className="badge bg-maroon text-white">{immediate.length}</span>
            </div>
            <div className="divide-y divide-maroon/10 px-4">
              {immediate.map((rec, i) => (
                <div key={i} className="py-2.5 text-xs">
                  <span className="font-semibold text-maroon">
                    {i + 1}. {rec.area}
                    {rec.room ? ` · Room ${rec.room}` : ''}
                  </span>
                  <span className="text-ink"> — {rec.item}</span>
                  <div className="mt-0.5 italic text-stone-600">{rec.remarks}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {!hasAny && (
          <EmptyState
            icon={ClipboardList}
            title="Nothing recorded yet"
            description="Set statuses on the checklist items and they'll be grouped here for sign-off."
          />
        )}

        {/* Status sections */}
        {cl.statusOrder.map((sv) => {
          const list = byStatus[sv] || [];
          if (!list.length) return null;
          const section = STATUS_SECTION[sv] || {};
          const isHga = HGA_SCOPE.has(sv);
          return (
            <div key={sv} className="card overflow-hidden">
              <div
                className="flex items-center justify-between px-4 py-3"
                style={{ background: section.bg }}
              >
                <div
                  className="flex items-center gap-2 text-sm font-semibold"
                  style={{ color: STATUS_COLOR[sv] }}
                >
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: STATUS_COLOR[sv] }} />
                  {STATUS_LABEL[sv]}
                  <span
                    className="badge"
                    style={{ background: 'rgba(255,255,255,0.65)', color: STATUS_COLOR[sv] }}
                  >
                    {list.length}
                  </span>
                </div>
                {isHga && <span className="badge bg-maroon text-white">Hariganga Scope</span>}
              </div>
              <div className="divide-y divide-stone-100 px-4">
                {list.map((rec, i) => (
                  <RowLine key={i} rec={rec} />
                ))}
              </div>
            </div>
          );
        })}

        {/* Punch-list note */}
        {nextVisit.length > 0 && (
          <div className="flex items-start gap-2 rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs text-stone-600">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-stone-400" />
            <span>
              <strong className="font-semibold text-ink">{nextVisit.length} items</strong> marked
              “Next Visit” are on the punch list for the upcoming visit.
            </span>
          </div>
        )}

        {/* Final sign-off */}
        <div className="card p-5">
          <div className="mb-4 text-sm font-semibold text-ink">Final Sign-off</div>

          {finalised && existing ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-4 text-sm text-emerald-800">
              <div className="flex items-center gap-1.5 font-semibold">
                <Check className="h-4 w-4" /> Handover record finalised
                {existing.finalisedAt ? ` on ${formatDateTime(existing.finalisedAt)}` : ''}.
              </div>
              <div className="mt-2 text-xs text-emerald-900/80">
                Hariganga: {existing.hariganga?.name}
                {existing.hariganga?.designation ? ` (${existing.hariganga.designation})` : ''} · CPH:{' '}
                {existing.cph?.name}
                {existing.cph?.designation ? ` (${existing.cph.designation})` : ''}
              </div>
              {isAdmin ? (
                <div className="mt-4 border-t border-emerald-200 pt-3">
                  <button
                    onClick={onUnlock}
                    disabled={unlock.isPending}
                    className="btn btn-outline btn-sm"
                  >
                    <LockOpen className="h-4 w-4" />{' '}
                    {unlock.isPending ? 'Unlocking…' : 'Unlock for Editing'}
                  </button>
                  <div className="mt-2 text-xs text-emerald-900/70">
                    Reopens the checklist for changes. Finalise the record again once the edits
                    are done.
                  </div>
                  {formError && <div className="mt-2 text-sm text-maroon">{formError}</div>}
                </div>
              ) : (
                <div className="mt-3 text-xs text-emerald-900/70">
                  Need to change something? Ask an administrator to unlock the record.
                </div>
              )}
            </div>
          ) : isViewer ? (
            <div className="rounded-xl border border-stone-200 bg-stone-50 px-4 py-4 text-sm text-stone-600">
              Your account has view-only access. You can review the sign-off sheet but cannot
              finalise the record.
            </div>
          ) : (
            <>
              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <div className="input-label">Hariganga — Authorised Signatory</div>
                  <input
                    className="field mb-2"
                    placeholder="Full name"
                    value={hga.name}
                    onChange={(e) => {
                      setTouched(true);
                      setHga({ ...hga, name: e.target.value });
                    }}
                  />
                  <input
                    className="field"
                    placeholder="Designation"
                    value={hga.designation}
                    onChange={(e) => {
                      setTouched(true);
                      setHga({ ...hga, designation: e.target.value });
                    }}
                  />
                </div>
                <div>
                  <div className="input-label">CPH — Authorised Signatory</div>
                  <input
                    className="field mb-2"
                    placeholder="Full name"
                    value={cph.name}
                    onChange={(e) => {
                      setTouched(true);
                      setCph({ ...cph, name: e.target.value });
                    }}
                  />
                  <input
                    className="field"
                    placeholder="Designation"
                    value={cph.designation}
                    onChange={(e) => {
                      setTouched(true);
                      setCph({ ...cph, designation: e.target.value });
                    }}
                  />
                </div>
              </div>

              <button onClick={onFinalise} disabled={finalise.isPending} className="btn btn-primary mt-5">
                <Check className="h-4 w-4" /> {finalise.isPending ? 'Finalising…' : 'Finalise Record'}
              </button>

              {formError && <div className="mt-3 text-sm text-maroon">{formError}</div>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
