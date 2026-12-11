import { Router } from 'express';
import { User, ROLE_VALUES } from '../models/User.js';
import { authRequired, requireRole } from '../middleware/auth.js';
import { CHECKLIST } from '../data/checklist.js';
import { phoneKey } from '../utils/phone.js';
import { passwordPolicyError } from '../utils/passwordPolicy.js';
import { clearLoginFailures } from '../utils/loginGuard.js';
import { normalizeLoginId, loginIdError, isLoginIdClash, LOGIN_ID_TAKEN } from '../utils/loginId.js';

const router = Router();

// All user-management endpoints are admin-only.
router.use(authRequired, requireRole('admin'));

// Keep only valid, de-duplicated area names.
function sanitizeAreas(areas) {
  if (!Array.isArray(areas)) return [];
  return [...new Set(areas.filter((a) => typeof a === 'string' && CHECKLIST[a]))];
}

// Two accounts must never share a phone (compared by last 10 digits), or a
// phone login would be ambiguous.
async function phoneInUse(phone, excludeId) {
  const key = phoneKey(phone);
  if (!key) return false;
  const others = await User.find({ phone: { $nin: [null, ''] } });
  return others.some((u) => phoneKey(u.phone) === key && u._id.toString() !== excludeId);
}

// Checks a login ID (already normalised) before it is saved; returns
// { status, error } when it must be refused.
async function loginIdProblem(loginId, excludeId) {
  const error = loginIdError(loginId);
  if (error) return { status: 400, error };
  const taken = await User.exists(excludeId ? { loginId, _id: { $ne: excludeId } } : { loginId });
  return taken ? { status: 409, error: LOGIN_ID_TAKEN } : null;
}

router.get('/', async (req, res) => {
  const users = await User.find().sort({ createdAt: 1 });
  res.json({ users: users.map((u) => u.toSafeJSON()) });
});

router.post('/', async (req, res) => {
  const { name, email, phone, loginId, password, role, designation, assignedAreas } =
    req.body || {};
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'name, email and PIN or password are required' });
  }
  if (role && !ROLE_VALUES.includes(role)) {
    return res.status(400).json({ error: `role must be one of: ${ROLE_VALUES.join(', ')}` });
  }
  const policyError = passwordPolicyError(role || 'cph', password);
  if (policyError) return res.status(400).json({ error: policyError });

  const exists = await User.findOne({ email: String(email).toLowerCase().trim() });
  if (exists) return res.status(409).json({ error: 'A user with that email already exists' });

  const phoneVal = String(phone || '').trim();
  if (await phoneInUse(phoneVal)) {
    return res.status(409).json({ error: 'A user with that phone number already exists' });
  }

  // Optional; left unset (not '') when blank.
  const loginIdVal = normalizeLoginId(loginId);
  if (loginIdVal) {
    const problem = await loginIdProblem(loginIdVal);
    if (problem) return res.status(problem.status).json({ error: problem.error });
  }

  const user = new User({
    name,
    email,
    phone: phoneVal,
    loginId: loginIdVal || undefined,
    role: role || 'cph',
    designation: designation || '',
    assignedAreas: sanitizeAreas(assignedAreas),
  });
  await user.setPassword(password);
  try {
    await user.save();
  } catch (err) {
    if (isLoginIdClash(err)) return res.status(409).json({ error: LOGIN_ID_TAKEN });
    throw err;
  }
  res.status(201).json({ user: user.toSafeJSON() });
});

router.patch('/:id', async (req, res) => {
  const { name, role, designation, active, password, phone, loginId, assignedAreas } =
    req.body || {};
  const user = await User.findById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  if (name !== undefined) user.name = name;
  if (designation !== undefined) user.designation = designation;
  if (active !== undefined) user.active = !!active;
  if (assignedAreas !== undefined) user.assignedAreas = sanitizeAreas(assignedAreas);
  if (phone !== undefined) {
    const phoneVal = String(phone || '').trim();
    if (await phoneInUse(phoneVal, user._id.toString())) {
      return res.status(409).json({ error: 'A user with that phone number already exists' });
    }
    user.phone = phoneVal;
  }
  if (loginId !== undefined) {
    const loginIdVal = normalizeLoginId(loginId);
    if (loginIdVal) {
      const problem = await loginIdProblem(loginIdVal, user._id);
      if (problem) return res.status(problem.status).json({ error: problem.error });
    }
    // Blank clears it: the field is removed, never stored as ''.
    user.loginId = loginIdVal || undefined;
  }
  if (role !== undefined) {
    if (!ROLE_VALUES.includes(role)) {
      return res.status(400).json({ error: `role must be one of: ${ROLE_VALUES.join(', ')}` });
    }
    user.role = role;
  }
  if (password) {
    // Validate against the target account's role, including a role set in
    // this same request (role is applied above, before this check).
    const policyError = passwordPolicyError(user.role, password);
    if (policyError) return res.status(400).json({ error: policyError });
    await user.setPassword(password);
  }

  try {
    await user.save();
  } catch (err) {
    if (isLoginIdClash(err)) return res.status(409).json({ error: LOGIN_ID_TAKEN });
    throw err;
  }

  // A reset usually follows a run of failed sign-ins, so lift any lockout on
  // this account — otherwise the new password would be refused until it expires.
  if (password) {
    clearLoginFailures(user.email);
    const key = phoneKey(user.phone);
    if (key) clearLoginFailures(key);
    if (user.loginId) clearLoginFailures(user.loginId);
  }

  res.json({ user: user.toSafeJSON() });
});

router.delete('/:id', async (req, res) => {
  if (req.params.id === req.user._id.toString()) {
    return res.status(400).json({ error: 'You cannot delete your own account' });
  }
  const deleted = await User.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ error: 'User not found' });
  res.json({ ok: true });
});

export default router;
