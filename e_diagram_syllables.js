/*
 * the syllable game "ciąg sylab"
 *
 * a chain of syllables: every two neighbours make a word, no syllable is repeated
 *     -o-pal-to-ga-ża-ba-za-pas-tor-biel-mo-lo-go-dy-mek-ka-wior-sta-do-la-
 *     --> opal, palto, toga, gaża, żaba, baza, zapas, pastor, ...
 * it starts with a random word of two syllables
 * the player adds syllables on the left or on the right
 * the word must be in the database and divided in the same place
 * kat. 1 always counts, kat. 2 (specialist words) when its checkbox is ticked
 * --> the same for the player and for the computer, chosen before the first move
 * kat. 0 never counts
 * the computer can show one syllable or make the chain as long as it can
 * the game ends when nothing fits on either side
 *
 * inspired by "Sam na Sam z Sobą" (1983 -- 1990, ISSN 0239-5185), an old Polish puzzle monthly
 *
 * EDiagramSyllables.start(box, db, say, again) --> {stop()}
 *     box   : the element to draw into
 *     say   : the status line, say(text, problem)
 *             problem --> the text is a warning
 *     again : asks for a new game, again()
 *
 */
(function (global) {
    'use strict';

    var DB = global.EDiagramDB;
    var WORD = /^[aąbcćdeęfghijklłmnńoópqrsśtuvwxyzźż]{2,}$/;
    var PAIR = /^[1-9]{2}$/;    // the pattern of a word with two syllables
    var EASY = 5;               // the first word: so many common words on both sides
    var SEARCH_MS = 2500;       // the computer looks for a long chain
    var SLICE_MS = 40;          // in slices
    var HOT = 0.9, COLD = 0.12; // the search accepts worse chains, less and less often
    var DEPTH = 20;             // links changed in one move
    var OTHERS = 0.9;           // the value of a syllable outside the chain being made
    // kept on this device: the record with and without kat. 2, the state of the checkbox
    var RECORD = { true: 'e_diagram_syllables', false: 'e_diagram_syllables_common' };
    var SPECIAL = 'e_diagram_syllables_special';

    function escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    // Polish plural: 1 sylaba, 2 sylaby, 5 sylab, 22 sylaby
    function plural(n, one, few, many) {
        var t = n % 10, h = n % 100;
        return n + ' ' + (n === 1 ? one : t >= 2 && t <= 4 && (h < 12 || h > 14) ? few : many);
    }

    function syllables(n) {
        return plural(n, 'sylaba', 'sylaby', 'sylab');
    }

    function random(n) {
        return Math.floor(Math.random() * n);
    }

    function range(n) {
        return Array.from({ length: n }, function (_, i) { return i; });
    }

    // ---------- the syllables and the words

    var prepared = { db: null };

    // special: kat. 1 and 2, otherwise kat. 1 only
    // syllables are numbered, folded: é --> e, the Polish letters are kept
    //     name[s]          : its letters
    //     next[s], prev[s] : the syllables that make a word after it and before it
    //     word(a, b)       : the word a + b (an index in the database), -1 when none
    //                        a common word (kat. 1) first
    // starts: common words [a, b] with many common words on both sides
    function prepare(db, special) {
        if (prepared.db !== db) {
            prepared = { db: db };
        }
        if (prepared[special]) {
            return prepared[special];
        }
        var id = new Map(), name = [], next = [], prev = [], words = new Map();
        var after = [], before = [];        // the numbers of common words

        function number(s) {
            if (!id.has(s)) {
                id.set(s, name.length);
                name.push(s);
                next.push([]);
                prev.push([]);
                after.push(0);
                before.push(0);
            }
            return id.get(s);
        }

        var common = [];
        (special ? [1, 2] : [1]).forEach(function (cat) {
            for (var i = 0; i < db.size; i++) {
                if (db.category[i] !== cat || !PAIR.test(db.pattern[i])) {
                    continue;
                }
                var f = db.folded(i), cut = Number(db.pattern[i].charAt(0));
                if (!WORD.test(f) || cut + Number(db.pattern[i].charAt(1)) !== f.length) {
                    continue;
                }
                var a = number(f.slice(0, cut)), b = number(f.slice(cut));
                var key = a + ' ' + b;
                if (a === b || words.has(key)) {
                    continue;       // "ba-ba" repeats a syllable
                }
                words.set(key, i);
                next[a].push(b);
                prev[b].push(a);
                if (cat === 1) {
                    after[a]++;
                    before[b]++;
                    if (db.word[i] === f) {
                        common.push([a, b]);
                    }
                }
            }
        });
        prepared[special] = {
            id: id, name: name, next: next, prev: prev,
            word: function (a, b) {
                var i = words.get(a + ' ' + b);
                return i === undefined ? -1 : i;
            },
            common: function (a, b) {
                return db.category[words.get(a + ' ' + b)] === 1;
            },
            starts: common.filter(function (w) { return before[w[0]] >= EASY && after[w[1]] >= EASY; })
        };
        return prepared[special];
    }

    // ---------- a long chain

    // makes the chain longer on both sides, the given part stays in one piece
    // the longest possible chain is not known: this is a search by chance
    //
    // all the free syllables are arranged in loops: to[x] = the syllable after x
    //     to[x] = x --> x is not used
    //     GIVEN     --> the given chain, as if it were one syllable
    //     GAP       --> the place where the loop may be cut: anything fits next to it
    // a move: x and y exchange the syllables after them, then y and z, ...
    //     until all the new pairs are words
    //     --> loops are joined and split
    // the loop with the given chain should be long, the other ones count a little less:
    // they are ready to be joined
    // a worse arrangement is sometimes accepted, less and less often (simulated annealing)
    //
    // --> {best: [syllables], step(ms, share)}, share: the part of the time that has passed
    function search(p, chain) {
        var used = new Set(chain);
        var nodes = [];                     // the free syllables with neighbours on both sides
        for (var s = 0; s < p.name.length; s++) {
            if (!used.has(s) && p.next[s].length && p.prev[s].length) {
                nodes.push(s);
            }
        }
        var GIVEN = nodes.length, GAP = GIVEN + 1, N = GIVEN + 2;
        var index = new Map(nodes.map(function (x, i) { return [x, i]; }));
        var fits = new Uint8Array(N * N);   // fits[x * N + y]: y may stand after x (or x = y)
        var after = [];                     // the same as lists
        var to = new Int32Array(N), from = new Int32Array(N);
        var inside = new Uint8Array(N);     // is it in the loop with the given chain?
        var length = 1;                     // of that loop
        var out = { best: chain.slice(), step: step };
        var record = 1;

        for (var x = 0; x < N; x++) {
            var list = x === GAP ? range(N) : (p.next[x === GIVEN ? chain[chain.length - 1] : nodes[x]])
                .filter(function (y) { return index.has(y); })
                .map(function (y) { return index.get(y); });
            if (x !== GAP) {
                if (x !== GIVEN && p.next[nodes[x]].indexOf(chain[0]) >= 0) {
                    list.push(GIVEN);
                }
                list.push(GAP, x);
            }
            after.push(Int32Array.from(list));
            list.forEach(function (y) { fits[x * N + y] = 1; });
            to[x] = from[x] = x;
        }
        inside[GIVEN] = 1;

        // the number of syllables in the loop with the given chain (the chain counts as one)
        function measure() {
            var n = 0;
            var x = GIVEN;
            do {
                n += x === GAP ? 0 : 1;
                x = to[x];
            } while (x !== GIVEN);
            return n;
        }

        function mark() {
            var x = GIVEN;
            inside.fill(0);
            do {
                inside[x] = 1;
                x = to[x];
            } while (x !== GIVEN);
        }

        // x and y exchange the syllables after them
        function exchange(x, y) {
            var x2 = to[x], y2 = to[y];
            to[x] = y2;
            from[y2] = x;
            to[y] = x2;
            from[x2] = y;
        }

        // x gets a new syllable after it, taken from y
        // y gets the old one of x: when it does not fit, y looks for another one, and so on
        // not closed after DEPTH exchanges or worse --> all of them are taken back
        function move(heat) {
            var x = random(N);
            var x2 = to[x];
            var touched = inside[x] === 1;
            var change = 0;                     // of the number of used syllables
            var steps = [];
            var closed = false;
            while (steps.length < 2 * DEPTH && !closed) {
                var list = after[x];
                var y = from[list[random(list.length)]];
                if (y === x) {
                    break;
                }
                steps.push(x, y);
                change += (to[x] === x ? 1 : 0) + (to[y] === y ? 1 : 0);
                exchange(x, y);
                change -= (to[x] === x ? 1 : 0) + (to[y] === y ? 1 : 0);
                touched = touched || inside[y] === 1;
                closed = fits[y * N + x2] === 1;
                x = y;
            }
            if (closed) {
                var n = touched ? measure() : length;
                var gain = (n - length) * (1 - OTHERS) + change * OTHERS;
                if (gain >= 0 || Math.random() < Math.exp(gain / heat)) {
                    if (touched) {
                        length = n;
                        mark();
                    }
                    if (length > record) {
                        record = length;
                        out.best = cut();
                    }
                    return;
                }
            }
            while (steps.length) {
                y = steps.pop();
                exchange(steps.pop(), y);
            }
        }

        // the loop with the given chain --> a chain, cut at the gap
        // (or as far from the given chain as possible)
        // then more syllables at each end, while anything fits: some fit only there
        function cut() {
            var x = GIVEN, k;
            if (inside[GAP]) {
                x = to[GAP];
            } else {
                for (k = 0; k < length >> 1; k++) {
                    x = to[x];
                }
            }
            var list = [];
            for (k = 0; k < length; k++) {
                if (x === GIVEN) {
                    list = list.concat(chain);
                } else {
                    list.push(nodes[x]);
                }
                x = to[x];
            }
            var here = new Set(list);
            function free(y) {
                return !here.has(y);
            }
            var y;
            while ((y = p.next[list[list.length - 1]].find(free)) !== undefined) {
                list.push(y);
                here.add(y);
            }
            while ((y = p.prev[list[0]].find(free)) !== undefined) {
                list.unshift(y);
                here.add(y);
            }
            return list;
        }

        function step(ms, share) {
            var t0 = Date.now();
            var heat = HOT * Math.pow(COLD / HOT, share);
            do {
                for (var n = 0; n < 200; n++) {
                    move(heat);
                }
            } while (Date.now() - t0 < ms);
        }

        return out;
    }

    // ---------- the game

    // the rules, shown and hidden by the button "zasady gry"
    var RULES = [
        'Ciąg zaczyna się od losowego słowa z dwóch sylab, np. o-pal.',
        'Ruch: dopisz sylabę z lewej albo z prawej strony ciągu. Razem z sąsiednią sylabą musi '
            + 'tworzyć słowo z dwóch sylab, np. o-pal-to: opal, palto. '
            + 'Zamiast sylaby można wpisać całe słowo.',
        'Słowo musi być w bazie i dzielić się na sylaby w tym samym miejscu. '
            + 'Nazwy własne też się liczą, np. Mekka.',
        'Pole [słowa specjalistyczne] decyduje, czy gracz i komputer mogą używać słów kategorii 2. '
            + 'Można je zmienić tylko przed pierwszym ruchem. Wulgaryzmy (kategoria 0) nigdy się nie liczą.',
        'Żadna sylaba nie może się powtórzyć.',
        'Sylabę zatwierdza klawisz Enter albo przycisk [zatwierdź].',
        '[cofnij] cofa ostatni ruch.',
        '[pokaż sylabę] dopisuje jedną sylabę. '
            + '[długi ciąg] wydłuża ciąg z obu stron (optimum maszyny).',
        'Gra kończy się, gdy do żadnego końca nic już nie pasuje. '
            + 'Wynik to liczba sylab dopisanych przez gracza.',
        'Kliknięcie słowa na liście pokazuje je w ciągu.'
    ];
    // the magazine in the catalogue of the National Library of Poland (HTML)
    var SOURCE = 'Gra jest inspirowana dawnym miesięcznikiem szaradziarskim '
        + '<a href="https://katalogi.bn.org.pl/discovery/fulldisplay?docid=alma991021064649705066'
        + '&amp;context=L&amp;vid=48OMNIS_NLOP:48OMNIS_NLOP&amp;lang=pl" target="_blank" rel="noopener">'
        + '&quot;Sam na Sam z Sobą&quot;</a> (1983 &ndash; 1990, ISSN 0239-5185).';

    function load(key) {
        try {
            return localStorage.getItem(key);
        } catch (e) {
            return null;                        // storage is disabled
        }
    }

    function store(key, value) {
        try {
            localStorage.setItem(key, value);
        } catch (e) {
        }
    }

    function start(box, db, say, again) {
        var special = load(SPECIAL) !== '0';    // at first: kat. 2 allowed
        var p = prepare(db, special);
        var timer = 0;
        var busy = false;                       // the computer is looking for a long chain
        var chain = [];                         // [{s: syllable, by: 'start' | 'you' | 'ai'}, ...]
        var past = [];                          // for "cofnij"
        var side = 'right';                     // where the player wrote last
        var record = Number(load(RECORD[special])) || 0;
        var fine = global.matchMedia && global.matchMedia('(pointer: fine)').matches;

        if (!p.starts.length) {
            box.innerHTML = '';
            say('w bazie nie ma słów z dwóch sylab do rozpoczęcia gry');
            return { stop: function () {} };
        }

        chain = p.starts[random(p.starts.length)].map(function (s) {
            return { s: s, by: 'start' };
        });

        box.innerHTML = '<div class="syl"><p class="cw_buttons">'
            + '<input type="button" class="main_color" data-do="accept" value="zatwierdź">'
            + '<input type="button" data-do="undo" value="cofnij">'
            + '<input type="button" data-do="hint" value="pokaż sylabę">'
            + '<input type="button" data-do="long" value="długi ciąg">'
            + '<input type="button" class="main_color" data-do="new" value="nowa gra">'
            + '&bull; <input type="button" data-do="rules" value="zasady gry">'
            + '&bull; <label title="przed pierwszym ruchem: czy gracz i komputer mogą używać słów kategorii 2">'
            + '<input type="checkbox" class="syl_special"' + (special ? ' checked' : '') + '>'
            + ' słowa specjalistyczne</label>'
            + '</p><div class="syl_rules" hidden><ul>'
            + RULES.map(function (r) { return '<li>' + escapeHtml(r) + '</li>'; }).join('')
            + '</ul><p>' + SOURCE + '</p></div><p class="syl_chain">'
            + field('left', 'sylaba z lewej strony') + '<span></span>' + field('right', 'sylaba z prawej strony')
            + '</p><p class="syl_options"></p>'
            + '<div class="cw_lists"><div><h3>słowa</h3><ol></ol></div></div></div>';

        function field(where, label) {
            return '<input type="text" data-side="' + where + '" maxlength="18" autocomplete="off"'
                + ' autocapitalize="none" spellcheck="false" aria-label="' + label + '">';
        }

        var chainEl = box.querySelector('.syl_chain > span');
        var optionsEl = box.querySelector('.syl_options');
        var rulesEl = box.querySelector('.syl_rules');
        var listEl = box.querySelector('ol');
        var specialEl = box.querySelector('.syl_special');
        var fields = {
            left: box.querySelector('[data-side="left"]'),
            right: box.querySelector('[data-side="right"]')
        };

        function has(s) {
            return chain.some(function (c) { return c.s === s; });
        }

        function end(where) {
            return chain[where === 'left' ? 0 : chain.length - 1].s;
        }

        // the free syllables that fit on this side
        function options(where) {
            var here = new Set(chain.map(function (c) { return c.s; }));
            return (where === 'left' ? p.prev : p.next)[end(where)].filter(function (s) { return !here.has(s); });
        }

        function pair(where, s) {
            return where === 'left' ? p.word(s, end(where)) : p.word(end(where), s);
        }

        // ----- drawing

        function paint() {
            chainEl.innerHTML = '-' + chain.map(function (c, i) {
                return '<span class="syl_' + c.by + '" data-i="' + i + '">' + escapeHtml(p.name[c.s]) + '</span>';
            }).join('-<wbr>') + '-';
            listEl.innerHTML = chain.slice(1).map(function (c, i) {
                var w = p.word(chain[i].s, c.s);
                return '<li data-i="' + i + '">' + escapeHtml(db.word[w])
                    + (db.description[w] ? ' <span class="cw_len">' + escapeHtml(db.description[w]) + '</span>' : '')
                    + '</li>';
            }).join('');
            var n = { left: options('left').length, right: options('right').length };
            ['left', 'right'].forEach(function (where) {
                fields[where].disabled = busy || !n[where];
            });
            specialEl.disabled = busy || chain.length > 2;      // only before the first move
            optionsEl.textContent = 'pasujących sylab: z lewej ' + n.left + (n.left ? '' : ' (ślepy zaułek)')
                + ', z prawej ' + n.right + (n.right ? '' : ' (ślepy zaułek)');
            return n;
        }

        // after every change: the board and the status line
        function show() {
            var n = paint();
            var mine = chain.filter(function (c) { return c.by === 'you'; }).length;
            var better = mine > record;
            if (better) {
                record = mine;
                store(RECORD[special], record);
            }
            var score = syllables(chain.length) + ', w tym twoich: ' + mine
                + (record ? ' (rekord: ' + record + ')' : '');
            say(n.left || n.right ? 'ciąg: ' + score + '\ndopisz sylabę z lewej albo z prawej strony'
                : 'koniec gry, nic już nie pasuje\nciąg: ' + score);
            focus();
        }

        // on a touch screen the keyboard comes up only when a field is touched
        function focus() {
            if (fields[side].disabled) {
                side = side === 'left' ? 'right' : 'left';
            }
            if (fine && !fields[side].disabled) {
                fields[side].focus({ preventScroll: true });
            }
        }

        function warn(text) {
            say(text, true);
            fields[side].select();
        }

        // ----- moves

        function add(where, s, by) {
            past.push(chain);
            chain = where === 'left' ? [{ s: s, by: by }].concat(chain) : chain.concat({ s: s, by: by });
            fields.left.value = '';
            fields.right.value = '';
            show();
        }

        // pattern 23: palec --> pa-lec
        function divide(word, pattern) {
            var chars = Array.from(word);
            return Array.from(pattern, function (n) { return chars.splice(0, Number(n)).join(''); }).join('-');
        }

        // why a word does not fit, '' when it is not in the database
        function explain(word) {
            var found = db.byWord(word);
            var i = found.find(function (k) { return db.category[k] === 1; });
            if (i === undefined) {
                i = found.find(function (k) { return db.category[k] === 2; });
            }
            if (i === undefined) {
                return '';
            }
            var name = db.word[i];
            if (db.category[i] === 2 && !special) {
                return 'słowo ' + name + ' jest specjalistyczne, a w tej grze takie się nie liczą';
            }
            if (!db.syllables[i]) {
                return 'słowo ' + name + ' nie jest w bazie podzielone na sylaby';
            }
            if (db.syllables[i] !== 2) {
                return 'słowo ' + name + ' ma ' + plural(db.syllables[i], 'sylabę', 'sylaby', 'sylab')
                    + (db.syllables[i] > 1 ? ' (' + divide(name, db.pattern[i]) + ')' : '') + ', a muszą być dwie';
            }
            return 'słowo ' + name + ' dzieli się inaczej: ' + divide(name, db.pattern[i]);
        }

        // the text of a field: a syllable or a whole word with the last syllable of the chain
        function accept() {
            if (fields.left.disabled && fields.right.disabled) {
                return;                         // the game is over
            }
            var text = DB.fold(fields[side].value.trim()).replace(/-/g, '');
            if (!text) {
                side = side === 'left' ? 'right' : 'left';      // perhaps the other field
                text = DB.fold(fields[side].value.trim()).replace(/-/g, '');
            }
            if (!text) {
                return warn('wpisz sylabę z lewej albo z prawej strony ciągu');
            }
            var edge = p.name[end(side)];
            var tries = [text];
            if (text.length > edge.length) {
                if (side === 'left' && text.slice(-edge.length) === edge) {
                    tries.push(text.slice(0, -edge.length));
                } else if (side === 'right' && text.slice(0, edge.length) === edge) {
                    tries.push(text.slice(edge.length));
                }
            }
            for (var k = 0; k < tries.length; k++) {
                var s = p.id.get(tries[k]);
                if (s !== undefined && (has(s) ? k === 0 || pair(side, s) >= 0 : pair(side, s) >= 0)) {
                    return has(s) ? warn('sylaba „' + tries[k] + '” już jest w ciągu') : add(side, s, 'you');
                }
            }
            var joined = side === 'left' ? text + edge : edge + text;
            warn(explain(joined) || (tries.length > 1 && explain(text)) || 'nie ma takiego słowa w bazie: '
                + (tries.length > 1 ? text : joined));
        }

        // one syllable: a common word and a syllable with many others after it
        function hint() {
            var best = null, most = -1;
            ['left', 'right'].forEach(function (where) {
                options(where).forEach(function (s) {
                    var left = where === 'left';
                    var common = left ? p.common(s, end(where)) : p.common(end(where), s);
                    var more = (left ? p.prev : p.next)[s].filter(function (x) { return !has(x); }).length;
                    var value = (common ? 20 : 0) + Math.min(more, 10) + Math.random();
                    if (value > most) {
                        most = value;
                        best = { where: where, s: s };
                    }
                });
            });
            if (best) {
                side = best.where;
                add(best.where, best.s, 'ai');
            }
        }

        function long() {
            if (!options('left').length && !options('right').length) {
                return;
            }
            busy = true;
            paint();
            say('komputer szuka długiego ciągu...');
            var given = chain.map(function (c) { return c.s; });
            var t0 = 0, s = null;
            (function slice() {
                timer = setTimeout(function () {
                    if (!s) {
                        s = search(p, given);
                        t0 = Date.now();
                    }
                    var share = (Date.now() - t0) / SEARCH_MS;
                    if (share < 1) {
                        s.step(SLICE_MS, share);
                        return slice();
                    }
                    var from = s.best.indexOf(given[0]);
                    past.push(chain);
                    chain = s.best.map(function (x, i) {
                        return i >= from && i < from + given.length ? chain[i - from] : { s: x, by: 'ai' };
                    });
                    busy = false;
                    show();
                }, 0);
            })();
        }

        function undo() {
            if (past.length) {
                chain = past.pop();
                show();
            }
        }

        box.querySelector('.cw_buttons').addEventListener('click', function (event) {
            var what = event.target.dataset && event.target.dataset.do;
            if (what === 'new') {
                again();
            } else if (what === 'rules') {
                rulesEl.hidden = !rulesEl.hidden;
            } else if (what && !busy) {
                ({ accept: accept, undo: undo, hint: hint, long: long })[what]();
            }
        });

        // the first word is common: it stays, only its syllables get other numbers
        specialEl.addEventListener('change', function () {
            var names = chain.map(function (c) { return p.name[c.s]; });
            special = specialEl.checked;
            store(SPECIAL, special ? '1' : '0');
            p = prepare(db, special);
            record = Number(load(RECORD[special])) || 0;
            chain = names.map(function (n) {
                return { s: p.id.get(n), by: 'start' };
            });
            show();
        });

        ['left', 'right'].forEach(function (where) {
            fields[where].addEventListener('focus', function () {
                side = where;
            });
            fields[where].addEventListener('keydown', function (event) {
                if (event.key === 'Enter' && !event.isComposing) {
                    event.preventDefault();
                    side = where;
                    accept();
                }
            });
        });

        // a word of the list: its two syllables in the chain
        listEl.addEventListener('click', function (event) {
            var li = event.target.closest('li');
            if (!li) {
                return;
            }
            box.querySelectorAll('.cw_on, .syl_on').forEach(function (el) {
                el.classList.remove('cw_on', 'syl_on');
            });
            li.classList.add('cw_on');
            [0, 1].forEach(function (k) {
                chainEl.querySelector('[data-i="' + (Number(li.dataset.i) + k) + '"]').classList.add('syl_on');
            });
        });

        show();
        return {
            stop: function () {
                clearTimeout(timer);
            }
        };
    }

    global.EDiagramSyllables = {
        start: start,
        prepare: prepare,
        search: search
    };
})(window);
