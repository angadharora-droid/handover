// Mirrors the server's login ID rule so a bad ID is caught before the request
// is sent (the server still has the final say, including duplicates).
// 3 to 30 small letters, digits, dot, underscore or hyphen, starting with a
// letter; typed input is trimmed and lowercased first, so "Rakesh.K" is fine.
const LOGIN_ID_RE = /^[a-z][a-z0-9._-]{2,29}$/;

export function normalizeLoginId(value) {
  return String(value ?? '').trim().toLowerCase();
}

// '' when the ID is fine or blank (blank means "no login ID").
export function loginIdProblem(value) {
  const id = normalizeLoginId(value);
  if (!id || LOGIN_ID_RE.test(id)) return '';
  return 'Login ID: 3 to 30 letters, numbers, dots, dashes or underscores, starting with a letter (for example rakesh.k).';
}
