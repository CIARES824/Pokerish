/* Pokerish game engine: pure rules, shared by computer mode and online mode. */
(function (G) {
  'use strict';
  var SUITS = ['S', 'H', 'D', 'C'];
  var RANKS = '23456789TJQKA';
  var TURN_MS = 30000;   // online turn timer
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
    return { cat: cat, score: score, name: name };
  }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function newGame(opts) {
    return {
      status: 'lobby', start: opts.points, timed: !!opts.timed, creator: opts.players[0].id,
      players: opts.players.map(function (p) { return { id: p.id, name: p.name, points: opts.points, bot: !!p.bot }; }),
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
      phase: 'house', turnPos: 0, knocker: -1, trades: 0,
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
      evals['p' + p] = { name: e.name, score: e.score, cat: e.cat };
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
        if (h.knocker < 0) h.knocker = p;
        h.last = { type: 'knock', p: p, first: h.knocker === p };
      } else return null;
      h.trades = (h.trades || 0) + 1;
      advance(st, now);
    } else return null;
    st.seq++;
    return st;
  }

  /* Online: if the player on turn ran out of time (or left), keep / knock for them. */
  function timeout(st, now) {
    if (!st || st.status !== 'playing' || !st.hand || st.hand.phase === 'showdown') return null;
    var p = current(st), h = st.hand;
    var gone = st.players[p] && st.players[p].left && now > h.dealtAt + DEAL_MS + 1500;
    if (!(st.timed && now > h.deadline) && !gone) return null;
    var r = act(st, p, { type: h.phase === 'house' ? 'keep' : 'knock' }, now);
    if (r) r.hand.last.auto = true;
    return r;
  }

  function nextHand(st, now) {
    if (!st || st.status !== 'playing' || !st.hand || st.hand.phase !== 'showdown') return null;
    if (now < st.result.nextAt) return null;
    st.first = nextAlive(st, st.first);
    return startHand(st, now);
  }

  /* ---- Move advice (used by the Help button and the computer players) ----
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

  function suggest(st, p, opts) {
    opts = opts || {};
    var h = st.hand, mine = h.hands['p' + p], jit = opts.jitter || 0;
    var pct = strengthGauge(st, p, opts.samples || 700);
    var cur = evaluate(mine), curP = pct(cur.score);
    var P = function (x) { return Math.round(x * 100) + '%'; };
    if (h.phase === 'house') {
      if (curP < 0.5 + jit) return { action: { type: 'house' }, pct: curP,
        text: 'Trade with the House. Your ' + cur.name.toLowerCase() + ' only beats about ' + P(curP) + ' of hands, and the House gives you a fresh random hand.' };
      return { action: { type: 'keep' }, pct: curP,
        text: 'Keep your hand. Your ' + cur.name.toLowerCase() + ' beats about ' + P(curP) + ' of hands, better than a random House hand on average.' };
    }
    var t = h.table, best = null;
    for (var i = 0; i < 5; i++) for (var j = 0; j < 5; j++) {
      var tryH = mine.slice(); tryH[i] = t[j];
      var e = evaluate(tryH), q = pct(e.score);
      if (!best || q > best.pct) best = { action: { type: 'swap1', mine: i, table: j }, pct: q, name: e.name, give: mine[i], take: t[j] };
    }
    var ea = evaluate(t), qa = pct(ea.score);
    if (qa > best.pct) best = { action: { type: 'swapAll' }, pct: qa, name: ea.name };
    var gain = best.pct - curP;
    var lastChance = h.knocker >= 0;
    var tired = opts.bot && (h.trades || 0) >= h.order.length * 3;
    var knock = { action: { type: 'knock' }, pct: curP };
    var knockWord = lastChance ? 'Stay put (knock)' : 'Knock';
    var describe = function (b) {
      return b.action.type === 'swapAll'
        ? 'Swap all 5 with the table. That gives you ' + b.name.toLowerCase() + ', which beats about ' + P(b.pct) + ' of hands (you have ' + P(curP) + ' now).'
        : 'Swap your ' + cardName(b.give) + ' for the ' + cardName(b.take) + ' on the table. That makes ' + b.name.toLowerCase() + ', which beats about ' + P(b.pct) + ' of hands (you have ' + P(curP) + ' now).';
    };
    if (gain <= 0.005) {
      knock.text = knockWord + '. Nothing on the table improves your ' + cur.name.toLowerCase() + ', which beats about ' + P(curP) + ' of hands.';
      return knock;
    }
    if (lastChance || (!tired && (curP < 0.72 + jit || gain >= 0.08))) { best.text = describe(best); return best; }
    knock.text = knockWord + '. Your ' + cur.name.toLowerCase() + ' already beats about ' + P(curP) + ' of hands. The best swap only adds a little.';
    return knock;
  }

  /* Computer player: same advice, with a little personality. */
  function botMove(st, p) {
    return suggest(st, p, { jitter: (Math.random() - 0.5) * 0.2, samples: 350, bot: true }).action;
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
    TURN_MS: TURN_MS, DEAL_MS: DEAL_MS, RESULT_MS: RESULT_MS
  };
})(typeof window !== 'undefined' ? window : globalThis);
