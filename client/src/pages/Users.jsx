import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Trash2,
  UserPlus,
  ChevronDown,
  ChevronRight,
  ShieldCheck,
  Eye,
  EyeOff,
  KeyRound,
  Check,
} from 'lucide-react';
import {
  useUsers,
  useChecklist,
  useCreateUser,
  useUpdateUser,
  useDeleteUser,
} from '../lib/queries';
import { useAuth } from '../context/AuthContext';
import { apiError } from '../lib/api';
import { passwordProblem, credentialHint } from '../lib/passwordPolicy';
import { loginIdProblem, normalizeLoginId } from '../lib/loginId';
import { PageHeader, LoadingScreen } from '../components/ui';
import { ErrorBox } from './Home';

const ROLES = [
  { val: 'admin', label: 'Administrator' },
  { val: 'hariganga', label: 'Hariganga' },
  { val: 'cph', label: 'CPH' },
  { val: 'viewer', label: 'View only' },
];

const ROLE_TONE = {
  admin: 'bg-maroon-light text-maroon',
  hariganga: 'bg-indigo-50 text-indigo-700',
  cph: 'bg-sky-50 text-sky-700',
  viewer: 'bg-stone-100 text-stone-600',
};

// Roles that don't use per-section assignment: admins edit everything,
// viewers edit nothing.
const NO_SECTIONS = new Set(['admin', 'viewer']);

const EMPTY = {
  name: '',
  email: '',
  phone: '',
  loginId: '',
  password: '',
  role: 'cph',
  designation: '',
  assignedAreas: [],
};

function SectionPicker({ areas, selected, onToggle, onAll, onClear }) {
  return (
    <div className="rounded-xl border border-stone-200 bg-stone-50/60 p-3.5">
      <div className="mb-2.5 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">
          Sections this user can update ({selected.length})
        </span>
        <div className="flex gap-3 text-[11px] font-medium">
          <button type="button" onClick={onAll} className="text-maroon hover:underline">
            Select all
          </button>
          <button type="button" onClick={onClear} className="text-stone-500 hover:underline">
            Clear
          </button>
        </div>
      </div>
      <div className="grid max-h-52 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
        {areas.map((a) => {
          const on = selected.includes(a);
          return (
            <label
              key={a}
              className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs transition ${
                on ? 'bg-maroon-light text-maroon' : 'text-ink hover:bg-white'
              }`}
            >
              <input
                type="checkbox"
                className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-[#6f0e13]"
                checked={on}
                onChange={() => onToggle(a)}
              />
              <span className="truncate" title={a}>
                {a}
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

// Inline form for an administrator to set a new PIN or password on someone
// else's account — no current password needed.
function PasswordPanel({ user, onClose }) {
  const updateUser = useUpdateUser();
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const isAdminAccount = user.role === 'admin';

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const problem = passwordProblem(user.role, password);
    if (problem) {
      setError(problem);
      return;
    }
    try {
      await updateUser.mutateAsync({ id: user.id, password });
      setPassword('');
      setDone(true);
    } catch (err) {
      setError(apiError(err, 'Could not update the PIN or password'));
    }
  };

  if (done) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
        <span className="flex items-center gap-1.5">
          <Check className="h-4 w-4 shrink-0" /> PIN/password updated for {user.name}. Share it with
          them — it works from their next sign-in.
        </span>
        <button type="button" onClick={onClose} className="btn btn-outline btn-sm">
          Done
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="rounded-xl border border-stone-200 bg-stone-50/60 p-3.5">
      <div className="mb-2.5 text-[11px] font-semibold uppercase tracking-wide text-stone-500">
        Set a new PIN or password for {user.name}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <input
            className="field pr-10"
            type={show ? 'text' : 'password'}
            autoComplete="new-password"
            autoFocus
            placeholder={isAdminAccount ? '4/6-digit PIN or password' : '6-digit PIN or password'}
            aria-label={`New PIN or password for ${user.name}`}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-stone-400 transition hover:text-ink"
            title={show ? 'Hide PIN or password' : 'Show PIN or password'}
            aria-label={show ? 'Hide PIN or password' : 'Show PIN or password'}
          >
            {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
        <button type="submit" disabled={updateUser.isPending} className="btn btn-primary btn-sm">
          <KeyRound className="h-4 w-4" /> {updateUser.isPending ? 'Saving…' : 'Save'}
        </button>
        <button type="button" onClick={onClose} className="btn btn-ghost btn-sm">
          Cancel
        </button>
      </div>
      <p className="mt-1.5 text-xs text-stone-400">{credentialHint(user.role)}</p>
      {error && <div className="mt-2 text-sm text-maroon">{error}</div>}
    </form>
  );
}

// Login ID in the users list: saved when the box loses focus; a blank box
// clears it. A refused ID (bad format, already taken) is shown under the box.
function LoginIdCell({ user }) {
  const updateUser = useUpdateUser();
  const saved = user.loginId || '';
  const [value, setValue] = useState(saved);
  const [error, setError] = useState('');

  const onBlur = async () => {
    const next = normalizeLoginId(value);
    setValue(next);
    if (next === saved) {
      setError('');
      return;
    }
    const problem = loginIdProblem(next);
    if (problem) {
      setError(problem);
      return;
    }
    setError('');
    try {
      await updateUser.mutateAsync({ id: user.id, loginId: next });
    } catch (err) {
      setError(apiError(err, 'Could not update the login ID'));
    }
  };

  return (
    <div>
      <input
        value={value}
        placeholder="e.g. rakesh.k"
        autoCapitalize="none"
        spellCheck={false}
        aria-label={`Login ID for ${user.name}`}
        className="w-32 rounded-md border border-transparent bg-transparent px-2 py-1 text-xs text-stone-600 transition placeholder:text-stone-300 hover:border-stone-200 focus:border-maroon/40 focus:bg-white focus:outline-none"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        onBlur={onBlur}
      />
      {error && <div className="mt-1 w-48 text-[11px] leading-snug text-maroon">{error}</div>}
    </div>
  );
}

export default function Users() {
  const { user: me } = useAuth();
  const { data: users, isLoading, error } = useUsers();
  const { data: cl } = useChecklist();
  const createUser = useCreateUser();
  const updateUser = useUpdateUser();
  const deleteUser = useDeleteUser();

  const [form, setForm] = useState(EMPTY);
  const [formError, setFormError] = useState('');
  const [expanded, setExpanded] = useState(null);
  // Id of the user whose "set password" form is open.
  const [passwordFor, setPasswordFor] = useState(null);

  if (isLoading) return <LoadingScreen />;
  if (error) return <ErrorBox error={error} />;

  const areas = cl ? Object.keys(cl.checklist) : [];
  const noSections = NO_SECTIONS.has(form.role);

  const onCreate = async (e) => {
    e.preventDefault();
    setFormError('');
    const problem = loginIdProblem(form.loginId) || passwordProblem(form.role, form.password);
    if (problem) {
      setFormError(problem);
      return;
    }
    try {
      await createUser.mutateAsync({ ...form, assignedAreas: noSections ? [] : form.assignedAreas });
      setForm(EMPTY);
    } catch (err) {
      setFormError(apiError(err, 'Could not create user'));
    }
  };

  const toggleFormArea = (area) =>
    setForm((f) => ({
      ...f,
      assignedAreas: f.assignedAreas.includes(area)
        ? f.assignedAreas.filter((a) => a !== area)
        : [...f.assignedAreas, area],
    }));

  const toggleUserArea = (u, area) => {
    const next = (u.assignedAreas || []).includes(area)
      ? u.assignedAreas.filter((a) => a !== area)
      : [...(u.assignedAreas || []), area];
    updateUser.mutate({ id: u.id, assignedAreas: next });
  };

  return (
    <div>
      <PageHeader
        title="User Management"
        subtitle="Create accounts, assign roles, and choose which sections each user can update."
      />

      {/* Create form */}
      <form onSubmit={onCreate} className="card mb-5 p-5">
        <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-ink">
          <UserPlus className="h-4 w-4 text-maroon" /> Add User
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <input
            className="field"
            placeholder="Full name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
          />
          <input
            className="field"
            type="email"
            placeholder="Email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            required
          />
          <input
            className="field"
            type="password"
            placeholder={form.role === 'admin' ? '4/6-digit PIN or password' : '6-digit PIN or password'}
            aria-label="PIN or password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            required
          />
          <input
            className="field"
            inputMode="tel"
            placeholder="Phone number (optional)"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
          <input
            className="field"
            placeholder="Login ID (optional), e.g. rakesh.k"
            aria-label="Login ID"
            autoCapitalize="none"
            spellCheck={false}
            value={form.loginId}
            onChange={(e) => setForm({ ...form, loginId: e.target.value })}
          />
          <input
            className="field"
            placeholder="Designation (optional)"
            value={form.designation}
            onChange={(e) => setForm({ ...form, designation: e.target.value })}
          />
          <select
            className="field"
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })}
          >
            {ROLES.map((r) => (
              <option key={r.val} value={r.val}>
                {r.label}
              </option>
            ))}
          </select>
          <button type="submit" disabled={createUser.isPending} className="btn btn-primary">
            {createUser.isPending ? 'Adding…' : 'Add User'}
          </button>
        </div>
        <p className="mt-2 text-xs text-stone-400">PIN or password: {credentialHint(form.role)}</p>

        {noSections ? (
          <div className="mt-3 flex items-center gap-1.5 text-xs text-stone-500">
            {form.role === 'viewer' ? (
              <>
                <Eye className="h-3.5 w-3.5 text-stone-500" /> View-only users can see every screen but
                cannot make any changes.
              </>
            ) : (
              <>
                <ShieldCheck className="h-3.5 w-3.5 text-maroon" /> Administrators can update every
                section, sign in with their phone number, and also use a 4-digit PIN.
              </>
            )}
          </div>
        ) : (
          <div className="mt-3">
            <SectionPicker
              areas={areas}
              selected={form.assignedAreas}
              onToggle={toggleFormArea}
              onAll={() => setForm((f) => ({ ...f, assignedAreas: [...areas] }))}
              onClear={() => setForm((f) => ({ ...f, assignedAreas: [] }))}
            />
          </div>
        )}

        {formError && <div className="mt-3 text-sm text-maroon">{formError}</div>}
      </form>

      {/* User list */}
      <div className="card overflow-hidden">
        <table className="w-full text-sm">
          <thead className="border-b border-stone-200 bg-stone-50 text-left text-[11px] uppercase tracking-wide text-stone-500">
            <tr>
              <th className="px-4 py-2.5 font-semibold">Name</th>
              <th className="px-4 py-2.5 font-semibold">Email</th>
              <th className="px-4 py-2.5 font-semibold">Phone</th>
              <th className="px-4 py-2.5 font-semibold">Login ID</th>
              <th className="px-4 py-2.5 font-semibold">Role</th>
              <th className="px-4 py-2.5 font-semibold">Sections</th>
              <th className="px-4 py-2.5 font-semibold">Status</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {users.map((u) => {
              const isMe = u.id === me.id;
              const noSections = NO_SECTIONS.has(u.role);
              const open = expanded === u.id;
              const count = (u.assignedAreas || []).length;
              return (
                <Fragment key={u.id}>
                  <tr className="transition hover:bg-stone-50/70">
                    <td className="px-4 py-3">
                      <div className="font-medium text-ink">
                        {u.name}
                        {isMe && <span className="ml-1.5 text-[10px] text-stone-400">(you)</span>}
                      </div>
                      {u.designation && <div className="text-xs text-stone-500">{u.designation}</div>}
                    </td>
                    <td className="px-4 py-3 text-stone-600">{u.email}</td>
                    <td className="px-4 py-3">
                      {/* Uncontrolled on purpose: keyed on the saved value so a
                          refetch (or a rejected duplicate) resets the field. */}
                      <input
                        key={u.phone || 'none'}
                        defaultValue={u.phone || ''}
                        placeholder="Add phone"
                        inputMode="tel"
                        aria-label={`Phone number for ${u.name}`}
                        className="w-32 rounded-md border border-transparent bg-transparent px-2 py-1 text-xs text-stone-600 transition placeholder:text-stone-300 hover:border-stone-200 focus:border-maroon/40 focus:bg-white focus:outline-none"
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          if (v !== (u.phone || '')) updateUser.mutate({ id: u.id, phone: v });
                        }}
                      />
                    </td>
                    <td className="px-4 py-3">
                      {/* Keyed on the saved value so a refetch resets the box. */}
                      <LoginIdCell key={u.loginId || 'none'} user={u} />
                    </td>
                    <td className="px-4 py-3">
                      <select
                        className={`rounded-md px-2 py-1 text-xs font-medium outline-none ring-1 ring-inset ring-transparent transition focus:ring-maroon/30 ${ROLE_TONE[u.role]} ${
                          isMe ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'
                        }`}
                        value={u.role}
                        disabled={isMe}
                        onChange={(e) => updateUser.mutate({ id: u.id, role: e.target.value })}
                      >
                        {ROLES.map((r) => (
                          <option key={r.val} value={r.val}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      {u.role === 'admin' ? (
                        <span className="text-xs text-stone-400">All sections</span>
                      ) : u.role === 'viewer' ? (
                        <span className="text-xs text-stone-400">View only</span>
                      ) : (
                        <button
                          onClick={() => setExpanded(open ? null : u.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-stone-200 px-2 py-1 text-xs font-medium text-ink transition hover:border-maroon/40 hover:bg-stone-50"
                        >
                          {open ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                          {count ? `${count} section${count > 1 ? 's' : ''}` : 'None'}
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => updateUser.mutate({ id: u.id, active: !u.active })}
                        disabled={isMe}
                        className={`badge ${
                          u.active ? 'bg-emerald-100 text-emerald-700' : 'bg-stone-200 text-stone-500'
                        } ${isMe ? 'opacity-60' : 'hover:opacity-80'}`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${u.active ? 'bg-emerald-500' : 'bg-stone-400'}`}
                        />
                        {u.active ? 'Active' : 'Inactive'}
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        {isMe ? (
                          // Your own password goes through the normal flow,
                          // which asks for the current one first.
                          <Link
                            to="/change-password"
                            className="rounded-md p-1.5 text-stone-400 transition hover:bg-maroon-light hover:text-maroon"
                            title="Change your password"
                            aria-label="Change your password"
                          >
                            <KeyRound className="h-4 w-4" />
                          </Link>
                        ) : (
                          <>
                            <button
                              onClick={() => setPasswordFor(passwordFor === u.id ? null : u.id)}
                              className={`rounded-md p-1.5 transition hover:bg-maroon-light hover:text-maroon ${
                                passwordFor === u.id ? 'bg-maroon-light text-maroon' : 'text-stone-400'
                              }`}
                              title="Set PIN or password"
                              aria-label={`Set PIN or password for ${u.name}`}
                              aria-expanded={passwordFor === u.id}
                            >
                              <KeyRound className="h-4 w-4" />
                            </button>
                            <button
                              onClick={() => {
                                if (confirm(`Delete ${u.name}?`)) deleteUser.mutate(u.id);
                              }}
                              className="rounded-md p-1.5 text-stone-400 transition hover:bg-maroon-light hover:text-maroon"
                              title="Delete user"
                              aria-label={`Delete ${u.name}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                  {passwordFor === u.id && !isMe && (
                    <tr className="bg-stone-50/60">
                      <td colSpan={8} className="px-4 py-3">
                        <PasswordPanel user={u} onClose={() => setPasswordFor(null)} />
                      </td>
                    </tr>
                  )}
                  {open && !noSections && (
                    <tr className="bg-stone-50/60">
                      <td colSpan={8} className="px-4 py-3">
                        <SectionPicker
                          areas={areas}
                          selected={u.assignedAreas || []}
                          onToggle={(a) => toggleUserArea(u, a)}
                          onAll={() => updateUser.mutate({ id: u.id, assignedAreas: [...areas] })}
                          onClear={() => updateUser.mutate({ id: u.id, assignedAreas: [] })}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
