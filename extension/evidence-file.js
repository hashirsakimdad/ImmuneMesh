export async function readEvidenceFile(file, authorized) {
  if (authorized !== true) throw new Error('Separate evidence authorization required.');
  if (!file || !Number.isSafeInteger(file.size) || file.size < 2 || file.size > 16384) throw new TypeError('Choose a redacted JSON evidence file (up to 16 KiB).');
  try {
    const raw=await file.text();
    if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > 16384) throw new Error();
    return JSON.parse(raw);
  } catch { throw new TypeError('Invalid redacted JSON evidence file.'); }
}
