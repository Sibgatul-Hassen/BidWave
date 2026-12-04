import QR from 'qrcode';
import { useEffect, useState } from 'react';

/** A QR code rendered locally (no third-party service ever sees the URL). Dark on white, so phones scan it reliably. */
export function QRCode({ value, size = 220, label }: { value: string; size?: number; label?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    QR.toDataURL(value, { margin: 1, width: size * 2, errorCorrectionLevel: 'M', color: { dark: '#0b1220', light: '#ffffff' } })
      .then((url) => !cancelled && setSrc(url))
      .catch(() => !cancelled && setSrc(null));
    return () => {
      cancelled = true;
    };
  }, [value, size]);
  return (
    <div className="qr" style={{ width: size, height: size }}>
      {src ? <img src={src} width={size} height={size} alt={label ?? `QR code for ${value}`} /> : <div className="skeleton" style={{ width: '100%', height: '100%' }} />}
    </div>
  );
}
