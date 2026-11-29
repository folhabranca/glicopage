// Build novo publicado: uma aba aberta há dias (o painel na TV, o app instalado) continua rodando a
// versão que carregou. O build.sh grava a data do build no <meta name="glicopage-build"> e em
// version.json; aqui, de tempos em tempos, o app consulta o version.json (sem cache) e compara.
// Diferente: uma faixa com "Atualizar". No painel, sem ninguém para tocar, recarrega sozinho, mas só com
// os alarmes desligados: depois de recarregar, o som só volta com um toque na tela.
import { $, show } from '../dom.js';
import { monitorRunning } from './monitor.js';

const EVERY_MS = 30 * 60 * 1000;

// Puro (testado em tests/build_info.test.js): o build publicado é outro?
export function isNewBuild(current, remote) {
    return Boolean(current && typeof remote === 'string' && remote && remote !== current);
}

const currentBuild = () => document.querySelector('meta[name="glicopage-build"]')?.content || '';
let checking = false;
let found = false;

async function check() {
    if (checking || found || document.hidden) return;
    checking = true;
    try {
        const res = await fetch('version.json', { cache: 'no-store' });
        if (!res.ok) return;
        const { build } = await res.json();
        if (isNewBuild(currentBuild(), build)) newBuild();
    } catch {
        // sem rede ou arquivo inválido: tenta na próxima vez
    } finally {
        checking = false;
    }
}

function newBuild() {
    found = true;
    if (document.body.classList.contains('panel-on') && !monitorRunning()) {
        location.reload();
        return;
    }
    show('update-banner', true);
}

export function initUpdateCheck() {
    // rodando direto de app/, sem build, não há data para comparar
    if (!currentBuild()) return;
    $('update-reload')?.addEventListener('click', () => location.reload());
    setInterval(check, EVERY_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    window.addEventListener('online', check);
}
