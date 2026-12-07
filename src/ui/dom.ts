import { icon, type IconName } from './icons';

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | undefined> = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined) e.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}

export interface ButtonOpts {
  label: string;
  icon?: IconName;
  /** アイコンだけ表示し、label は読み上げ・ツールチップに使う */
  iconOnly?: boolean;
  active?: boolean;
  disabled?: boolean;
  shortcut?: string;
  className?: string;
  onClick: (e: MouseEvent) => void;
}

export function button(o: ButtonOpts): HTMLButtonElement {
  const title = o.shortcut ? `${o.label}（${o.shortcut}）` : o.label;
  const b = el('button', { type: 'button', title, 'aria-label': o.label, class: o.className });
  if (o.icon) b.append(icon(o.icon));
  if (!o.iconOnly) b.append(el('span', { class: 'label' }, o.label));
  if (o.iconOnly) b.classList.add('icon-only');
  if (o.active) {
    b.classList.add('active');
    b.setAttribute('aria-pressed', 'true');
  }
  if (o.disabled) b.disabled = true;
  b.addEventListener('click', o.onClick);
  return b;
}

/** 長押し（タッチ）と右クリックを同じ扱いにする */
export function onSecondary(target: HTMLElement, fn: () => void): void {
  target.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    fn();
  });
  let timer = 0;
  target.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    timer = window.setTimeout(() => {
      timer = 0;
      fn();
    }, 450);
  });
  const cancel = () => clearTimeout(timer);
  target.addEventListener('pointerup', cancel);
  target.addEventListener('pointerleave', cancel);
  target.addEventListener('pointercancel', cancel);
}

/** 画面下（スマホ）または中央（PC）に出るダイアログ */
export function dialog(title: string, body: Node[], actions: { label: string; primary?: boolean; onClick: () => boolean | void }[]): void {
  const backdrop = el('div', { class: 'modal-backdrop' });
  const close = () => backdrop.remove();
  const box = el(
    'div',
    { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    el('h2', {}, title),
    ...body,
    el(
      'div',
      { class: 'modal-actions' },
      ...actions.map((a) =>
        button({
          label: a.label,
          className: a.primary ? 'primary' : undefined,
          onClick: () => {
            if (a.onClick() !== false) close();
          },
        }),
      ),
    ),
  );
  backdrop.append(box);
  backdrop.addEventListener('pointerdown', (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
  });
  document.body.append(backdrop);
  (box.querySelector('input, button.primary') as HTMLElement | null)?.focus();
}

/** 少しの間だけ出る通知 */
export function toast(message: string): void {
  const t = el('div', { class: 'toast', role: 'status' }, message);
  document.body.append(t);
  setTimeout(() => t.remove(), 2400);
}
