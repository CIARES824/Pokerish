/* Pokerish game engine: pure rules, shared by computer mode and online mode. */
(function (G) {
  'use strict';
  var SUITS = ['S', 'H', 'D', 'C'];
  var RANKS = '23456789TJQKA';
  var TURN_MS = 45000;   // online turn timer
  var DEAL_MS = 7600;    // time the deal animation takes on every screen
  var RESULT_MS = 8000;  // how long the showdown stays up

  function newDeck() {
    var d = [];
    SUITS.forEach(function (s) { for (var i = 0; i < RANKS.length; i++) d.push(RANKS[i] + s); });
    return d;
  }
  function rand(n) {
    var c = G.crypto;
    if (c && c.getRandomValues) {
      var a = new Uint32Array(1), lim = Math.floor(4294967296 / n) * n, x;
      do { c.getRandomValues(a); x = a[0]; } while (x >= lim);
      return x % n;
    }
    return Math.floor(Math.random() * n);
  }
  function shuffle(d) {
    for (var i = d.length - 1; i > 0; i--) { var j = rand(i + 1); var t = d[i]; d[i] = d[j]; d[j] = t; }
    return d;
  }
  function rv(c) { return RANKS.indexOf(c[0]) + 2; }

  var NAMES = { 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace' };
  function one(v) { return NAMES[v] || String(v); }
  function many(v) { return v === 6 ? 'Sixes' : (NAMES[v] ? NAMES[v] + 's' : v + 's'); }

  function evaluate(cards) {
    var vals = cards.map(rv).sort(function (a, b) { return b - a; });
    var flush = cards.every(function (c) { return c[1] === cards[0][1]; });
    var counts = {};
    vals.forEach(function (v) { counts[v] = (counts[v] || 0) + 1; });
    var groups = Object.keys(counts).map(function (v) { return [+v, counts[v]]; })
      .sort(function (a, b) { return b[1] - a[1] || b[0] - a[0]; });
    var straightHigh = 0;
    if (groups.length === 5) {
      if (vals[0] - vals[4] === 4) straightHigh = vals[0];
      else if (vals.join() === '14,5,4,3,2') straightHigh = 5;
    }
    var cat, tb, name;
    if (straightHigh && flush) { cat = 8; tb = [straightHigh]; name = straightHigh === 14 ? 'Royal flush' : 'Straight flush, ' + one(straightHigh) + ' high'; }
    else if (groups[0][1] === 4) { cat = 7; tb = [groups[0][0], groups[1][0]]; name = 'Four ' + many(groups[0][0]); }
    else if (groups[0][1] === 3 && groups[1][1] === 2) { cat = 6; tb = [groups[0][0], groups[1][0]]; name = 'Full house, ' + many(groups[0][0]) + ' over ' + many(groups[1][0]); }
    else if (flush) { cat = 5; tb = vals; name = 'Flush, ' + one(vals[0]) + ' high'; }
    else if (straightHigh) { cat = 4; tb = [straightHigh]; name = 'Straight, ' + one(straightHigh) + ' high'; }
    else if (groups[0][1] === 3) { cat = 3; tb = groups.map(function (g) { return g[0]; }); name = 'Three ' + many(groups[0][0]); }
    else if (groups[0][1] === 2 && groups[1][1] === 2) { cat = 2; tb = groups.map(function (g) { return g[0]; }); name = 'Two pair, ' + many(groups[0][0]) + ' & ' + many(groups[1][0]); }
    else if (groups[0][1] === 2) { cat = 1; tb = groups.map(function (g) { return g[0]; }); name = 'Pair of ' + many(groups[0][0]); }
    else { cat = 0; tb = vals; name = one(vals[0]) + ' high'; }
    var score = cat;
    for (var i = 0; i < 5; i++) score = score * 15 + (tb[i] || 0);
    return { cat: cat, score: score, name: name, tb: tb };
  }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function newGame(opts) {
    return {
      status: 'lobby', start: opts.points, timed: !!opts.timed, creator: opts.players[0].id,
      players: opts.players.map(function (p) { var o = { id: p.id, name: p.name, points: opts.points, bot: !!p.bot }; if (p.lvl) o.lvl = p.lvl; return o; }),
      first: 0, handNo: 0, seq: 0
    };
  }

  function alive(st) {
    var a = [];
    st.players.forEach(function (p, i) { if (p.points > 0) a.push(i); });
    return a;
  }
  function nextAlive(st, from) {
    var n = st.players.length;
    for (var k = 1; k <= n; k++) { var i = (from + k) % n; if (st.players[i].points > 0) return i; }
    return from;
  }

  function startHand(st, now) {
    var n = st.players.length;
    if (st.players[st.first].points <= 0) st.first = nextAlive(st, st.first);
    var order = [];
    for (var k = 0; k < n; k++) { var i = (st.first + k) % n; if (st.players[i].points > 0) order.push(i); }
    var deck = shuffle(newDeck());
    var hands = {};
    order.forEach(function (p) { hands['p' + p] = []; });
    for (var r = 0; r < 5; r++) order.forEach(function (p) { hands['p' + p].push(deck.pop()); });
    var discard = deck.pop();
    var house = [];
    for (var h = 0; h < 5; h++) house.push(deck.pop());
    st.status = 'playing';
    if (!st.startedAt) st.startedAt = now;
    st.handNo = (st.handNo || 0) + 1;
    st.seq = (st.seq || 0) + 1;
    st.hand = {
      order: order, hands: hands, house: house, discard: discard, deck: deck,
      phase: 'house', turnPos: 0, knocker: -1, trades: 0, traded: { none: 1 },
      dealtAt: now, deadline: now + DEAL_MS + TURN_MS,
      last: { type: 'deal', p: order[0] }
    };
    delete st.result;
    return st;
  }

  function current(st) { return st.hand ? st.hand.order[st.hand.turnPos] : -1; }

  function showdown(st, now) {
    var h = st.hand;
    h.phase = 'showdown';
    var evals = {}, min = Infinity;
    h.order.forEach(function (p) {
      var e = evaluate(h.hands['p' + p]);
      evals['p' + p] = { name: e.name, score: e.score, cat: e.cat, tb: e.tb };
      if (e.score < min) min = e.score;
    });
    var losers = h.order.filter(function (p) { return evals['p' + p].score === min; });
    losers.forEach(function (p) { st.players[p].points = Math.max(0, st.players[p].points - 1); });
    st.result = { evals: evals, losers: losers, nextAt: now + RESULT_MS };
    var a = alive(st);
    if (a.length <= 1) { st.status = 'over'; st.winner = a.length ? a[0] : -1; }
  }

  function advance(st, now) {
    var h = st.hand;
    h.turnPos = (h.turnPos + 1) % h.order.length;
    if (h.knocker >= 0 && h.order[h.turnPos] === h.knocker) showdown(st, now);
    else h.deadline = now + TURN_MS;
  }

  /* Apply a player's move. Returns the new state, or null if the move isn't allowed. */
  function act(st, p, a, now) {
    if (!st || st.status !== 'playing' || !st.hand) return null;
    var h = st.hand;
    if (h.phase === 'showdown' || current(st) !== p) return null;
    var mine = h.hands['p' + p];
    if (h.phase === 'house') {
      if (a.type === 'keep') {
        h.last = { type: 'keep', p: p };
        if (h.turnPos === h.order.length - 1) {
          h.table = h.house; h.house = []; h.phase = 'trade'; h.turnPos = 0;
          h.last.reveal = true; h.deadline = now + TURN_MS;
        } else { h.turnPos++; h.deadline = now + TURN_MS; }
      } else if (a.type === 'house') {
        h.table = mine; h.hands['p' + p] = h.house; h.house = [];
        h.phase = 'trade'; h.last = { type: 'house', p: p };
        h.traded = h.traded || {}; h.traded['p' + p] = 1;
        advance(st, now);
      } else return null;
    } else if (h.phase === 'trade') {
      var t = h.table;
      if (a.type === 'swap1') {
        var i = a.mine, j = a.table;
        if (!(i >= 0 && i < 5 && j >= 0 && j < 5)) return null;
        var c = mine[i]; mine[i] = t[j]; t[j] = c;
        h.last = { type: 'swap1', p: p, mine: i, table: j, took: mine[i], gave: c };
      } else if (a.type === 'swapAll') {
        h.hands['p' + p] = t; h.table = mine;
        h.last = { type: 'swapAll', p: p };
      } else if (a.type === 'knock') {
        if (!canKnock(st, p)) return null;
        if (h.knocker < 0) h.knocker = p;
        h.last = { type: 'knock', p: p, first: h.knocker === p };
      } else return null;
      h.trades = (h.trades || 0) + 1;
      if (a.type !== 'knock') { h.traded = h.traded || {}; h.traded['p' + p] = 1; }
      advance(st, now);
    } else return null;
    st.seq++;
    return st;
  }

  /* Rule: every player must trade at least once per hand (House trade counts) before knocking. */
  function canKnock(st, p) { var t = st.hand && st.hand.traded; return !!(t && t['p' + p]); }

  /* Online: if the player on turn ran out of time (or left), play safe for them. */
  function timeout(st, now) {
    if (!st || st.status !== 'playing' || !st.hand || st.hand.phase === 'showdown') return null;
    var p = current(st), h = st.hand;
    var gone = st.players[p] && st.players[p].left && now > h.dealtAt + DEAL_MS + 1500;
    if (!(st.timed && now > h.deadline) && !gone) return null;
    var a = h.phase === 'house' ? { type: 'keep' } : canKnock(st, p) ? { type: 'knock' } : suggest(st, p, { samples: 200 }).action;
    var r = act(st, p, a, now);
    if (r) r.hand.last.auto = true;
    return r;
  }

  function nextHand(st, now) {
    if (!st || st.status !== 'playing' || !st.hand || st.hand.phase !== 'showdown') return null;
    if (now < st.result.nextAt) return null;
    st.first = nextAlive(st, st.first);
    return startHand(st, now);
  }

  /* ---- Hand names in English and Spanish ---- */
  var EN1 = { 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace' };
  var ES1 = { 2: 'Dos', 3: 'Tres', 4: 'Cuatro', 5: 'Cinco', 6: 'Seis', 7: 'Siete', 8: 'Ocho', 9: 'Nueve', 10: 'Diez', 11: 'Jota', 12: 'Reina', 13: 'Rey', 14: 'As' };
  var ESN = { 2: 'Doses', 3: 'Treses', 4: 'Cuatros', 5: 'Cincos', 6: 'Seises', 7: 'Sietes', 8: 'Ochos', 9: 'Nueves', 10: 'Dieces', 11: 'Jotas', 12: 'Reinas', 13: 'Reyes', 14: 'Ases' };
  function handName(e, lang) {
    if (lang !== 'es' || !e.tb) return e.name;
    var a = e.tb[0], b = e.tb[1];
    switch (e.cat) {
      case 8: return a === 14 ? 'Escalera real' : 'Escalera de color al ' + ES1[a];
      case 7: return 'Póker de ' + ESN[a];
      case 6: return 'Full de ' + ESN[a] + ' y ' + ESN[b];
      case 5: return 'Color al ' + ES1[a];
      case 4: return 'Escalera al ' + ES1[a];
      case 3: return 'Trío de ' + ESN[a];
      case 2: return 'Doble par, ' + ESN[a] + ' y ' + ESN[b];
      case 1: return 'Par de ' + ESN[a];
      default: return 'Carta alta, ' + ES1[a];
    }
  }
  var CAT_NAMES = {
    en: ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush'],
    es: ['Carta alta', 'Par', 'Doble par', 'Trío', 'Escalera', 'Color', 'Full', 'Póker', 'Escalera de color']
  };

  /* ---- Move advice (Help button and computer players) ----
     Uses ONLY what that player can see: their own hand, the face-up table cards
     and the face-up burned card. Never other players' hands or face-down House cards. */
  var SYM = { S: '♠\uFE0E', H: '♥\uFE0E', D: '♦\uFE0E', C: '♣\uFE0E' };
  function cardName(c) { return (c[0] === 'T' ? '10' : c[0]) + SYM[c[1]]; }

  function strengthGauge(st, p, samples) {
    var h = st.hand, known = {};
    (h.hands['p' + p] || []).concat(h.table || [], [h.discard]).forEach(function (c) { known[c] = 1; });
    var pool = newDeck().filter(function (c) { return !known[c]; });
    var scores = [];
    for (var k = 0; k < samples; k++) {
      for (var i = 0; i < 5; i++) { var j = i + rand(pool.length - i); var t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
      scores.push(evaluate(pool.slice(0, 5)).score);
    }
    scores.sort(function (a, b) { return a - b; });
    return function (score) {           // share of random hands this score beats (ties count half)
      var lo = 0, hi = scores.length;
      while (lo < hi) { var m = (lo + hi) >> 1; if (scores[m] < score) lo = m + 1; else hi = m; }
      var below = lo, eq = 0;
      while (lo + eq < scores.length && scores[lo + eq] === score) eq++;
      return (below + eq / 2) / scores.length;
    };
  }

  /* Returns {action, kind, ...}. opts.level: undefined = Help button; 'easy'|'medium'|'hard'|'genius' = computer. */
  function suggest(st, p, opts) {
    opts = opts || {};
    var lvl = opts.level, n = st.hand.order.length;
    var h = st.hand, mine = h.hands['p' + p];
    var jit = lvl === 'easy' ? (Math.random() - 0.5) * 0.5 : lvl === 'medium' ? (Math.random() - 0.5) * 0.2 : 0;
    var samples = opts.samples || (lvl === 'easy' ? 120 : lvl === 'genius' ? 900 : lvl ? 400 : 700);
    var pct = strengthGauge(st, p, samples);
    var cur = evaluate(mine), curP = pct(cur.score);
    var base = { curP: curP, cur: cur };
    function out(o) { for (var k in base) o[k] = base[k]; return o; }
    if (h.phase === 'house') {
      var tradeBelow = 0.5 + jit + (lvl === 'hard' || lvl === 'genius' ? 0.03 * (n - 2) : 0);
      if (curP < tradeBelow) return out({ action: { type: 'house' }, kind: 'house' });
      return out({ action: { type: 'keep' }, kind: 'keep' });
    }
    var t = h.table, best = null, options = [];
    for (var i = 0; i < 5; i++) for (var j = 0; j < 5; j++) {
      var tryH = mine.slice(); tryH[i] = t[j];
      var e = evaluate(tryH), q = pct(e.score);
      var o = { action: { type: 'swap1', mine: i, table: j }, kind: 'swap1', pct: q, ev: e, give: mine[i], take: t[j] };
      options.push(o);
      if (!best || q > best.pct) best = o;
    }
    var ea = evaluate(t), qa = pct(ea.score);
    if (qa > best.pct) best = { action: { type: 'swapAll' }, kind: 'swapAll', pct: qa, ev: ea };
    var gain = best.pct - curP, lastChance = h.knocker >= 0, mayKnock = canKnock(st, p);
    var knock = function (kind) { return out({ action: { type: 'knock' }, kind: kind, last: lastChance }); };
    var go = function (b) { b.must = !mayKnock; return out(b); };
    if (!mayKnock) {                                    // must trade this turn
      if (lvl === 'easy' && Math.random() < 0.4) return go(options[rand(options.length)]);
      return go(best);
    }
    if (lvl === 'easy' && gain > 0.005 && Math.random() < 0.35) {
      var better = options.filter(function (x) { return x.pct > curP; }).concat([best]);
      return go(better[rand(better.length)]);
    }
    if (gain <= 0.005) return knock('knockNone');
    if (lastChance) return go(best);
    var tired = lvl && (h.trades || 0) >= n * 3;
    var knockAt;
    if (!lvl || lvl === 'medium') knockAt = 0.72 + jit;            // Help button (unchanged)
    else if (lvl === 'easy') knockAt = 0.6 + jit;
    else if (lvl === 'hard') knockAt = 0.8 + 0.05 * (n - 2);
    else knockAt = 0.84 + 0.05 * (n - 2);                           // genius
    var bigJump = gain >= (lvl === 'hard' || lvl === 'genius' ? 0.04 : 0.08);
    if (lvl === 'genius') {
      var risk = Math.pow(1 - curP, n - 1), riskBest = Math.pow(1 - best.pct, n - 1);
      if (risk - riskBest > 0.01) bigJump = true;
    }
    if (!tired && (curP < knockAt || bigJump)) return go(best);
    return knock('knockGood');
  }

  function tipText(sg, lang) {
    var es = lang === 'es';
    var P = function (x) { return Math.round(x * 100) + '%'; };
    var hn = function (e) { return handName(e, lang).toLowerCase(); };
    var K = sg.last ? (es ? 'Me quedo (última ronda)' : 'Stay put (knock)') : (es ? 'Me quedo' : 'Knock');
    var pre = sg.must ? (es ? 'Tienes que cambiar al menos una vez antes de quedarte. ' : 'You have to trade once before you can knock. ') : '';
    switch (sg.kind) {
      case 'house': return es ? 'Cambia con la Casa. Tu ' + hn(sg.cur) + ' solo le gana a un ' + P(sg.curP) + ' de las manos, y la Casa te da una mano nueva al azar.'
                              : 'Trade with the House. Your ' + hn(sg.cur) + ' only beats about ' + P(sg.curP) + ' of hands, and the House gives you a fresh random hand.';
      case 'keep': return es ? 'Quédate con tu mano. Tu ' + hn(sg.cur) + ' le gana a un ' + P(sg.curP) + ' de las manos, mejor que una mano de la Casa en promedio.'
                             : 'Keep your hand. Your ' + hn(sg.cur) + ' beats about ' + P(sg.curP) + ' of hands, better than a random House hand on average.';
      case 'swap1': return pre + (es ? 'Cambia tu ' + cardName(sg.give) + ' por el ' + cardName(sg.take) + ' de la mesa. Así tienes ' + hn(sg.ev) + ', que le gana a un ' + P(sg.pct) + ' de las manos (ahora tienes ' + P(sg.curP) + ').'
                                     : 'Swap your ' + cardName(sg.give) + ' for the ' + cardName(sg.take) + ' on the table. That makes ' + hn(sg.ev) + ', which beats about ' + P(sg.pct) + ' of hands (you have ' + P(sg.curP) + ' now).');
      case 'swapAll': return pre + (es ? 'Cambia las 5 con la mesa. Así tienes ' + hn(sg.ev) + ', que le gana a un ' + P(sg.pct) + ' de las manos (ahora tienes ' + P(sg.curP) + ').'
                                       : 'Swap all 5 with the table. That gives you ' + hn(sg.ev) + ', which beats about ' + P(sg.pct) + ' of hands (you have ' + P(sg.curP) + ' now).');
      case 'knockNone': return es ? K + '. Nada en la mesa mejora tu ' + hn(sg.cur) + ', que le gana a un ' + P(sg.curP) + ' de las manos.'
                                  : K + '. Nothing on the table improves your ' + hn(sg.cur) + ', which beats about ' + P(sg.curP) + ' of hands.';
      default: return es ? K + '. Tu ' + hn(sg.cur) + ' ya le gana a un ' + P(sg.curP) + ' de las manos. El mejor cambio casi no ayuda.'
                         : K + '. Your ' + hn(sg.cur) + ' already beats about ' + P(sg.curP) + ' of hands. The best swap only adds a little.';
    }
  }

  var LEVELS = ['easy', 'medium', 'hard', 'genius'];
  /* Computer player: advice tuned by its (random) level. */
  function botMove(st, p) {
    var lvl = (st.players[p] && st.players[p].lvl) || 'medium';
    return suggest(st, p, { level: lvl }).action;
  }

  /* Order the cards came off the deck, for the deal animation. */
  function dealOrder(h) {
    var seq = [];
    for (var r = 0; r < 5; r++) h.order.forEach(function (p) { seq.push({ to: 'hand', p: p, i: r }); });
    seq.push({ to: 'discard' });
    for (var k = 0; k < 5; k++) seq.push({ to: 'house', i: k });
    return seq;
  }

  G.Engine = {
    newDeck: newDeck, shuffle: shuffle, evaluate: evaluate, clone: clone, newGame: newGame,
    startHand: startHand, act: act, timeout: timeout, nextHand: nextHand, botMove: botMove,
    current: current, alive: alive, dealOrder: dealOrder, suggest: suggest, cardName: cardName,
    canKnock: canKnock, handName: handName, tipText: tipText, CAT_NAMES: CAT_NAMES, LEVELS: LEVELS,
    TURN_MS: TURN_MS, DEAL_MS: DEAL_MS, RESULT_MS: RESULT_MS
  };
})(typeof window !== 'undefined' ? window : globalThis);
