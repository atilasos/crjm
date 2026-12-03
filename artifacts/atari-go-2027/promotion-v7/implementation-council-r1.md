# Primeira revisão independente da implementação

Os quatro revisores avaliaram o produto `b091431d` e as provas disponíveis em `2a1079fe` antes da última amostra reservada. O mínimo para publicar é 9/10 de cada revisor na revisão final.

| Revisor | Nota | Parecer para usar a reserva |
| --- | ---: | --- |
| Claude Opus 5.5 | 8 | Aprovou os motores. Pediu correções ao arranque local e ao tutor e uma medição com vários alunos. |
| GPT-6.2 Sol | 8 | Pediu que o segundo ataque de N6 sobrevivesse aos horizontes anteriores e que uma falha tática do motor TypeScript impedisse a promoção. |
| Grok 4.7 | 9 | Aprovou os motores. Pediu que o indicador de ajuda respeitasse a recomendação e que o comando de desenvolvimento usasse a pasta V7. |
| Gemini 4 Neon High | 9 | Aprovou os motores. Pediu melhorias à explicação tática e ao aviso de crédito depois de o Mestre regressar. |

A reserva ficou fechada durante as correções. No exemplo público `pilot-atari-choice-001`, o segundo atari perde ao sexto meio-lance. A sua exclusão impede que o exercício dê crédito por uma distinção de sete meios-lances quando a decisão já podia ter sido tomada mais cedo. A prova de recurso avalia separadamente captura, defesa e segurança nos níveis aplicáveis.

O pacote do portal corrigido está em `3da12ea7`. Uma jogada do Mestre só recebe crédito quando a resposta confirma o checkpoint e o dispositivo da configuração publicada. O tutor mostra a origem da dica e reconhece a derrota forçada nas duas pontas do tabuleiro. No exercício «Defender atacando», B6 e C7 são contra-ataques válidos. A pergunta pede o que obriga as brancas a responder em B6.

O ensaio com tabuleiro vazio mediu a resposta quando toda a turma pede um lance caro em simultâneo. Cada grupo de vinte alunos recebeu uma resposta N6 e dezanove lances WASM N5. Na abertura tática A9, os noventa pedidos receberam resposta N6. [Ensaio com tabuleiro vazio](classroom-s3-empty-board.json)

Os testes de Chromium com o mesmo trabalho de pesquisa mediram reduções de 4,217× e 4,290×. Os 400 pedidos devolveram jogadas legais dentro do prazo e os oito testes de recurso passaram. A troca e reversão em ambiente isolado conservaram os separadores abertos e os dados de treino. [Chromium](../browser/results-v7-formal-24-percent.json) · [Ensaio da publicação](release-rehearsal-3da12ea7.json) · [Paridade das regras](rules-parity.json)
