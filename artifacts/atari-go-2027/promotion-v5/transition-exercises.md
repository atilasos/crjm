# Exercícios de transição do Atari Go V5

Configuração da arena SHA-256 `57dc82d013920bd961b5f3028ce58f793652863b940550cb77b70e2ced499015`. O percurso com o N6 real usou a revisão de assets `6b3d0512fb663cdd5be601bf06231664d0115084be5e2ce44449908e35ec25d9` e o mesmo WASM `3d0fff851d0d5e855d0eeffdf5baf3855f67c28077efae72730bd22f3a60b628` do plano.

| Par da arena | Passo no seletor | Exercício e destino no portal | Ideia praticada |
| --- | --- | --- | --- |
| N1 → N2 (`adjacent-2`) | Selecionar N1 ou N2 | A última liberdade · `?exercicio=ag-mestre-defesa-1#/puzzles` | Jogar na última liberdade liga as pedras e deixa o grupo com duas liberdades. |
| N2 → N3 (`adjacent-3`) | Selecionar N3 | Ligar antes do corte · `?exercicio=ag-mestre-conexao-1#/puzzles` | Ligar as pedras antes do corte deixa o grupo com cinco liberdades. |
| N3 → N4 (`adjacent-4`) | Selecionar N4 | Defender atacando · `?exercicio=ag-mestre-contra-1#/puzzles` | Ganhar liberdades com uma jogada que também põe uma pedra adversária em atari. |
| N4 → N5 (`adjacent-5`) | Selecionar N5 | Ler a escada · `?exercicio=ag-escada-1#/puzzles` | Ler o caminho da escada e procurar uma pedra de apoio antes de começar. |
| N5 → N6 (`adjacent-6`) | Selecionar N6 | Dois ataris de uma vez · `?exercicio=ag-duplo-1#/puzzles` | Reconhecer duas ameaças simultâneas de captura que disputam o mesmo turno de resposta. |

O recibo de 3 de dezembro de 2026 registou os seis cliques no portal candidato em Chromium de computador (1440 × 900) e em Chromium a emular iPhone 13 (390 × 664). O runner verificou o destino exato de cada link e o foco do título dentro da área visível. Submeteu a resposta, abriu o painel de progresso numa página nova e verificou uma conclusão com ajuda e o estado `used_with_help`. Os links de N1 e N2 deram acesso ao mesmo exercício e uma única conclusão por aluno de teste. Os resultados estão em `profiles.desktop.page.exercises` e `profiles.mobile.page.exercises`. [Recibo com o N6 real](../student-journey-real-n6.json)

O primeiro percurso também registou os seis links e os exercícios nas duas vistas. Nesse ensaio, a compilação dos assets era anterior e as respostas do N6 vieram de um servidor de teste local. [Recibo do primeiro percurso](../student-journey.json)

O seletor calcula o nível alvo e constrói o URL. A página de exercícios lê `exercicio` e foca o título. O catálogo define as respostas e o feedback. [Seletor](../../../src/games/atari-go/AtariGoGame.tsx#L555) · [Página de exercícios](../../../src/components/PuzzlePage.tsx#L26) · [Catálogo](../../../src/ai-core/puzzles.ts#L452) · [Verificações do percurso](../../../scripts/atari-go-student-journey/run.mjs#L155)

O árbitro da arena confirmou no diagrama de N2 que a Casa 2 é a única das três opções que elimina a captura imediata. No diagrama de N3, confirmou as cinco liberdades do grupo após a ligação na Casa 2. [Árbitro](../../../scripts/atari-go-matches/referee.mjs)

O SHA-256 do [recibo com o N6 real](../student-journey-real-n6.json) é `5166f8817a833fe358c7bca74647c75e2116425184530cd596fe11607a7ce974`. Os três hashes em `runnerFiles` correspondem aos ficheiros da [pasta do runner](../../../scripts/atari-go-student-journey).
