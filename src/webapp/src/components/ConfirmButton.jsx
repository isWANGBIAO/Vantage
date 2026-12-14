import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Trash2 } from 'lucide-react';
import { useDisplayLanguage } from '../context/DisplayLanguageContext.jsx';
import './ConfirmButton.css';

// A native modal supplies top-layer stacking, inert siblings, Escape and
// focus return. Dismissal (including unmount) must never be a confirmation.
export default function ConfirmButton({ children, heading, message, action, onConfirm, ...trigger }) {
  const { t } = useDisplayLanguage();
  const dialog = useRef(null);
  const cancel = useRef(null);
  const titleId = useId();
  const descriptionId = useId();

  // Background tabs stay mounted. A history navigation must not leave
  // their destructive action in the top layer on a different page.
  useEffect(() => {
    const dismiss = () => dialog.current?.close();
    window.addEventListener('hashchange', dismiss);
    return () => window.removeEventListener('hashchange', dismiss);
  }, []);

  return (
    <>
      <button
        {...trigger}
        type="button"
        aria-haspopup="dialog"
        onClick={event => {
          event.currentTarget.focus({ preventScroll: true });
          dialog.current.showModal();
          cancel.current.focus({ preventScroll: true });
        }}
      >
        {children}
      </button>
      {createPortal(
        <dialog ref={dialog} className="glass-confirm" aria-labelledby={titleId} aria-describedby={descriptionId}>
          <div className="glass-confirm-icon"><Trash2 aria-hidden="true" /></div>
          <h2 id={titleId}>{heading}</h2>
          <p id={descriptionId}>{message}</p>
          <div className="glass-confirm-actions">
            <button ref={cancel} type="button" onClick={() => dialog.current.close()}>{t('common.cancel')}</button>
            <button type="button" data-confirm-action disabled={trigger.disabled} onClick={() => {
              if (!dialog.current?.open) return;
              dialog.current.close();
              onConfirm();
            }}>{action}</button>
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
}
