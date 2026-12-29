# Reconexão WEB R48.1 TESTE

Esta revisão é baseada na árvore `CHV-G8/CHV-REMOTE-DISCOVERY` em
`1a5773e10a8831c8a4ec89736fadd8aafe609977`, que continha a WEB R48.

Após uma conexão estabelecida, se o host deixar a sessão ou o WebSocket cair,
esta versão interrompe a entrada remota e tenta reconectar por até 45 segundos.
A cada tentativa apresenta ao relay a mesma credencial da sessão ativa em memória;
não salva nova credencial. Um erro explícito de senha ou recusa, a desistência
pelo botão Desconectar e o prazo esgotado encerram as tentativas.

Testes: `node --check docs/app.js`, `node --check docs/sw.js`,
`node tests/reconnect.cjs`. O teste local com conexão WebSocket real usa
Node com WebSocket integrado e Python com o pacote `websockets`:

1. Inicie `python tests/mock_relay.py` e aguarde `READY`.
2. Em outro terminal execute `node tests/reconnect_live.cjs`.
3. Encerre o relay de teste.

Os testes simulam o comportamento de host e relay. Não comprovam que os
serviços do Windows estejam corretamente instalados, conectados ou respondendo
na tela de login, nem validam o controle de janelas elevadas ou o iOS real.

O teste antigo `tests/video.cjs` do repositório original falha na própria base
R48, pois utiliza a função `showPasteContext`, ausente do `docs/app.js` nessa
mesma revisão. Ele foi preservado sem ser apresentado como teste aprovado.

A WEB R48.1 é uma variante de teste e não foi publicada na página existente.
Ela não inclui automaticamente alterações da WEB R47.3, que era outra base.
Não houve alteração dos serviços, privilégios ou do instalador Windows.
