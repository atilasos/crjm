import { GAME_NAMES, getGamesFor } from '../games/catalog';
import { translate } from '../i18n/translate';
import type { Locale } from '../i18n/locale';

/**
 * Página de administração HTML do servidor de torneios: estado dos torneios, inscritos,
 * arranque/reinício, bracket em tempo real, classificação (1.º a 5.º destacados),
 * logs, exportação JSON/PDF, jogos em curso (WebSocket) e modo de projeção.
 */
const CSS = `
* { margin: 0; padding: 0; box-sizing: border-box; }
body { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, sans-serif; background: linear-gradient(135deg, #0f0c29 0%, #302b63 50%, #24243e 100%); min-height: 100vh; color: white; padding: 20px; }
body.fullscreen-mode { padding: 0; overflow: hidden; }
.container { max-width: 1600px; margin: 0 auto; }
body.fullscreen-mode .container { max-width: 100%; height: 100vh; display: flex; flex-direction: column; }
header { text-align: center; padding: 20px 0 30px; border-bottom: 1px solid rgba(255,255,255,0.1); margin-bottom: 30px; }
body.fullscreen-mode header { padding: 10px 0 15px; margin-bottom: 15px; }
header h1 { font-size: 2rem; margin-bottom: 10px; background: linear-gradient(135deg, #FFD700, #FFA500); -webkit-background-clip: text; -webkit-text-fill-color: transparent; background-clip: text; }
header p { color: rgba(255,255,255,0.6); }
.status-bar { display: flex; gap: 20px; justify-content: center; align-items: center; flex-wrap: wrap; margin-top: 15px; }
.status-item { display: flex; align-items: center; gap: 8px; padding: 8px 16px; background: rgba(255,255,255,0.1); border-radius: 20px; font-size: 0.9rem; }
.status-dot { width: 10px; height: 10px; border-radius: 50%; }
.status-dot.connected { background: #4ade80; box-shadow: 0 0 10px #4ade80; } .status-dot.disconnected { background: #f87171; animation: pulse 1s infinite; }
@keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
@keyframes glow { 0%, 100% { box-shadow: 0 0 5px currentColor; } 50% { box-shadow: 0 0 20px currentColor, 0 0 30px currentColor; } }
@keyframes matchGlow { 0%, 100% { box-shadow: 0 0 10px rgba(34, 197, 94, 0.3); } 50% { box-shadow: 0 0 25px rgba(34, 197, 94, 0.5); } }
.grid { display: grid; grid-template-columns: 1fr; gap: 20px; }
.grid.bracket-view { grid-template-columns: 3fr 1fr; } .grid.bracket-view .card:first-child { grid-row: 1 / 3; } .grid.bracket-view .card:nth-child(3) { grid-column: 1 / -1; }
body.fullscreen-mode .grid { flex: 1; grid-template-columns: 4fr 1fr; overflow: hidden; }
.card { background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); border-radius: 16px; padding: 20px; backdrop-filter: blur(10px); }
body.fullscreen-mode .card { border-radius: 12px; padding: 15px; overflow: auto; }
.card h2 { font-size: 1.2rem; margin-bottom: 15px; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.card h2 .title-left { display: flex; align-items: center; gap: 10px; } .card h2 .emoji { font-size: 1.5rem; } .card-actions { display: flex; gap: 8px; }
.tournament-card { margin-bottom: 15px; padding: 15px; background: rgba(255,255,255,0.05); border-radius: 12px; }
.tournament-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; } .tournament-name { font-weight: 600; font-size: 1.1rem; }
.phase-badge { padding: 4px 12px; border-radius: 12px; font-size: 0.75rem; font-weight: 600; text-transform: uppercase; }
.phase-registration { background: #3b82f6; } .phase-running { background: #22c55e; animation: glow 2s infinite; color: #22c55e; } .phase-finished { background: #6b7280; }
.player-list { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0; }
.player-tag { padding: 6px 10px; background: rgba(255,255,255,0.1); border-radius: 8px; font-size: 0.85rem; display: inline-flex; align-items: center; gap: 6px; }
.player-tag.connected { border: 1px solid #4ade80; } .player-tag.disconnected { opacity: 0.7; border: 1px solid #f87171; }
.player-tag.suspended { background: rgba(245, 158, 11, 0.2); border: 1px solid #f59e0b; }
.player-tag.eliminated { background: rgba(239, 68, 68, 0.2); border: 1px solid #ef4444; opacity: 0.5; text-decoration: line-through; }
.player-code { font-family: 'SF Mono', 'Fira Code', monospace; font-size: 0.75rem; background: rgba(0,0,0,0.3); padding: 2px 5px; border-radius: 4px; cursor: pointer; user-select: all; }
.player-code:hover { background: rgba(0,0,0,0.5); } .player-actions-inline { display: inline-flex; gap: 4px; margin-left: 4px; }
.btn-tiny { padding: 2px 6px; font-size: 0.7rem; border-radius: 4px; } .player-status-icon { font-size: 0.8rem; }
.btn-suspend { background: rgba(245, 158, 11, 0.3); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.5); }
.btn-eliminate { background: rgba(239, 68, 68, 0.3); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.5); }
.actions { display: flex; gap: 10px; margin-top: 10px; flex-wrap: wrap; }
button { padding: 8px 16px; border: none; border-radius: 8px; font-size: 0.9rem; font-weight: 600; cursor: pointer; transition: all 0.2s; }
button:hover { transform: translateY(-1px); } button:disabled { opacity: 0.5; cursor: not-allowed; transform: none; }
.btn-primary { background: linear-gradient(135deg, #22c55e, #16a34a); color: white; } .btn-danger { background: linear-gradient(135deg, #ef4444, #dc2626); color: white; }
.btn-secondary { background: rgba(255,255,255,0.1); color: white; border: 1px solid rgba(255,255,255,0.2); } .btn-icon { padding: 6px 10px; font-size: 1rem; }
.bracket-visual { margin-top: 15px; overflow-x: auto; padding-bottom: 10px; } .bracket-container { display: flex; flex-direction: column; gap: 30px; min-width: fit-content; }
.bracket-section { margin-bottom: 0; } .bracket-section-header { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
.bracket-title { font-size: 0.9rem; color: rgba(255,255,255,0.8); text-transform: uppercase; letter-spacing: 1.5px; font-weight: 600; }
.bracket-line { flex: 1; height: 1px; background: linear-gradient(90deg, rgba(255,255,255,0.3), transparent); }
.rounds-container { display: flex; gap: 25px; align-items: flex-start; flex-wrap: wrap; } .round { display: flex; flex-direction: column; gap: 8px; min-width: 180px; flex: 1; max-width: 220px; }
.round-header { font-size: 0.7rem; color: rgba(255,255,255,0.5); text-transform: uppercase; text-align: center; letter-spacing: 1px; margin-bottom: 3px; }
.match-card { background: rgba(255,255,255,0.08); border-radius: 8px; overflow: hidden; border: 1px solid rgba(255,255,255,0.1); transition: all 0.2s ease; font-size: 0.85rem; }
.match-card:hover { transform: translateY(-1px); box-shadow: 0 4px 15px rgba(0,0,0,0.3); }
.match-card.playing { border-color: #22c55e; box-shadow: 0 0 15px rgba(34, 197, 94, 0.3); animation: matchGlow 2s infinite; }
.match-card.waiting { border-color: #f59e0b; } .match-card.finished { opacity: 0.7; } .match-card.bye { opacity: 0.6; border-style: dashed; } .match-card.bye .match-player { background: rgba(100, 100, 100, 0.2); }
.match-number { font-size: 0.65rem; color: rgba(255,255,255,0.4); text-align: center; padding: 3px 0; border-bottom: 1px solid rgba(255,255,255,0.1); }
.match-actions { display: flex; gap: 4px; padding: 6px 8px; background: rgba(0,0,0,0.3); justify-content: center; } .match-list-actions { display: inline-flex; gap: 4px; margin-left: 8px; }
.btn-restart-game, .btn-restart-match { padding: 4px 8px; font-size: 0.7rem; border-radius: 4px; cursor: pointer; border: none; transition: all 0.2s; }
.btn-restart-game { background: rgba(59, 130, 246, 0.3); color: #93c5fd; border: 1px solid rgba(59, 130, 246, 0.5); } .btn-restart-game:hover { background: rgba(59, 130, 246, 0.5); }
.btn-restart-match { background: rgba(239, 68, 68, 0.3); color: #fca5a5; border: 1px solid rgba(239, 68, 68, 0.5); } .btn-restart-match:hover { background: rgba(239, 68, 68, 0.5); }
.match-player { display: flex; align-items: center; justify-content: space-between; padding: 6px 10px; background: rgba(0,0,0,0.2); border-bottom: 1px solid rgba(255,255,255,0.05); }
.match-player:last-child { border-bottom: none; } .match-player.winner { background: rgba(34, 197, 94, 0.2); } .match-player.winner .player-name { color: #4ade80; font-weight: 600; }
.player-name { font-size: 0.8rem; max-width: 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.player-name.tbd { color: rgba(255,255,255,0.4); font-style: italic; font-size: 0.75rem; } .player-name.pending-match { color: rgba(255,255,255,0.5); font-size: 0.7rem; }
.player-score { font-weight: 700; font-size: 0.85rem; min-width: 18px; text-align: center; }
.grand-final-section { background: linear-gradient(135deg, rgba(255, 215, 0, 0.1), rgba(255, 165, 0, 0.1)); border: 2px solid rgba(255, 215, 0, 0.3); border-radius: 16px; padding: 20px; text-align: center; }
.grand-final-section .bracket-title { color: #FFD700; } .grand-final-match { max-width: 280px; margin: 15px auto 0; }
.champion-banner { background: linear-gradient(135deg, #FFD700 0%, #FFA500 50%, #FF8C00 100%); border-radius: 16px; padding: 25px; text-align: center; margin-top: 20px; box-shadow: 0 10px 40px rgba(255, 215, 0, 0.3); }
.champion-trophy { font-size: 4rem; margin-bottom: 10px; text-shadow: 0 5px 15px rgba(0,0,0,0.3); }
.champion-text { font-size: 0.9rem; color: rgba(0,0,0,0.6); text-transform: uppercase; letter-spacing: 3px; margin-bottom: 8px; } .champion-name { font-size: 1.8rem; font-weight: 700; color: #1a1a2e; }
.standings-table { width: 100%; border-collapse: collapse; margin-top: 10px; }
.standings-table th { text-align: left; padding: 12px 10px; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 1px; color: rgba(255,255,255,0.5); border-bottom: 1px solid rgba(255,255,255,0.1); }
.standings-table td { padding: 12px 10px; border-bottom: 1px solid rgba(255,255,255,0.05); vertical-align: middle; } .standings-table tr:hover td { background: rgba(255,255,255,0.03); }
.standings-table tr.top-1 td { background: linear-gradient(90deg, rgba(255, 215, 0, 0.15), transparent); } .standings-table tr.top-2 td { background: linear-gradient(90deg, rgba(192, 192, 192, 0.12), transparent); }
.standings-table tr.top-3 td { background: linear-gradient(90deg, rgba(205, 127, 50, 0.12), transparent); } .standings-table tr.top-4 td, .standings-table tr.top-5 td { background: linear-gradient(90deg, rgba(99, 102, 241, 0.1), transparent); }
.position-cell { width: 60px; text-align: center; } .medal { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: 50%; font-size: 1.1rem; font-weight: 700; }
.medal-gold { background: linear-gradient(135deg, #FFD700, #FFA500); color: #1a1a2e; box-shadow: 0 4px 15px rgba(255, 215, 0, 0.4); }
.medal-silver { background: linear-gradient(135deg, #E8E8E8, #B8B8B8); color: #1a1a2e; box-shadow: 0 4px 15px rgba(192, 192, 192, 0.3); }
.medal-bronze { background: linear-gradient(135deg, #CD7F32, #A0522D); color: white; box-shadow: 0 4px 15px rgba(205, 127, 50, 0.3); }
.position-number { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 6px; font-size: 0.85rem; font-weight: 600; }
.position-4, .position-5 { background: rgba(99, 102, 241, 0.3); color: #a5b4fc; } .position-other { color: rgba(255,255,255,0.4); }
.player-info { display: flex; flex-direction: column; } .player-info .name { font-weight: 500; } .player-info .class { font-size: 0.8rem; color: rgba(255,255,255,0.5); }
.status-badge { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 10px; font-size: 0.75rem; font-weight: 500; }
.status-playing { background: rgba(34, 197, 94, 0.2); color: #4ade80; } .status-waiting { background: rgba(245, 158, 11, 0.2); color: #fbbf24; }
.status-eliminated { background: rgba(239, 68, 68, 0.2); color: #f87171; } .status-champion { background: rgba(255, 215, 0, 0.2); color: #FFD700; }
.logs-container { max-height: 400px; overflow-y: auto; font-family: 'SF Mono', 'Fira Code', monospace; font-size: 0.8rem; } body.fullscreen-mode .logs-container { max-height: none; flex: 1; }
.log-entry { padding: 6px 10px; border-bottom: 1px solid rgba(255,255,255,0.05); display: flex; align-items: flex-start; gap: 10px; } .log-entry:hover { background: rgba(255,255,255,0.05); }
.log-time { color: rgba(255,255,255,0.4); flex-shrink: 0; } .log-type { padding: 2px 6px; border-radius: 4px; font-size: 0.7rem; flex-shrink: 0; text-transform: uppercase; }
.log-type.info { background: #3b82f6; } .log-type.game { background: #22c55e; } .log-type.match { background: #f59e0b; } .log-type.error { background: #ef4444; } .log-message { flex: 1; word-break: break-word; }
.no-data { text-align: center; padding: 40px; color: rgba(255,255,255,0.4); }
.refresh-btn { position: fixed; bottom: 20px; right: 20px; width: 50px; height: 50px; border-radius: 50%; font-size: 1.5rem; display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 15px rgba(0,0,0,0.3); z-index: 100; }
body.fullscreen-mode .refresh-btn { bottom: 10px; right: 10px; width: 40px; height: 40px; font-size: 1.2rem; }
.auto-refresh { display: flex; align-items: center; gap: 8px; font-size: 0.85rem; color: rgba(255,255,255,0.6); } .auto-refresh input { width: 16px; height: 16px; accent-color: #22c55e; }
.view-toggle { display: flex; background: rgba(0,0,0,0.3); border-radius: 8px; overflow: hidden; }
.view-toggle button { padding: 6px 12px; background: transparent; border: none; color: rgba(255,255,255,0.5); font-size: 0.8rem; border-radius: 0; }
.view-toggle button.active { background: rgba(255,255,255,0.1); color: white; } .view-toggle button:hover:not(.active) { background: rgba(255,255,255,0.05); transform: none; }
.view-toggle .btn-tiny { margin-right: 10px; padding: 4px 8px; }
.fullscreen-content { display: none; } body.fullscreen-mode .normal-content { display: none; } body.fullscreen-mode .fullscreen-content { display: flex; flex: 1; overflow: hidden; }
.fullscreen-bracket { flex: 2; padding: 20px; overflow: auto; } .fullscreen-sidebar { width: 400px; background: rgba(0,0,0,0.3); padding: 20px; overflow: auto; border-left: 1px solid rgba(255,255,255,0.1); }
.active-game-item { display: flex; flex-direction: column; gap: 6px; padding: 12px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); border-radius: 10px; margin-bottom: 10px; cursor: pointer; transition: all 0.2s; }
.active-game-item:hover { background: rgba(255,255,255,0.1); border-color: rgba(34, 197, 94, 0.5); transform: translateX(3px); } .active-game-item.watching { border-color: #22c55e; background: rgba(34, 197, 94, 0.15); }
.active-game-header { display: flex; align-items: center; justify-content: space-between; } .active-game-bracket { font-size: 0.7rem; padding: 2px 8px; border-radius: 8px; font-weight: 600; }
.bracket-winners { background: rgba(34, 197, 94, 0.2); color: #4ade80; } .bracket-losers { background: rgba(245, 158, 11, 0.2); color: #fbbf24; } .bracket-final { background: rgba(255, 215, 0, 0.2); color: #FFD700; }
.active-game-players { font-weight: 600; font-size: 0.95rem; } .active-game-score { display: flex; align-items: center; gap: 8px; font-size: 0.85rem; }
.active-game-score .score-value { font-weight: 700; } .active-game-score .score-p1 { color: #4ade80; } .active-game-score .score-p2 { color: #f87171; }
.active-game-watching { font-size: 0.7rem; color: #22c55e; display: flex; align-items: center; gap: 4px; } .muted { font-size: 0.75rem; color: rgba(255,255,255,0.4); }
.game-selection { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; } .game-selection button { min-height: 44px; }
.game-selection button[aria-pressed="true"] { outline: 2px solid #FFD700; } .game-selection p { flex-basis: 100%; }
.modal { position: fixed; top: 0; left: 0; width: 100%; height: 100%; z-index: 1000; display: flex; align-items: center; justify-content: center; }
.modal-backdrop { position: absolute; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0, 0, 0, 0.7); }
.modal-content { position: relative; background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 16px; padding: 30px; width: 90%; max-width: 500px; max-height: 80vh; overflow-y: auto; }
.modal-content h2 { margin-bottom: 20px; color: white; } .form-group { margin-bottom: 20px; } .form-group label { display: block; margin-bottom: 8px; color: rgba(255, 255, 255, 0.8); font-size: 0.9rem; }
.form-input { width: 100%; padding: 10px 12px; background: rgba(255, 255, 255, 0.1); border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 8px; color: white; font-size: 0.95rem; font-family: inherit; }
.form-input:focus { outline: none; border-color: #22c55e; } .form-input option { background: #1a1a2e; color: white; } .modal-actions { display: flex; gap: 10px; justify-content: flex-end; margin-top: 20px; }
@media (max-width: 900px) {
  .grid, body.fullscreen-mode .grid { grid-template-columns: 1fr; }
  .fullscreen-sidebar { width: 100%; border-left: none; border-top: 1px solid rgba(255,255,255,0.1); }
  body.fullscreen-mode .fullscreen-content { flex-direction: column; } .rounds-container { flex-direction: column; gap: 20px; } .round { min-width: 100%; }
}`;

// Script do cliente (sem template literals próprios: corre dentro desta template string).
const SCRIPT = `
let autoRefreshEnabled = true, refreshInterval = null, currentView = 'list', isFullscreen = false, cachedTournaments = [], gameSelection = 'current';
const $ = id => document.getElementById(id);
const gameName = id => GAME_NAMES[id] || id;
const errorOf = result => (result && result.error) || 'Erro desconhecido';
const call = (fn, ...args) => fn + '(' + args.map(a => "'" + a + "'").join(', ') + ', event)';
const noData = (text, style) => '<div class="no-data"' + (style ? ' style="' + style + '"' : '') + '>' + text + '</div>';
const loserOf = m => m.player1?.id === m.winnerId ? m.player2?.id : m.player1?.id;
function selectGames(selection) {
  gameSelection = selection;
  $('gameSelect').replaceChildren(...GAME_SELECTIONS[selection].map(id => new Option(GAME_NAMES[id], id)));
  document.querySelectorAll('[data-game-selection]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.gameSelection === selection)));
  document.querySelectorAll('[data-archive-description]').forEach(d => { d.hidden = selection !== 'archive'; });
  renderTournaments(cachedTournaments);
}
async function fetchData(endpoint, init) {
  try { return await (await fetch(endpoint, init)).json(); } catch (e) { console.error('Fetch error:', e); return null; }
}
const postAction = endpoint => fetchData(endpoint, { method: 'POST' });
const postJson = (endpoint, body) => fetchData(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
async function refresh() {
  const health = await fetchData('/health'), ok = health && health.status === 'ok';
  $('connectionStatus').className = 'status-dot ' + (ok ? 'connected' : 'disconnected');
  $('connectionText').textContent = ok ? 'Servidor ativo' : 'Sem conexão';
  if (!ok) return;
  cachedTournaments = (await fetchData('/api/tournaments')) || [];
  renderTournaments(cachedTournaments);
  renderAllStandings(cachedTournaments);
  if (isFullscreen) renderFullscreenView(cachedTournaments);
  renderLogs((await fetchData('/api/logs')) || []);
}
function setView(view) {
  currentView = view;
  $('viewList').classList.toggle('active', view === 'list');
  $('viewBracket').classList.toggle('active', view === 'bracket');
  document.querySelector('.normal-content .grid').classList.toggle('bracket-view', view === 'bracket');
  renderTournaments(cachedTournaments);
}
function toggleFullscreen() {
  isFullscreen = !isFullscreen;
  document.body.classList.toggle('fullscreen-mode', isFullscreen);
  $('fullscreenIcon').textContent = isFullscreen ? '✕' : '⛶';
  if (isFullscreen) renderFullscreenView(cachedTournaments);
}

// ========== CLASSIFICAÇÃO ==========
function calculateStandings(tournament) {
  if (!tournament || !tournament.players) return [];
  const state = tournament.state || {};
  // Ordem de eliminação: perdedores do bracket de perdedores (2.ª derrota), por ronda.
  const eliminationOrder = [];
  for (const m of (state.losersMatches || []).filter(m => m.phase === 'finished' && m.winnerId).sort((a, b) => a.round - b.round)) {
    const id = loserOf(m);
    if (id && !eliminationOrder.includes(id)) eliminationOrder.push(id);
  }
  const all = [...(state.winnersMatches || []), ...(state.losersMatches || []), state.grandFinal, state.grandFinalReset].filter(Boolean);
  const wins = new Map(), losses = new Map();
  for (const m of all) {
    if (!m.winnerId || m.result === 'bye') continue;
    wins.set(m.winnerId, (wins.get(m.winnerId) || 0) + 1);
    const id = loserOf(m);
    if (id) losses.set(id, (losses.get(id) || 0) + 1);
  }
  const positions = new Map();
  if (state.championId) positions.set(state.championId, 1);
  const final = state.grandFinalReset?.winnerId ? state.grandFinalReset : state.grandFinal?.winnerId ? state.grandFinal : null;
  const finalist = final && loserOf(final);
  if (finalist && !positions.has(finalist)) positions.set(finalist, 2);
  // Pódio calculado no servidor (ordem real de eliminação; todos os lugares, os 5 primeiros em destaque).
  if (state.championId && Array.isArray(tournament.standings)) {
    positions.clear();
    for (const entry of tournament.standings) positions.set(entry.playerId, entry.rank);
  } else if (state.championId) {
    eliminationOrder.filter(id => !positions.has(id)).reverse().slice(0, 3).forEach((id, i) => positions.set(id, 3 + i));
  }
  const rows = tournament.players.map(player => {
    const w = wins.get(player.id) || 0, l = losses.get(player.id) || 0;
    const status = state.championId === player.id ? 'champion'
      : l >= 2 || player.status === 'eliminated' ? 'eliminated'
      : all.some(m => m.phase === 'playing' && (m.player1?.id === player.id || m.player2?.id === player.id)) ? 'playing' : 'waiting';
    return { position: positions.get(player.id) || null, player, wins: w, losses: l, status, eliminationIndex: eliminationOrder.indexOf(player.id) };
  });
  // Com posição primeiro; depois ativos antes de eliminados; vitórias desc, derrotas asc, nome.
  const active = s => s.status === 'playing' || s.status === 'waiting';
  return rows.sort((a, b) => {
    if (a.position !== null || b.position !== null) return a.position === null ? 1 : b.position === null ? -1 : a.position - b.position;
    if (active(a) !== active(b)) return active(a) ? -1 : 1;
    return b.wins - a.wins || a.losses - b.losses || a.player.name.localeCompare(b.player.name, 'pt');
  });
}

// ========== TORNEIOS ==========
function renderTournaments(tournaments) {
  tournaments = tournaments.filter(t => GAME_SELECTIONS[gameSelection].includes(t.gameId));
  const container = $('tournaments');
  if (tournaments.length === 0) {
    container.innerHTML = noData('Nenhum torneio ativo. Os jogadores podem criar um ao inscrever-se.' +
      '<div style="margin-top: 15px;"><button class="btn-secondary" onclick="doImportTournament()">📂 Importar Torneio</button></div>');
    return;
  }
  container.innerHTML = tournaments.map(t => {
    const players = t.players.map(p => {
      const status = p.status === 'eliminated' ? 'eliminated' : p.status === 'suspended' ? 'suspended' : p.isConnected ? 'connected' : 'disconnected';
      const icon = { eliminated: '❌', suspended: '⏸️', connected: '🟢', disconnected: '🔴' }[status];
      const actions = p.status !== 'eliminated' && t.phase === 'running' ? '<span class="player-actions-inline">' +
        (p.status !== 'suspended' ? '<button class="btn-tiny btn-suspend" onclick="' + call('suspendPlayer', t.gameId, p.id) + '" title="Suspender">⏸</button>' : '') +
        '<button class="btn-tiny btn-eliminate" onclick="' + call('eliminatePlayer', t.gameId, p.id) + '" title="Eliminar">✕</button></span>' : '';
      return '<span class="player-tag ' + status + '"><span class="player-status-icon">' + icon + '</span>' + p.name +
        (p.classId ? ' (' + p.classId + ')' : '') + (p.losses > 0 ? ' [' + p.losses + 'D]' : '') +
        ' <span class="player-code" onclick="' + call('copyCode', p.reconnectionCode) + '" title="Clique para copiar">' + p.reconnectionCode + '</span>' + actions + '</span>';
    }).join('');
    const canStart = t.phase === 'registration' && t.players.length >= 2;
    const bracket = t.state && t.phase !== 'registration' ? (currentView === 'bracket' ? renderVisualBracket : renderListBracket)(t.state, t.gameId) : '';
    const button = (cls, fn, label, extra) => '<button class="' + cls + '" onclick="' + fn + "('" + t.gameId + "')" + '"' + (extra || '') + '>' + label + '</button>';
    return '<div class="tournament-card"><div class="tournament-header"><span class="tournament-name">' + gameName(t.gameId) + '</span>' +
      '<span class="phase-badge phase-' + t.phase + '">' + ({ registration: 'Inscrições', running: 'A decorrer' }[t.phase] || 'Terminado') + '</span></div>' +
      '<div class="player-list">' + (players || '<span class="no-data">Nenhum jogador inscrito</span>') + '</div>' + bracket +
      '<div class="actions">' + button('btn-primary', 'startTournament', '▶️ Iniciar', canStart ? '' : ' disabled') + button('btn-danger', 'resetTournament', '🔄 Reiniciar') +
      button('btn-secondary', 'doExportTournament', '💾 Exportar') + button('btn-secondary', 'doImportTournament', '📂 Importar') +
      button('btn-secondary', 'doExportCards', '🎴 Cartões') + button('btn-secondary', 'doExportStatePdf', '📄 PDF') + '</div></div>';
  }).join('');
}
function groupMatchesByRound(matches) {
  const rounds = {};
  for (const m of matches) (rounds[m.round || 1] = rounds[m.round || 1] || []).push(m);
  return Object.entries(rounds).sort((a, b) => a[0] - b[0]);
}
function bracketSection(title, color, matches, gameId) {
  return '<div class="bracket-section"><div class="bracket-section-header"><span class="bracket-title" style="color: ' + color + ';">' + title + '</span><div class="bracket-line"></div></div>' +
    '<div class="rounds-container">' + groupMatchesByRound(matches).map(([round, ms]) =>
      '<div class="round"><div class="round-header">Ronda ' + round + '</div>' + ms.map(m => renderMatchCard(m, gameId)).join('') + '</div>').join('') + '</div></div>';
}
const championOf = state => state.players?.find(p => p.id === state.championId)?.name || 'Desconhecido';
function renderVisualBracket(state, gameId) {
  let html = '<div class="bracket-visual"><div class="bracket-container">';
  if (state.winnersMatches?.length) html += bracketSection('Winners Bracket', '#4ade80', state.winnersMatches, gameId);
  if (state.losersMatches?.length) {
    const order = { playing: 0, waiting: 1, finished: 2 };
    html += bracketSection('Losers Bracket', '#f59e0b', [...state.losersMatches].sort((a, b) => (order[a.phase] || 2) - (order[b.phase] || 2)), gameId);
  }
  if (state.grandFinal || state.grandFinalReset) {
    html += '<div class="grand-final-section"><div class="bracket-title">🏆 Grand Final</div>' +
      (state.grandFinal ? '<div class="grand-final-match">' + renderMatchCard(state.grandFinal, gameId) + '</div>' : '') +
      (state.grandFinalReset ? '<div style="margin-top: 15px; font-size: 0.8rem; color: rgba(255,255,255,0.6);">Reset</div><div class="grand-final-match">' + renderMatchCard(state.grandFinalReset, gameId) + '</div>' : '') + '</div>';
  }
  if (state.championId) html += '<div class="champion-banner"><div class="champion-trophy">🏆</div><div class="champion-text">Campeão</div><div class="champion-name">' + championOf(state) + '</div></div>';
  return html + '</div></div>';
}
function restartButtons(cls, gameId, matchId, game, match) {
  return '<div class="' + cls + '"><button class="btn-restart-game' + (game[2] || '') + '" onclick="' + call('restartGame', gameId, matchId) + '" title="' + game[1] + '">' + game[0] + '</button>' +
    '<button class="btn-restart-match' + (match[2] || '') + '" onclick="' + call('restartMatchFull', gameId, matchId) + '" title="' + match[1] + '">' + match[0] + '</button></div>';
}
function renderMatchCard(match, gameId) {
  const isBye = match.result === 'bye';
  const side = (n) => {
    const p = match['player' + n], label = p ? p.name : match['sourceLabel' + n] || 'A aguardar...';
    const cls = p ? '' : match['sourceLabel' + n] ? 'pending-match' : 'tbd';
    return '<div class="match-player ' + (match.winnerId && match.winnerId === p?.id ? 'winner' : '') + '"><span class="player-name ' + cls + '" title="' + label + '">' + label + '</span>' +
      '<span class="player-score">' + (match.score?.['player' + n + 'Wins'] || 0) + '</span></div>';
  };
  return '<div class="match-card ' + match.phase + (isBye ? ' bye' : '') + '">' +
    (match.matchNumber ? '<div class="match-number">Jogo #' + match.matchNumber + (isBye ? ' (BYE)' : '') + (match.result === 'forfeit' ? ' (falta)' : '') + '</div>' : '') +
    side(1) + side(2) +
    ((match.phase === 'playing' || match.phase === 'waiting') && gameId && !isBye ? restartButtons('match-actions', gameId, match.id,
      ['🔄 Jogo', 'Reiniciar só o jogo atual (mantém score)'], ['🔁 Match', 'Reiniciar match completo (0-0)']) : '') + '</div>';
}
function renderListBracket(state, gameId) {
  const section = (title, matches) => '<div class="bracket-section"><div class="bracket-title">' + title + '</div>' + matches.map(m => renderListMatch(m, gameId)).join('') + '</div>';
  return '<div class="bracket">' +
    (state.winnersMatches?.length ? section('Winners Bracket', state.winnersMatches) : '') +
    (state.losersMatches?.length ? section('Losers Bracket', state.losersMatches) : '') +
    (state.grandFinal ? section('Grand Final', [state.grandFinal]) : '') +
    (state.grandFinalReset ? section('Grand Final Reset', [state.grandFinalReset]) : '') +
    (state.championId ? '<div class="bracket-section" style="text-align:center; padding: 15px; background: linear-gradient(135deg, #f59e0b, #d97706); border-radius: 8px;">' +
      '<div style="font-size: 2rem;">🏆</div><div style="font-weight: 600;">Campeão: ' + championOf(state) + '</div></div>' : '') + '</div>';
}
function renderListMatch(match, gameId) {
  const name = n => '<span class="' + (match.winnerId === match['player' + n]?.id ? 'winner' : '') + '">' + (match['player' + n] ? match['player' + n].name : 'TBD') + '</span>';
  const score = (match.score?.player1Wins || 0) + '-' + (match.score?.player2Wins || 0) + (match.result === 'forfeit' ? ' (falta)' : '');
  return '<div class="match ' + match.phase + '"><div class="match-players">' + name(1) + ' vs ' + name(2) + '</div><div class="match-score">' + score + '</div>' +
    ((match.phase === 'playing' || match.phase === 'waiting') && gameId ? restartButtons('match-list-actions', gameId, match.id,
      ['🔄', 'Reiniciar só o jogo atual', ' btn-tiny'], ['🔁', 'Reiniciar match (0-0)', ' btn-tiny']) : '') + '</div>';
}
function renderAllStandings(tournaments) {
  const html = tournaments.length === 0 ? noData('Nenhum torneio ativo.') : tournaments.map(t => t.phase === 'registration'
    ? '<div style="margin-bottom: 20px;"><div style="font-weight: 600; margin-bottom: 10px;">' + gameName(t.gameId) + '</div>' + noData('Torneio ainda não iniciado', 'padding: 20px;') + '</div>'
    : renderStandingsTable(t.gameId, calculateStandings(t))).join('');
  $('standings').innerHTML = html;
  $('fullscreenStandings').innerHTML = html;
}
const STATUS = { champion: ['🏆 Campeão', 'status-champion'], playing: ['🎮 A jogar', 'status-playing'], waiting: ['⏳ A aguardar', 'status-waiting'], eliminated: ['❌ Eliminado', 'status-eliminated'] };
function renderPosition(position) {
  if (!position) return '<span class="position-other">-</span>';
  if (position <= 3) return '<span class="medal medal-' + ['gold', 'silver', 'bronze'][position - 1] + '">' + ['🥇', '🥈', '🥉'][position - 1] + '</span>';
  return position <= 5 ? '<span class="position-number position-' + position + '">' + position + 'º</span>' : '<span class="position-other">' + position + 'º</span>';
}
function renderStandingsTable(gameId, standings) {
  if (standings.length === 0) return noData('Sem dados de classificação.');
  const cell = (value, color) => '<td style="text-align:center; font-weight: 600; color: ' + color + ';">' + value + '</td>';
  return '<div style="margin-bottom: 25px;"><div style="font-weight: 600; margin-bottom: 10px; font-size: 1.1rem;">' + gameName(gameId) + '</div>' +
    '<table class="standings-table"><thead><tr><th class="position-cell">Pos</th><th>Jogador</th><th style="text-align:center;">V</th><th style="text-align:center;">D</th><th>Estado</th></tr></thead><tbody>' +
    standings.map(s => {
      const [text, cls] = STATUS[s.status] || STATUS.waiting;
      return '<tr class="' + (s.position ? 'top-' + s.position : '') + '"><td class="position-cell">' + renderPosition(s.position) + '</td>' +
        '<td><div class="player-info"><span class="name">' + s.player.name + '</span>' + (s.player.classId ? '<span class="class">' + s.player.classId + '</span>' : '') + '</div></td>' +
        cell(s.wins, '#4ade80') + cell(s.losses, '#f87171') + '<td><span class="status-badge ' + cls + '">' + text + '</span></td></tr>';
    }).join('') + '</tbody></table></div>';
}
function renderFullscreenView(tournaments) {
  $('fullscreenBracket').innerHTML = tournaments.length === 0 ? noData('Nenhum torneio ativo.') : tournaments.map(t =>
    '<div style="margin-bottom: 30px;"><h2 style="font-size: 1.5rem; margin-bottom: 20px;"><span style="margin-right: 10px;">🎮</span>' + gameName(t.gameId) + '</h2>' +
    (t.state && t.phase !== 'registration' ? renderVisualBracket(t.state, t.gameId) : noData('Torneio ainda não iniciado')) + '</div>').join('');
  renderAllStandings(tournaments);
}
function renderLogs(logs) {
  $('logs').innerHTML = logs.length === 0 ? noData('Nenhum evento registado.') : logs.slice(-50).reverse().map(log =>
    '<div class="log-entry"><span class="log-time">' + new Date(log.timestamp).toLocaleTimeString('pt-PT') + '</span>' +
    '<span class="log-type ' + log.type + '">' + log.type + '</span><span class="log-message">' + log.message + '</span></div>').join('');
}

// ========== AÇÕES ==========
async function act(event, question, endpoint, okMessage, errorPrefix) {
  event?.stopPropagation();
  if (!confirm(question)) return;
  const result = await postAction(endpoint);
  if (result && result.success) { if (okMessage) alert(okMessage); } else alert(errorPrefix + ': ' + errorOf(result));
  refresh();
}
const startTournament = gameId => act(null, 'Iniciar o torneio de ' + gameName(gameId) + '?', '/api/tournaments/' + gameId + '/start', 'Torneio iniciado!', 'Erro ao iniciar torneio');
const resetTournament = gameId => act(null, 'Reiniciar o torneio de ' + gameName(gameId) + '? Todos os dados serão perdidos!', '/api/tournaments/' + gameId + '/reset', 'Torneio reiniciado!', 'Erro ao reiniciar torneio');
const suspendPlayer = (gameId, playerId, event) => act(event, 'Suspender este jogador? O match será pausado.', '/api/tournaments/' + gameId + '/players/' + playerId + '/suspend', '', 'Erro ao suspender jogador');
const eliminatePlayer = (gameId, playerId, event) => act(event, 'Eliminar este jogador? O oponente ganhará automaticamente todos os matches pendentes.', '/api/tournaments/' + gameId + '/players/' + playerId + '/eliminate', '', 'Erro ao eliminar jogador');
const restartGame = (gameId, matchId, event) => act(event, 'Reiniciar o jogo atual deste match?\\n\\nO score do match será mantido, mas o jogo atual recomeça do zero.\\nOs jogadores terão de clicar "Estou pronto" novamente.',
  '/api/tournaments/' + gameId + '/matches/' + matchId + '/restart-game', '✅ Jogo reiniciado! Os jogadores foram notificados.', 'Erro ao reiniciar jogo');
const restartMatchFull = (gameId, matchId, event) => act(event, 'Reiniciar este match COMPLETO?\\n\\n⚠️ O score voltará a 0-0!\\nTodos os jogos deste confronto serão perdidos.\\nOs jogadores terão de clicar "Estou pronto" novamente.',
  '/api/tournaments/' + gameId + '/matches/' + matchId + '/restart-match', '✅ Match reiniciado (0-0)! Os jogadores foram notificados.', 'Erro ao reiniciar match');
async function doExportTournament(gameId) {
  try {
    const res = await fetch('/api/tournaments/' + gameId + '/export');
    if (!res.ok) return alert('Erro ao exportar: ' + errorOf(await res.json()));
    const url = URL.createObjectURL(new Blob([JSON.stringify(await res.json())], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'torneio-' + gameId + '-' + new Date().toISOString().split('T')[0] + '.json' });
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
    alert('Torneio exportado com sucesso!');
  } catch (e) { alert('Erro ao exportar: ' + e.message); }
}
/** Pede um export JSON de torneio ao utilizador e entrega-o a onData (null se inválido). */
function pickTournamentFile(onData, readError) {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
  input.onchange = async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data.version || !data.gameId || !data.players) return alert('Ficheiro inválido: não parece ser um export de torneio.');
      await onData(data);
    } catch (e) { alert(readError + e.message); }
  };
  input.click();
}
function doImportTournament(gameId) {
  pickTournamentFile(async data => {
    const target = gameId || data.gameId;
    if (gameId && data.gameId !== gameId && !confirm('O ficheiro é de um torneio de ' + gameName(data.gameId) + ', mas estás a importar para ' + gameName(gameId) + '. Continuar?')) return;
    if (!confirm('Importar torneio de ' + gameName(target) + ' com ' + data.players.length + ' jogadores? O torneio atual será substituído.')) return;
    const result = await (await fetch('/api/tournaments/' + target + '/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })).json();
    if (result.success) { alert('Torneio importado com sucesso! ' + result.players + ' jogadores restaurados.'); refresh(); }
    else alert('Erro ao importar: ' + errorOf(result));
  }, 'Erro ao ler ficheiro: ');
}
function doGeneratePdfFromUpload() {
  pickTournamentFile(data => { generateTournamentPdf(data, 'torneio-' + data.gameId + '-arquivo.pdf'); alert('PDF gerado com sucesso!'); }, 'Erro ao processar ficheiro: ');
}

// ========== PDF ==========
function generateTournamentPdf(data, filename) {
  const doc = new window.jspdf.jsPDF(), name = gameName(data.gameId);
  const text = (size, weight, value, x, y, options) => { doc.setFontSize(size); doc.setFont(undefined, weight); doc.text(value, x, y, options); };
  text(20, 'bold', 'Torneio: ' + name, 105, 15, { align: 'center' });
  text(10, 'normal', 'Gerado em: ' + new Date().toLocaleString('pt-PT'), 105, 22, { align: 'center' });
  let y = 35;
  const pageBreak = () => { if (y > 270) { doc.addPage(); y = 20; } };
  [['Winners Bracket', [34, 197, 94], data.state?.winnersMatches], ['Losers Bracket', [245, 158, 11], data.state?.losersMatches]].forEach(([title, rgb, matches], i) => {
    if (!matches?.length) return;
    if (i) y += 5;
    doc.setTextColor(...rgb); text(14, 'bold', title, 10, y); doc.setTextColor(0, 0, 0); y += 8;
    for (const [round, ms] of groupMatchesByRound(matches)) {
      text(10, 'bold', 'Ronda ' + round, 10, y); y += 5;
      doc.setFont(undefined, 'normal');
      for (const m of ms) {
        doc.text('  ' + (m.player1?.name || 'TBD') + ' vs ' + (m.player2?.name || 'TBD') + ' (' + (m.score ? (m.score.player1Wins || 0) + '-' + (m.score.player2Wins || 0) : '-') + ')', 10, y);
        y += 5; pageBreak();
      }
      y += 3;
    }
  });
  doc.addPage();
  text(20, 'bold', 'Classificação - ' + name, 105, 15, { align: 'center' });
  y = 30;
  text(12, 'bold', 'Pos', 10, y); doc.text('Nome', 30, y); doc.text('Turma', 120, y); doc.text('Derrotas', 160, y);
  y += 2; doc.line(10, y, 200, y); y += 6;
  doc.setFont(undefined, 'normal');
  // A mesma ordem do painel: classificação do servidor (torneio ao vivo) ou, num
  // export v2, campeão primeiro e depois a ordem inversa de eliminação.
  let sorted;
  if (Array.isArray(data.standings)) {
    const rankOf = new Map(data.standings.map(entry => [entry.playerId, entry.rank]));
    sorted = [...data.players].sort((a, b) => (rankOf.get(a.id) ?? 1e9) - (rankOf.get(b.id) ?? 1e9));
  } else if (data.players.some(p => 'eliminationOrder' in p)) {
    const championId = data.championId ?? data.state?.championId ?? null;
    sorted = [...data.players].sort((a, b) => a.id === championId ? -1 : b.id === championId ? 1
      : (b.eliminationOrder ?? Number.MAX_SAFE_INTEGER) - (a.eliminationOrder ?? Number.MAX_SAFE_INTEGER) || (a.losses || 0) - (b.losses || 0));
  } else {
    const out = p => p.status === 'eliminated' ? 1 : 0;
    sorted = [...data.players].sort((a, b) => out(a) - out(b) || (a.losses || 0) - (b.losses || 0));
  }
  sorted.forEach((p, i) => {
    doc.text((i + 1) + '.', 10, y); doc.text(p.name || 'Desconhecido', 30, y); doc.text(p.classId || '-', 120, y); doc.text(String(p.losses || 0), 165, y);
    y += 7; pageBreak();
  });
  doc.save(filename);
}
function doExportCards(gameId) {
  const tournament = cachedTournaments.find(t => t.gameId === gameId);
  if (!tournament?.players?.length) return alert('Sem jogadores para exportar.');
  const doc = new window.jspdf.jsPDF(), W = 90, H = 60, M = 10;
  const line = (size, weight, rgb, value, x, y) => { doc.setFontSize(size); doc.setFont(undefined, weight); doc.setTextColor(...rgb); doc.text(value, x, y, { align: 'center' }); };
  tournament.players.forEach((player, index) => {
    if (index > 0 && index % 8 === 0) doc.addPage();
    const x = M + (index % 2) * (W + M), y = M + Math.floor((index % 8) / 2) * (H + M), cx = x + W / 2;
    doc.setDrawColor(100, 100, 100); doc.setLineWidth(0.5); doc.roundedRect(x, y, W, H, 3, 3);
    line(8, 'normal', [100, 100, 100], gameName(gameId), cx, y + 8);
    line(14, 'bold', [0, 0, 0], player.name.length > 18 ? player.name.substring(0, 16) + '...' : player.name, cx, y + 22);
    if (player.classId) line(10, 'normal', [80, 80, 80], 'Turma: ' + player.classId, cx, y + 32);
    line(16, 'bold', [59, 130, 246], player.reconnectionCode || '---', cx, y + 48);
    line(7, 'normal', [120, 120, 120], 'Código de Reconexão', cx, y + 55);
  });
  doc.save('cartoes-' + gameId + '.pdf');
}
function doExportStatePdf(gameId) {
  const tournament = cachedTournaments.find(t => t.gameId === gameId);
  if (!tournament) return alert('Torneio não encontrado.');
  generateTournamentPdf(tournament, 'torneio-' + gameId + '.pdf');
}

// ========== CRIAÇÃO ==========
function doShowCreateTournament() { $('createTournamentModal').style.display = 'flex'; $('playerList').value = ''; }
function hideCreateTournamentModal() { $('createTournamentModal').style.display = 'none'; }
async function doCreateTournament() {
  const gameId = $('gameSelect').value, text = $('playerList').value.trim();
  if (!text) return alert('Por favor, insira pelo menos um jogador.');
  // Um jogador por linha: Nome ou Nome;Turma
  const players = text.split('\\n').filter(line => line.trim()).map(line => {
    const parts = line.split(';').map(p => p.trim());
    return { name: parts[0] || '', classId: parts[1] || undefined };
  }).filter(p => p.name);
  if (players.length === 0) return alert('Nenhum jogador válido encontrado.');
  if (players.length < 2) return alert('São necessários pelo menos 2 jogadores para criar um torneio.');
  if (!confirm('Criar torneio de ' + gameName(gameId) + ' com ' + players.length + ' jogadores?')) return;
  try {
    const result = await (await fetch('/api/tournaments/' + gameId + '/create-with-players', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ players }) })).json();
    if (!result.success) return alert('Erro ao criar torneio: ' + errorOf(result));
    hideCreateTournamentModal();
    alert('Torneio criado com sucesso!\\n\\n' + result.players.length + ' jogadores registados.\\n\\nUsa o botão "Cartões" para exportar os códigos de reconexão.');
    refresh();
  } catch (e) { alert('Erro de comunicação: ' + e.message); }
}
function copyCode(code, event) {
  event.stopPropagation();
  const el = event.target;
  navigator.clipboard.writeText(code).then(() => {
    const original = el.textContent;
    el.textContent = '✓ Copiado!'; el.style.background = 'rgba(34, 197, 94, 0.3)';
    setTimeout(() => { el.textContent = original; el.style.background = ''; }, 1500);
  }).catch(err => alert('Erro ao copiar: ' + err));
}

// ========== ATUALIZAÇÃO E ATALHOS ==========
function startAutoRefresh() { stopAutoRefresh(); refreshInterval = setInterval(refresh, 2000); }
function stopAutoRefresh() { if (refreshInterval) clearInterval(refreshInterval); refreshInterval = null; }
$('autoRefresh').addEventListener('change', e => { autoRefreshEnabled = e.target.checked; autoRefreshEnabled ? startAutoRefresh() : stopAutoRefresh(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && isFullscreen) toggleFullscreen();
  if (e.key === 'f' && !e.ctrlKey && !e.metaKey && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) toggleFullscreen();
});

// ========== ESPECTADOR (WebSocket) ==========
let activeGames = [], watchingMatchId = null;
function connectSpectatorWs() {
  const ws = new WebSocket((location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + '/ws');
  ws.onopen = () => console.log('[Spectator] WebSocket connected');
  ws.onmessage = event => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'active_games_list') { activeGames = msg.games || []; renderActiveGamesList(); }
    } catch (e) { console.error('[Spectator] Error parsing message:', e); }
  };
  ws.onerror = error => console.error('[Spectator] WebSocket error:', error);
  ws.onclose = () => { console.log('[Spectator] WebSocket closed, reconnecting in 3s...'); setTimeout(connectSpectatorWs, 3000); };
}
const BRACKETS = { winners: ['bracket-winners', 'Winners'], losers: ['bracket-losers', 'Losers'], grandFinal: ['bracket-final', 'Grand Final'] };
function renderActiveGamesList() {
  $('activeGamesCount').textContent = '(' + activeGames.length + ')';
  $('active-games-list').innerHTML = activeGames.length === 0 ? noData('Nenhum jogo em curso', 'padding: 15px;') : activeGames.map(game => {
    const [cls, label] = BRACKETS[game.bracket] || ['bracket-final', 'Final Reset'];
    const watching = watchingMatchId === game.matchId;
    return '<div class="active-game-item' + (watching ? ' watching' : '') + '" onclick="watchGame(' + "'" + game.matchId + "'" + ')">' +
      '<div class="active-game-header"><span class="active-game-bracket ' + cls + '">' + label + ' R' + game.round + '</span><span class="muted">Jogo ' + game.gameNumber + '</span></div>' +
      '<div class="active-game-players">' + game.player1Name + ' vs ' + game.player2Name + '</div>' +
      '<div class="active-game-score"><span class="score-value score-p1">' + game.score.player1Wins + '</span><span style="color: rgba(255,255,255,0.3);">-</span>' +
      '<span class="score-value score-p2">' + game.score.player2Wins + '</span>' + (watching ? '<span class="active-game-watching"><span>👁️</span> A observar</span>' : '') + '</div></div>';
  }).join('');
}
function watchGame(matchId) {
  const card = $('game-viewer-card');
  const running = cachedTournaments.find(t => t.phase === 'running') || cachedTournaments[0];
  watchingMatchId = matchId;
  $('game-viewer-iframe').src = '/admin/spectator?matchId=' + matchId + '&gameId=' + (running ? running.gameId : 'gatos-caes') + '&lang=' + document.documentElement.lang;
  card.style.display = 'block';
  card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  renderActiveGamesList();
}
function closeGameViewer() {
  $('game-viewer-card').style.display = 'none';
  $('game-viewer-iframe').src = '';
  watchingMatchId = null;
  renderActiveGamesList();
}
connectSpectatorWs();
refresh();
startAutoRefresh();`;

export function getAdminPageHtml(includeIntegration = false, locale: Locale = 'pt-PT'): string {
  const t = (message: string) => translate(message, locale);
  const selections = {
    current: getGamesFor('tournament', includeIntegration),
    archive: getGamesFor('tournament', includeIntegration, 'archive'),
  };
  const selectionControl = `<div role="group" aria-label="${t('Seleção de jogos')}" class="game-selection">
    <button type="button" class="btn-secondary" data-game-selection="current" aria-pressed="true" onclick="selectGames('current')">${t('Seleção atual')}</button>
    <button type="button" class="btn-secondary" data-game-selection="archive" aria-pressed="false" onclick="selectGames('archive')">${t('Arquivo')}</button>
    <p data-archive-description hidden>${t('Arquivo jogável: continua a jogar e a aprender, com todo o teu progresso.')}</p>
  </div>`;
  const card = (emoji: string, title: string, body: string, extra = '', attrs = '') =>
    `<div class="card"${attrs}><h2><span class="title-left"><span class="emoji">${emoji}</span> ${title}</span>${extra}</h2>${body}</div>`;
  const loading = '<div class="no-data">A carregar...</div>';
  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Admin - Torneio de Jogos Matemáticos</title>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"></script>
  <style>${CSS}</style>
</head>
<body>
  <div class="container">
    <header>
      <h1>🏆 Painel de Administração</h1>
      <p>Servidor de Torneios - Jogos Matemáticos</p>
      <div class="status-bar">
        <div class="status-item"><span class="status-dot" id="connectionStatus"></span><span id="connectionText">A verificar...</span></div>
        <div class="auto-refresh"><input type="checkbox" id="autoRefresh" checked><label for="autoRefresh">Atualização automática (2s)</label></div>
        <button class="btn-secondary btn-icon" onclick="toggleFullscreen()" title="Modo Projeção"><span id="fullscreenIcon">⛶</span></button>
      </div>
    </header>
    <div class="normal-content">
      <div class="grid">
        ${card('🎮', 'Torneios Ativos', `${selectionControl}<div id="tournaments">${loading}</div>`, `<div class="view-toggle">
          <button class="btn-primary btn-tiny" onclick="doShowCreateTournament()">➕ Criar</button>
          <button class="btn-secondary btn-tiny" onclick="doImportTournament()">📂 Importar</button>
          <button class="btn-secondary btn-tiny" onclick="doGeneratePdfFromUpload()">📄 PDF de Ficheiro</button>
          <button id="viewList" class="active" onclick="setView('list')">Lista</button>
          <button id="viewBracket" onclick="setView('bracket')">Bracket</button>
        </div>`)}
        ${card('🏅', 'Classificação', `<div id="standings">${loading}</div>`)}
        ${card('🎮', 'Jogos em Curso', '<div id="active-games-list"><div class="no-data">Nenhum jogo em curso</div></div>',
          '<span id="activeGamesCount" style="font-size: 0.8rem; color: rgba(255,255,255,0.5);">(0)</span>', ' id="active-games-card"')}
        ${card('📺', 'Visualizar Jogo', '<iframe id="game-viewer-iframe" src="" style="width: 100%; height: 600px; border: none; border-radius: 8px; background: #1a1a2e;"></iframe>',
          '<button class="btn-secondary btn-icon" onclick="closeGameViewer()" title="Fechar">✕</button>', ' id="game-viewer-card" style="display: none; grid-column: 1 / -1;"')}
        ${card('📋', 'Logs de Eventos', `<div class="logs-container" id="logs">${loading}</div>`, '', ' style="grid-column: 1 / -1;"')}
      </div>
    </div>
    <div class="fullscreen-content">
      <div class="fullscreen-bracket" id="fullscreenBracket">${loading}</div>
      <div class="fullscreen-sidebar">
        <h2 style="margin-bottom: 15px;"><span class="emoji">🏅</span> Classificação</h2>
        <div id="fullscreenStandings">${loading}</div>
      </div>
    </div>
  </div>
  <div id="createTournamentModal" class="modal" style="display: none;">
    <div class="modal-backdrop" onclick="hideCreateTournamentModal()"></div>
    <div class="modal-content">
      <h2>➕ Criar Torneio</h2>
      ${includeIntegration ? '<p>Pré-visualização de integração — a edição pública mantém-se inalterada.</p>' : ''}
      ${selectionControl}
      <div class="form-group">
        <label for="gameSelect">Jogo:</label>
        <select id="gameSelect" class="form-input">
          ${selections.current.map(game => `<option value="${game.id}">${t(game.name)}</option>`).join('\n')}
        </select>
      </div>
      <div class="form-group">
        <label for="playerList">Lista de Jogadores (um por linha, formato: Nome ou Nome;Turma):</label>
        <textarea id="playerList" class="form-input" rows="10" placeholder="João Silva;5A
Maria Santos;5B
Pedro Costa"></textarea>
      </div>
      <div class="modal-actions">
        <button class="btn-primary" onclick="doCreateTournament()">Criar Torneio</button>
        <button class="btn-secondary" onclick="hideCreateTournamentModal()">Cancelar</button>
      </div>
    </div>
  </div>
  <button class="btn-primary refresh-btn" onclick="refresh()" title="Atualizar">🔄</button>
  <script>
    const GAME_NAMES = ${JSON.stringify(Object.fromEntries(Object.entries(GAME_NAMES).map(([id, name]) => [id, t(name)])))};
    const GAME_SELECTIONS = ${JSON.stringify(Object.fromEntries(Object.entries(selections).map(([key, games]) => [key, games.map(game => game.id)])))};
${SCRIPT}
  </script>
</body>
</html>`;
}
