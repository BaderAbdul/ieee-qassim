'use client';

import { readBackendResponse } from './backendResponse';
import { retryAttendanceRequest } from './retryAttendanceRequest';
import { API_BASE_URL } from './apiBase';

export { API_BASE_URL };

async function clerkToken(): Promise<string> {
  const token = await window.Clerk?.session?.getToken();
  if (!token) throw new Error('Sign in first. / سجّل دخولك أولًا.');
  return token;
}

// Compatible return shape with the old callable client; now talks to the FastAPI backend.
export function httpsCallable<Input = unknown, Output = unknown>(_unused: unknown, action: string) {
  return async (data?: Input): Promise<{ data: Output }> => {
    const token = await clerkToken();
    const attendanceAction = ['submitCheckIn', 'submitEventFeedback', 'initiatePendingCheckIn'].includes(action);
    const send = async () => {
      const response = await fetch(`${API_BASE_URL}/api/platform/${encodeURIComponent(action)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(data ?? {}),
        signal: AbortSignal.timeout(attendanceAction ? 15000 : ['renderCertificate', 'issueCertificates'].includes(action) ? 165000 : action === 'processNotifications' ? 65000 : 45000),
      });
      const result = await readBackendResponse(response);
      if (!('data' in result)) throw new Error('Invalid server response. / رد الخادم غير صالح.');
      return { data: result.data as Output };
    };
    return attendanceAction ? retryAttendanceRequest(send) : send();
  };
}

export async function apiGet<Output = unknown>(path: string, params?: Record<string, string | undefined>): Promise<Output> {
  const token = path.startsWith('/api/public/') ? null : await window.Clerk?.session?.getToken().catch(() => null);
  const url = new URL(`${API_BASE_URL}${path}`);
  for (const [key, value] of Object.entries(params ?? {})) if (value !== undefined) url.searchParams.set(key, value);
  const response = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(20000),
  });
  const result = await readBackendResponse(response, true, true);
  return result as Output;
}

// Generic JSON request to a plain REST path (not /api/platform/{action}) -- used by the
// roles/teams/badges/privileges admin endpoints, which have their own verbs and URL params.
export async function apiSend<Output = unknown>(method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<Output> {
  const token = await clerkToken();
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(path.includes('/attendees/') || path.startsWith('/api/admin/templates/') && ['import-powerpoint', 'preview', 'qr-background'].includes(path.split('/').at(-1) || '') ? 120000 : path === '/api/admin/mail/messages' && method === 'POST' ? 120000 : path === '/api/admin/mail/settings/verify' ? 35000 : 20000),
  });
  const result = await readBackendResponse(response, true, true);
  return result as Output;
}

export async function uploadEventReport(eventId: number, file: File): Promise<import('./types').EventReport> {
  if (!/\.pdf$/i.test(file.name) || file.size === 0 || file.size > 10 * 1024 * 1024)
    throw new Error('Choose a PDF up to 10 MB. / اختر ملف PDF حتى ١٠ ميجابايت.');
  const token = await clerkToken();
  const form = new FormData(); form.append('file', file);
  const response = await fetch(`${API_BASE_URL}/api/admin/events/${eventId}/report`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form, signal: AbortSignal.timeout(90000),
  });
  return await readBackendResponse(response, true, true) as unknown as import('./types').EventReport;
}

export async function downloadEventReport(eventId: number, filename: string): Promise<void> {
  const token = await clerkToken();
  const response = await fetch(`${API_BASE_URL}/api/admin/events/${eventId}/report`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) { await readBackendResponse(response, true, true); return; }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a'); link.href = url; link.download = filename;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Downloads the caller's personal PDF attachment of a staff message. */
export async function downloadMessageAttachment(messageId: string, filename = 'certificate.pdf'): Promise<void> {
  const token = await clerkToken();
  const response = await fetch(`${API_BASE_URL}/api/me/messages/${encodeURIComponent(messageId)}/attachment`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) { await readBackendResponse(response, true, true); return; }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a'); link.href = url; link.download = filename;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

import { compressImage } from './imageCompressor';

export async function uploadImage(file: File, purpose: 'avatar' | 'event' | 'email', previousUrl?: string | null) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Use JPG, PNG or WebP images.');
  }

  // Automatically compress and resize client-side before uploading
  // Avatars are downscaled to 800x800, Event posters/covers up to 1920x1920 WebP
  const compressedFile = await compressImage(file, {
    maxWidth: purpose === 'avatar' ? 800 : 1920,
    maxHeight: purpose === 'avatar' ? 800 : 1920,
    quality: purpose === 'avatar' ? 0.82 : 0.85,
    mimeType: 'image/webp'
  });

  if (compressedFile.size > 3 * 1024 * 1024) {
    throw new Error('Choose an image under 3 MB. / اختر صورة بحجم أقل من 3 ميجابايت.');
  }

  const token = await clerkToken();
  const form = new FormData();
  form.append('file', compressedFile);
  form.append('purpose', purpose);
  if (previousUrl) form.append('previousUrl', previousUrl);
  const response = await fetch(`${API_BASE_URL}/api/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
    signal: AbortSignal.timeout(55000)
  });
  const result = await readBackendResponse(response);
  if (typeof result.url !== 'string' || !result.url.startsWith('https://')) throw new Error('Invalid upload response. / رد رفع الصورة غير صالح.');
  return result.url;
}


