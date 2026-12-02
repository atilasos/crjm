# QA de pré-produção do Y N5 A2

O candidato `f38689e9196eab21ac473a76f2e46b8f190a9691` passou a QA de 2 de dezembro de 2026. A execução usou `git archive` em `/tmp/crjm-y-n5-a2-portal.QJXBpn` e uma cópia local de `node_modules`. O smoke reutilizou os pacotes WASM gerados do N5 A1. O build completo voltou a compilar os cinco motores Rust e a gerar os seus pacotes.

## Gates

Cada gate adquiriu `/tmp/crjm-y-benchmark.lock` por sua vez. Os tempos são os segundos de execução sob o lock, excluindo a espera.

| Gate | Segundos | Resultado |
| --- | ---: | --- |
| `bun test` | 83.91 | 711 passaram, 0 falharam em 89 ficheiros. |
| `bun run i18n:check` | 0.36 | 11 testes passaram. 1910 mensagens em paridade em pt-PT, en e ne. |
| `bun run classroom:smoke` | 488.60 | 40 verificações em Chromium. O smoke HTTP encontrou os oito workers. |
| `bun run i18n:ui` | 21.24 | Passou a 1440, 1024 e 390 px, em ambos os temas e com persistência do idioma. |
| `bun run e2e:learner-core` | 68.77 | Duas partidas N5 concluídas. Tutor N2 e progresso guardado e restaurado. |
| `VITE_TOURNAMENT_SERVER_URL=wss://crjmai-torneio.infantinho.xyz bun run build` | 36.39 | Compilou os cinco motores WASM de raiz. |
| `./node_modules/.bin/tsc --noEmit --pretty false` | 3.98 | Zero diagnósticos. |
| `bash ./final-http.sh` | 10.07 | Worker e cinco WASMs validados por HTTP. Duas partidas N5 no dist final, domínio canónico simulado e integridade da cópia guardada. |

A primeira execução de `final-http.sh` parou antes de abrir o servidor, porque a comparação textual dos fingerprints detetou uma linha em branco extra. O gate passou após comparar os valores JSON.

## Partidas e perfil

O Chromium 158.0.8127.88 terminou duas partidas no dist final. O teste verificou a legalidade das jogadas, o vencedor, o fecho do tabuleiro e a atribuição do resultado. As duas respostas do worker versionado devolveram HTTP 200 e o SHA-256 do candidato.

| Lugar do aluno | Resultado no tabuleiro | Pedras | Evidência |
| --- | --- | ---: | --- |
| `jogador1` | Venceu Jogador 2 com Azul! | 64 | [Imagem do fim da partida](final-jogador1.jpg) |
| `jogador2` | Venceu Jogador 1 com Vermelho! | 42 | [Imagem do fim da partida](final-jogador2.jpg) |

O gate learner verificou o pedido de ajuda em modo tutor no N2 com o N5 competitivo selecionado. As duas partidas N5 preservaram a totalidade dos registos semeados de N2, N3 e N4. As duas metas de N2 continuaram concluídas. Depois das partidas dos outros níveis, um novo contexto Chromium restaurou o perfil com estes valores.

| Nível | Vitórias / partidas antes do N5 | Vitórias / partidas restauradas |
| --- | ---: | ---: |
| N2 | 3 / 4 | 4 / 6 |
| N3 | 2 / 3 | 2 / 5 |
| N4 | 1 / 2 | 1 / 4 |
| N5 | 0 / 0 | 0 / 2 |

## Build final por HTTP

Os seis ficheiros devolveram HTTP 200. Os corpos das respostas coincidiram byte a byte com o dist. Os cinco WASMs devolveram `application/wasm` e compilaram em Chromium via `WebAssembly.compileStreaming` e em Node via `WebAssembly.compile`.

| Caminho em dist | Bytes | SHA-256 |
| --- | ---: | --- |
| `ai/y/y.worker.js?v=n5-final-20261202` | 29736 | `e53326fcc0ad58f8c98c28c39dec368ff01f0b64f5e0c31b5a420b99ad7807ce` |
| `ai/atari-go/wasm/pkg/atari_go_ai_bg.wasm` | 77403 | `642fb1073da444ed39320fd6f7c06f5a94e7af08a374ded5d6b1a57708a53f22` |
| `ai/dominorio/wasm/pkg/dominorio_ai_bg.wasm` | 79932 | `8f81de119183d97ceb4c731029bbcdd45c280875d4b2bb0051eb7b4034fc0cb7` |
| `ai/nex/wasm/pkg/nex_ai_bg.wasm` | 114483 | `a6f9b1567521eaa8211634311b65810f5b5a1d5332ad83dca96195ed08c2beb0` |
| `ai/produto/wasm/pkg/produto_ai_bg.wasm` | 134465 | `7818f71ccbcab01b58f143d55b3835a9e730fae4bd250890ed171d7052df271f` |
| `ai/quelhas/wasm/pkg/quelhas_wasm_bg.wasm` | 80774 | `ca6d02b546dfbe6caef88b9eec00027ddfc2c41595add1fedb17100acfe41abc` |

Para testar o domínio canónico, o browser recebeu o build local no URL simulado `https://crjmai.infantinho.xyz/#/entrar`. O campo de servidor mostrou `wss://crjmai-torneio.infantinho.xyz` e ficou vazio no loopback.

## Build guardado

O dist completo está em `/home/proteu/.local/state/crjm/releases/y-n5-7fb1da43/new-dist`. A cópia corresponde ao build de QA nos 52 ficheiros do [manifesto SHA-256](dist.sha256). O SHA-256 do worker lido da cópia guardada é `e53326fcc0ad58f8c98c28c39dec368ff01f0b64f5e0c31b5a420b99ad7807ce`.

A sessão temporária do Agent Browser Hub e os servidores da QA foram fechados. A publicação fica pendente do council. [Evidência do browser e tempos dos gates](browser-evidence.json).

Os logs integrais e o verificador `final-http.sh` estão na cópia temporária. Para repetir a verificação do build, abre uma sessão Hub própria, exporta `HUB_CDP_URL` e corre `flock /tmp/crjm-y-benchmark.lock bash ./final-http.sh` nessa cópia.
