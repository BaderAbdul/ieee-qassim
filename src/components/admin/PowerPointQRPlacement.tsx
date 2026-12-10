'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { apiSend } from '@/lib/backend';
import type { PowerPointQrPlacement } from '@/lib/certificateTemplates';

const input = 'w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-2 text-sm';
const button = 'rounded-xl border border-[var(--color-border)] px-3 py-2 text-sm disabled:opacity-40';
const floor = (value: number) => Math.floor((value + 1e-8) * 10) / 10;
const precise = (value: number) => Math.round(value * 1000) / 1000;

function MillimetreInput({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (value: number) => void }) {
  const [{ source, draft }, setDraft] = useState({ source: value, draft: String(value) });
  if (source !== value) setDraft({ source: value, draft: String(value) });
  const commit = () => {
    const parsed = draft === '' ? value : Number(draft);
    const next = Math.min(max, Math.max(min, Number.isFinite(parsed) ? parsed : value));
    setDraft({ source: value, draft: String(next) }); onChange(next);
  };
  return <input className={input} type="number" min={min} max={max} step="any" value={draft} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(); } }} onChange={event => {
    setDraft({ source: value, draft: event.target.value });
    const parsed = Number(event.target.value);
    if (event.target.value !== '' && Number.isFinite(parsed) && parsed >= min && parsed <= max) onChange(parsed);
  }} />;
}

export default function PowerPointQRPlacement({ width, height, placement, isAr, disabled, code, presentation, values, onChange }: {
  width: number; height: number; placement?: PowerPointQrPlacement; isAr: boolean; disabled: boolean;
  code: string; presentation: string; values: Record<string, string>; onChange: (placement?: PowerPointQrPlacement) => void;
}) {
  const t = (ar: string, en: string) => isAr ? ar : en;
  const slideWidth = width / 36000, slideHeight = height / 36000;
  const maxSize = floor(Math.min(100, slideWidth, slideHeight));
  const stage = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [background, setBackground] = useState<{ key: readonly [string, string, number]; image?: string; slideNumber?: number; error?: string }>();
  const valueKey = JSON.stringify(values);
  const backgroundKey = useMemo(() => [presentation, valueKey, refresh] as const, [presentation, valueKey, refresh]);
  const enabled = !!placement;
  useEffect(() => {
    if (!enabled || !presentation) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const result = await apiSend<{ image: string; slideNumber: number }>('POST', '/api/admin/templates/qr-background', {
          definition: { kind: 'powerpoint', presentation }, values: JSON.parse(valueKey),
        });
        if (active) setBackground({ key: backgroundKey, ...result });
      } catch (error) { if (active) setBackground({ key: backgroundKey, error: error instanceof Error ? error.message : 'Preview failed' }); }
    }, 350);
    return () => { active = false; window.clearTimeout(timer); };
  }, [enabled, presentation, valueKey, backgroundKey]);
  const currentBackground = background?.key === backgroundKey ? background : undefined;
  const update = (patch: Partial<PowerPointQrPlacement>) => {
    if (disabled || !placement) return;
    const sizeMm = Math.min(maxSize, Math.max(10, Math.round((patch.sizeMm ?? placement.sizeMm) * 10) / 10));
    onChange({ sizeMm,
      leftMm: Math.min(slideWidth - sizeMm, Math.max(0, precise(patch.leftMm ?? placement.leftMm))),
      topMm: Math.min(slideHeight - sizeMm, Math.max(0, precise(patch.topMm ?? placement.topMm))),
    });
  };
  const preset = (corner: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center') => {
    if (!placement) return;
    const right = floor(slideWidth - placement.sizeMm), bottom = floor(slideHeight - placement.sizeMm);
    const margin = Math.min(10, right / 2, bottom / 2);
    update(corner === 'center' ? { leftMm: right / 2, topMm: bottom / 2 }
      : { leftMm: corner.endsWith('right') ? right - margin : margin,
        topMm: corner.startsWith('bottom') ? bottom - margin : margin });
  };
  const point = (clientX: number, clientY: number) => {
    const rect = stage.current!.getBoundingClientRect();
    return { x: (clientX - rect.left) / rect.width * slideWidth, y: (clientY - rect.top) / rect.height * slideHeight };
  };
  return <fieldset disabled={disabled} className="space-y-4 rounded-xl border border-[var(--color-border)] p-4">
    <legend className="px-2 font-bold">{t('حجم QR وموضعه', 'QR size and position')}</legend>
    <p className="text-sm">{t('حجم الخط لا يغيّر حجم QR. استخدم مقاسًا وموضعًا دقيقين هنا، ثم حدّث معاينة PDF.', 'Font size does not change the QR image. Set its exact size and position here, then update the PDF preview.')}</p>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!placement} disabled={disabled || maxSize < 10} onChange={event => {
      if (!event.target.checked) { onChange(undefined); return; }
      const sizeMm = Math.min(25, maxSize);
      onChange({ sizeMm, leftMm: floor(Math.max(0, slideWidth - sizeMm - 10)), topMm: floor(Math.max(0, slideHeight - sizeMm - 10)) });
    }} />{t('تحديد الحجم والموضع بشكل مستقل عن مربع النص', 'Set size and position independently of the text box')}</label>
    {!placement ? <p className="text-xs text-[var(--color-text-muted)]">{t('حاليًا يتبع الرمز مربع {{certificate.QR}} في الملف: مربع بحجم الضلع الأقصر، في وسط مربع النص.', 'Currently follows the {{certificate.QR}} text box: a square fitted to its shorter side and centered in the box.')}</p> : <>
      <p className="text-xs text-[var(--color-text-muted)]">{t('الأبعاد تشمل المسافة الشفافة الآمنة حول الرمز. اليسار والأعلى من حافة الشريحة، وليس من مركز الرمز. المقاس المقترح للبدء ٢٥ مم.', 'Size includes the transparent quiet zone. Left and top measure from the slide edge to the QR square, not its center. Start with 25 mm.')}</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{([
        ['sizeMm', 'الحجم (مم)', 'Size (mm)', 10, maxSize],
        ['leftMm', 'من اليسار (مم)', 'From left (mm)', 0, slideWidth - placement.sizeMm],
        ['topMm', 'من الأعلى (مم)', 'From top (mm)', 0, slideHeight - placement.sizeMm],
      ] as const).map(([key, ar, en, min, max]) => <label key={key} className="block space-y-1 text-sm"><span>{t(ar, en)}</span><MillimetreInput value={placement[key]} min={min} max={max} onChange={value => update({ [key]: value })} /></label>)}
        <label className="block space-y-1 text-sm"><span>{t('من الأسفل (مم)', 'From bottom (mm)')}</span><MillimetreInput value={Math.max(0, precise(slideHeight - placement.sizeMm - placement.topMm))} min={0} max={slideHeight - placement.sizeMm} onChange={value => update({ topMm: slideHeight - placement.sizeMm - value })} /></label>
      </div>
      <p className="text-xs text-[var(--color-text-muted)]">{t('لملامسة الحافة السفلية، اجعل «من الأسفل» ٠ مم. يشمل القياس مربع QR الكامل والمسافة الشفافة المحيطة به.', 'Set “From bottom” to 0 mm to align with the bottom edge. This measures the entire QR square, including its transparent quiet zone.')}</p>
      <div className="flex flex-wrap gap-2">{([
        ['top-left', 'أعلى اليسار', 'Top left'], ['top-right', 'أعلى اليمين', 'Top right'],
        ['bottom-left', 'أسفل اليسار', 'Bottom left'], ['bottom-right', 'أسفل اليمين', 'Bottom right'], ['center', 'الوسط', 'Center'],
      ] as const).map(([corner, ar, en]) => <button key={corner} type="button" className={button} onClick={() => preset(corner)}>{t(ar, en)}</button>)}</div>
      <div className="mx-auto w-full max-w-xl space-y-2" dir="ltr">
        {!currentBackground ? <p role="status" className="rounded-lg bg-[var(--color-surface-2)] p-8 text-center">{t('جارٍ إنشاء خلفية الشهادة الفعلية…', 'Rendering the actual certificate background…')}</p> : currentBackground.error ? <div role="alert" className="space-y-2 p-4"><p>{currentBackground.error}</p><button type="button" className={button} onClick={() => setRefresh(previous => previous + 1)}>{t('إعادة تحميل الخلفية', 'Reload background')}</button></div> : <svg ref={stage} viewBox={`0 0 ${slideWidth} ${slideHeight}`} style={{ aspectRatio: `${slideWidth} / ${slideHeight}` }} className="block w-full touch-none rounded-lg border border-[var(--color-border)]" aria-label={t('خلفية الشهادة الفعلية: اسحب QR لتحديد موضعه', 'Actual certificate background: drag the QR to position it')}
          onPointerMove={event => { if (!drag.current || disabled) return; const current = point(event.clientX, event.clientY); update({ leftMm: current.x - drag.current.x, topMm: current.y - drag.current.y }); }}
          onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
          <image href={currentBackground.image} x={0} y={0} width={slideWidth} height={slideHeight} preserveAspectRatio="none" />
          <g transform={`translate(${placement.leftMm}, ${placement.topMm})`} style={{ cursor: disabled ? 'default' : 'move' }} tabIndex={disabled ? -1 : 0} role="button" aria-label={t('موضع QR. استخدم الأسهم للتحريك بمقدار ١ مم.', 'QR position. Use arrow keys to move by 1 mm.')}
            onKeyDown={event => { const moves: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }; const move = moves[event.key]; if (move) { event.preventDefault(); update({ leftMm: placement.leftMm + move[0], topMm: placement.topMm + move[1] }); } }}
            onPointerDown={event => { if (disabled) return; const current = point(event.clientX, event.clientY); drag.current = { x: current.x - placement.leftMm, y: current.y - placement.topMm }; stage.current?.setPointerCapture(event.pointerId); }}>
            <QRCodeSVG value={`https://www.ieeequ.online/ar/verify/${code || 'example'}`} size={placement.sizeMm} bgColor="transparent" fgColor="#ffffff" level="M" marginSize={4} boostLevel={false} />
            <rect width={placement.sizeMm} height={placement.sizeMm} fill="transparent" stroke="#38bdf8" strokeWidth={.3} strokeDasharray="1 1" />
          </g>
        </svg>}
        <p className="text-xs text-[var(--color-text-muted)]">{t('خلفية الشهادة مع بيانات التجربة؛ الإطار الأزرق لا يُطبع.', 'Actual certificate background with test values; the blue guide does not print.')} {currentBackground?.slideNumber && `${t('الشريحة', 'Slide')} ${currentBackground.slideNumber} · `}{slideWidth.toFixed(1)} × {slideHeight.toFixed(1)} mm</p>
      </div>
      <p className="text-xs text-[var(--color-text-muted)]">{t('اترك {{certificate.QR}} في الشريحة كعلامة فقط. الإعدادات هنا تتجاوز مربع النص في كل شريحة تحتوي الرمز. استخدم علامة QR واحدة لكل شريحة.', 'Keep {{certificate.QR}} on the slide as a marker. These settings override its text box on every slide containing the marker. Use one QR marker per slide.')}</p>
    </>}
  </fieldset>;
}
