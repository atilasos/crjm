// Interações do guia: partida comentada, «tenta cortar» e exercícios.
(() => {
  const NS = 'http://www.w3.org/2000/svg';
  const el = (name, attrs, text) => {
    const node = document.createElementNS(NS, name);
    for (const key in attrs) node.setAttribute(key, attrs[key]);
    if (text != null) node.textContent = text;
    return node;
  };
  const cell = (svg, id) => svg.querySelector('[data-n="' + id + '"]');
  // stones: [[casa, 'a' | 'v', número opcional]]
  function paint(svg, stones, last) {
    svg.querySelectorAll('.dyn').forEach(node => node.remove());
    for (const [id, color, number] of stones) {
      const g = cell(svg, id);
      if (!g) continue;
      // As peças numeradas são maiores para o número se ler num telemóvel; as vermelhas levam um aro por dentro.
      g.appendChild(el('circle', { class: 'dyn stone ' + (color === 'a' ? 'azul' : 'verm'), r: number != null ? 23 : 20 }));
      if (number != null && color === 'v') g.appendChild(el('circle', { class: 'dyn stone-ring', r: 19.5 }));
      if (number != null) g.appendChild(el('text', { class: 'dyn stone-num big', y: 7.5, 'text-anchor': 'middle' }, number));
      else if (color === 'v') g.appendChild(el('path', { class: 'dyn stone-mark', d: 'M0-8 8 0 0 8-8 0Z' }));
      if (id === last) g.appendChild(el('circle', { class: 'dyn last', r: number != null ? 28 : 26 }));
    }
  }
  const json = id => JSON.parse(document.getElementById(id).textContent);

  // --- Partida comentada
  const replay = document.getElementById('replay');
  if (replay) {
    const data = json('replay-data');
    const svg = replay.querySelector('svg');
    const range = replay.querySelector('input[type="range"]');
    const status = replay.querySelector('.status');
    const comment = replay.querySelector('.comment');
    const [first, prev, next, lastButton] = ['first', 'prev', 'next', 'last'].map(name => replay.querySelector('[data-go="' + name + '"]'));
    let ply = data.start;
    const show = () => {
      const stones = data.moves.slice(0, ply).map((id, i) => [id, i % 2 === 0 ? 'a' : 'v', i + 1]);
      paint(svg, stones, data.moves[ply - 1]);
      range.value = String(ply);
      const color = ply % 2 === 1 ? 'Azul' : 'Vermelho';
      status.textContent = ply === 0 ? 'Tabuleiro vazio' : 'Peça ' + ply + ' de ' + data.moves.length + ': ' + color + ' em ' + data.moves[ply - 1];
      let text = data.comments[0].text;
      for (const item of data.comments) if (item.ply <= ply) text = item.text;
      comment.textContent = text;
      const focused = document.activeElement;
      prev.disabled = first.disabled = ply === 0;
      next.disabled = lastButton.disabled = ply === data.moves.length;
      // Um botão desativado perde o foco: passa-o para o cursor, para as setas do teclado continuarem a funcionar.
      if (focused && focused.disabled && replay.contains(focused)) range.focus();
    };
    const go = value => { ply = Math.max(0, Math.min(data.moves.length, value)); show(); };
    first.addEventListener('click', () => go(0));
    prev.addEventListener('click', () => go(ply - 1));
    next.addEventListener('click', () => go(ply + 1));
    lastButton.addEventListener('click', () => go(data.moves.length));
    range.addEventListener('input', () => go(Number(range.value)));
    replay.querySelectorAll('[data-ply]').forEach(button => button.addEventListener('click', () => go(Number(button.dataset.ply))));
    replay.addEventListener('keydown', event => {
      if (event.target === range) return;
      if (event.key === 'ArrowLeft') { go(ply - 1); event.preventDefault(); }
      if (event.key === 'ArrowRight') { go(ply + 1); event.preventDefault(); }
    });
    show();
  }

  // --- Tenta cortar a ligação da 3.ª linha
  const cutter = document.getElementById('cutter');
  if (cutter) {
    const data = json('cutter-data');
    const svg = cutter.querySelector('svg');
    const message = cutter.querySelector('.fb');
    const reset = cutter.querySelector('[data-reset]');
    let cuts = [], replies = [], done = false;
    const free = id => !done && !cuts.includes(id) && !replies.includes(id);
    // Só as casas ainda jogáveis são botões; as ocupadas saem da ordem de tabulação.
    const refresh = () => {
      for (const id of data.zone) {
        const g = cell(svg, id);
        g.classList.toggle('hit', free(id));
        if (free(id)) { g.setAttribute('tabindex', '0'); g.setAttribute('role', 'button'); g.setAttribute('aria-label', 'Cortar em ' + id); }
        else { g.removeAttribute('tabindex'); g.removeAttribute('role'); g.removeAttribute('aria-label'); }
      }
    };
    // A peça azul inicial já está desenhada no esquema.
    const draw = () => { paint(svg, [...cuts.map(id => [id, 'v']), ...replies.map(id => [id, 'a'])], replies[replies.length - 1]); refresh(); };
    const play = (id, byKeyboard) => {
      if (!free(id)) return;
      cuts.push(id);
      const answer = data.table[cuts.join(' ')].split(' ');
      replies.push(answer[0]);
      done = answer[1] === 'ligado';
      message.textContent = 'Cortaste em ' + id + '. Azul respondeu em ' + answer[0] + '.' + (done
        ? ' A peça azul já está ligada ao lado superior. Recomeça e tenta outro corte.'
        : ' A ligação continua garantida. Tenta cortar outra vez.');
      draw();
      // Quem joga pelo teclado não pode ficar sem foco quando a casa deixa de ser um botão.
      if (byKeyboard) { const next = data.zone.find(free); (next ? cell(svg, next) : reset).focus(); }
    };
    for (const id of data.zone) {
      const g = cell(svg, id);
      g.insertBefore(el('circle', { r: 30, fill: 'transparent' }), g.firstChild);
      g.addEventListener('click', () => play(id, false));
      g.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); play(id, true); } });
    }
    reset.addEventListener('click', () => { cuts = []; replies = []; done = false; message.textContent = data.intro; draw(); });
    draw();
  }

  // --- Exercícios de escolha
  document.querySelectorAll('.quiz').forEach(quiz => {
    const feedback = quiz.querySelector('.fb');
    quiz.querySelectorAll('button[data-fb]').forEach(button => button.addEventListener('click', () => {
      const right = button.dataset.right === '1';
      // Fica assinalada só a última resposta escolhida.
      quiz.querySelectorAll('button[data-fb]').forEach(other => other.classList.remove('right', 'wrong'));
      button.classList.add(right ? 'right' : 'wrong');
      feedback.hidden = false;
      feedback.textContent = (right ? 'Certo. ' : 'Ainda não. ') + button.dataset.fb;
    }));
  });
})();
