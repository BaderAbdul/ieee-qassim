export interface AttendeeImportRow { row: number; name: string; email: string; problem?: string }
export function hasAttendeeHeader(rows: string[][]) {
  return /^(email|e-mail|email address|البريد الإلكتروني|البريد الالكتروني|البريد)$/iu.test((rows[0]?.[1] || '').trim());
}
export function attendeeImportRows(rows: string[][], header: boolean): AttendeeImportRow[] {
  const seen = new Set<string>();
  return rows.slice(header ? 1 : 0).map((cells, index) => {
    const name = (cells[0] || '').trim(), email = (cells[1] || '').trim().toLowerCase();
    const problem = !name || name.length > 300 ? 'name' : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ? 'email' : seen.has(email) ? 'duplicate' : undefined;
    if (!problem) seen.add(email);
    return { row: index + (header ? 2 : 1), name, email, problem };
  });
}
