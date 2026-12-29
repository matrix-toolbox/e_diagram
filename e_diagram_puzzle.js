/*
 * puzzles [łamigłówki]: six games with digits or marks on a square board
 *
 * every puzzle is drawn at random and has exactly one solution
 * its number is the seed of the random generator
 * --> the same number always gives the same puzzle
 * the number is kept in the address: #gwiazdy=165
 *
 * EDiagramPuzzle.start(box, id, number, say, again, open) --> {stop()}
 *     box          : the element to draw into
 *     id           : the game, one of EDiagramPuzzle.ids
 *     say(text, problem) : the status line, problem --> a warning
 *     again()      : asks for another puzzle of this game
 *     open(number) : asks for a puzzle by its number
 *
 * EDiagramPuzzle.randomNumber(id) --> the number of a new puzzle
 *
 * the first part of this file is common to all the games:
 *     random  : a random generator with a seed
 *     Solver  : finds or counts solutions
 *     regions : helpers for polygons bounded by a thick line
 *     board   : the page with the board, buttons, mouse and keyboard
 *
 * every game follows it, called when it is chosen for the first time:
 *     EDiagramPuzzle.game(id, title, function (EDiagramPuzzle) { ... return {
 *         rules, help,
 *         generate: function (random, number) --> a puzzle or null (a failed attempt)
 *         board: (optional) draws a puzzle of another kind, see board()
 *     }; }, count)
 *     count : the number of puzzles, when they come from a list (optional)
 *
 * a puzzle:
 *     rows, cols
 *     solution : [...] digits 1.. or, on a board with marks, 1 = marked, 0 = not
 *     given    : [...] the same values, 0 = nothing given
 *     values   : the largest digit (a board with digits)
 *     mark     : the character of a mark (a board with marks)
 *     region   : [...] the region of each cell (optional)
 *     clues    : {top, right, bottom, left} numbers around the board (optional)
 *     counted  : true --> right and bottom clues count the marks (optional)
 *
 * generate() is called until it gives a puzzle
 * it must depend on 'random' only (no clock)
 *
 * the kinds of puzzles after: ROZRYWKA, Nie Tylko SUDOKU, 12 (2016)
 *
 */
(function (global) {
    'use strict';

    var GAMES = [];         // [{id, title, make, count, def}, ...]
    var NUMBERS = 999999;   // puzzle numbers: 1 ... NUMBERS

    // ---------- random numbers

    // a generator with a seed (mulberry32)
    // random(n) --> 0 ... n - 1
    function seeded(seed) {
        var a = seed >>> 0;
        return function (n) {
            a = (a + 0x6D2B79F5) >>> 0;
            var t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return Math.floor(((t ^ (t >>> 14)) >>> 0) / 4294967296 * n);
        };
    }

    function shuffle(list, random) {
        for (var i = list.length - 1; i > 0; i--) {
            var j = random(i + 1);
            var t = list[i];
            list[i] = list[j];
            list[j] = t;
        }
        return list;
    }

    function range(n) {
        return Array.from({ length: n }, function (_, i) { return i; });
    }

    // ---------- the solver

    // the possible values of a cell are bits: value v --> 1 << (v - 1)
    function bit(v) {
        return 1 << (v - 1);
    }

    function single(d) {
        return (d & (d - 1)) === 0;
    }

    function size(d) {
        var n = 0;
        for (; d; d &= d - 1) {
            n++;
        }
        return n;
    }

    // n cells with values 1 ... values, and three kinds of rules:
    //     exactly(cells, v, k) : value v stands in exactly k of the cells
    //     apart(a, b, mask)    : a and b do not hold the same value (of the mask)
    //     table(cells, rows)   : the cells hold one of the listed rows of bits
    function Solver(n, values) {
        this.n = n;
        this.full = (1 << values) - 1;
        this.rules = [];
        this.at = range(n).map(function () { return []; });   // cell --> its rules
    }

    Solver.prototype.add = function (rule) {
        var k = this.rules.push(rule) - 1;
        var at = this.at;
        rule.cells.forEach(function (c) { at[c].push(k); });
        return this;
    };

    Solver.prototype.exactly = function (cells, v, k) {
        return this.add({ kind: 'exactly', cells: cells, bit: bit(v), k: k });
    };

    Solver.prototype.apart = function (a, b, mask) {
        return this.add({ kind: 'apart', cells: [a, b], mask: mask || this.full });
    };

    Solver.prototype.table = function (cells, rows) {
        return this.add({ kind: 'table', cells: cells, rows: rows });
    };

    // every value once in the cells
    Solver.prototype.once = function (cells) {
        for (var v = 1; v <= cells.length; v++) {
            this.exactly(cells, v, 1);
        }
        return this;
    };

    // narrows the domains until nothing changes, false --> a contradiction
    // queue: the rules to look at
    Solver.prototype.narrow = function (dom, queue) {
        var rules = this.rules, at = this.at;
        var waiting = new Uint8Array(rules.length);
        queue.forEach(function (k) { waiting[k] = 1; });

        function set(c, d) {
            if (d === dom[c]) {
                return true;
            }
            dom[c] = d;
            for (var i = 0; i < at[c].length; i++) {
                if (!waiting[at[c][i]]) {
                    waiting[at[c][i]] = 1;
                    queue.push(at[c][i]);
                }
            }
            return d !== 0;
        }

        while (queue.length) {
            var k = queue.pop();
            var r = rules[k], cells = r.cells, i, j, d;
            waiting[k] = 0;
            if (r.kind === 'exactly') {
                var sure = 0, possible = 0;
                for (i = 0; i < cells.length; i++) {
                    d = dom[cells[i]];
                    if (d & r.bit) {
                        possible++;
                        if (d === r.bit) {
                            sure++;
                        }
                    }
                }
                if (sure > r.k || possible < r.k) {
                    return false;
                }
                if (sure < possible && (sure === r.k || possible === r.k)) {
                    for (i = 0; i < cells.length; i++) {
                        d = dom[cells[i]];
                        if ((d & r.bit) && d !== r.bit
                            && !set(cells[i], sure === r.k ? d & ~r.bit : r.bit)) {
                            return false;
                        }
                    }
                }
            } else if (r.kind === 'apart') {
                for (i = 0; i < 2; i++) {
                    d = dom[cells[i]];
                    if (single(d) && (d & r.mask) && !set(cells[1 - i], dom[cells[1 - i]] & ~d)) {
                        return false;
                    }
                }
            } else {
                var seen = cells.map(function () { return 0; });
                for (i = 0; i < r.rows.length; i++) {
                    var row = r.rows[i];
                    for (j = 0; j < row.length && (dom[cells[j]] & row[j]); j++) {
                    }
                    if (j === row.length) {
                        for (j = 0; j < row.length; j++) {
                            seen[j] |= row[j];
                        }
                    }
                }
                for (j = 0; j < cells.length; j++) {
                    if (!set(cells[j], dom[cells[j]] & seen[j])) {
                        return false;
                    }
                }
            }
        }
        return true;
    };

    // the cell to try next: the fewest values left
    // on a board of yes / no cells: a cell of the rule with the fewest cells left
    Solver.prototype.choose = function (dom) {
        var best = -1, least = 99, c, i;
        for (c = 0; c < this.n; c++) {
            if (!single(dom[c])) {
                var s = size(dom[c]);
                if (s < least) {
                    least = s;
                    best = c;
                }
            }
        }
        if (best < 0 || this.full !== 3) {
            return best;
        }
        least = 999;
        for (i = 0; i < this.rules.length; i++) {
            var r = this.rules[i];
            if (r.kind === 'exactly') {
                var open = r.cells.filter(function (x) { return dom[x] === 3; });
                if (open.length && open.length < least) {
                    least = open.length;
                    best = open[0];
                }
            }
        }
        return best;
    };

    // given: known values (0 = unknown)
    // limit: stop after so many solutions, nodes: give up after so many steps
    // random: tries the values in random order (optional)
    // --> {solutions: [[values], ...], complete: nothing was given up}
    Solver.prototype.solve = function (given, limit, nodes, random) {
        var self = this;
        var out = { solutions: [], complete: true };
        var values = range(size(this.full)).map(function (i) { return i + 1; });

        function go(dom, queue) {
            if (!self.narrow(dom, queue)) {
                return;
            }
            if (nodes-- <= 0) {
                out.complete = false;
                return;
            }
            var c = self.choose(dom);
            if (c < 0) {
                out.solutions.push(dom.map(function (d) { return size(d - 1) + 1; }));
                return;
            }
            var order = random ? shuffle(values.slice(), random) : values;
            for (var i = 0; i < order.length; i++) {
                if (dom[c] & bit(order[i])) {
                    var next = dom.slice();
                    next[c] = bit(order[i]);
                    go(next, self.at[c].slice());
                    if (out.solutions.length >= limit || !out.complete) {
                        return;
                    }
                }
            }
        }

        go(range(this.n).map(function (c) {
            return given && given[c] ? bit(given[c]) : self.full;
        }), range(this.rules.length));
        return out;
    };

    Solver.prototype.unique = function (given, nodes) {
        var r = this.solve(given, 2, nodes);
        return r.complete && r.solutions.length === 1;
    };

    // the given digits: takes digits away at random while the solution stays the only one
    // 'keep' of them are left (more when no other digit can go)
    function givens(solver, solution, keep, nodes, random) {
        var given = solution.slice();
        var left = given.length;
        shuffle(range(given.length), random).forEach(function (c) {
            if (left > keep) {
                given[c] = 0;
                if (solver.unique(given, nodes)) {
                    left--;
                } else {
                    given[c] = solution[c];
                }
            }
        });
        return given;
    }

    // ---------- rows, columns, regions

    function rowsOf(rows, cols) {
        return range(rows).map(function (y) {
            return range(cols).map(function (x) { return y * cols + x; });
        });
    }

    function colsOf(rows, cols) {
        return range(cols).map(function (x) {
            return range(rows).map(function (y) { return y * cols + x; });
        });
    }

    // the cells next to each cell: by an edge
    // corners = true --> by an edge or a vertex
    function neighbours(rows, cols, corners) {
        return range(rows * cols).map(function (c) {
            var y = Math.floor(c / cols), x = c % cols, out = [];
            for (var dy = -1; dy <= 1; dy++) {
                for (var dx = -1; dx <= 1; dx++) {
                    var steps = Math.abs(dy) + Math.abs(dx);
                    if (steps && (corners || steps === 1)
                        && y + dy >= 0 && y + dy < rows && x + dx >= 0 && x + dx < cols) {
                        out.push((y + dy) * cols + x + dx);
                    }
                }
            }
            return out;
        });
    }

    // region: [cell --> its region] --> the cells of each region
    function cellsOf(region) {
        var out = [];
        region.forEach(function (r, c) {
            (out[r] = out[r] || []).push(c);
        });
        return out;
    }

    // are all the cells of region r in one piece?
    function connected(region, r, next) {
        var all = 0, first = -1;
        for (var c = 0; c < region.length; c++) {
            if (region[c] === r) {
                all++;
                first = c;
            }
        }
        if (!all) {
            return false;
        }
        var seen = new Set([first]);
        seen.forEach(function (x) {     // a Set grows while it is read
            next[x].forEach(function (y) {
                if (region[y] === r) {
                    seen.add(y);
                }
            });
        });
        return seen.size === all;
    }

    // ---------- the games

    function game(id, title, make, count) {
        GAMES.push({ id: id, title: title, make: make, count: count || NUMBERS, def: null });
        global.EDiagramPuzzle.ids.push(id);
    }

    function gameOf(id) {
        return GAMES.find(function (g) { return g.id === id; });
    }

    function randomNumber(id) {
        return 1 + Math.floor(Math.random() * gameOf(id).count);
    }

    // text --> a puzzle number, 0 when it is not one
    function numberOf(text, id) {
        return /^\d{1,6}$/.test(text) && Number(text) <= gameOf(id).count ? Number(text) : 0;
    }

    // one attempt after another, the page stays alive
    function start(box, id, number, say, again, open) {
        var g = gameOf(id);
        var def = g.def = g.def || g.make(global.EDiagramPuzzle);
        var random = seeded(number);
        var timer = 0;
        var playing = null;

        function key(event) {
            var t = event.target;
            if (playing && !(t.matches && t.matches('select, input[type="text"]'))) {
                playing.key(event);
            }
        }

        function attempt() {
            var puzzle = def.generate(random, number);
            if (puzzle) {
                playing = (def.board || board)(box,
                    { id: id, title: g.title, rules: def.rules, help: def.help, number: number },
                    puzzle, say, again, open);
            } else {
                timer = setTimeout(attempt, 0);
            }
        }

        box.innerHTML = '';
        say('losuję łamigłówkę...');
        document.addEventListener('keydown', key);
        timer = setTimeout(attempt, 0);
        return {
            stop: function () {
                clearTimeout(timer);
                document.removeEventListener('keydown', key);
            }
        };
    }

    // ---------- the page

    // the buttons first: right under the status text
    // text    : {id, title, rules, number}
    // one     : the button that shows one cell
    // html    : the board
    // actions : {check, undo, cell, solution, clear, new, ...}, called by the buttons
    function page(box, text, one, html, actions, open) {
        var count = gameOf(text.id).count;
        box.innerHTML = '<div class="pz"><p class="cw_buttons">'
            + '<input type="button" class="main_color" data-do="check" value="sprawdź">'
            + '<input type="button" data-do="undo" value="cofnij">'
            + '<input type="button" data-do="cell" value="' + one + '">'
            + '<input type="button" data-do="solution" value="pokaż rozwiązanie">'
            + '<input type="button" data-do="clear" value="wyczyść">'
            + '<input type="button" class="main_color" data-do="new" value="nowa łamigłówka">'
            + '&bull; <label>nr <input type="text" class="pz_number" inputmode="numeric" maxlength="6" size="6" value="'
            + text.number + '">' + (count < NUMBERS ? ' z ' + count : '') + '</label></p>'
            + '<h2>' + text.title + '</h2><p>' + text.rules + '</p>' + html + '</div>';

        box.querySelectorAll('.cw_buttons').forEach(function (p) {
            p.addEventListener('click', function (event) {
                var name = event.target.dataset.do;
                if (name) {
                    actions[name]();
                }
            });
        });

        box.querySelector('.pz_number').addEventListener('change', function () {
            var n = numberOf(this.value, text.id);
            if (n) {
                open(n);
            } else {
                this.value = text.number;
            }
        });
    }

    // ---------- the board

    // text: {id, title, rules, help, number}
    // --> {key(event)}
    function board(box, text, puzzle, say, again, open) {
        var N = puzzle.rows * puzzle.cols;
        var digits = !puzzle.mark;
        var DOT = 2;                                    // a board with marks: "not here"
        var solution = puzzle.solution;
        var given = puzzle.given;
        var value = given.slice();                      // what is on the board
        var notes = new Array(N).fill(0);               // small digits (bits)
        var shown = new Array(N).fill(false);           // shown by the page, not by the player
        var wrong = new Array(N).fill(false);
        var past = [];                                  // for "undo"
        var cursor = -1;
        var noting = false;
        var over = false;
        var cells;

        function fixed(c) {
            return given[c] !== 0 || shown[c];
        }

        function done(c) {
            return digits || solution[c] ? value[c] === solution[c] : value[c] !== 1;
        }

        function remember() {
            past.push([value.slice(), notes.slice(), shown.slice()]);
        }

        // ----- drawing

        function clueCell(where, k) {
            var list = puzzle.clues[where];
            return '<td class="pz_around" data-clue="' + where + k + '">' + (list ? list[k] : '&nbsp;') + '</td>';
        }

        function html() {
            var clues = puzzle.clues, r = puzzle.region, C = puzzle.cols;
            var out = '';

            function border(where) {
                return '<tr>' + (clues.left ? '<td class="pz_around">&nbsp;</td>' : '')
                    + range(C).map(function (x) { return clueCell(where, x); }).join('')
                    + (clues.right ? '<td class="pz_around">&nbsp;</td>' : '') + '</tr>';
            }

            if (clues && clues.top) {
                out += border('top');
            }
            for (var y = 0; y < puzzle.rows; y++) {
                out += '<tr>' + (clues && clues.left ? clueCell('left', y) : '');
                for (var x = 0; x < C; x++) {
                    var c = y * C + x;
                    // thick lines
                    var k = r ? [
                        x === 0 || r[c - 1] !== r[c] ? 'pz_left' : '',
                        y === 0 || r[c - C] !== r[c] ? 'pz_top' : '',
                        x === C - 1 || r[c + 1] !== r[c] ? 'pz_right' : '',
                        y === puzzle.rows - 1 || r[c + C] !== r[c] ? 'pz_bottom' : ''
                    ].filter(Boolean).join(' ') : '';
                    out += '<td class="pz_cell ' + k + '" data-edges="' + k + '" data-c="' + c + '"></td>';
                }
                out += (clues && clues.right ? clueCell('right', y) : '') + '</tr>';
            }
            if (clues && clues.bottom) {
                out += border('bottom');
            }
            return out;
        }

        function paint(c) {
            var v = value[c], td = cells[c], n = notes[c];
            td.className = 'pz_cell ' + td.dataset.edges
                + (given[c] ? ' pz_given' : shown[c] ? ' pz_shown' : '')
                + (wrong[c] ? ' pz_wrong' : '')
                + (!digits && v === DOT ? ' pz_dot' : '')
                + (c === cursor && !over ? ' pz_cursor' : '');
            if (digits && !v && n) {
                td.innerHTML = '<span class="pz_notes">' + range(puzzle.values).map(function (i) {
                    return '<span>' + (n & bit(i + 1) ? i + 1 : '') + '</span>';
                }).join('') + '</span>';
            } else {
                td.textContent = digits ? v || '' : v === 1 ? puzzle.mark : v === DOT ? '\u00b7' : '';
            }
        }

        // the numbers around the board: grey when reached, red when exceeded
        function count() {
            if (!puzzle.counted) {
                return;
            }
            [['right', rowsOf], ['bottom', colsOf]].forEach(function (side) {
                side[1](puzzle.rows, puzzle.cols).forEach(function (line, k) {
                    var n = line.filter(function (c) { return value[c] === 1; }).length;
                    var td = box.querySelector('[data-clue="' + side[0] + k + '"]');
                    td.classList.toggle('pz_reached', n === puzzle.clues[side[0]][k]);
                    td.classList.toggle('pz_wrong', n > puzzle.clues[side[0]][k]);
                });
            });
        }

        function paintAll() {
            range(N).forEach(paint);
            count();
        }

        function select(c) {
            var before = cursor;
            cursor = c;
            if (before >= 0) {
                paint(before);
            }
            if (c >= 0) {
                paint(c);
            }
        }

        // ----- moves

        function finish(message) {
            over = true;
            wrong.fill(false);
            paintAll();
            say(message);
        }

        // after every change
        function changed() {
            count();
            if (range(N).every(done)) {
                finish('brawo! łamigłówka rozwiązana' + (shown.some(Boolean) ? ' (z podpowiedziami)' : ''));
            } else {
                say(text.help);
            }
        }

        function put(c, v) {
            if (over || fixed(c) || value[c] === v) {
                return;
            }
            remember();
            value[c] = v;
            wrong[c] = false;
            paint(c);
            changed();
        }

        // a digit key: writes the digit or, taking notes, adds or removes a small one
        function digit(v, small) {
            if (cursor < 0 || over || fixed(cursor)) {
                return;
            }
            if (small) {
                if (!value[cursor]) {
                    remember();
                    notes[cursor] ^= bit(v);
                    paint(cursor);
                }
            } else {
                put(cursor, v);
            }
        }

        function erase() {
            if (cursor < 0 || over || fixed(cursor)) {
                return;
            }
            if (value[cursor]) {
                put(cursor, 0);
            } else if (notes[cursor]) {
                remember();
                notes[cursor] = 0;
                paint(cursor);
            }
        }

        // a click on a board with marks: empty --> mark --> dot --> empty
        function following(c) {
            return (value[c] + 1) % 3;
        }

        var actions = {
            undo: function () {
                if (past.length && !over) {
                    var p = past.pop();
                    value = p[0];
                    notes = p[1];
                    shown = p[2];
                    wrong.fill(false);
                    paintAll();
                    say(text.help);
                }
            },
            check: function () {
                if (over) {
                    return;
                }
                var bad = 0, left = 0;
                range(N).forEach(function (c) {
                    wrong[c] = value[c] !== 0 && (digits || solution[c] ? value[c] !== solution[c] : value[c] === 1);
                    bad += wrong[c] ? 1 : 0;
                    left += !wrong[c] && !done(c) ? 1 : 0;
                });
                paintAll();
                say(bad ? 'błędnych pól: ' + bad + ' (zaznaczone na czerwono)'
                    : 'na razie bez błędów, pól do znalezienia: ' + left, bad > 0);
            },
            cell: function () {
                if (over) {
                    return;
                }
                var open = range(N).filter(function (c) { return !done(c); });
                var c = open.indexOf(cursor) >= 0 ? cursor : open[Math.floor(Math.random() * open.length)];
                remember();
                value[c] = solution[c];
                shown[c] = true;
                wrong[c] = false;
                paint(c);
                changed();
            },
            solution: function () {
                if (over) {
                    return;
                }
                range(N).forEach(function (c) {
                    if (!done(c)) {
                        shown[c] = true;
                    }
                    value[c] = solution[c];
                });
                finish('rozwiązanie: pola wypełnione przez program są szare');
            },
            clear: function () {
                if (over) {
                    return;
                }
                remember();
                value = given.slice();
                notes.fill(0);
                shown.fill(false);
                wrong.fill(false);
                paintAll();
                say(text.help);
            },
            'new': again,
            notes: function () {
                noting = !noting;
                box.querySelector('[data-do="notes"]').setAttribute('aria-pressed', noting);
            },
            erase: erase
        };

        // ----- the page

        page(box, text, 'pokaż pole', '<div class="pz_board"><table style="--cols:'
            + (puzzle.cols + (puzzle.clues ? (puzzle.clues.left ? 2 : 1) : 0)) + '">' + html() + '</table></div>'
            + (digits ? '<p class="cw_buttons pz_pad">'
                + range(puzzle.values).map(function (i) {
                    return '<input type="button" data-digit="' + (i + 1) + '" value="' + (i + 1) + '">';
                }).join('')
                + '<input type="button" data-do="erase" value="skasuj">'
                + '<button type="button" data-do="notes" aria-pressed="false">notatki</button></p>' : ''), actions, open);
        cells = Array.from(box.querySelectorAll('td.pz_cell'));

        if (digits) {
            box.querySelector('.pz_pad').addEventListener('click', function (event) {
                if (event.target.dataset.digit) {
                    digit(+event.target.dataset.digit, noting);
                }
            });
        }

        var table = box.querySelector('table');

        // the digits typed go to the board, not to the search field
        table.addEventListener('click', function () {
            if (document.activeElement) {
                document.activeElement.blur();
            }
        });

        function cellAt(event) {
            var td = event.target.closest('td.pz_cell');
            return td ? +td.dataset.c : -1;
        }

        if (digits) {
            table.addEventListener('click', function (event) {
                var c = cellAt(event);
                if (c >= 0) {
                    select(c);
                }
            });
        } else {
            // the mouse paints: the first cell gives the value, the next cells take it
            // the left button: mark, dot, empty; the right button: dot, empty
            // a touch or a keyboard click changes one cell
            var painting = -1;
            var mouse = false;
            table.addEventListener('pointerdown', function (event) {
                var c = cellAt(event);
                mouse = event.pointerType === 'mouse';
                if (mouse && c >= 0 && !fixed(c) && event.button !== 1) {
                    select(-1);
                    painting = event.button === 2 ? (value[c] === DOT ? 0 : DOT) : following(c);
                    put(c, painting);
                }
            });
            table.addEventListener('pointerover', function (event) {
                var c = cellAt(event);
                if (painting >= 0 && !event.buttons) {
                    painting = -1;              // the button was released outside
                }
                if (painting >= 0 && c >= 0) {
                    put(c, painting);
                }
            });
            table.addEventListener('pointerup', function () {
                painting = -1;
            });
            table.addEventListener('contextmenu', function (event) {
                event.preventDefault();
            });
            table.addEventListener('click', function (event) {
                var c = cellAt(event);
                if (!mouse && c >= 0) {
                    put(c, following(c));
                }
                mouse = false;
            });
        }

        function key(event) {
            var move = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[event.key];
            var m = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
            if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
                actions.undo();
            } else if (event.ctrlKey || event.metaKey || event.altKey) {
                return;
            } else if (move) {
                if (cursor < 0) {
                    select(0);
                } else {
                    var y = Math.floor(cursor / puzzle.cols) + move[0], x = cursor % puzzle.cols + move[1];
                    select((y + puzzle.rows) % puzzle.rows * puzzle.cols + (x + puzzle.cols) % puzzle.cols);
                }
            } else if (digits && m && +m[1] <= puzzle.values) {
                digit(+m[1], noting !== event.shiftKey);
            } else if (digits && (event.key === 'Backspace' || event.key === 'Delete' || event.key === '0')) {
                erase();
            } else if (digits && event.key === 'n') {
                actions.notes();
            } else if (!digits && event.key === ' ' && cursor >= 0
                && !(event.target.matches && event.target.matches('input, button, a'))) {
                put(cursor, following(cursor));
            } else if (!digits && (event.key === '.' || event.key === 'x') && cursor >= 0) {
                put(cursor, value[cursor] === DOT ? 0 : DOT);
            } else {
                return;
            }
            event.preventDefault();
        }

        paintAll();
        say(text.help);
        return { key: key };
    }

    global.EDiagramPuzzle = {
        ids: [],
        game: game,
        randomNumber: randomNumber,
        numberOf: numberOf,
        start: start,
        // for the games
        page: page,
        Solver: Solver,
        seeded: seeded,
        shuffle: shuffle,
        range: range,
        bit: bit,
        givens: givens,
        rowsOf: rowsOf,
        colsOf: colsOf,
        cellsOf: cellsOf,
        neighbours: neighbours,
        connected: connected
    };
})(window);

/*
 * sudoku mozaikowe [sudoku mosaic]
 *
 * a 7 × 7 board cut into 7 polygons of 7 cells
 * every row, column and polygon holds the digits 1 ... 7
 *
 */
EDiagramPuzzle.game('sudoku', 'sudoku mozaikowe', function (P) {
    'use strict';

    var SIDE = 7;
    var SWAPS = 300;        // exchanges that turn the rows into random polygons
    var GIVEN = 12;         // digits given, as in the original
    var MOST = 15;          // more than that --> another attempt
    var NODES = 400;

    var NEXT = P.neighbours(SIDE, SIDE);

    // random polygons: at first the rows
    // then two neighbouring polygons exchange one cell again and again
    function mosaic(random) {
        var region = P.range(SIDE * SIDE).map(function (c) { return Math.floor(c / SIDE); });

        // a random cell of polygon 'from' that touches polygon 'to'
        function edge(from, to, not) {
            var list = P.range(region.length).filter(function (c) {
                return c !== not && region[c] === from
                    && NEXT[c].some(function (x) { return region[x] === to; });
            });
            return list.length ? list[random(list.length)] : -1;
        }

        for (var done = 0; done < SWAPS;) {
            var c = random(region.length);
            var x = NEXT[c][random(NEXT[c].length)];
            var a = region[c], b = region[x];
            if (a === b) {
                continue;
            }
            region[c] = b;
            var back = edge(b, a, c);
            if (back >= 0) {
                region[back] = a;
                if (P.connected(region, a, NEXT) && P.connected(region, b, NEXT)) {
                    done++;
                    continue;
                }
                region[back] = b;
            }
            region[c] = a;
        }
        return region;
    }

    function solver(region) {
        var s = new P.Solver(SIDE * SIDE, SIDE);
        P.rowsOf(SIDE, SIDE).concat(P.colsOf(SIDE, SIDE), P.cellsOf(region)).forEach(function (cells) {
            s.once(cells);
        });
        return s;
    }

    function generate(random) {
        var region = mosaic(random);
        var s = solver(region);
        var solution = s.solve(null, 1, NODES, random).solutions[0];
        if (!solution) {
            return null;
        }
        var given = P.givens(s, solution, GIVEN, NODES, random);
        if (given.filter(Boolean).length > MOST) {
            return null;
        }
        return { rows: SIDE, cols: SIDE, values: SIDE, region: region, solution: solution, given: given };
    }

    return {
        rules: 'W każdym polu stoi cyfra od 1 do 7. '
            + 'W żadnym wierszu, kolumnie ani wielokącie ograniczonym grubą linią cyfry się nie powtarzają.',
        help: 'kliknij pole i wpisz cyfrę od 1 do 7; Shift + cyfra: mała notatka, Backspace: kasuje, strzałki: ruch',
        generate: generate,
        solver: solver
    };
});

/*
 * gwiazdy [stars]
 *
 * a 10 × 10 board cut into 10 polygons
 * two stars in every row, column and polygon, no two stars touch
 *
 * the stars are drawn first, then the polygons are grown around them
 * while there is another solution, a cell of it goes to a neighbouring polygon
 * --> that solution is broken, the right one is not
 *
 */
EDiagramPuzzle.game('gwiazdy', 'gwiazdy', function (P) {
    'use strict';

    var SIDE = 10;
    var N = SIDE * SIDE;
    var GIVEN = 2;          // stars given, as in the original
    var REPAIRS = 120;      // changes of the polygons before another attempt
    var NODES = 3000;
    var NONE = 1, STAR = 2; // the values of the solver

    var NEXT = P.neighbours(SIDE, SIDE);
    var LINES = P.rowsOf(SIDE, SIDE).concat(P.colsOf(SIDE, SIDE));

    // region: null --> rows and columns only
    function solver(region) {
        var s = new P.Solver(N, 2);
        LINES.concat(region ? P.cellsOf(region) : []).forEach(function (cells) {
            s.exactly(cells, STAR, 2);
        });
        P.neighbours(SIDE, SIDE, true).forEach(function (around, c) {
            around.forEach(function (x) {
                if (x > c) {
                    s.apart(c, x, P.bit(STAR));
                }
            });
        });
        return s;
    }

    // polygons with two stars each, null when the stars cannot be joined in pairs
    function polygons(star, random) {
        var region = new Array(N).fill(-1);
        var stars = P.shuffle(P.range(N).filter(function (c) { return star[c]; }), random);
        var count = 0;
        // a pair: a star and the nearest other one, with the way between them
        for (var i = 0; i < stars.length; i++) {
            if (region[stars[i]] >= 0) {
                continue;
            }
            var from = new Map([[stars[i], -1]]);
            var end = -1;
            var queue = [stars[i]];
            while (queue.length && end < 0) {
                var c = queue.shift();
                P.shuffle(NEXT[c].slice(), random).forEach(function (x) {
                    if (end < 0 && region[x] < 0 && !from.has(x)) {
                        from.set(x, c);
                        queue.push(x);
                        if (star[x]) {
                            end = x;
                        }
                    }
                });
            }
            if (end < 0) {
                return null;
            }
            for (; end >= 0; end = from.get(end)) {
                region[end] = count;
            }
            count++;
        }
        // the other cells join a neighbouring polygon, in random order
        for (;;) {
            var edge = P.range(N).filter(function (x) {
                return region[x] < 0 && NEXT[x].some(function (y) { return region[y] >= 0; });
            });
            if (!edge.length) {
                return region;
            }
            var e = edge[random(edge.length)];
            var near = NEXT[e].filter(function (y) { return region[y] >= 0; });
            region[e] = region[near[random(near.length)]];
        }
    }

    // breaks another solution: one of its stars goes to a neighbouring polygon
    // (not a star of the right solution) --> false when it cannot be done
    function repair(region, star, other, random) {
        var moves = [];
        P.range(N).forEach(function (c) {
            if (other[c] === STAR && !star[c]) {
                NEXT[c].forEach(function (x) {
                    if (region[x] !== region[c]) {
                        moves.push([c, region[x]]);
                    }
                });
            }
        });
        P.shuffle(moves, random);
        return moves.some(function (m) {
            var old = region[m[0]];
            region[m[0]] = m[1];
            if (P.connected(region, old, NEXT)) {
                return true;
            }
            region[m[0]] = old;
            return false;
        });
    }

    var blank = solver(null);

    function generate(random) {
        var drawn = blank.solve(null, 1, NODES, random).solutions[0];
        if (!drawn) {
            return null;
        }
        var star = drawn.map(function (v) { return v === STAR ? 1 : 0; });
        var region = polygons(star, random);
        if (!region) {
            return null;
        }
        var given = new Array(N).fill(0);
        P.shuffle(P.range(N).filter(function (c) { return star[c]; }), random).slice(0, GIVEN)
            .forEach(function (c) { given[c] = 1; });
        var known = given.map(function (g) { return g ? STAR : 0; });
        for (var i = 0; i < REPAIRS; i++) {
            var r = solver(region).solve(known, 2, NODES);
            if (!r.complete) {
                return null;
            }
            if (r.solutions.length === 1) {
                return { rows: SIDE, cols: SIDE, mark: '\u2605', region: region, solution: star, given: given };
            }
            var other = r.solutions.filter(function (s) {
                return s.some(function (v, c) { return (v === STAR) !== !!star[c]; });
            })[0];
            if (!repair(region, star, other, random)) {
                return null;
            }
        }
        return null;
    }

    return {
        rules: 'W każdym wierszu, kolumnie i wielokącie ograniczonym grubą linią są dokładnie dwie gwiazdy. '
            + 'Pola z gwiazdami nie stykają się ani bokiem, ani rogiem.',
        help: 'klikaj pole: gwiazda, kropka (tu nie ma gwiazdy), puste; prawy przycisk myszy: kropka; z wciśniętym przyciskiem można zaznaczyć więcej pól',
        generate: generate,
        solver: solver
    };
});

/*
 * "pentakwarki" ["pentaquarks"]
 *
 * polygons of five cells hidden on a 15 × 15 board, two black squares in each
 * no two polygons touch, the numbers count their cells in rows and columns
 *
 */
EDiagramPuzzle.game('pentakwarki', '&quot;pentakwarki&quot;', function (P) {
    'use strict';

    var SIDE = 15;
    var N = SIDE * SIDE;
    var POLYGONS = 13;      // as in the original
    var TRIES = 600;        // random places tried for the polygons
    var REPAIRS = 60;       // changes of the black squares before another attempt
    var NODES = 300;

    var NEXT = P.neighbours(SIDE, SIDE);
    var AROUND = P.neighbours(SIDE, SIDE, true);
    var LINES = P.rowsOf(SIDE, SIDE).concat(P.colsOf(SIDE, SIDE));

    // every polygon of five cells at every place, turned and mirrored too
    // {cells, border: the cells that touch it, lines: its cells in each row and column}
    var PLACES = (function () {
        var level = new Map(P.range(N).map(function (c) { return [String(c), [c]]; }));
        for (var k = 1; k < 5; k++) {
            var bigger = new Map();
            level.forEach(function (cells) {
                cells.forEach(function (c) {
                    NEXT[c].forEach(function (x) {
                        if (cells.indexOf(x) < 0) {
                            var more = cells.concat(x).sort(function (a, b) { return a - b; });
                            bigger.set(more.join(), more);
                        }
                    });
                });
            });
            level = bigger;
        }
        return Array.from(level.values()).map(function (cells) {
            var border = new Set();
            var lines = new Map();
            cells.forEach(function (c) {
                AROUND[c].forEach(function (x) {
                    if (cells.indexOf(x) < 0) {
                        border.add(x);
                    }
                });
                [Math.floor(c / SIDE), SIDE + c % SIDE].forEach(function (l) {
                    lines.set(l, (lines.get(l) || 0) + 1);
                });
            });
            return { cells: cells, border: Array.from(border), lines: Array.from(lines) };
        });
    })();

    // the solutions for the black squares and the numbers of rows and columns
    // every black square is in a polygon
    // --> a polygon has exactly two of them and none at its border
    // --> {solutions: [[places], ...], complete}
    function solve(black, need, limit, nodes) {
        var LINE = 2 * SIDE;
        var out = { solutions: [], complete: true };
        var chosen = [];
        var left = need.slice();
        var squares = P.range(N).filter(function (c) { return black[c]; });
        var K = squares.length;
        // for each black square and each line, over the places of the square:
        // the most cells in the line and the least ones
        var most = new Int32Array(K * LINE), least = new Int32Array(K * LINE);
        var times = new Int32Array(K * LINE);
        var number = new Int32Array(K);
        var top = new Int32Array(LINE), low = new Int32Array(LINE);

        // sums of 'most' and 'least' over the black squares: bounds for twice the
        // cells still to come in each line (a polygon has two black squares)
        // a place that cannot keep all the bounds is left out, until nothing changes
        // --> the places still possible, null when there is a contradiction
        function narrow(open, done) {
            for (;;) {
                var i, j, k, l, p, b;
                most.fill(0);
                least.fill(99);
                times.fill(0);
                number.fill(0);
                top.fill(0);
                low.fill(0);
                for (i = 0; i < open.length; i++) {
                    p = open[i];
                    for (j = 0; j < 2; j++) {
                        b = p.black[j];
                        number[b]++;
                        for (k = 0; k < p.lines.length; k++) {
                            l = b * LINE + p.lines[k][0];
                            times[l]++;
                            most[l] = Math.max(most[l], p.lines[k][1]);
                            least[l] = Math.min(least[l], p.lines[k][1]);
                        }
                    }
                }
                for (b = 0; b < K; b++) {
                    if (!done[b] && !number[b]) {
                        return null;
                    }
                    for (l = 0; l < LINE; l++) {
                        k = b * LINE + l;
                        if (!times[k] || times[k] < number[b]) {
                            least[k] = 0;
                        }
                        top[l] += most[k];
                        low[l] += least[k];
                    }
                }
                for (l = 0; l < LINE; l++) {
                    if (low[l] > 2 * left[l] || top[l] < 2 * left[l]) {
                        return null;
                    }
                }
                var kept = open.filter(possible);
                if (kept.length === open.length) {
                    return kept;
                }
                open = kept;
            }
        }

        function possible(p) {
            var b0 = p.black[0] * LINE, b1 = p.black[1] * LINE;
            for (var l = 0; l < LINE; l++) {
                var n = 2 * p.count[l];
                if (low[l] - least[b0 + l] - least[b1 + l] + n > 2 * left[l]
                    || top[l] - most[b0 + l] - most[b1 + l] + n < 2 * left[l]) {
                    return false;
                }
            }
            return true;
        }

        // done[b]: black square b has its polygon
        function go(open, done) {
            if (nodes-- <= 0) {
                out.complete = false;
                return;
            }
            open = narrow(open, done);
            if (!open) {
                return;
            }
            // the black square with the fewest places
            var best = -1, b;
            for (b = 0; b < K; b++) {
                if (!done[b] && (best < 0 || number[b] < number[best])) {
                    best = b;
                }
            }
            if (best < 0) {
                out.solutions.push(chosen.slice());
                return;
            }
            var list = open.filter(function (p) { return p.black[0] === best || p.black[1] === best; });
            for (var i = 0; i < list.length; i++) {
                var p = list[i];
                var taken = new Uint8Array(N);
                p.cells.forEach(function (c) { taken[c] = 1; });
                p.border.forEach(function (c) { taken[c] = 1; });
                p.lines.forEach(function (l) { left[l[0]] -= l[1]; });
                chosen.push(p.place);
                var next = done.slice();
                next[p.black[0]] = next[p.black[1]] = 1;
                go(open.filter(function (q) {
                    return !(taken[q.cells[0]] || taken[q.cells[1]] || taken[q.cells[2]]
                        || taken[q.cells[3]] || taken[q.cells[4]]);
                }), next);
                chosen.pop();
                p.lines.forEach(function (l) { left[l[0]] += l[1]; });
                if (out.solutions.length >= limit || !out.complete) {
                    return;
                }
            }
        }

        var index = new Map(squares.map(function (c, b) { return [c, b]; }));
        var open = [];
        PLACES.forEach(function (p) {
            var two = p.cells.filter(function (c) { return black[c]; });
            if (two.length === 2 && !p.border.some(function (c) { return black[c]; })) {
                var count = new Int32Array(LINE);
                p.lines.forEach(function (l) { count[l[0]] = l[1]; });
                open.push({
                    place: p, cells: p.cells, border: p.border, lines: p.lines, count: count,
                    black: two.map(function (c) { return index.get(c); })
                });
            }
        });
        go(open, new Uint8Array(K));
        return out;
    }

    function key(place) {
        return place.cells.join();
    }

    function generate(random) {
        // the polygons: random places that do not touch
        var taken = new Set();
        var places = [];
        for (var i = 0; i < TRIES && places.length < POLYGONS; i++) {
            var p = PLACES[random(PLACES.length)];
            if (!p.cells.some(function (c) { return taken.has(c); })) {
                places.push(p);
                p.cells.concat(p.border).forEach(function (c) { taken.add(c); });
            }
        }
        if (places.length < POLYGONS) {
            return null;
        }
        var solution = new Array(N).fill(0);
        places.forEach(function (q) {
            q.cells.forEach(function (c) { solution[c] = 1; });
        });
        var need = LINES.map(function (line) {
            return line.filter(function (c) { return solution[c]; }).length;
        });
        // the black squares: two in every polygon
        // other solutions --> other squares in a polygon that differs
        var pair = places.map(function (q) {
            return P.shuffle(q.cells.slice(), random).slice(0, 2);
        });
        for (i = 0; i < REPAIRS; i++) {
            var black = new Array(N).fill(0);
            pair.forEach(function (two) {
                two.forEach(function (c) { black[c] = 1; });
            });
            var r = solve(black, need, 2, NODES);
            if (r.complete && r.solutions.length === 1) {
                return {
                    rows: SIDE, cols: SIDE, mark: '\u25fc', solution: solution, given: black, counted: true,
                    clues: { right: need.slice(0, SIDE), bottom: need.slice(SIDE) }
                };
            }
            var differ = [];
            r.solutions.forEach(function (s) {
                var keys = new Set(s.map(key));
                places.forEach(function (q, k) {
                    if (!keys.has(key(q))) {
                        differ.push(k);
                    }
                });
            });
            var k = differ.length ? differ[random(differ.length)] : random(places.length);
            pair[k] = P.shuffle(places[k].cells.slice(), random).slice(0, 2);
        }
        return null;
    }

    return {
        rules: 'W diagramie są ukryte wielokąty złożone z pięciu pól. '
            + 'W każdym z nich są dokładnie dwa kwadraty podane na początku, a każdy podany kwadrat należy do jakiegoś wielokąta. '
            + 'Liczby z boku i na dole mówią, ile pól danego wiersza lub kolumny zajmują wielokąty. '
            + 'Wielokąty nie stykają się ani bokiem, ani rogiem.',
        help: 'klikaj pole: kwadrat, kropka (tu nic nie ma), puste; prawy przycisk myszy: kropka; z wciśniętym przyciskiem można zaznaczyć więcej pól\n'
            + 'liczba szarzeje, gdy w jej wierszu lub kolumnie jest już tyle kwadratów',
        generate: generate,
        solve: solve
    };
});

/*
 * parkiet [parquet]
 *
 * a 9 × 9 board laid with tiles 1 × 3
 * 1, 2 and 3 in every tile, each of them three times in every row and column
 * no two equal digits side by side
 *
 */
EDiagramPuzzle.game('parkiet', 'parkiet', function (P) {
    'use strict';

    var SIDE = 9;
    var N = SIDE * SIDE;
    var GIVEN = 11;         // digits given, as in the original
    var MOST = 14;          // more than that --> another attempt
    var NODES = 1500;

    var NEXT = P.neighbours(SIDE, SIDE);

    // the first empty cell gets a tile, lying or standing, at random
    function tiles(random) {
        var region = new Array(N).fill(-1);

        function go(count) {
            var c = region.indexOf(-1);
            if (c < 0) {
                return true;
            }
            return P.shuffle([1, SIDE], random).some(function (step) {
                var tile = [c, c + step, c + 2 * step];
                if (step === 1 ? c % SIDE > SIDE - 3 : tile[2] >= N) {
                    return false;
                }
                if (tile.some(function (x) { return region[x] >= 0; })) {
                    return false;
                }
                tile.forEach(function (x) { region[x] = count; });
                if (go(count + 1)) {
                    return true;
                }
                tile.forEach(function (x) { region[x] = -1; });
                return false;
            });
        }

        go(0);
        return region;
    }

    function solver(region) {
        var s = new P.Solver(N, 3);
        P.cellsOf(region).forEach(function (cells) { s.once(cells); });
        P.rowsOf(SIDE, SIDE).concat(P.colsOf(SIDE, SIDE)).forEach(function (cells) {
            [1, 2, 3].forEach(function (v) { s.exactly(cells, v, 3); });
        });
        NEXT.forEach(function (around, c) {
            around.forEach(function (x) {
                if (x > c) {
                    s.apart(c, x);
                }
            });
        });
        return s;
    }

    function generate(random) {
        var region = tiles(random);
        var s = solver(region);
        var solution = s.solve(null, 1, NODES, random).solutions[0];
        if (!solution) {
            return null;
        }
        var given = P.givens(s, solution, GIVEN, NODES, random);
        if (given.filter(Boolean).length > MOST) {
            return null;
        }
        return { rows: SIDE, cols: SIDE, values: 3, region: region, solution: solution, given: given };
    }

    return {
        rules: 'W każdym polu stoi cyfra 1, 2 albo 3. '
            + 'W każdym obszarze ograniczonym grubą linią są wszystkie trzy. '
            + 'W każdym wierszu i w każdej kolumnie każda z nich występuje trzy razy. '
            + 'W polach stykających się bokiem nie może być tej samej cyfry.',
        help: 'kliknij pole i wpisz cyfrę od 1 do 3; Shift + cyfra: mała notatka, Backspace: kasuje, strzałki: ruch',
        generate: generate,
        solver: solver
    };
});

/*
 * wieżowce [tower blocks]
 *
 * a 6 × 6 board, tower blocks of size 1 ... 6 in every row and column
 * the digits around: how many of them are visible from that side
 *
 */
EDiagramPuzzle.game('wiezowce', 'wieżowce', function (P) {
    'use strict';

    var SIDE = 6;
    var NODES = 400;

    var ROWS = P.rowsOf(SIDE, SIDE);
    var COLS = P.colsOf(SIDE, SIDE);

    // how many blocks are visible from the first one
    function visible(line) {
        var highest = 0, n = 0;
        line.forEach(function (h) {
            if (h > highest) {
                highest = h;
                n++;
            }
        });
        return n;
    }

    // all the orders of 1 ... 6, by the numbers visible from both ends
    var ORDERS = (function () {
        var out = {};
        (function go(line) {
            if (line.length === SIDE) {
                var k = visible(line) + '-' + visible(line.slice().reverse());
                (out[k] = out[k] || []).push(line.map(P.bit));
                return;
            }
            for (var v = 1; v <= SIDE; v++) {
                if (line.indexOf(v) < 0) {
                    go(line.concat(v));
                }
            }
        })([]);
        return out;
    })();

    function clues(solution) {
        function side(lines, back) {
            return lines.map(function (cells) {
                var line = cells.map(function (c) { return solution[c]; });
                return visible(back ? line.reverse() : line);
            });
        }
        return { top: side(COLS), bottom: side(COLS, true), left: side(ROWS), right: side(ROWS, true) };
    }

    // k: the clues, null --> any board with different digits in rows and columns
    function solver(k) {
        var s = new P.Solver(SIDE * SIDE, SIDE);
        ROWS.concat(COLS).forEach(function (cells) { s.once(cells); });
        if (k) {
            ROWS.forEach(function (cells, i) { s.table(cells, ORDERS[k.left[i] + '-' + k.right[i]]); });
            COLS.forEach(function (cells, i) { s.table(cells, ORDERS[k.top[i] + '-' + k.bottom[i]]); });
        }
        return s;
    }

    var blank = solver(null);

    function generate(random) {
        var solution = blank.solve(null, 1, NODES, random).solutions[0];
        if (!solution) {
            return null;
        }
        var k = clues(solution);
        if (!solver(k).unique(null, NODES)) {
            return null;
        }
        return {
            rows: SIDE, cols: SIDE, values: SIDE, solution: solution,
            given: new Array(SIDE * SIDE).fill(0), clues: k
        };
    }

    return {
        rules: 'W każdym wierszu i w każdej kolumnie stoją wieżowce o wysokości od 1 do 6, każdy raz. '
            + 'Cyfry wokół kwadratu 6 × 6 mówią, ile wieżowców widać z danej strony (wyższy zasłania niższe, które stoją za nim).',
        help: 'kliknij pole i wpisz cyfrę od 1 do 6; Shift + cyfra: mała notatka, Backspace: kasuje, strzałki: ruch',
        generate: generate,
        solver: solver
    };
});

/*
 * kwadrat sum [square of sums]
 *
 * a 6 × 6 board, different digits 1 ... 6 in every row and column
 * the sum of the digits is the same in every polygon (14, nine polygons)
 *
 */
EDiagramPuzzle.game('kwadrat_sum', 'kwadrat sum', function (P) {
    'use strict';

    var SIDE = 6;
    var N = SIDE * SIDE;
    var SUM = 14;           // 126 = 9 × 14
    var SMALLEST = 3, LARGEST = 5;
    var STEPS = 400;        // polygons tried before another attempt
    var GIVEN = 6;          // digits given, as in the original
    var MOST = 8;           // more than that --> another attempt
    var NODES = 400;

    var NEXT = P.neighbours(SIDE, SIDE);
    var LINES = P.rowsOf(SIDE, SIDE).concat(P.colsOf(SIDE, SIDE));

    // the polygons for a filled board: the first free cell gets a polygon
    // of free cells with the right sum, null when it takes too long
    function polygons(solution, random) {
        var region = new Array(N).fill(-1);
        var steps = STEPS;

        // all the polygons with cell c, in random order
        function around(c) {
            var found = [];
            var seen = new Set();
            (function grow(cells, sum) {
                var k = cells.slice().sort(function (a, b) { return a - b; }).join();
                if (seen.has(k)) {
                    return;
                }
                seen.add(k);
                if (sum === SUM) {
                    if (cells.length >= SMALLEST) {
                        found.push(cells);
                    }
                    return;
                }
                if (cells.length === LARGEST) {
                    return;
                }
                cells.forEach(function (x) {
                    NEXT[x].forEach(function (y) {
                        if (region[y] < 0 && cells.indexOf(y) < 0 && sum + solution[y] <= SUM) {
                            grow(cells.concat(y), sum + solution[y]);
                        }
                    });
                });
            })([c], solution[c]);
            return P.shuffle(found, random);
        }

        function go(count) {
            var c = region.indexOf(-1);
            if (c < 0) {
                return true;
            }
            return around(c).some(function (cells) {
                if (steps-- <= 0) {
                    return false;
                }
                cells.forEach(function (x) { region[x] = count; });
                if (go(count + 1)) {
                    return true;
                }
                cells.forEach(function (x) { region[x] = -1; });
                return false;
            });
        }

        return go(0) ? region : null;
    }

    // every way to fill a polygon: the right sum
    // no two equal digits in one row or column
    function fillings(cells) {
        var out = [];
        (function go(line, sum) {
            var k = line.length;
            if (k === cells.length) {
                if (sum === SUM) {
                    out.push(line.map(P.bit));
                }
                return;
            }
            for (var v = 1; v <= SIDE && sum + v <= SUM; v++) {
                if (!line.some(function (w, i) {
                    return w === v && (cells[i] % SIDE === cells[k] % SIDE
                        || Math.floor(cells[i] / SIDE) === Math.floor(cells[k] / SIDE));
                })) {
                    go(line.concat(v), sum + v);
                }
            }
        })([], 0);
        return out;
    }

    // region: null --> rows and columns only
    function solver(region) {
        var s = new P.Solver(N, SIDE);
        LINES.forEach(function (cells) { s.once(cells); });
        if (region) {
            P.cellsOf(region).forEach(function (cells) { s.table(cells, fillings(cells)); });
        }
        return s;
    }

    var blank = solver(null);

    function generate(random) {
        var solution = blank.solve(null, 1, NODES, random).solutions[0];
        var region = solution && polygons(solution, random);
        if (!region) {
            return null;
        }
        var s = solver(region);
        var given = P.givens(s, solution, GIVEN, NODES, random);
        if (given.filter(Boolean).length > MOST) {
            return null;
        }
        return { rows: SIDE, cols: SIDE, values: SIDE, region: region, solution: solution, given: given };
    }

    return {
        rules: 'W każdym polu stoi cyfra od 1 do 6. '
            + 'W żadnym wierszu ani kolumnie cyfry się nie powtarzają. '
            + 'Suma cyfr w każdym obszarze ograniczonym grubą linią jest taka sama (tutaj: 14).',
        help: 'kliknij pole i wpisz cyfrę od 1 do 6; Shift + cyfra: mała notatka, Backspace: kasuje, strzałki: ruch',
        generate: generate,
        solver: solver
    };
});
