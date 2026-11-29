// Menus do cabeçalho (conexão e alarmes): abrir um fecha o outro; clique fora ou Esc fecha.
import { $ } from '../dom.js';

const menus = [];

function setOpen(menu, open) {
    $(menu.panel)?.classList.toggle('hidden', !open);
    $(menu.toggle)?.setAttribute('aria-expanded', String(open));
}

const isOpen = menu => !$(menu.panel)?.classList.contains('hidden');

export function closeMenus() {
    menus.forEach(m => setOpen(m, false));
}

// `onOpen`: chamado a cada abertura (o painel de conexão verifica o status de novo)
export function initMenu(root, toggle, panel, onOpen) {
    const menu = { root, toggle, panel };
    if (!menus.length) {
        document.addEventListener('click', event => {
            for (const m of menus) if (!$(m.root)?.contains(event.target)) setOpen(m, false);
        });
        document.addEventListener('keydown', event => {
            const open = menus.find(isOpen);
            if (event.key !== 'Escape' || !open) return;
            setOpen(open, false);
            $(open.toggle)?.focus();
        });
    }
    menus.push(menu);
    $(toggle)?.addEventListener('click', event => {
        event.stopPropagation();
        const opening = !isOpen(menu);
        closeMenus();
        setOpen(menu, opening);
        if (opening) onOpen?.();
    });
}
