/*
 * the word search "wykreślanka"
 *
 * a 10 × 10 grid with as many words of one length as possible
 * they are read to the right, to the left, down or up, they overlap and cross
 * usually a topic links the words of such a puzzle, here it is their length
 * the player chooses the length and crosses out all the words
 * common nouns etc. of kat. 1, also of kat. 2 when its checkbox is ticked
 * no word of kat. 0 is ever in the grid
 *
 * the grid is made at random in the browser, see search()
 *
 * EDiagramWordSearch.start(box, db, say, again) --> {stop()}
 *     box   : the element to draw into
 *     say   : the status line, say(text, problem)
 *             problem --> the text is a warning
 *     again : asks for a new game, again()
 *
 */
(function (global) {
    'use strict';

    var DB = global.EDiagramDB;
    var SIDE = 10;
    var N = SIDE * SIDE;
    var LENGTHS = [3, 4, 5, 6, 7, 8];
    var LETTERS = 'aąbcćdeęfghijklłmnńoópqrsśtuvwxyzźż';
    var WORD = /^[aąbcćdeęfghijklłmnńoópqrsśtuvwxyzźż]+$/;
    // making a grid
    var MOVES = 1500000;        // so many changes, about 2 s
    var SEARCH_MS = 3000;       // but not longer than this
    var SLICE_MS = 40;          // in slices
    var HOT = 0.3, COLD = 0.12;     // it accepts worse grids, less and less often
    var WHOLE = 0.3;            // how often a whole word is written, not a letter
    // kept on this device: the length, the state of the checkbox
    var LENGTH = 'e_diagram_wordsearch_length';
    var SPECIAL = 'e_diagram_wordsearch_special';

    function escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function random(n) {
        return Math.floor(Math.random() * n);
    }

    function range(n) {
        return Array.from({ length: n }, function (_, i) { return i; });
    }

    // ---------- the words

    // words : word --> its index in the database
    //         one length, lowercase, only Polish letters, kat. 1 or (special) 1 and 2
    // bad   : words of kat. 0 that would fit in the grid
    function prepare(db, length, special) {
        var words = new Map(), bad = [];
        for (var i = 0; i < db.size; i++) {
            var cat = db.category[i], f = db.folded(i);
            if (cat === 0) {
                if (WORD.test(f) && f.length <= SIDE) {
                    bad.push(f);
                }
            } else if ((cat === 1 || (cat === 2 && special)) && f.length === length
                && db.word[i] === f && WORD.test(f) && !(words.has(f) && cat === 2)) {
                words.set(f, i);
            }
        }
        bad.forEach(function (f) { words.delete(f); });
        return { words: words, bad: bad };
    }

    // the places for words of this length: [[cell, ...], ...], from the first letter
    // each one also backwards: to the right and to the left, down and up
    function placesOf(length) {
        var places = [];
        range(SIDE).forEach(function (line) {
            range(SIDE - length + 1).forEach(function (from) {
                [1, SIDE].forEach(function (step) {
                    var first = step === 1 ? line * SIDE + from : from * SIDE + line;
                    var cells = range(length).map(function (k) { return first + k * step; });
                    places.push(cells, cells.slice().reverse());
                });
            });
        });
        return places;
    }

    // the same cells, perhaps the other way round
    function same(a, b) {
        return Math.min(a[0], a[a.length - 1]) === Math.min(b[0], b[b.length - 1])
            && Math.max(a[0], a[a.length - 1]) === Math.max(b[0], b[b.length - 1]);
    }

    // the words in a grid (a string of N letters): word --> [place, ...]
    // a palindrome is there once, not twice
    function wordsIn(grid, places, words) {
        var found = new Map();
        places.forEach(function (cells) {
            var w = cells.map(function (c) { return grid.charAt(c); }).join('');
            var before = found.get(w) || [];
            if (words.has(w) && !before.some(function (q) { return same(q, cells); })) {
                found.set(w, before.concat([cells]));
            }
        });
        return found;
    }

    // ---------- a dense grid

    // simulated annealing on the number of different words in the grid
    // a move: one cell gets a new letter
    //             each letter with the probability ~ how common it is * exp(words made by it / temperature)
    //         or a whole word is written over anything, taken back when it costs too much
    // --> {step(ms) --> true when it is ready, grid() --> a string}
    function search(p, length) {
        var list = Array.from(p.words.keys());
        var W = list.length, A = LETTERS.length;
        var code = new Int8Array(W * length);           // the letters of all the words
        var common = new Float64Array(A);               // how often a letter is used
        list.forEach(function (w, i) {
            for (var k = 0; k < length; k++) {
                var x = LETTERS.indexOf(w.charAt(k));
                code[i * length + k] = x;
                common[x] += 1 / code.length;
            }
        });

        // a word is looked up by the sum of random numbers, one for each (position, letter)
        // a word without one letter: the same with GAP in its place
        var GAP = A;
        var salt = Int32Array.from({ length: length * (A + 1) }, function () { return random(4294967296) | 0; });

        function table(size, sumOf) {
            var bits = 16;
            while (1 << bits < 2 * size) {
                bits++;
            }
            var t = { mask: (1 << bits) - 1, sum: new Int32Array(size), next: new Int32Array(size) };
            t.head = new Int32Array(1 << bits).fill(-1);
            for (var e = 0; e < size; e++) {
                t.sum[e] = sumOf(e);
                t.next[e] = t.head[t.sum[e] & t.mask];
                t.head[t.sum[e] & t.mask] = e;
            }
            return t;
        }

        function sumOfWord(i) {
            var sum = 0;
            for (var k = 0; k < length; k++) {
                sum = (sum + salt[k * (A + 1) + code[i * length + k]]) | 0;
            }
            return sum;
        }

        var whole = table(W, sumOfWord);
        var gapped = table(W * length, function (e) {
            var k = e % length;
            return (sumOfWord((e - k) / length) - salt[k * (A + 1) + code[e]] + salt[k * (A + 1) + GAP]) | 0;
        });
        // the words with the letter x at the position k
        var having = range(length * A).map(function () { return []; });
        code.forEach(function (x, e) {
            having[e % length * A + x].push(Math.floor(e / length));
        });

        var places = placesOf(length);
        var through = range(N).map(function (c) {       // cell --> [place, position, place, position, ...]
            var t = [];
            places.forEach(function (cells, s) {
                if (cells.indexOf(c) >= 0) {
                    t.push(s, cells.indexOf(c));
                }
            });
            return Int32Array.from(t);
        });

        var grid = Int8Array.from({ length: N }, function () { return code[random(code.length)]; });
        var sums = Int32Array.from(places, function (cells) {
            return cells.reduce(function (sum, c, k) { return (sum + salt[k * (A + 1) + grid[c]]) | 0; }, 0);
        });
        var word = new Int32Array(places.length).fill(-1);  // place --> the word there
        var times = new Int32Array(W);                      // word --> how many times it is in the grid
        var score = 0;                                      // different words

        function take(s) {
            if (word[s] >= 0) {
                if (--times[word[s]] === 0) {
                    score--;
                }
                word[s] = -1;
            }
        }

        function put(s, w) {
            word[s] = w;
            if (times[w]++ === 0) {
                score++;
            }
        }

        function write(c, x) {
            var t = through[c], old = grid[c];
            if (x === old) {
                return;
            }
            grid[c] = x;
            for (var j = 0; j < t.length; j += 2) {
                var s = t[j], at = t[j + 1] * (A + 1);
                take(s);
                sums[s] = (sums[s] - salt[at + old] + salt[at + x]) | 0;
                for (var e = whole.head[sums[s] & whole.mask]; e >= 0; e = whole.next[e]) {
                    if (whole.sum[e] === sums[s]) {
                        put(s, e);
                        break;
                    }
                }
            }
        }

        var made = new Int32Array(A), touched = new Int32Array(A);
        var fits = new Int32Array(3 * 4096);                // [place, letter, word, ...]

        function letterMove(T) {
            var c = random(N), t = through[c], old = grid[c];
            var n = 0, m = 0, j, e, x;
            for (j = 0; j < t.length; j += 2) {
                take(t[j]);
            }
            for (j = 0; j < t.length; j += 2) {
                var at = t[j + 1] * (A + 1);
                var sum = (sums[t[j]] - salt[at + old] + salt[at + GAP]) | 0;
                for (e = gapped.head[sum & gapped.mask]; e >= 0; e = gapped.next[e]) {
                    if (gapped.sum[e] === sum && n < fits.length) {
                        var w = Math.floor(e / length);
                        x = code[e];
                        fits[n++] = t[j];
                        fits[n++] = x;
                        fits[n++] = w;
                        if (times[w] === 0 && made[x]++ === 0) {
                            touched[m++] = x;
                        }
                    }
                }
            }
            // the sum of the weights: 1 for all the letters, more for those that make words
            var all = 1;
            for (j = 0; j < m; j++) {
                all += common[touched[j]] * (Math.exp(made[touched[j]] / T) - 1);
            }
            var r = Math.random() * all;
            x = -1;
            for (j = 0; j < m; j++) {
                r -= common[touched[j]] * (Math.exp(made[touched[j]] / T) - 1);
                if (r < 0 && x < 0) {
                    x = touched[j];
                }
                made[touched[j]] = 0;
            }
            if (x < 0) {
                x = code[random(code.length)];
            }
            grid[c] = x;
            for (j = 0; j < t.length; j += 2) {
                sums[t[j]] = (sums[t[j]] - salt[t[j + 1] * (A + 1) + old] + salt[t[j + 1] * (A + 1) + x]) | 0;
            }
            for (j = 0; j < n; j += 3) {
                if (fits[j + 1] === x) {
                    put(fits[j], fits[j + 2]);
                }
            }
        }

        // a word that shares at least one letter with the grid
        function wordMove(T) {
            var cells = places[random(places.length)], k = random(length);
            var some = having[k * A + grid[cells[k]]];
            var w = some[random(some.length)];
            if (!some.length || times[w]) {
                return;
            }
            var before = score;
            var old = cells.map(function (c) { return grid[c]; });
            for (k = 0; k < length; k++) {
                write(cells[k], code[w * length + k]);
            }
            if (score < before && Math.random() >= Math.exp((score - before) / T)) {
                for (k = 0; k < length; k++) {
                    write(cells[k], old[k]);
                }
            }
        }

        var moves = 0, spent = 0, best = -1, saved = null;

        return {
            step: function (ms) {
                var from = performance.now(), now = from;
                while (now - from < ms) {
                    var done = Math.max(moves / MOVES, (spent + now - from) / SEARCH_MS);
                    if (done >= 1) {
                        return true;
                    }
                    var T = HOT * Math.pow(COLD / HOT, done);
                    for (var k = 0; k < 500; k++) {
                        (Math.random() < WHOLE ? wordMove : letterMove)(T);
                        if (score > best) {
                            best = score;
                            saved = grid.slice();
                        }
                    }
                    moves += 500;
                    now = performance.now();
                }
                spent += now - from;
                return false;
            },
            grid: function () {
                return clean(Array.from(saved, function (x) { return LETTERS.charAt(x); }).join(''), p, places);
            }
        };
    }

    // the words of kat. 0 in a grid: [[cell, ...], ...]
    function badIn(grid, bad) {
        var found = [];
        range(SIDE).forEach(function (line) {
            [1, SIDE].forEach(function (step) {
                var cells = range(SIDE).map(function (k) { return step === 1 ? line * SIDE + k : k * SIDE + line; });
                [cells, cells.slice().reverse()].forEach(function (row) {
                    var text = row.map(function (c) { return grid.charAt(c); }).join('');
                    bad.forEach(function (w) {
                        var k = text.indexOf(w);
                        if (k >= 0) {
                            found.push(row.slice(k, k + w.length));
                        }
                    });
                });
            });
        });
        return found;
    }

    // changes letters until there are no words of kat. 0, each time the change that costs the least
    function clean(grid, p, places) {
        for (var found = badIn(grid, p.bad); found.length; found = badIn(grid, p.bad)) {
            var best = null, value = -Infinity;
            found[0].forEach(function (c) {
                Array.from(LETTERS).forEach(function (x) {
                    var other = grid.slice(0, c) + x + grid.slice(c + 1);
                    var v = wordsIn(other, places, p.words).size - 1000 * badIn(other, p.bad).length + Math.random();
                    if (x !== grid.charAt(c) && v > value) {
                        best = other;
                        value = v;
                    }
                });
            });
            grid = best;
        }
        return grid;
    }

    // ---------- the game

    // the rules, shown and hidden by the button "zasady gry"
    var RULES = [
        'Zwykle słowa w wykreślance łączy temat, a tutaj ich długość: wszystkie mają tyle samo liter.',
        'W diagramie jest ich tyle, ile udało się upchnąć. Czyta się je w poziomie i w pionie, także wspak: '
            + 'w prawo, w lewo, w dół i w górę. Mogą się krzyżować i na siebie zachodzić.',
        'Aby wykreślić słowo, przeciągnij po nim myszą albo palcem, od dowolnego końca. Można też kliknąć '
            + 'pierwszą literę, a potem dowolną następną: długość zaznaczy się sama.',
        'Klawiatura: strzałki wybierają literę, Shift + strzałka wykreśla słowo, które się od niej zaczyna.',
        'Kropka na linii to pierwsza litera słowa.',
        'Lista słów jest ukryta. Kto chce wiedzieć, czego szukać, może ją rozwinąć. '
            + 'Słowa znalezione są na niej kolorowe, a pokazane przez program szare.',
        'Liczą się słowa pospolite z bazy. Pole [słowa specjalistyczne] dodaje słowa kategorii 2. '
            + 'Nazwy własne się nie liczą.',
        'Zmiana długości albo rodzaju słów układa nowy diagram.',
        '[pokaż słowo] wykreśla słowo wybrane na tej liście, a gdy żadne nie jest wybrane, to losowe.',
        'Kliknięcie znalezionego słowa pokazuje je w diagramie.'
    ];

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
        var length = Number(load(LENGTH));
        length = LENGTHS.indexOf(length) >= 0 ? length : 5;
        var special = load(SPECIAL) === '1';    // at first: kat. 1 only
        var timer = 0;
        var p, grid, places;                    // null while a grid is being made
        var found;                              // word --> [place, ...], all the words in the grid
        var order;                              // the words from A to Z
        var done;                               // word --> {cells, by: 'you' | 'ai'}
        var chosen;                             // the word clicked in one of the lists
        var cursor, selection;                  // the first letter, the cells being marked
        var held;                               // the mouse or a finger: {from, moved}

        box.innerHTML = '<div class="ws"><p class="cw_buttons">'
            + '<input type="button" data-do="hint" value="pokaż słowo">'
            + '<input type="button" data-do="solution" value="pokaż rozwiązanie">'
            + '<input type="button" class="main_color" data-do="new" value="nowa gra">'
            + '&bull; <input type="button" data-do="rules" value="zasady gry">'
            + '&bull; <label>liter w słowie <select class="ws_length">' + LENGTHS.map(function (n) {
                return '<option' + (n === length ? ' selected' : '') + '>' + n + '</option>';
            }).join('') + '</select></label>'
            + '<label><input type="checkbox" class="ws_special"' + (special ? ' checked' : '') + '>'
            + ' słowa specjalistyczne</label></p>'
            + '<div class="ws_rules" hidden><ul>'
            + RULES.map(function (r) { return '<li>' + escapeHtml(r) + '</li>'; }).join('')
            + '</ul></div><div class="ws_boards"><div class="pz_board"><div class="ws_grid">'
            + '<table style="--cols:' + SIDE + '">' + range(SIDE).map(function (y) {
                return '<tr>' + range(SIDE).map(function (x) {
                    return '<td class="pz_cell" data-c="' + (y * SIDE + x) + '"></td>';
                }).join('') + '</tr>';
            }).join('') + '</table><svg viewBox="0 0 ' + SIDE + ' ' + SIDE + '" preserveAspectRatio="none"></svg>'
            + '</div></div><div class="cw_lists"><div><h3></h3><ul class="ws_found"></ul>'
            + '<details><summary></summary><ul class="ws_all"></ul></details></div></div></div></div>';

        var table = box.querySelector('table');
        var cells = Array.from(box.querySelectorAll('td'));
        var linesEl = box.querySelector('svg');
        var titleEl = box.querySelector('h3');
        var foundEl = box.querySelector('.ws_found');
        var allEl = box.querySelector('.ws_all');           // all the words, hidden at first
        var detailsEl = box.querySelector('details');
        var rulesEl = box.querySelector('.ws_rules');

        // ----- drawing

        function isAcross(place) {
            return Math.abs(place[1] - place[0]) === 1;
        }

        // where a line goes: overlapping words of one row (column) lie side by side
        // --> place --> its distance from the middle of the cells
        function lanes() {
            var lines = new Map(), offset = new Map();
            found.forEach(function (all) {
                all.forEach(function (place) {
                    var key = isAcross(place) ? 'r' + Math.floor(place[0] / SIDE) : 'c' + place[0] % SIDE;
                    lines.set(key, (lines.get(key) || []).concat([place]));
                });
            });
            lines.forEach(function (all) {
                var ends = [];                  // the last cell in each lane
                all.sort(function (a, b) { return Math.min(a[0], a[length - 1]) - Math.min(b[0], b[length - 1]); });
                var lane = all.map(function (place) {
                    var from = Math.min(place[0], place[length - 1]);
                    var k = ends.findIndex(function (end) { return end < from; });
                    k = k < 0 ? ends.length : k;
                    ends[k] = Math.max(place[0], place[length - 1]);
                    return k;
                });
                all.forEach(function (place, i) {
                    offset.set(place, (lane[i] - (ends.length - 1) / 2) * Math.min(0.18, 0.7 / ends.length));
                });
            });
            return offset;
        }

        var offsets = new Map();

        function paint() {
            var on = new Set(selection || (done.has(chosen) ? done.get(chosen).cells : []));
            cells.forEach(function (td, c) {
                td.textContent = grid ? grid.charAt(c) : '';
                td.className = 'pz_cell' + (on.has(c) || (c === cursor && !selection) ? ' pz_cursor' : '');
            });
            // a line with a dot at the first letter
            linesEl.innerHTML = Array.from(done).map(function (e) {
                var place = e[1].cells, across = isAcross(place), d = offsets.get(place);
                var way = place[1] > place[0] ? 0.3 : -0.3;     // a little out of the middle of the cells

                function end(c, out) {
                    var x = c % SIDE + 0.5, y = Math.floor(c / SIDE) + 0.5;
                    return across ? [x + out, y + d] : [x + d, y + out];
                }

                var from = end(place[0], -way), to = end(place[length - 1], way);
                return '<g class="ws_' + e[1].by + (e[0] === chosen ? ' ws_on' : '') + '">'
                    + '<line x1="' + from[0] + '" y1="' + from[1] + '" x2="' + to[0] + '" y2="' + to[1] + '"/>'
                    + '<circle cx="' + from[0] + '" cy="' + from[1] + '" r=".09"/></g>';
            }).join('');
        }

        // the crossed out words, and all of them in <details>
        // there the player's ones are in the main colour, the ones shown by the program in grey
        function paintList() {
            function items(list, coloured) {
                return list.map(function (w) {
                    return '<li data-w="' + w + '" class="' + (coloured && done.has(w) ? 'ws_' + done.get(w).by : '')
                        + (w === chosen ? ' cw_on' : '') + '">' + w + '</li>';
                }).join('');
            }

            titleEl.textContent = grid ? 'wykreślone słowa: ' + done.size : '';
            foundEl.innerHTML = items(order.filter(function (w) { return done.has(w); }), false);
            detailsEl.hidden = !grid;
            detailsEl.firstChild.textContent = 'lista słów (do znalezienia: ' + (order.length - done.size) + ')';
            allEl.innerHTML = items(order, true);
        }

        // the state of the game and one more line
        function tell(more, problem) {
            var shown = Array.from(done.values()).filter(function (d) { return d.by === 'ai'; }).length;
            var end = done.size === found.size;
            say((end ? shown === found.size ? 'rozwiązanie: wszystkie słowa wykreślił program'
                : 'brawo! wszystkie słowa wykreślone: ' + found.size + (shown ? ' (w tym pokazane: ' + shown + ')' : '')
                : 'wykreślone słowa: ' + done.size + ' z ' + found.size)
                + '\n' + (more || (end ? '' : 'zaznacz słowo z ' + length + ' liter, w poziomie albo w pionie, także wspak')), problem);
        }

        // klasa: 'grupa uczniów'
        function describe(w) {
            var text = db.description[found.has(w) ? p.words.get(w) : -1];
            return w + (text ? ': ' + text : '');
        }

        // ----- moves

        // the word that starts in one cell and goes towards another one, null when it does not fit
        function towards(from, to) {
            var dx = to % SIDE - from % SIDE, dy = Math.floor(to / SIDE) - Math.floor(from / SIDE);
            if (!dx && !dy) {
                return null;
            }
            var across = Math.abs(dx) >= Math.abs(dy);
            var way = (across ? dx : dy) < 0 ? -1 : 1;
            var last = (across ? from % SIDE : Math.floor(from / SIDE)) + way * (length - 1);
            if (last < 0 || last >= SIDE) {
                return null;
            }
            return range(length).map(function (k) { return from + k * way * (across ? 1 : SIDE); });
        }

        // why a text is not a word of this game
        function explain(w) {
            var i = db.byWord(w).find(function (k) { return db.category[k] === 1 || db.category[k] === 2; });
            if (i === undefined) {
                return 'nie ma takiego słowa w bazie: ' + w;
            }
            if (db.category[i] === 2 && !special) {
                return 'słowo ' + db.word[i] + ' jest specjalistyczne, a w tej grze takie się nie liczą';
            }
            return 'słowo ' + db.word[i] + ' się tu nie liczy'
                + (db.word[i] === db.word[i].toLowerCase() ? '' : ' (nazwa własna)');
        }

        function cross(w, place, by) {
            done.set(w, { cells: place, by: by });
            chosen = w;
        }

        function attempt(place) {
            selection = null;
            cursor = -1;
            if (!place) {
                tell('słowo z ' + length + ' liter się tu nie zmieści', true);
            } else {
                // marked from the last letter to the first one? it counts, too
                var w = place.map(function (c) { return grid.charAt(c); }).join('');
                var back = Array.from(w).reverse().join('');
                w = !found.has(w) && found.has(back) ? back : w;
                if (done.has(w)) {
                    chosen = w;
                    tell('to słowo jest już wykreślone: ' + w);
                } else if (found.has(w)) {
                    cross(w, found.get(w).find(function (q) { return same(q, place); }), 'you');
                    tell(describe(w));
                } else {
                    tell(explain(w), true);
                }
            }
            paint();
            paintList();
        }

        function hint() {
            var left = order.filter(function (w) { return !done.has(w); });
            if (left.length) {
                var w = left.indexOf(chosen) >= 0 ? chosen : left[random(left.length)];
                cross(w, found.get(w)[0], 'ai');
                tell(describe(w));
                paint();
                paintList();
            }
        }

        function solution() {
            order.forEach(function (w) {
                if (!done.has(w)) {
                    cross(w, found.get(w)[0], 'ai');
                }
            });
            chosen = null;
            cursor = -1;
            tell();
            paint();
            paintList();
        }

        // ----- the mouse, a finger, the keyboard

        function cellAt(event) {
            var el = document.elementFromPoint(event.clientX, event.clientY);
            var td = el && el.closest('td[data-c]');
            return td && table.contains(td) ? +td.dataset.c : -1;
        }

        table.addEventListener('pointerdown', function (event) {
            var c = cellAt(event);
            if (!grid || c < 0 || event.button) {
                return;
            }
            event.preventDefault();
            if (document.activeElement) {
                document.activeElement.blur();  // the keys go to the board
            }
            table.setPointerCapture(event.pointerId);
            held = { from: c, to: c, moved: false };
            selection = null;
            chosen = null;
            paint();
        });

        table.addEventListener('pointermove', function (event) {
            var c = held ? cellAt(event) : -1;
            if (c < 0 || c === held.to) {
                return;
            }
            held.to = c;
            held.moved = true;
            cursor = held.from;
            selection = towards(held.from, c);
            paint();
        });

        table.addEventListener('pointerup', function () {
            if (!held) {
                return;
            }
            var h = held;
            held = null;
            if (h.moved && h.to !== h.from) {
                attempt(towards(h.from, h.to));
                return;
            }
            // a click: the first letter, or the second click in the same row or column
            var line = cursor >= 0 && cursor !== h.from && !h.moved && (cursor % SIDE === h.from % SIDE
                || Math.floor(cursor / SIDE) === Math.floor(h.from / SIDE));
            if (line) {
                attempt(towards(cursor, h.from));
                return;
            }
            cursor = cursor === h.from ? -1 : h.from;
            selection = null;
            paint();
            paintList();
        });

        table.addEventListener('pointercancel', function () {
            held = null;
            selection = null;
            if (grid) {
                paint();
            }
        });

        function onKey(event) {
            var step = { ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1] }[event.key];
            if (!grid || !step || event.ctrlKey || event.metaKey || event.altKey
                || (event.target.matches && event.target.matches('select, input[type="text"]'))) {
                return;
            }
            event.preventDefault();
            var at = Math.max(cursor, 0);
            var x = at % SIDE + step[0], y = Math.floor(at / SIDE) + step[1];
            if (event.shiftKey && cursor >= 0) {
                var inside = x >= 0 && x < SIDE && y >= 0 && y < SIDE;
                attempt(inside ? towards(at, y * SIDE + x) : null);
                cursor = at;                    // the next word may start here, too
            } else {
                cursor = cursor < 0 ? 0 : (y + SIDE) % SIDE * SIDE + (x + SIDE) % SIDE;
                chosen = null;
                paintList();
            }
            paint();
        }

        document.addEventListener('keydown', onKey);

        box.querySelector('.cw_lists').addEventListener('click', function (event) {
            var li = event.target.closest('li');
            if (li) {
                chosen = li.dataset.w === chosen ? null : li.dataset.w;
                cursor = -1;
                tell(chosen && describe(chosen));
                paint();
                paintList();
            }
        });

        box.querySelector('.cw_buttons').addEventListener('click', function (event) {
            var what = event.target.dataset && event.target.dataset.do;
            if (what === 'new') {
                again();
            } else if (what === 'rules') {
                rulesEl.hidden = !rulesEl.hidden;
            } else if (what && grid) {
                ({ hint: hint, solution: solution })[what]();
            }
        });

        box.querySelector('.cw_buttons').addEventListener('change', function (event) {
            var el = event.target;
            if (el.classList.contains('ws_special')) {
                special = el.checked;
                store(SPECIAL, special ? '1' : '0');
            } else {
                length = Number(el.value);
                store(LENGTH, length);
            }
            el.blur();
            make();
        });

        // ----- a new grid

        function make() {
            clearTimeout(timer);
            grid = null;
            found = new Map();
            order = [];
            done = new Map();
            chosen = null;
            cursor = -1;
            selection = null;
            held = null;
            paint();
            paintList();
            say('układam diagram: jak najwięcej słów z ' + length + ' liter...');
            timer = setTimeout(function () {
                p = prepare(db, length, special);
                if (!p.words.size) {
                    say('w bazie nie ma takich słów');
                    return;
                }
                var s = search(p, length);
                (function slice() {
                    if (!s.step(SLICE_MS)) {
                        timer = setTimeout(slice, 0);
                        return;
                    }
                    grid = s.grid();
                    places = placesOf(length);
                    found = wordsIn(grid, places, p.words);
                    order = Array.from(found.keys()).sort(function (a, b) { return p.words.get(a) - p.words.get(b); });
                    offsets = lanes();
                    tell();
                    paint();
                    paintList();
                })();
            }, 20);
        }

        if (document.activeElement) {
            document.activeElement.blur();      // the arrows go to the board, not to the search field
        }
        make();
        return {
            stop: function () {
                clearTimeout(timer);
                document.removeEventListener('keydown', onKey);
            }
        };
    }

    global.EDiagramWordSearch = {
        start: start,
        prepare: prepare,
        search: search,
        placesOf: placesOf,
        wordsIn: wordsIn,
        badIn: badIn,
        clean: clean
    };
})(window);
