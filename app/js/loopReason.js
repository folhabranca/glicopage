import { t } from './i18n.js';
// Mensagem do algoritmo do loop (OpenAPS, AAPS, Trio; em inglês) resumida em português.
// Só as frases mais comuns são traduzidas; o resto passa como veio. É dado do servidor: quem
// mostra o texto precisa usar textContent (nunca innerHTML).
const PHRASES = [
    [/no temp required/gi, () => t('loop.noTempRequired')],
    [/temp basal of ([\d.]+)U\/h for (\d+)m required/gi, (_, rate, minutes) => t('loop.tempFor', { rate, minutes })],
    [/(?:setting|enacted|suggested) temp basal(?: to)? ([\d.]+)U\/h(?: for (\d+)m)?/gi,
        (_, rate, minutes) => (minutes ? t('loop.tempFor', { rate, minutes }) : t('loop.temp', { rate }))],
    [/cancel(?:ing)? temp/gi, () => t('loop.tempCanceled')],
    [/no temp set/gi, () => t('loop.noTemp')],
    [/\bis (?:greater|higher) than\b/gi, () => t('loop.above')],
    [/\bis (?:less|lower) than\b/gi, () => t('loop.below')],
    [/carbs (\d+)g/gi, (_, grams) => t('loop.carbs', { grams })],
    [/insulin ([\d.]+)U/gi, (_, units) => t('loop.insulin', { units })]
];

export function describeLoopReason(reason) {
    if (!reason) return t('loop.none');
    let text = String(reason);
    // Mensagens longas trazem o raciocínio inteiro; a decisão vem depois da última seta
    if (text.length > 100 && text.includes('->')) text = text.slice(text.lastIndexOf('->') + 2).trim();
    for (const [pattern, replacement] of PHRASES) text = text.replace(pattern, replacement);
    return text;
}
