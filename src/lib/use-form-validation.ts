'use client';

/**
 * Uzbek form validation.
 *
 * Native validation is switched off (`noValidate`) because its messages follow
 * the browser language ("Please select an item in the list"). This hook checks
 * the same constraints and reports them in Uzbek: the offending field turns
 * red (`aria-invalid`) and gets a message underneath, and focus moves to the
 * first field that needs attention.
 *
 *   const { formRef, validate } = useFormValidation();
 *   <form ref={formRef} noValidate onSubmit={(e) => { e.preventDefault(); if (!validate()) return; … }}>
 */
import { useCallback, useRef } from 'react';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function labelOf(el: Control): string {
  const own = el.getAttribute('data-label') ?? el.getAttribute('aria-label');
  if (own) return own.trim();
  const label = el.closest('label');
  const text = label?.querySelector('span,strong')?.textContent ?? label?.textContent ?? '';
  return text.replace(/\s*\*\s*$/, '').trim() || el.name || 'Maydon';
}

function messageFor(el: Control): string {
  const label = labelOf(el);
  const v = el.validity;
  const input = el as HTMLInputElement;
  if (v.valueMissing) {
    if (el.dataset.message) return el.dataset.message;
    return el.tagName === 'SELECT' ? `${label}ni tanlang` : `${label}ni kiriting`;
  }
  if (el.type === 'number') {
    if (v.rangeUnderflow) return Number(input.min) > 0 ? `${label} 0 dan katta bo‘lishi kerak` : `${label} manfiy bo‘lmasin`;
    if (v.rangeOverflow) return `${label} ${input.max} dan katta bo‘lmasin`;
    if (v.stepMismatch || v.badInput) return `${label} noto‘g‘ri qiymatga ega`;
  }
  if (v.typeMismatch) return el.type === 'email' ? 'Email manzili noto‘g‘ri' : `${label} noto‘g‘ri formatda`;
  if (v.patternMismatch || v.badInput) return el.dataset.message ?? `${label} noto‘g‘ri formatda`;
  if (v.tooShort) return `${label} kamida ${input.minLength} ta belgidan iborat bo‘lsin`;
  if (v.tooLong) return `${label} ${input.maxLength} ta belgidan oshmasin`;
  return el.dataset.message ?? `${label} noto‘g‘ri to‘ldirilgan`;
}

function clearField(el: Control): void {
  el.removeAttribute('aria-invalid');
  const next = el.nextElementSibling;
  if (next?.classList.contains('field-error')) next.remove();
}

function checkField(el: Control): boolean {
  clearField(el);
  if (el.disabled || el.type === 'hidden' || el.type === 'checkbox' || el.type === 'radio' || el.type === 'file' || el.type === 'button') return true;
  if (el.checkValidity()) return true;
  el.setAttribute('aria-invalid', 'true');
  const note = document.createElement('p');
  note.className = 'field-error';
  note.setAttribute('role', 'alert');
  note.textContent = messageFor(el);
  el.insertAdjacentElement('afterend', note);
  return false;
}

export function useFormValidation<T extends HTMLFormElement = HTMLFormElement>() {
  const form = useRef<T | null>(null);

  const formRef = useCallback((node: T | null) => {
    form.current = node;
    if (!node) return;
    // a message disappears as soon as the field is corrected
    const onEdit = (e: Event) => {
      const t = e.target;
      if (t instanceof HTMLElement && 'checkValidity' in t && t.getAttribute('aria-invalid') === 'true' && (t as Control).checkValidity()) clearField(t as Control);
    };
    node.addEventListener('input', onEdit);
    node.addEventListener('change', onEdit);
  }, []);

  const validate = useCallback((): boolean => {
    const node = form.current;
    if (!node) return true;
    let first: Control | null = null;
    for (const el of Array.from(node.elements)) {
      if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) continue;
      if (!checkField(el) && !first) first = el;
    }
    first?.focus();
    return !first;
  }, []);

  const clear = useCallback(() => {
    const node = form.current;
    if (!node) return;
    for (const el of Array.from(node.elements)) {
      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) clearField(el);
    }
  }, []);

  return { formRef, validate, clear };
}
