// Login IDs: a short username an admin may set on any account, as another way
// to sign in. Small letters, digits, dot, underscore or hyphen, and it must
// start with a letter, so a login ID can never look like an email or a phone
// number. Stored trimmed and lowercased, so "Rakesh.K" is saved as "rakesh.k".
const LOGIN_ID_RE = /^[a-z][a-z0-9._-]{2,29}$/;

export const LOGIN_ID_TAKEN = 'That login ID is already taken.';

export function normalizeLoginId(value) {
  return String(value ?? '').trim().toLowerCase();
}

// Expects a normalised ID; returns a message, or null when it is fine.
export function loginIdError(loginId) {
  if (LOGIN_ID_RE.test(loginId)) return null;
  return 'Login ID: 3 to 30 letters, numbers, dots, dashes or underscores, starting with a letter (for example rakesh.k).';
}

// True when a save hit the unique login ID index — two admins giving the same
// ID at the same moment, which the check before saving cannot catch.
export function isLoginIdClash(err) {
  return err?.code === 11000 && (err.keyPattern?.loginId !== undefined || /loginId/.test(err.message || ''));
}
