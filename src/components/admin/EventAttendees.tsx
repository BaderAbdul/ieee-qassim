'use client';

import { useCallback, useEffect, useState } from 'react';
import { readSheet } from 'read-excel-file/browser';
import { useParams } from 'next/navigation';
import { useLocale } from 'next-intl';
import { apiGet, apiSend } from '@/lib/backend';
import { downloadCSV, parseCSV } from '@/lib/csv';
import { attendeeImportRows, hasAttendeeHeader } from '@/lib/attendeeImport';
import { hasPrivilege, useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';

interface Attendee { email: string; name: string; userId: string | null; imported: boolean; unregistered: boolean; restricted: boolean;
  universityId?: string; college?: string; major?: string; certificateStatus?: string; emailStatus?: string; lastError?: string }
interface Result { email?: string; status: string; message?: string; row?: number }
const button = 'rounded-xl border border-[var(--color-border)] px-4 py-2.5 text-sm font-bold disabled:opacity-40';
const input = 'w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-2.5 text-sm';

export default function EventAttendees() {
  const { id } = useParams<{ id: string }>();
  const isAr = useLocale() === 'ar';
  const t = (ar: string, en: string) => isAr ? ar : en;
  const { userData } = useAuth();
  const canRead = hasPrivilege(userData, 'attendance.read');
  const canImport = hasPrivilege(userData, 'attendance.create');
  const canSend = hasPrivilege(userData, 'certificates.create');
  const { showToast } = useToast();
  const [attendees, setAttendees] = useState<Attendee[]>([]);
  const [templates, setTemplates] = useState<{ id: string; nameAr: string }[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [fileRows, setFileRows] = useState<string[][]>();
  const [fileName, setFileName] = useState('');
  const [header, setHeader] = useState(true);
  const [results, setResults] = useState<Result[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const load = useCallback(async () => {
    if (!canRead) return;
    try {
      const data = await apiGet<{ attendees: Attendee[] }>(`/api/admin/events/${id}/attendees`);
      setAttendees(data.attendees); setError('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to load attendees'); }
    finally { setLoading(false); }
  }, [id, canRead]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);
  useEffect(() => {
    if (!canSend) return;
    let active = true;
    apiGet<{ templates: { id: string; nameAr: string }[] }>('/api/admin/templates', { scope: 'approved' })
      .then(result => { if (active) setTemplates(result.templates); })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Unable to load templates'); });
    return () => { active = false; };
  }, [canSend]);
  useEffect(() => {
    if (!attendees.some(row => ['Queued', 'Processing'].includes(row.certificateStatus || '') || row.certificateStatus === 'Email queued' && ['PENDING', 'PROCESSING'].includes(row.emailStatus || ''))) return;
    const timer = window.setInterval(() => { void load(); }, 8000);
    return () => window.clearInterval(timer);
  }, [attendees, load]);
  const preview = fileRows ? attendeeImportRows(fileRows, header) : [];
  const valid = preview.filter(row => !row.problem);
  const eligible = attendees.filter(row => !row.restricted);
  const filtered = attendees.filter(row => `${row.name} ${row.email} ${row.universityId || ''}`.toLowerCase().includes(search.toLowerCase()));
  const visible = filtered.slice(page * 50, page * 50 + 50);
  const openFile = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      if (file.size > 5 * 1024 * 1024 || !/\.(xlsx|csv)$/i.test(file.name)) throw new Error(t('اختر Excel (.xlsx) أو CSV بحجم حتى ٥ ميجابايت.', 'Choose Excel (.xlsx) or CSV up to 5 MB.'));
      const rows = /\.xlsx$/i.test(file.name) ? (await readSheet(file)).map(row => row.map(cell => cell == null ? '' : String(cell))) : parseCSV(await file.text());
      if (!rows.length || rows.length > 5001) throw new Error(t('يسمح الملف بـ ١–٥٠٠٠ حاضر.', 'The file must contain 1–5000 attendees.'));
      setFileRows(rows); setHeader(hasAttendeeHeader(rows)); setFileName(file.name); setResults([]);
    } catch (reason) { showToast(reason instanceof Error ? reason.message : 'Unable to read file', 'error'); }
    finally { setBusy(false); }
  };
  const applyImport = async () => {
    setBusy(true); const outcomes: Result[] = [];
    try {
      for (let index = 0; index < valid.length; index += 250) {
        const batch = valid.slice(index, index + 250);
        const result = await apiSend<{ results: Result[] }>('POST', `/api/admin/events/${id}/attendees/import`, { rows: batch.map(row => ({ name: row.name, email: row.email })) });
        outcomes.push(...result.results.map(row => ({ ...row, row: batch[row.row ?? 0]?.row })));
      }
      setResults(outcomes); setFileRows(undefined); await load();
      window.dispatchEvent(new Event('ieee-attendance-updated'));
      const count = outcomes.filter(row => row.status === 'imported').length;
      showToast(t(`تم حفظ ${count} حاضر. راجع النتائج ثم اختر المستلمين لإرسال الشهادة.`, `${count} attendees saved. Review results, then select recipients to send certificates.`), count ? 'success' : 'error');
    } catch (reason) { setResults(outcomes); showToast(reason instanceof Error ? reason.message : 'Import failed', 'error'); await load(); }
    finally { setBusy(false); }
  };
  const send = async () => {
    if (!selected.length || !window.confirm(t(`إرسال الشهادة إلى ${selected.length} حاضر؟`, `Send the certificate to ${selected.length} attendees?`))) return;
    setBusy(true); const outcomes: Result[] = [];
    try {
      for (let index = 0; index < selected.length; index += 100) {
        const result = await apiSend<{ results: Result[] }>('POST', `/api/admin/events/${id}/attendees/send-certificates`, { emails: selected.slice(index, index + 100), templateId: templateId || undefined });
        outcomes.push(...result.results);
      }
      setResults(outcomes); await load();
      const count = outcomes.filter(row => row.status === 'queued').length;
      showToast(t(`أُضيفت ${count} شهادة إلى طابور الإرسال. راجع نتيجة العملية.`, `${count} certificates added to the delivery queue. Review the operation results.`), outcomes.some(row => row.status === 'failed') ? 'error' : 'success');
    } catch (reason) { setResults(outcomes); showToast(reason instanceof Error ? reason.message : 'Send failed', 'error'); await load(); }
    finally { setBusy(false); }
  };
  if (userData && !canRead) return <p>{t('ليس لديك صلاحية عرض الحضور.', 'You do not have permission to view attendees.')}</p>;
  return <div className="space-y-5">
    <header className="space-y-2"><h1 className="text-2xl font-bold">{t('الحضور واستيراد الملفات', 'Attendees and file import')}</h1><p className="text-sm text-[var(--color-text-muted)]">{t('يعمل مع الفعاليات القديمة والجارية والجديدة. العمود الأول الاسم، والثاني البريد الإلكتروني الذي يعرّف الحاضر.', 'Works with past, ongoing and future events. Column 1 is the name; column 2 is the attendee’s unique email address.')}</p></header>
    {error && <p role="alert" className="text-red-600">{error}</p>}
    {canImport && <section className="space-y-3 rounded-2xl border border-[var(--color-border)] p-5"><label className="block space-y-2"><span className="font-bold">{t('رفع Excel أو CSV للحضور', 'Upload attendee Excel or CSV')}</span><input type="file" accept=".xlsx,.csv" disabled={busy} onChange={event => { void openFile(event.target.files?.[0]); event.target.value = ''; }} /></label>
      <button type="button" className={button} onClick={() => downloadCSV('attendee-import-template.csv', [['Name', 'Email'], ['Example Attendee', 'attendee@example.com']])}>{t('تنزيل نموذج CSV', 'Download CSV template')}</button>
      {fileRows && <div className="space-y-3"><p>{fileName} · {valid.length} {t('صف صالح', 'valid rows')} · {preview.length - valid.length} {t('غير صالح أو مكرر', 'invalid or duplicate')}</p><label className="flex items-center gap-2"><input type="checkbox" disabled={busy} checked={header} onChange={event => setHeader(event.target.checked)} />{t('الصف الأول عنوان الأعمدة', 'First row is a header')}</label>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th>#</th><th>{t('الاسم', 'Name')}</th><th>{t('البريد', 'Email')}</th><th>{t('الحالة', 'Status')}</th></tr></thead><tbody>{preview.slice(0, 12).map(row => <tr key={row.row}><td>{row.row}</td><td>{row.name}</td><td dir="ltr">{row.email}</td><td>{row.problem ? t(row.problem === 'duplicate' ? 'مكرر' : 'تحقق من الاسم والبريد', row.problem) : t('جاهز', 'Ready')}</td></tr>)}</tbody></table></div>
        <p className="text-xs">{t('الاستيراد يسجل الحضور. إرسال الشهادات يتم من الزر المنفصل بعد اختيار المستلمين.', 'Import saves attendance. Certificates are sent separately after you select recipients.')}</p>
        <button type="button" className={button} disabled={busy || !valid.length || valid.length > 5000} onClick={() => void applyImport()}>{t('حفظ الصفوف الصالحة كحضور', 'Save valid rows as attendees')}</button></div>}
    </section>}
    <section className="space-y-3 rounded-2xl border border-[var(--color-border)] p-5">
      <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy} onClick={() => void load()}>{t('تحديث', 'Refresh')}</button><button type="button" className={button} disabled={busy || !canSend} onClick={() => setSelected(eligible.map(row => row.email))}>{t(`تحديد جميع الحضور (${eligible.length})`, `Select all attendees (${eligible.length})`)}</button><button type="button" className={button} disabled={busy} onClick={() => setSelected([])}>{t('إلغاء التحديد', 'Clear selection')}</button></div>
      {canSend && <div className="flex flex-wrap items-end gap-3"><label className="min-w-52 flex-1 space-y-1"><span>{t('قالب الشهادة', 'Certificate template')}</span><select className={input} disabled={busy} value={templateId} onChange={event => setTemplateId(event.target.value)}><option value="">{t('قالب الفعالية أو الإعدادات الافتراضية', 'Event or settings default')}</option>{templates.map(template => <option key={template.id} value={template.id}>{template.nameAr}</option>)}</select></label><button type="button" disabled={busy || !selected.length} className={`${button} bg-[var(--color-accent)] text-[var(--color-accent-contrast)]`} onClick={() => void send()}>{t(`إرسال الشهادة (${selected.length})`, `Send certificate (${selected.length})`)}</button></div>}
      <input className={input} aria-label={t('البحث في الحضور', 'Search attendees')} placeholder={t('ابحث بالاسم أو البريد أو الرقم الجامعي', 'Search by name, email or university ID')} value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} />
      <p className="text-sm">{attendees.length} {t('حاضر', 'attendees')} · {attendees.filter(row => row.unregistered).length} {t('غير مسجل بالمنصة', 'unregistered')}</p>
      {loading ? <p role="status">{t('جارٍ التحميل…', 'Loading…')}</p> : <div className="overflow-x-auto"><table className="w-full text-start text-sm"><thead><tr><th>{t('تحديد', 'Select')}</th><th>{t('الاسم', 'Name')}</th><th>{t('البريد', 'Email')}</th><th>{t('بيانات الطالب', 'Student details')}</th><th>{t('الوسم', 'Tag')}</th><th>{t('الشهادة', 'Certificate')}</th></tr></thead><tbody>{visible.map(row => <tr key={row.email} className="border-t border-[var(--color-border)]"><td className="py-3"><input aria-label={`${t('تحديد', 'Select')} ${row.email}`} type="checkbox" disabled={busy || !canSend || row.restricted} checked={selected.includes(row.email)} onChange={event => setSelected(previous => event.target.checked ? [...previous, row.email] : previous.filter(email => email !== row.email))} /></td><td>{row.name}</td><td dir="ltr">{row.email}</td><td>{[row.universityId, row.college, row.major].filter(Boolean).join(' · ') || '—'}</td><td>{row.unregistered ? t('غير مسجل بالمنصة', 'Unregistered') : t('حساب مسجل', 'Registered')}{row.imported && ` · ${t('مستورد', 'Imported')}`}{row.restricted && ` · ${t('الحساب غير متاح', 'Account unavailable')}`}</td><td>{row.emailStatus === 'DELIVERED' ? t('تم الإرسال', 'Sent') : row.emailStatus || row.certificateStatus || '—'}{row.lastError && <p className="text-red-600">{row.lastError}</p>}</td></tr>)}</tbody></table></div>}
      <div className="flex items-center gap-3"><button type="button" className={button} disabled={page === 0} onClick={() => setPage(previous => previous - 1)}>{t('السابق', 'Previous')}</button><span>{page + 1} / {Math.max(1, Math.ceil(filtered.length / 50))}</span><button type="button" className={button} disabled={(page + 1) * 50 >= filtered.length} onClick={() => setPage(previous => previous + 1)}>{t('التالي', 'Next')}</button></div>
    </section>
    {results.length > 0 && <section className="space-y-2 rounded-xl border border-[var(--color-border)] p-4" aria-live="polite"><h2 className="font-bold">{t('نتيجة العملية', 'Operation results')}</h2><p>{results.filter(row => row.status === 'failed').length} {t('فشل', 'failed')} · {results.filter(row => ['imported', 'queued'].includes(row.status)).length} {t('نجح', 'succeeded')} · {results.filter(row => ['skipped', 'duplicate'].includes(row.status)).length} {t('مكرر أو سبق إرساله', 'duplicate or already queued')}</p>{results.filter(row => row.status === 'failed').slice(0, 20).map((row, index) => <p key={index} className="text-red-600">{row.email || `#${row.row}`} — {row.message}</p>)}<button type="button" className={button} onClick={() => downloadCSV('attendee-operation-results.csv', [['Row', 'Email', 'Status', 'Message'], ...results.map(row => [row.row, row.email, row.status, row.message])])}>{t('تنزيل النتائج', 'Download results')}</button></section>}
  </div>;
}
