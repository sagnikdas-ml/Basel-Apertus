import { useEffect, useRef, useState } from 'react';
import { Camera, LoaderCircle, Upload } from 'lucide-react';
import type { PSM, Worker } from 'tesseract.js';
import { readIdentity } from '../lib/passport';
import type { IdentityReading } from '../lib/passport';

export function PassportScanner({ onConfirm }: { onConfirm: (number: string, document?: { number: string; name: string }) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const worker = useRef<Worker | null>(null);
  const alive = useRef(false);
  const reading = useRef(false);
  const generation = useRef(0);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('Opening camera…');
  const [number, setNumber] = useState('');
  const [idName, setIdName] = useState('');
  const [detected, setDetected] = useState<IdentityReading | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    alive.current = true;
    let cancelled = false;
    void (async () => {
      try {
        const media = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
        if (cancelled) { media.getTracks().forEach(track => track.stop()); return; }
        stream.current = media;
        if (video.current) { video.current.srcObject = media; await video.current.play(); }
        if (!cancelled) { setReady(true); setStatus('Fill the frame with the ID front or the passport photo page. Avoid glare.'); }
      } catch { if (!cancelled) { setError('Camera unavailable. Allow camera access, upload an image, or enter the document number below.'); setStatus(''); } }
    })();
    return () => { cancelled = true; alive.current = false; generation.current++; stream.current?.getTracks().forEach(track => track.stop()); void worker.current?.terminate(); worker.current = null; };
  }, []);

  const recognize = async (canvas: HTMLCanvasElement) => {
    if (reading.current) { canvas.width = 0; return; }
    reading.current = true;
    const job = ++generation.current;
    setBusy(true); setError(''); setNumber(''); setDetected(null);
    setStatus('Loading OCR… The first scan can take a moment.');
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const run = async () => {
        if (!worker.current) {
          const { createWorker } = await import('tesseract.js');
          if (!alive.current || generation.current !== job) return null;
          const created = await createWorker('eng');
          if (!alive.current || generation.current !== job || !reading.current) { await created.terminate(); return null; }
          worker.current = created;
        }
        if (!alive.current || generation.current !== job) return null;
        setStatus('Reading identity document…');
        // Sparse text handles the separated fields on an ID front better than a
        // single text block. A block pass recovers compact passport MRZ lines.
        await worker.current.setParameters({ tessedit_pageseg_mode: '11' as PSM });
        const first = await worker.current.recognize(canvas);
        if (!alive.current || generation.current !== job) return null;
        const raw = first.data.text;
        const mrzName = raw.match(/P<[A-Z<]{3}([A-Z]+(?:<[A-Z]+)*)<<([A-Z]+(?:<[A-Z]+)*)/);
        const printed = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        const surnameAt = printed.findIndex(line => /Surname|Cognome|Name.*Nom/i.test(line));
        const givenAt = printed.findIndex(line => /Given.name|Vorname|Pr[eé]nom|Prenum/i.test(line));
        setIdName(mrzName ? `${mrzName[2].replace(/</g, ' ').trim()} ${mrzName[1].replace(/</g, ' ').trim()}` : surnameAt >= 0 && givenAt >= 0 ? `${printed[givenAt + 1] || ''} ${printed[surnameAt + 1] || ''}`.trim() : '');
        const candidate = readIdentity(raw);
        if (candidate) return candidate;
        if (!alive.current || !worker.current) return null;
        setStatus('Looking for the machine-readable lines…');
        await worker.current.setParameters({ tessedit_pageseg_mode: '6' as PSM });
        const second = await worker.current.recognize(canvas);
        return readIdentity(second.data.text);
      };
      const result = await Promise.race([run(), new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('OCR timeout')), 60000);
      })]);
      if (!alive.current) return;
      setDetected(result); setNumber(result?.number || '');
      setStatus(result ? 'Check every character against the document before continuing.' : 'No unambiguous number found. Move closer, show the reverse MRZ of an ID, upload a clearer image, or enter it below.');
    } catch {
      generation.current++;
      void worker.current?.terminate(); worker.current = null;
      if (alive.current) { setError('Could not read this image. Check your connection, try a clearer photo, or enter the number below.'); setStatus(''); }
    } finally {
      clearTimeout(timeout); reading.current = false; canvas.width = 0; canvas.height = 0;
      if (alive.current) setBusy(false);
    }
  };
  const capture = async () => {
    if (!video.current?.videoWidth || reading.current) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.current.videoWidth; canvas.height = video.current.videoHeight;
    canvas.getContext('2d')!.drawImage(video.current, 0, 0);
    await recognize(canvas);
  };
  const upload = async (file?: File) => {
    if (!file || reading.current) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 20 * 1024 * 1024) {
      setError('Choose a JPEG, PNG or WebP image smaller than 20 MB.'); return;
    }
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      if (!alive.current) { bitmap.close(); return; }
      const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
      await recognize(canvas);
    } catch { if (alive.current) setError('This image could not be opened. Try a JPEG or PNG.'); }
  };
  return <div className="passport-scanner">
    <p>Show your ID or passport. Images stay in your browser.</p>
    <video ref={video} muted playsInline aria-label="Live identity document camera preview"/>
    <p role="status" aria-live="polite">{status}</p>
    {error && <p className="reception-error" role="alert">{error}</p>}
    <button type="button" className="secondary-action" disabled={!ready || busy} onClick={() => void capture()}>{busy ? <LoaderCircle className="spin" size={18}/> : <Camera size={18}/>} {busy ? 'Reading…' : 'Capture and read ID / passport'}</button>
    <label className="document-upload"><span><Upload size={16}/> Or upload a document image</span><input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void upload(file); }}/></label>
    {detected && <p className="document-detected">{detected.documentType}{detected.numberChecksum === true ? ' · Number check digit passed' : detected.numberChecksum === false ? ' · Number check digit failed — check the reading' : ' · Manual review required'}</p>}
    <label>Document number — review or correct<input autoComplete="off" value={number} disabled={busy} maxLength={20} onChange={event => { setNumber(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')); setDetected(null); }}/></label>
    <button type="button" className="reception-primary" disabled={busy || !number.trim()} onClick={() => onConfirm(number.trim(), { number: number.trim(), name: idName })}>Use this document number</button>
    <p className="small-note">Review the number before continuing.</p>
  </div>;
}
