# Exercícios de transição do Atari Go V7

Configuração da arena SHA-256 `3803568eb31eec79dc98dc45877226e15c5d751e2224f34f222af336f812260a`. O percurso usou o portal do produto `3da12ea7de05f08a8445e5261a13cab799e5c9d7`, a revisão de assets `bf6de7ff07faedf35d0431170d928f9425facd060d8efab9c5bb773bfa4bc7c0` e o WASM `029b40afecd0d7dc773591c21bd8f136f968ef1fb81406a0ed98c63b342f8fc9`. [Ensaio de release](release-rehearsal-3da12ea7.json) · [Percurso com N6 real](student-journey-3da12ea7-real-n6.json)

| Confronto | Nível no seletor | Exercício | O que se pratica |
| --- | --- | --- | --- |
| N1 → N2 (`adjacent-2`) | N1 ou N2 | A última liberdade · `?exercicio=ag-mestre-defesa-1#/puzzles` | Jogar na última liberdade liga as pedras e deixa o grupo com duas liberdades. |
| N2 → N3 (`adjacent-3`) | N3 | Ligar antes do corte · `?exercicio=ag-mestre-conexao-1#/puzzles` | Ligar antes do corte deixa o grupo com cinco liberdades. |
| N3 → N4 (`adjacent-4`) | N4 | Defender atacando · `?exercicio=ag-mestre-contra-1#/puzzles` | B6 e C7 põem a pedra de C6 em atari. Jogar C7 força a resposta em B6 para evitar a captura imediata. |
| N4 → N5 (`adjacent-5`) | N5 | Ler a escada · `?exercicio=ag-escada-1#/puzzles` | Ler o caminho da escada e procurar uma pedra de apoio. |
| N5 → N6 (`adjacent-6`) | N6 | Dois ataris de uma vez · `?exercicio=ag-duplo-1#/puzzles` | Reconhecer duas ameaças de captura que disputam o mesmo turno de resposta. |

Em 3 de dezembro de 2026, o percurso no Chromium verificou seis ligações em cada tamanho de ecrã, 1440 × 900 em computador e 390 × 664 com emulação iPhone 13. Confirmou o destino e o foco do título, submeteu as respostas e confirmou uma conclusão com ajuda e o estado `used_with_help` no painel de progresso. N1 e N2 deram acesso ao mesmo exercício e uma única conclusão nas contas de teste. Os resultados estão em `profiles.desktop.page.exercises` e `profiles.mobile.page.exercises`. [Recibo do percurso](student-journey-3da12ea7-real-n6.json) · [Verificações automatizadas](../../../scripts/atari-go-student-journey/run.mjs)

O recibo do percurso tem SHA-256 `010601a47737222b7b04aa1d094bdc19635e5a47f5658e1e95140674c18e2974`. A versão atual de «Defender atacando» pede o lance que força B6 e explica a resposta em C7 quando se joga B6. O árbitro confirmou a defesa única no exercício de N2 e as cinco liberdades após a ligação no de N3. [Catálogo](../../../src/ai-core/puzzles.ts) · [Exercícios e árbitro da V5](../promotion-v5/transition-exercises.md)
