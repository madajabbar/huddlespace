// Pembantu skrip uji (Tahap 4): daftar akun uji lewat alur OTP.
// Server uji harus berjalan dalam mode dev email dengan GR_DEV_EXPOSE_OTP=1
// (kode OTP ikut di respons). Jangan pernah menyalakan opsi itu di kantor.
export async function registerVerified(fetchFn, base, invite, username, displayName = username.toUpperCase()) {
  const res = await fetchFn(`${base}/api/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, display_name: displayName, password: 'password-uji-123', invite_code: invite, email: `${username}@uji.invalid` }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`register ${username}: ${res.status} ${body.error}`);
  if (!body.dev_code) throw new Error('server uji harus dijalankan dengan GR_DEV_EXPOSE_OTP=1 (mode dev, tanpa RESEND_API_KEY)');
  const v = await fetchFn(`${base}/api/register/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, code: body.dev_code }),
  });
  const vb = await v.json();
  if (!v.ok) throw new Error(`verifikasi ${username}: ${v.status} ${vb.error}`);
  return { user: vb.user, cookie: v.headers.get('set-cookie').split(';')[0] };
}
