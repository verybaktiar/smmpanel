import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

// Modal dipasang ke document.body lewat portal: lepas dari ancestor ber-transform
// atau ber-filter yang bisa menciptakan containing block untuk position: fixed.
// Overlay dan panel memakai aturan .overlay/.modal di ui.css (Tailwind).
// Tutup: Escape, klik backdrop, atau tombol X. Saat menutup, kelas .closing
// memainkan animasi keluar 0.16s dulu, lalu onClose dipanggil.
export default function Modal({
  onClose, label, as: Tag = 'div', onSubmit, className = '', closeOnEsc = true, children,
}) {
  const closingRef = useRef(false);

  const requestClose = () => {
    if (closingRef.current) return;
    const overlay = document.querySelector('body > .overlay');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!overlay || reduceMotion) { onClose(); return; }
    closingRef.current = true;
    overlay.classList.add('closing');
    setTimeout(onClose, 170);
  };

  useEffect(() => {
    if (!closeOnEsc) return undefined;
    const esc = (e) => { if (e.key === 'Escape') requestClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [closeOnEsc]);

  // Kunci scroll body saat modal terbuka; kembalikan saat unmount.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  // Fokus masuk ke panel saat dibuka, dan Tab dipagari di dalam panel (focus trap).
  const panelRef = useRef(null);
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return undefined;
    const prevActive = document.activeElement;
    const focusables = () => [...panel.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
      .filter((el) => !el.disabled && el.offsetParent !== null);
    const first = focusables()[0];
    if (first) first.focus();
    const trap = (e) => {
      if (e.key !== 'Tab') return;
      const list = focusables();
      if (list.length === 0) { e.preventDefault(); return; }
      const firstEl = list[0];
      const lastEl = list[list.length - 1];
      if (e.shiftKey && document.activeElement === firstEl) { e.preventDefault(); lastEl.focus(); }
      else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); firstEl.focus(); }
    };
    panel.addEventListener('keydown', trap);
    return () => {
      panel.removeEventListener('keydown', trap);
      if (prevActive && prevActive.focus) prevActive.focus();
    };
  }, []);

  return createPortal(
    <div
      className="overlay"
      onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose(); }}
    >
      <Tag
        ref={panelRef}
        className={`modal ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onSubmit={onSubmit}
      >
        <button type="button" className="modal-x" aria-label="Tutup modal" onClick={requestClose}>×</button>
        {children}
      </Tag>
    </div>,
    document.body,
  );
}
