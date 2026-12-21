/*
 * the letter game "25 liter"
 *
 * a 5 × 5 board with a random word in the middle row
 * the player and the computer move in turn:
 *     a new letter goes into an empty cell next to a letter (by an edge)
 *     then a word is read through it, letter by letter
 *     each next letter: a neighbour (left, right, up, down) or the same cell
 *     --> a cell may be read many times, KK in LEKKOŚĆ from one K
 * the word must be in the database (kat. 1 and 2) and new in the game
 * the computer always plays the longest word it can find
 * a player may pass at any time
 * the game ends when the board is full or no word is possible any more
 * the winner has more letters in all the words
 *
 * EDiagram25.start(box, db, say, again) --> {stop()}
 *     box   : the element to draw into
 *     say   : the status line, say(text, problem)
 *             problem --> the text is a warning
 *     again : asks for a new game, again()
 *
 */
(function (global) {
    'use strict';

    var DB = global.EDiagramDB;
    var SIDE = 5;
    var N = SIDE * SIDE;
    var MIDDLE = 2;         // the row of the first word
    var SLICE_MS = 40;      // the computer thinks in slices
    var LETTERS = 'aąbcćdeęfghijklłmnńoópqrsśtuvwxyzźż';
    var WORD = /^[aąbcćdeęfghijklłmnńoópqrsśtuvwxyzźż]{2,}$/;

    // the cells next to each cell (by an edge)
    var NEIGHBOURS = [];
    for (var c0 = 0; c0 < N; c0++) {
        var x0 = c0 % SIDE, y0 = Math.floor(c0 / SIDE), around = [];
        if (x0 > 0) {
            around.push(c0 - 1);
        }
        if (x0 < SIDE - 1) {
            around.push(c0 + 1);
        }
        if (y0 > 0) {
            around.push(c0 - SIDE);
        }
        if (y0 < SIDE - 1) {
            around.push(c0 + SIDE);
        }
        NEIGHBOURS.push(around);
    }

    // the cells a word may go on to from each cell:
    // the same cell once more or a neighbour by an edge
    var NEXT = NEIGHBOURS.map(function (around, c) {
        return [c].concat(around);
    });

    function escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    // Polish plural: 1 litera, 2 litery, 5 liter, 22 litery
    function plural(n, one, few, many) {
        var t = n % 10, h = n % 100;
        return n + ' ' + (n === 1 ? one : t >= 2 && t <= 4 && (h < 12 || h > 14) ? few : many);
    }

    function letters(n) {
        return plural(n, 'litera', 'litery', 'liter');
    }

    // ---------- the words

    // a trie of the words
    // node k: its letter (a char code), first child and next sibling
    // -1 --> none
    // word: node --> the word that ends there
    function trie(words) {
        var t = { letter: [0], child: [-1], next: [-1], word: new Map() };
        words.forEach(function (w) {
            var k = 0;
            for (var i = 0; i < w.length; i++) {
                var c = w.charCodeAt(i);
                var x = find(t, k, c);
                if (x < 0) {
                    x = t.letter.length;
                    t.letter.push(c);
                    t.child.push(-1);
                    t.next.push(t.child[k]);
                    t.child[k] = x;
                }
                k = x;
            }
            t.word.set(k, w);
        });
        return t;
    }

    // the child of node k with letter c (a char code), -1 when none
    function find(t, k, c) {
        for (var x = t.child[k]; x >= 0; x = t.next[x]) {
            if (t.letter[x] === c) {
                return x;
            }
        }
        return -1;
    }

    // the rules, shown and hidden by the button "zasady gry"
    var RULES = [
        'Na początku w środkowym wierszu stoi losowe słowo.',
        'Ruch: kliknij puste pole, które styka się bokiem z jakąś literą, i wpisz w nie literę.',
        'Potem klikaj po kolei litery słowa, które przechodzi przez nową literę: '
            + 'każda następna litera musi stykać się bokiem z poprzednią (bez skosów) '
            + 'albo być tą samą literą jeszcze raz. '
            + 'Można wracać i czytać to samo pole kilka razy, np. PAPA z dwóch pól P i A, '
            + 'a LEKKOŚĆ z jednym K.',
        'Ostatnią literę cofa [cofnij literę] albo klawisz Backspace, '
            + 'Esc albo [wyczyść] zaczyna ruch od nowa.',
        'Słowo zatwierdza przycisk [zatwierdź słowo] albo klawisz Enter. '
            + 'Słowo musi być w bazie (kategorie 1 i 2) i może być użyte tylko raz.',
        '[pas] oddaje ruch komputerowi, który zawsze szuka najdłuższego słowa.',
        'Gra kończy się, gdy plansza jest pełna albo nie da się już ułożyć żadnego słowa. '
            + 'Wygrywa ten, kto ma więcej liter we wszystkich swoich słowach.',
        'Kliknięcie słowa na liście pokazuje je na planszy.'
    ];

    var prepared = null;

    // the words that count: kat. 1 and 2
    // folded: é --> e, the Polish letters are kept
    // only Polish letters, at least 2 of them
    // the first words: common (kat. 1), written in lowercase, 5 letters
    function prepare(db) {
        if (prepared && prepared.db === db) {
            return prepared;
        }
        var words = new Set();
        var starts = new Set();
        var longest = 0;
        for (var i = 0; i < db.size; i++) {
            var cat = db.category[i];
            if (cat !== 1 && cat !== 2) {
                continue;
            }
            var f = db.folded(i);
            if (!WORD.test(f)) {
                continue;
            }
            words.add(f);
            longest = Math.max(longest, f.length);
            if (cat === 1 && f.length === SIDE && db.word[i] === f) {
                starts.add(f);
            }
        }
        // longest: no word may be clicked longer than this
        prepared = { db: db, words: words, starts: Array.from(starts), trie: trie(words), longest: longest };
        return prepared;
    }

    // every word that can be read on the board through cell c
    // reading: each next letter in the same cell or in a neighbour (NEXT)
    // --> found(word, path) once per word, path: the cells read
    // a state (cell, trie node, c passed or not) is followed only once
    // --> every word reachable from it is found the first time
    function readings(t, board, c, found) {
        var seen = new Set();
        var reported = new Set();
        var path = [];

        function go(cell, k, through) {
            var key = (k * N + cell) * 2 + through;
            if (seen.has(key)) {
                return;
            }
            seen.add(key);
            path.push(cell);
            if (through) {
                var w = t.word.get(k);
                if (w !== undefined && !reported.has(w)) {
                    reported.add(w);
                    found(w, path.slice());
                }
            }
            var around = NEXT[cell];
            for (var i = 0; i < around.length; i++) {
                var x = around[i];
                if (board[x]) {
                    var next = find(t, k, board[x].charCodeAt(0));
                    if (next >= 0) {
                        go(x, next, through || x === c ? 1 : 0);
                    }
                }
            }
            path.pop();
        }

        for (var s = 0; s < N; s++) {
            if (board[s]) {
                var k = find(t, 0, board[s].charCodeAt(0));
                if (k >= 0) {
                    go(s, k, s === c ? 1 : 0);
                }
            }
        }
    }

    // the empty cells next to a letter: where a new letter may go
    function free(board) {
        var out = [];
        for (var c = 0; c < N; c++) {
            if (!board[c] && NEIGHBOURS[c].some(function (x) { return board[x]; })) {
                out.push(c);
            }
        }
        return out;
    }

    // the computer's move: the longest new word over every free cell and letter
    // --> a search with step(ms): false while busy, then best:
    //     {length, moves: [{cell, letter, word, path}]}
    // no moves --> no word at all
    function computer(p, board, used) {
        var cells = free(board);
        var task = 0;
        var best = { length: 0, moves: [] };
        return {
            best: best,
            step: function (ms) {
                var t0 = Date.now();
                while (task < cells.length * LETTERS.length) {
                    var c = cells[Math.floor(task / LETTERS.length)];
                    var letter = LETTERS.charAt(task % LETTERS.length);
                    task++;
                    board[c] = letter;
                    readings(p.trie, board, c, function (w, path) {
                        if (!used.has(w) && w.length >= best.length) {
                            if (w.length > best.length) {
                                best.length = w.length;
                                best.moves = [];
                            }
                            best.moves.push({ cell: c, letter: letter, word: w, path: path });
                        }
                    });
                    board[c] = '';
                    if (Date.now() - t0 > ms) {
                        return false;
                    }
                }
                return true;
            }
        };
    }

    // ---------- the game

    function start(box, db, say, again) {
        var stopped = false;
        var timer = 0;
        var frame = 0;
        var p = null;

        var board = new Array(N).fill('');     // folded letters, '' = empty
        var owner = new Array(N).fill('');     // 'start' | 'you' | 'ai'
        var made = new Array(N).fill('');      // the word made with each letter
        var used = new Set();                  // the words of this game
        var mine = [];                         // {word, path}
        var theirs = [];
        var turn = 'you';                      // 'you' | 'ai' | 'over'
        var target = -1;                       // the cell of the new letter
        var pending = '';                      // the new letter (folded)
        var path = [];                         // the word being clicked
        var shown = null;                      // the word shown: {word, path}

        function later(f) {
            timer = setTimeout(f, 0);
        }

        // runs 'work' after the browser has drawn the page
        // --> a status text set just before is on the screen during the work
        // (requestAnimationFrame runs before drawing, the timeout after it)
        function afterPaint(work) {
            frame = requestAnimationFrame(function () {
                later(work);
            });
        }

        box.innerHTML = '';
        say('przygotowuję słownik i losuję pierwsze słowo...');
        afterPaint(function () {
            if (stopped) {
                return;
            }
            p = prepare(db);
            if (!p.starts.length) {
                say('w bazie nie ma pięcioliterowych słów do rozpoczęcia gry');
                return;
            }
            var first = p.starts[Math.floor(Math.random() * p.starts.length)];
            for (var i = 0; i < SIDE; i++) {
                board[MIDDLE * SIDE + i] = first.charAt(i);
                owner[MIDDLE * SIDE + i] = 'start';
            }
            used.add(first);
            draw();
            yourTurn();
        });

        // the page: buttons, the rules (hidden), the board and both lists
        var gridEl, cellEls, input, rulesEl, lists;

        function draw() {
            var html = '<div class="l25"><p class="cw_buttons">'
                + '<input type="button" class="main_color" data-do="accept" value="zatwierdź słowo">'
                + '<input type="button" data-do="undo" value="cofnij literę">'
                + '<input type="button" data-do="clear" value="wyczyść">'
                + '<input type="button" data-do="pass" value="pas">'
                + '<input type="button" class="main_color" data-do="new" value="nowa gra">'
                + '&bull; <input type="button" data-do="rules" value="zasady gry">'
                + '</p><div class="l25_rules" hidden><ul>'
                + RULES.map(function (r) { return '<li>' + escapeHtml(r) + '</li>'; }).join('')
                + '</ul></div><div class="cw_main"><div class="l25_board"><div class="l25_grid">';
            for (var c = 0; c < N; c++) {
                // a cell: the order digits at the top, the letter
                // and the word made with it at the bottom
                html += '<div class="l25_cell" data-c="' + c + '"><span class="l25_num"></span>'
                    + '<span class="l25_ch"></span><span class="l25_made"></span></div>';
            }
            html += '</div><input type="text" class="cw_input" autocomplete="off" autocapitalize="characters"'
                + ' spellcheck="false" aria-label="litera"></div><div class="cw_lists">'
                + '<div><h3 data-list="you"></h3><ol data-list="you"></ol></div>'
                + '<div><h3 data-list="ai"></h3><ol data-list="ai"></ol></div></div></div></div>';
            box.innerHTML = html;
            gridEl = box.querySelector('.l25_grid');
            cellEls = Array.from(gridEl.children);
            input = box.querySelector('.cw_input');
            rulesEl = box.querySelector('.l25_rules');
            lists = box.querySelector('.cw_lists');
            gridEl.addEventListener('pointerdown', onCell);
            input.addEventListener('input', onLetter);
            input.addEventListener('keydown', onKey);
            box.querySelector('.cw_buttons').addEventListener('click', onButton);
            lists.addEventListener('click', onWord);
            paint();
        }

        function total(list) {
            return list.reduce(function (n, m) { return n + m.word.length; }, 0);
        }

        function letterAt(c) {
            return c === target && !board[c] ? pending : board[c];
        }

        function paint() {
            var steps = path.length ? path : shown ? shown.path : [];
            var numbers = {};
            steps.forEach(function (c, i) {
                numbers[c] = (numbers[c] ? numbers[c] + '·' : '') + (i + 1);
            });
            var inShown = new Set(shown ? shown.path : []);
            for (var c = 0; c < N; c++) {
                var cls = 'l25_cell' + (owner[c] ? ' l25_' + owner[c] : '');
                if (c === target) {
                    cls += ' l25_target';
                }
                if (path.indexOf(c) >= 0) {
                    cls += c === path[path.length - 1] ? ' l25_last' : ' l25_path';
                } else if (!path.length && inShown.has(c)) {
                    cls += ' l25_shown';
                }
                cellEls[c].className = cls;
                var parts = cellEls[c].children;
                parts[0].textContent = numbers[c] || '';
                parts[1].textContent = letterAt(c).toUpperCase();
                parts[2].textContent = made[c];
                parts[2].title = made[c];
            }
            ['you', 'ai'].forEach(function (who) {
                var list = who === 'you' ? mine : theirs;
                var head = lists.querySelector('h3[data-list="' + who + '"]');
                head.textContent = (who === 'you' ? 'gracz: ' : 'komputer: ') + letters(total(list));
                // the player to move is underlined
                head.classList.toggle('l25_turn', turn === who);
                lists.querySelector('ol[data-list="' + who + '"]').innerHTML = list.map(function (m, i) {
                    return '<li data-i="' + i + '"' + (m === shown && !path.length ? ' class="l25_on"' : '') + '>'
                        + escapeHtml(m.word.toUpperCase())
                        + ' <span class="cw_len">(' + m.word.length + ')</span></li>';
                }).join('');
            });
        }

        // the status line during the player's move: what to do next
        // or the word being made
        function hint() {
            if (path.length) {
                var w = path.map(letterAt).join('');
                say('słowo: ' + w.toUpperCase() + ' (' + letters(w.length) + ')');
            } else if (pending) {
                say('teraz klikaj kolejne litery słowa (przez literę ' + pending.toUpperCase() + ')');
            } else if (target >= 0) {
                say('wpisz literę');
            } else {
                say('kliknij puste pole obok liter');
            }
        }

        function warn(text) {
            say(text, true);
        }

        function focus() {
            if (target >= 0) {
                input.style.left = cellEls[target].offsetLeft + 'px';
                input.style.top = cellEls[target].offsetTop + 'px';
            }
            input.focus({ preventScroll: true });
        }

        // the player to move is underlined, the status line says what to do
        function yourTurn() {
            turn = 'you';
            paint();
            hint();
        }

        function clear() {
            target = -1;
            pending = '';
            path = [];
        }

        function onCell(event) {
            var el = event.target.closest('.l25_cell');
            if (!el || turn !== 'you') {
                return;
            }
            event.preventDefault();   // the focus stays in the letter field
            var c = Number(el.dataset.c);
            shown = null;
            if (!board[c] && c !== target) {
                if (!NEIGHBOURS[c].some(function (x) { return board[x]; })) {
                    paint();
                    warn('nowa litera musi stykać się bokiem z inną literą');
                    return;
                }
                target = c;
                pending = '';
                path = [];
            } else if (letterAt(c) && !pending) {
                paint();
                warn('najpierw kliknij puste pole obok liter i wpisz w nie literę');
                return;
            } else if (letterAt(c)) {
                var last = path[path.length - 1];
                if (path.length && NEXT[last].indexOf(c) < 0) {
                    // not next to the last letter: a new word from here
                    path = [c];
                } else if (path.length >= p.longest) {
                    // a sanity check: no word is longer
                    // (otherwise endless clicking makes the page ever slower)
                    paint();
                    warn('słowo może mieć najwyżej ' + letters(p.longest)
                        + ' (tyle ma najdłuższe słowo w bazie)');
                    return;
                } else {
                    path.push(c);
                }
            }
            paint();
            hint();
            focus();
        }

        // one step back: the last letter of the word, then the new letter
        function back() {
            if (path.length) {
                path.pop();
            } else {
                pending = '';
            }
            paint();
            hint();
        }

        function onLetter() {
            var chars = Array.from(input.value);
            input.value = '';
            if (turn !== 'you' || target < 0 || !chars.length) {
                return;
            }
            var ch = DB.foldChar(chars[chars.length - 1]);
            if (LETTERS.indexOf(ch) < 0) {
                warn('tylko litery polskiego alfabetu');
                return;
            }
            pending = ch;
            path = [];
            paint();
            hint();
        }

        function onKey(event) {
            var k = event.key;
            if (turn !== 'you') {
                return;
            }
            if (k === 'Enter') {
                accept();
            } else if (k === 'Escape') {
                clear();
                paint();
                hint();
            } else if (k === 'Backspace') {
                back();
            } else {
                return;
            }
            event.preventDefault();
        }

        function onButton(event) {
            var what = event.target.dataset && event.target.dataset.do;
            if (what === 'new') {
                again();
            } else if (what === 'rules') {
                rulesEl.hidden = !rulesEl.hidden;
            } else if (turn !== 'you') {
                return;
            } else if (what === 'accept') {
                accept();
            } else if (what === 'undo') {
                back();
            } else if (what === 'clear') {
                clear();
                paint();
                hint();
            } else if (what === 'pass') {
                clear();
                paint();
                think();
            }
            if (target >= 0) {
                focus();
            }
        }

        // a word of a list: its letters on the board
        function onWord(event) {
            var li = event.target.closest('li');
            if (!li || path.length) {
                return;
            }
            var list = li.parentNode.dataset.list === 'you' ? mine : theirs;
            shown = list[Number(li.dataset.i)];
            paint();
        }

        function accept() {
            if (!pending) {
                return warn('najpierw kliknij puste pole obok liter i wpisz w nie literę');
            }
            if (path.length < 2) {
                return warn('kliknij kolejne litery słowa (co najmniej dwie)');
            }
            if (path.indexOf(target) < 0) {
                return warn('słowo musi przechodzić przez nową literę');
            }
            var w = path.map(letterAt).join('');
            if (!p.words.has(w)) {
                return warn('nie ma takiego słowa w bazie: ' + w.toUpperCase());
            }
            if (used.has(w)) {
                return warn(w.toUpperCase() + ' już jest w tej grze');
            }
            board[target] = pending;
            owner[target] = 'you';
            made[target] = w;
            used.add(w);
            mine.push({ word: w, path: path.slice() });
            clear();
            paint();
            if (board.every(Boolean)) {
                return over('');
            }
            think();
        }

        // the computer's turn
        // the status text first, the search after it is shown
        function think() {
            turn = 'ai';
            say('komputer szuka najdłuższego słowa...');
            paint();
            afterPaint(function () {
                var search = computer(p, board, used);
                (function slice() {
                    if (stopped) {
                        return;
                    }
                    if (!search.step(SLICE_MS)) {
                        return later(slice);
                    }
                    move(search.best);
                })();
            });
        }

        // the computer's word: in its list and shaded on the board
        // (not repeated in the status line)
        function move(best) {
            if (!best.moves.length) {
                // the same board and words for both --> nobody can make a word
                return over('nie da się już ułożyć żadnego nowego słowa');
            }
            var m = best.moves[Math.floor(Math.random() * best.moves.length)];
            board[m.cell] = m.letter;
            owner[m.cell] = 'ai';
            made[m.cell] = m.word;
            used.add(m.word);
            theirs.push({ word: m.word, path: m.path });
            shown = theirs[theirs.length - 1];
            paint();
            if (board.every(Boolean)) {
                return over('');
            }
            yourTurn();
        }

        // why: '' when the board is full
        function over(why) {
            turn = 'over';
            paint();
            var a = total(mine), b = total(theirs);
            say((why ? why + '\n' : '') + 'koniec gry: gracz ' + letters(a) + ', komputer ' + letters(b)
                + ' – ' + (a > b ? 'wygrywa gracz' : a < b ? 'wygrywa komputer' : 'remis'));
        }

        return {
            stop: function () {
                stopped = true;
                clearTimeout(timer);
                cancelAnimationFrame(frame);
            }
        };
    }

    global.EDiagram25 = {
        start: start,
        prepare: prepare,
        readings: readings,
        computer: computer
    };
})(window);
