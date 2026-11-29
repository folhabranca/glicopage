// Executado de forma síncrona no início do <body>, antes da primeira pintura:
// aplica o tema salvo e reserva o layout de conexão salva (evita "piscar" e saltos de layout).
// Páginas com data-standalone no <body> (limpeza.html) só usam o tema: o esqueleto pulsante
// do Tempo real é do app e nelas pulsaria para sempre.
(function () {
    try {
        if (localStorage.getItem('glc.theme') === 'light') document.body.dataset.theme = 'light';
        // Chaves do nome antigo do projeto (nsr.*: endereço, token, tamanho do texto): nada mais as lê,
        // e uma delas pode guardar um token; apaga
        for (const key of Object.keys(localStorage)) if (key.startsWith('nsr.')) localStorage.removeItem(key);
        if (!document.body.hasAttribute('data-standalone') && localStorage.getItem('glc.url')) {
            document.body.classList.add('conn-remembered');
        }
    } catch {
        // armazenamento indisponível (modo privado): segue com os padrões
    }
})();
