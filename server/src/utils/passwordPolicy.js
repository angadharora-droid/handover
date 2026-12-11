// Role-based PIN/password rules, enforced wherever one is set (change
// password, admin create/edit user). Everyone may use a 6-digit PIN or a
// password of at least 8 characters; admins may also use a 4-digit PIN.
// A PIN is stored exactly like a password.

// Same digit repeated (111111) or a straight run up or down (123456, 654321).
function isWeakPin(pin) {
  const d = pin.split('').map(Number);
  const steps = d.slice(1).map((n, i) => n - d[i]);
  return steps.every((s) => s === 0) || steps.every((s) => s === 1) || steps.every((s) => s === -1);
}

export function passwordPolicyError(role, password) {
  const pw = String(password ?? '');
  if (/^\d{6}$/.test(pw)) {
    if (isWeakPin(pw)) {
      return 'That PIN is too easy to guess — avoid the same digit repeated or a run like 123456';
    }
    return null;
  }
  if (pw.length >= 8) return null;
  if (role === 'admin') {
    if (/^\d{4}$/.test(pw)) return null;
    return 'Admin password must be a 4-digit PIN, a 6-digit PIN, or at least 8 characters';
  }
  return 'Use a 6-digit PIN, or a password of at least 8 characters';
}
