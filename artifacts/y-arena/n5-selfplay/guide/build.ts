// Gera o guia (HTML único) a partir de summary.json, templates.json e das partidas.
// Uso: bun artifacts/y-arena/n5-selfplay/guide/build.ts
// Cada afirmação numérica vem dos dados; as frases qualitativas têm verificações
// (`check`) que fazem o build falhar se os dados deixarem de as sustentar.
import { readFileSync, writeFileSync } from 'node:fs';
import { gridDefs } from './board-svg';
import { builders, type Section } from './content';
import { c, draft, num, pct, root, S } from './lib';

const here = root + 'guide/';

if (import.meta.main) {
  // GUIA_RASCUNHO=1 permite ver o guia com dados incompletos; nunca se publica um rascunho.
  const sections: Section[] = builders.map(build => {
    try { return build(); } catch (error) {
      if (!draft) throw error;
      console.warn('RASCUNHO, capítulo em falta:', build.name, String(error).split('\n')[0]);
      return { id: build.name, nav: build.name, title: build.name + ' (em falta)', html: '<p>Capítulo em falta neste rascunho.</p>' };
    }
  });
  const nav = sections.map(s => `<li><a href="#${s.id}">${s.nav}</a></li>`).join('');
  const body = sections.map((s, i) => `<section id="${s.id}"><header><span class="num">${String(i + 1).padStart(2, '0')}</span><h2>${s.title}</h2></header>${s.html}</section>`).join('\n');
  const games = S.generatedFrom.natural + S.generatedFrom.forced + Object.values(S.experiments as Record<string, { n: number }>).reduce((sum, e) => sum + e.n, 0);
  const html = `<title>Y contra o N5</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow+Semi+Condensed:wght@600;700&family=IBM+Plex+Mono:wght@500;600;700&family=IBM+Plex+Sans:wght@400;600&display=swap">
<style>
${readFileSync(here + 'style.css', 'utf8')}</style>
${gridDefs()}
<div class="wrap hero" lang="pt-PT">
<p class="eyebrow">Guia de treino · Jogo Y · 11.º CRJM</p>
<h1>Como ganhar ao N5 no Y</h1>
<p class="lede">O N5 é o nível mais forte do portal. Para perceber como ele joga, pusemo-lo a jogar contra si próprio ${num(games)} partidas no tabuleiro oficial do campeonato. Este guia mostra o que essas partidas ensinam e como podes usar isso contra o N5 e contra adversários do mesmo nível.</p>
<dl class="facts">
<div><dt>Partidas N5 contra N5 jogadas</dt><dd>${num(games)}</dd></div>
<div><dt>Peças numa partida típica</dt><dd>${S.placements.median}</dd></div>
<div><dt>Vitórias de quem fica com a primeira peça, nas ${num(S.forcedOverall.n)} partidas do mapa</dt><dd>${pct(100 * S.forcedOverall.blueWins / S.forcedOverall.n)}</dd></div>
</dl>
<p>Estuda um capítulo de cada vez, com o <a href="https://crjmai.infantinho.xyz/#/y">portal</a> aberto ao lado, e repete as posições no tabuleiro. Os nomes das casas (${c('E3')}, ${c('G5')}…) são os mesmos que o portal mostra.</p>
</div>
<nav class="chapters" aria-label="Capítulos" lang="pt-PT"><ol>${nav}</ol></nav>
<main class="wrap" lang="pt-PT">
${body}
</main>
<footer lang="pt-PT"><div class="wrap">Dados: ${num(games)} partidas N5 contra N5 com o motor publicado no portal (${num(S.generatedFrom.natural)} livres, ${num(S.generatedFrom.forced)} com a primeira peça fixada e as restantes de verificação), mais ${num(S.generatedFrom.swapDecisions)} decisões de troca. Cada partida tem a semente registada e pode ser repetida.</div></footer>
<script>
${readFileSync(here + 'app.js', 'utf8')}</script>
`;
  const name = draft ? 'rascunho.html' : 'guia-y.html';
  writeFileSync(here + name, html);
  console.log(name, (html.length / 1024).toFixed(0) + ' KB', sections.length, 'capítulos');
}
