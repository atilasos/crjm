# QA de pré-produção do Y N5 A3

O candidato `99e7ecb4cc96f4565b973efcba6fce18424e5ca6` passou a QA de 2 de dezembro de 2026. A execução usou `git archive` em `/tmp/crjm-y-n5-a3-portal.qUmCrev9` e uma cópia local de `node_modules`. O smoke reutilizou os pacotes WASM gerados na QA N5 A2. O build completo voltou a compilar os cinco motores Rust e a gerar os seus pacotes.

## Gates

Cada gate adquiriu `/tmp/crjm-y-benchmark.lock` por sua vez. Os tempos são os segundos de execução sob o lock, excluindo a espera.

| Gate | Segundos | Resultado |
| --- | ---: | --- |
| `bun test` | 84.42 | 711 passaram, 0 falharam em 89 ficheiros. |
| `bun run i18n:check` | 0.38 | 11 testes passaram. 1910 mensagens em paridade em pt-PT, en e ne. |
| `bun run classroom:smoke` | 491.20 | 40 verificações em Chromium. O smoke HTTP encontrou os oito workers. |
| `bun run i18n:ui` | 21.99 | Passou a 1440, 1024 e 390 px, em ambos os temas e com persistência do idioma. |
| `bun run e2e:learner-core` | 70.12 | Duas partidas N5 concluídas. Tutor N2 e progresso guardado e restaurado. |
| `VITE_TOURNAMENT_SERVER_URL=wss://crjmai-torneio.infantinho.xyz bun run build` | 36.28 | Compilou os cinco motores WASM de raiz. |
| `./node_modules/.bin/tsc --noEmit --pretty false` | 4.12 | Zero diagnósticos. |
| `bash ./final-http.sh` | 10.30 | Worker e cinco WASMs validados por HTTP. Duas partidas N5 no dist final, domínio canónico simulado e integridade da cópia guardada. |
| `bash ./run-final-learner.sh` | 70.86 | Tutor N2 e registos anteriores verificados no frontend do dist final com API local. |

O primeiro smoke foi interrompido quando identifiquei um erro na cópia temporária do WASM do Nex. Repeti o gate completo com os cinco pacotes no caminho esperado.

## Partidas e perfil

O Chromium 158.0.8127.88 terminou duas partidas no dist final. O teste verificou a legalidade das jogadas, o vencedor, o fecho do tabuleiro e a atribuição do resultado. As duas respostas do worker versionado devolveram HTTP 200 e o SHA-256 do candidato.

| Lugar do aluno | Resultado no tabuleiro | Pedras | Evidência |
| --- | --- | ---: | --- |
| `jogador1` | Venceu Jogador 2 com Vermelho! | 66 | [Imagem do fim da partida](final-jogador1.jpg) |
| `jogador2` | Venceu Jogador 1 com Vermelho! | 46 | [Imagem do fim da partida](final-jogador2.jpg) |

O teste de perfil serviu o frontend do dist final com a API de aprendizagem do candidato e uma base de dados local de teste. Verificou o pedido de ajuda em modo tutor no N2 com o N5 competitivo selecionado. As duas partidas N5 preservaram a totalidade dos registos semeados de N2, N3 e N4. As duas metas de N2 continuaram concluídas. Depois das partidas dos outros níveis, um novo contexto Chromium restaurou o perfil com estes valores.

| Nível | Vitórias / partidas antes do N5 | Vitórias / partidas restauradas |
| --- | ---: | ---: |
| N2 | 3 / 4 | 3 / 6 |
| N3 | 2 / 3 | 2 / 5 |
| N4 | 1 / 2 | 1 / 4 |
| N5 | 0 / 0 | 0 / 2 |

## Build final por HTTP

Os seis ficheiros devolveram HTTP 200. Os corpos das respostas coincidiram byte a byte com o dist. Os cinco WASMs devolveram `application/wasm` e compilaram em Chromium via `WebAssembly.compileStreaming` e em Node via `WebAssembly.compile`.

| Caminho em dist | Bytes | SHA-256 |
| --- | ---: | --- |
| `ai/y/y.worker.js?v=n5-final-20261202` | 29785 | `08666e614299ba1c8e301d0f463afcfb3ef9c3222ab38b816869b0698f87cc43` |
| `ai/atari-go/wasm/pkg/atari_go_ai_bg.wasm` | 77403 | `642fb1073da444ed39320fd6f7c06f5a94e7af08a374ded5d6b1a57708a53f22` |
| `ai/dominorio/wasm/pkg/dominorio_ai_bg.wasm` | 79932 | `8f81de119183d97ceb4c731029bbcdd45c280875d4b2bb0051eb7b4034fc0cb7` |
| `ai/nex/wasm/pkg/nex_ai_bg.wasm` | 114483 | `a6f9b1567521eaa8211634311b65810f5b5a1d5332ad83dca96195ed08c2beb0` |
| `ai/produto/wasm/pkg/produto_ai_bg.wasm` | 134465 | `7818f71ccbcab01b58f143d55b3835a9e730fae4bd250890ed171d7052df271f` |
| `ai/quelhas/wasm/pkg/quelhas_wasm_bg.wasm` | 80774 | `ca6d02b546dfbe6caef88b9eec00027ddfc2c41595add1fedb17100acfe41abc` |

Para testar o domínio canónico, o browser recebeu o build local no URL simulado `https://crjmai.infantinho.xyz/#/entrar`. O campo de servidor mostrou `wss://crjmai-torneio.infantinho.xyz` e ficou vazio no loopback.

## Build guardado

O dist completo está em `/home/proteu/.local/state/crjm/releases/y-n5-bd20b5cc/new-dist`. A cópia corresponde ao build de QA nos 52 ficheiros do [manifesto SHA-256](dist.sha256), também guardado ao lado do dist como `new-dist.sha256`. O SHA-256 do worker lido da cópia guardada é `08666e614299ba1c8e301d0f463afcfb3ef9c3222ab38b816869b0698f87cc43`.

O perfil `research` estava ocupado pela QA móvel. Esta execução usou uma sessão `temporary` própria e encerrou-a com os servidores locais da QA. [Evidência do browser e tempos dos gates](browser-evidence.json).

A QA do portal usou o Bun 1.3.4 instalado nas dependências do projeto. A arena usou o Bun 1.3.14 do sistema. O worker servido pelo build do portal corresponde ao SHA-256 registado pela arena.

Para repetir a verificação HTTP, preparar o build completo em `dist/`, conferir os ficheiros com `(cd dist && sha256sum -c ../artifacts/y-arena/n5-a3/portal/dist.sha256)` e servi-lo com `PORT=3198 bun serve-dist.ts` e abrir uma sessão própria no Agent Browser Hub. Com `HUB_CDP_URL` dessa sessão e `QA_STATIC_URL=http://127.0.0.1:3198/`, executar na raiz do repositório `bun scripts/run-browser-gate.ts artifacts/y-arena/n5-a3/portal/verify-final.mjs`. Fechar a sessão e o servidor no final. [Verificador HTTP e Chromium](verify-final.mjs)

Após libertar o perfil `research`, repetimos a verificação HTTP do pacote nesse perfil. O Chromium concluiu duas partidas, uma em cada lugar, com o worker aprovado, compilou os cinco WASM e confirmou o endereço do torneio no domínio canónico simulado. [Evidência da repetição](research-browser.json)

O teste de progresso comparou os contadores do perfil antes e depois de cada partida nos dois lugares. [Resultados no perfil research](research-progress.json)
