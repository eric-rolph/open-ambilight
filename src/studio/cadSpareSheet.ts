import { crewSheet } from './cadCrewSheet';
import { download } from './ui';
import './cadSpareSheet.css';

export function openCrewSheet(owner: HTMLDialogElement | null, title: string, report: Parameters<typeof crewSheet>[1]) {
  const html = crewSheet(title, report);
  const dialog = document.createElement('dialog');
  dialog.id = 'mi-crew';
  dialog.setAttribute('aria-label', 'Equipment request');
  dialog.innerHTML = `<header><strong>Equipment request</strong><button type="button" class="box" id="mi-sheet-save">Save HTML</button><button type="button" id="mi-sheet-print" class="primary" disabled>Print / PDF</button><button class="box" type="button" id="mi-sheet-close" autofocus>Close</button></header>
 <iframe title="Crew sheet" sandbox="allow-same-origin allow-modals"></iframe>`;
  const frame = dialog.querySelector('iframe')!;
  const button = (key: string) => dialog.querySelector<HTMLButtonElement>('#mi-sheet-' + key)!;
  const close = () => dialog.close();
  button('close').onclick = close;
  button('save').onclick = () => download('Studio equipment request.html', html, 'text/html;charset=utf-8');
  button('print').onclick = () => frame.contentWindow?.print();
  frame.onload = () => {
    button('print').disabled = false;
  };
  frame.srcdoc = html;
  dialog.onkeydown = (e) => e.stopPropagation();
  owner?.addEventListener('close', close);
  dialog.onclose = () => {
    owner?.removeEventListener('close', close);
    dialog.remove();
  };
  document.body.append(dialog);
  dialog.showModal();
}
