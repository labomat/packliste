import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ID } from '../db';
import { Icon } from '../icons';
import { usePhotoUrl } from '../photos';

/** Kleines Vorschaubild; Klick öffnet das Foto groß */
export function PhotoThumb({ id, className }: { id: ID; className?: string }) {
  const url = usePhotoUrl(id, 'thumb');
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={'photo-thumb' + (className ? ' ' + className : '')} title="Foto ansehen"
        onClick={(e) => { e.stopPropagation(); setOpen(true); }}>
        {url ? <img src={url} alt="" /> : <Icon name="photo_camera" />}
      </button>
      {open && <PhotoViewer id={id} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Foto bildschirmfüllend; Klick oder Esc schließt */
export function PhotoViewer({ id, src, onClose }: { id?: ID; src?: string; onClose: () => void }) {
  const url = usePhotoUrl(id, 'full');
  useEffect(() => {
    // vor dem Esc-Handler eines umgebenden Dialogs abfangen, damit nur das Foto schließt
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener('keydown', f, true);
    return () => window.removeEventListener('keydown', f, true);
  }, [onClose]);
  const shown = src ?? url;
  return createPortal(
    <div className="photo-viewer" onClick={(e) => { e.stopPropagation(); onClose(); }} role="dialog" aria-label="Foto">
      {shown ? <img src={shown} alt="" /> : <p className="muted">Foto wird geladen…</p>}
      <button type="button" className="icon-btn photo-close" aria-label="Schließen"><Icon name="close" /></button>
    </div>,
    document.body,
  );
}
