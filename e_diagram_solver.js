/*
 * e-diagram: diagram solver (successor of e_diagram_constructor_automatic.php)
 *
 * a diagram is a grid of cells:
 *     0 = outside
 *     1 = white (takes a letter)
 *     2 = black
 *
 * a bar between two white cells splits words like a black cell (grid.bars)
 * bars[c] & 1: a bar on the right side of cell c
 * bars[c] & 2: a bar on its bottom side (grid.bars is optional)
 *
 * a slot for a word: a horizontal or vertical run of two or more white cells
 * (not split by a bar)
 * letters typed into the grid are fixed
 * a slot whose letters are all typed in needs no word from the database:
 * when the database lacks it (a plural, a thematic word...) its letters stay
 * a slot with only some letters typed in must match a word of the database
 * options.revealedAll ("ujawniono wszystkie litery ...") means:
 * the typed letters are all the letters of their kind in the diagram
 * so no other cell may get one of them
 * --> words with such a letter in an empty cell are left out
 *
 * the search fills one slot at a time
 * always the one with the fewest remaining candidates
 * after each word it narrows the candidates of every crossing slot
 * (with the letter-position bitmaps of e_diagram_DB_engine.js)
 * and backs out as soon as a crossing slot has none left
 * a word is never used twice
 * the search is a generator: it pauses at every solution
 * so "next" continues where it stopped
 * it also pauses every few thousand steps
 * so the page can run it in short slices and stay responsive
 *
 */
(function (global) {
    'use strict';

    var DB = global.EDiagramDB;
    var OUTSIDE = 0;
    var WHITE = 1;
    var BLACK = 2;
    var TICK = 'tick';
    var SOLUTION = 'solution';
    var OPEN = -1;  // slot not filled yet
    var GIVEN = -2; // slot of typed letters only, not a word of the database

    // slots and numbering of a grid {cols, rows, cells, bars}
    // a cell gets a number when a slot starts there (reading order)
    function layout(grid) {
        var cols = grid.cols;
        var rows = grid.rows;
        var white = function (x, y) {
            return x >= 0 && y >= 0 && x < cols && y < rows && grid.cells[y * cols + x] === WHITE;
        };
        // (x, y) and the next cell in direction d belong to one word
        var joined = function (x, y, d) {
            return white(x, y) && white(x + d[0], y + d[1])
                && !(grid.bars && grid.bars[y * cols + x] & (d[0] ? 1 : 2));
        };
        var slots = [];
        var numbers = new Int32Array(cols * rows);
        var next = 1;
        for (var y = 0; y < rows; y++) {
            for (var x = 0; x < cols; x++) {
                if (!white(x, y)) {
                    continue;
                }
                var starts = false;
                [[1, 0], [0, 1]].forEach(function (d) {
                    if (!joined(x - d[0], y - d[1], d) && joined(x, y, d)) {
                        var cells = [y * cols + x];
                        for (var cx = x, cy = y; joined(cx, cy, d); cx += d[0], cy += d[1]) {
                            cells.push((cy + d[1]) * cols + cx + d[0]);
                        }
                        slots.push({ across: d[0] === 1, cells: cells, length: cells.length, number: 0 });
                        starts = true;
                    }
                });
                if (starts) {
                    numbers[y * cols + x] = next;
                    slots.forEach(function (s) {
                        if (s.cells[0] === y * cols + x) {
                            s.number = next;
                        }
                    });
                    next++;
                }
            }
        }
        return { slots: slots, numbers: numbers };
    }

    function shuffle(list) {
        for (var i = list.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var t = list[i];
            list[i] = list[j];
            list[j] = t;
        }
        return list;
    }

    // candidate words of one length:
    // allowed categories, optionally only words with a description
    // and only the words options.accept(index) takes (when given)
    // each spelling once (aba = Aba)
    function candidates(db, len, options) {
        var seen = new Set();
        var words = [];
        var folded = [];
        var list = db.byLength(len);
        for (var k = 0; k < list.length; k++) {
            var i = list[k];
            if (options.categories.indexOf(db.category[i]) < 0
                    || (options.described && !db.description[i])
                    || (options.accept && !options.accept(i))) {
                continue;
            }
            var f = db.folded(i);
            if (!seen.has(f)) {
                seen.add(f);
                words.push(i);
                folded.push(f);
            }
        }
        if (options.random) {
            var order = shuffle(words.map(function (_, k) { return k; }));
            words = order.map(function (k) { return words[k]; });
            folded = order.map(function (k) { return folded[k]; });
        }
        return {
            words: words,
            folded: folded,
            letters: folded.map(function (f) { return Array.from(f); }),
            index: new DB.PatternIndex(folded, len),
            used: new Uint8Array(words.length)
        };
    }

    // prepare a search
    // grid: {cols, rows, cells, letters}, letters[c] is a fixed letter or ''
    // options: {categories: [1], described, random, revealedAll, accept}
    //
    // returns {ok, message, slots, numbers, given, revealed, next(budgetMs)}
    // given: the slots of typed letters that are not a word of the database
    // revealed: the letters kept out of the empty cells (upper case, or [])
    function create(db, grid, options) {
        var lay = layout(grid);
        var slots = lay.slots;
        var result = { ok: true, message: '', slots: slots, numbers: lay.numbers, given: [], revealed: [], steps: 0, solutions: 0, done: false };
        if (!slots.length) {
            result.ok = false;
            result.message = 'diagram nie ma żadnego miejsca na słowo (co najmniej dwa białe pola obok siebie)';
            return result;
        }

        // fixed letters (folded)
        var fixed = new Array(grid.cells.length).fill(null);
        for (var c = 0; c < grid.cells.length; c++) {
            if (grid.cells[c] === WHITE && grid.letters[c]) {
                fixed[c] = DB.foldChar(grid.letters[c]);
            }
        }

        // "ujawniono wszystkie litery ...": no typed letter in any other cell
        var revealed = [];
        if (options.revealedAll) {
            revealed = Array.from(new Set(fixed.filter(Boolean))).sort(function (a, b) {
                return a.localeCompare(b, 'pl');
            });
            result.revealed = revealed.map(function (ch) { return ch.toUpperCase(); });
        }

        var byLength = new Map();
        slots.forEach(function (s) {
            if (!byLength.has(s.length)) {
                byLength.set(s.length, candidates(db, s.length, options));
            }
            s.pool = byLength.get(s.length);
        });

        // which slots cross at each cell
        var crossing = new Array(grid.cells.length);
        slots.forEach(function (s, k) {
            s.cells.forEach(function (cell, p) {
                (crossing[cell] = crossing[cell] || []).push({ slot: k, pos: p });
            });
        });
        slots.forEach(function (s, k) {
            s.crossings = [];
            s.cells.forEach(function (cell, p) {
                crossing[cell].forEach(function (o) {
                    if (o.slot !== k) {
                        s.crossings.push({ pos: p, slot: o.slot, otherPos: o.pos, cell: cell });
                    }
                });
            });
        });

        // initial candidates: the fixed letters
        var domain = [];
        var count = new Int32Array(slots.length);
        // candidate position per slot
        var assigned = new Int32Array(slots.length).fill(OPEN);
        for (var k = 0; k < slots.length; k++) {
            var s = slots[k];
            var pattern = s.cells.map(function (cell) { return fixed[cell]; });
            domain[k] = s.pool.index.match(pattern);
            count[k] = DB.countBits(domain[k]);
            var before = count[k];
            if (revealed.length && before) {
                // no revealed letter in an empty cell of this slot
                pattern.forEach(function (letter, p) {
                    if (!letter) {
                        revealed.forEach(function (ch) {
                            var bits = s.pool.index.at(p, ch);
                            if (bits) {
                                for (var q = 0; q < bits.length; q++) {
                                    domain[k][q] &= ~bits[q];
                                }
                            }
                        });
                    }
                });
                count[k] = DB.countBits(domain[k]);
            }
            if (!count[k] && pattern.every(Boolean)) {
                // its crossing slots already have these letters as fixed ones
                assigned[k] = GIVEN;
                result.given.push(k);
            } else if (!count[k]) {
                result.ok = false;
                result.message = 'brak słowa dla ' + s.number + ' ' + (s.across ? 'poziomo' : 'pionowo')
                    + ' (' + s.length + ' ' + (s.length % 10 >= 2 && s.length % 10 <= 4 && (s.length % 100 < 12 || s.length % 100 > 14) ? 'litery' : 'liter')
                    + (s.cells.some(function (cell) { return fixed[cell]; })
                        ? ', wzór ' + s.cells.map(function (cell) { return fixed[cell] ? fixed[cell].toUpperCase() : '-'; }).join('')
                        : '')
                    + (before ? ', bez liter ' + result.revealed.join(', ') + ' w pustych polach' : '') + ')';
                return result;
            }
        }

        var trail = []; // slot, old bitmap, old count, ...
        var left = slots.length - result.given.length;

        function pick() {
            var best = -1;
            for (var k = 0; k < slots.length; k++) {
                if (assigned[k] === OPEN && (best < 0 || count[k] < count[best]
                        || (count[k] === count[best] && slots[k].crossings.length > slots[best].crossings.length))) {
                    best = k;
                }
            }
            return best;
        }

        // place candidate `w` into slot `k` and narrow the crossing slots
        function place(k, w) {
            var s = slots[k];
            var chars = s.pool.letters[w];
            assigned[k] = w;
            s.pool.used[w] = 1;
            left--;
            for (var x = 0; x < s.crossings.length; x++) {
                var cr = s.crossings[x];
                if (assigned[cr.slot] !== OPEN || fixed[cr.cell]) {
                    continue;
                }
                var t = slots[cr.slot];
                var bits = t.pool.index.at(cr.otherPos, chars[cr.pos]);
                trail.push(cr.slot, domain[cr.slot], count[cr.slot]);
                if (!bits) {
                    domain[cr.slot] = new Uint32Array(t.pool.index.words);
                    count[cr.slot] = 0;
                    return false;
                }
                var narrowed = domain[cr.slot].slice();
                var n = 0;
                for (var q = 0; q < narrowed.length; q++) {
                    narrowed[q] &= bits[q];
                    if (narrowed[q]) {
                        n += popcount(narrowed[q]);
                    }
                }
                domain[cr.slot] = narrowed;
                count[cr.slot] = n;
                if (!n) {
                    return false;
                }
            }
            return true;
        }

        function unplace(k, w, mark) {
            while (trail.length > mark) {
                var n = trail.pop();
                var bits = trail.pop();
                var t = trail.pop();
                domain[t] = bits;
                count[t] = n;
            }
            slots[k].pool.used[w] = 0;
            assigned[k] = OPEN;
            left++;
        }

        function* search() {
            if (!left) {
                result.solutions++;
                yield SOLUTION;
                return;
            }
            var k = pick();
            var bits = domain[k];
            var pool = slots[k].pool;
            for (var q = 0; q < bits.length; q++) {
                var word = bits[q];
                while (word) {
                    var low = word & -word;
                    word ^= low;
                    var w = (q << 5) + 31 - Math.clz32(low);
                    if (pool.used[w]) {
                        continue;
                    }
                    if (++result.steps % 4096 === 0) {
                        yield TICK;
                    }
                    var mark = trail.length;
                    if (place(k, w)) {
                        yield* search();
                    }
                    unplace(k, w, mark);
                }
            }
        }

        var run = search();

        // search for at most budgetMs milliseconds
        // returns 'solution' when a solution was found (read it with words())
        // 'running' when the time is up
        // 'done' when there are no more solutions
        result.next = function (budgetMs) {
            var until = Date.now() + (budgetMs || 30);
            for (;;) {
                var r = run.next();
                if (r.done) {
                    result.done = true;
                    return 'done';
                }
                if (r.value === SOLUTION) {
                    return 'solution';
                }
                if (Date.now() >= until) {
                    return 'running';
                }
            }
        };

        // the current solution:
        // per slot the database index of its word
        // -1 for a slot of typed letters that are not in the database
        result.words = function () {
            return slots.map(function (s, k) {
                return assigned[k] === GIVEN ? -1 : s.pool.words[assigned[k]];
            });
        };

        return result;
    }

    function popcount(x) {
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
    }

    global.EDiagramSolver = {
        OUTSIDE: OUTSIDE,
        WHITE: WHITE,
        BLACK: BLACK,
        layout: layout,
        create: create
    };
})(window);
