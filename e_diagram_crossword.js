/*
 * an interactive crossword [krzyżówka]
 *
 * a diagram is drawn at random from diagram/sd.js
 * (the symmetric diagrams of diagram/sd.data as JavaScript)
 * the solver fills it randomly with words that have a description
 * a diagram that cannot be filled immediately is put aside
 * and another one is drawn
 *
 * two kinds:
 *     "krzyżówka" : numbered grid, clues numbered "poziomo" and "pionowo"
 *     "jolka"     : no numbers, one list of clues in random order,
 *                   every occurrence of one letter is shown at the start:
 *                   the letter that fills about 5% of the white cells
 *
 * EDiagramCrossword.start(box, db, say, again, kind) --> {stop()}
 *     box: the element to draw into
 *     say(text): the status line
 *     again(): asks for a new one
 *     kind: 'krzyzowka' (default) or 'jolka'
 *
 */
(function (global) {
    'use strict';

    var DB = global.EDiagramDB;
    var S = global.EDiagramSolver;
    var OPTIONS = { categories: [1, 2], described: true, random: true };
    var TRY_MS = 2048;   // time for one diagram before another one is drawn
    var TRIES = 32;      // diagrams drawn before giving up

    function escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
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

    // Polish plural: 1 litera, 2 litery, 5 liter, 22 litery
    function plural(n, one, few, many) {
        var t = n % 10, h = n % 100;
        return n + ' ' + (n === 1 ? one : t >= 2 && t <= 4 && (h < 12 || h > 14) ? few : many);
    }

    function letters(n) {
        return plural(n, 'litera', 'litery', 'liter');
    }

    // the meanings of a description
    // e.g. "1. poetycka nazwa Anglii, 2. krakowski zespół..." has two
    // the text before "1." goes with each meaning:
    // "gwarowo: 1. dziecko, 2. pompon"
    // --> "gwarowo: dziecko", "gwarowo: pompon"
    // only numbers that go 1., 2., 3. ... count
    // ("z 2. połowy wieku" inside a meaning is no number of a meaning)
    function meanings(description) {
        var re = /(^|[\s,;:(])([1-9])\.\s/g;
        var marks = [];
        var next = 1;
        var m;
        while ((m = re.exec(description))) {
            if (Number(m[2]) === next) {
                marks.push({ at: m.index + m[1].length, text: m.index + m[0].length });
                next++;
            }
        }
        if (!marks.length) {
            return [description];
        }
        var prefix = description.slice(0, marks[0].at).trim();
        return marks.map(function (mark, i) {
            var end = i + 1 < marks.length ? marks[i + 1].at : description.length;
            var part = description.slice(mark.text, end).replace(/[\s,;]+$/, '').trim();
            return part ? (prefix ? prefix + ' ' : '') + part : '';
        }).filter(Boolean);
    }

    // the clues a word can have: its meanings, each with the word itself hidden
    // e.g. "Stan Laurel (zm. 1965)..." --> "Stan … (zm. 1965)..." for LAUREL
    // a meaning that is nothing but the word is no clue
    function clueOptions(word, description) {
        var re = new RegExp('(^|[^\\p{L}])' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}])', 'giu');
        return meanings(description).map(function (text) {
            return text.replace(re, '$1…');
        }).filter(function (text) {
            return /\p{L}/u.test(text);
        });
    }

    // the clue of a word: one of its meanings at random ('' when there is none)
    function clueText(word, description) {
        var options = clueOptions(word, description);
        return options.length ? options[Math.floor(Math.random() * options.length)] : '';
    }

    // the usable diagrams of diagram/sd.js
    // a line: "rows columns grid [comment]" with "x" black and "." white
    // usable: the right length, only "x" and ".", every white cell in a word
    function diagrams() {
        var out = [];
        String(global.E_DIAGRAM_SD || '').split('\n').forEach(function (line, n) {
            if (!line.trim() || line.charAt(0) === '#') {
                return;
            }
            var parts = line.trim().split(/\s+/);
            var rows = Number(parts[0]), cols = Number(parts[1]), text = parts[2] || '';
            if (!(rows >= 2 && cols >= 2) || text.length !== rows * cols || /[^x.]/.test(text)) {
                return;
            }
            var grid = { cols: cols, rows: rows, cells: [], letters: [] };
            for (var c = 0; c < text.length; c++) {
                grid.cells.push(text.charAt(c) === 'x' ? S.BLACK : S.WHITE);
                grid.letters.push('');
            }
            var lay = S.layout(grid);
            var inWord = new Uint8Array(text.length);
            lay.slots.forEach(function (s) {
                s.cells.forEach(function (x) { inWord[x] = 1; });
            });
            var stray = grid.cells.some(function (v, x) { return v === S.WHITE && !inWord[x]; });
            if (lay.slots.length && !stray) {
                out.push({ line: n + 1, grid: grid });
            }
        });
        return out;
    }

    // draw diagrams until one is filled
    // then let the user play it
    function start(box, db, say, again, kind) {
        var jolka = kind === 'jolka';
        var stopped = false;
        var timer = 0;
        var frame = 0;
        var list = shuffle(diagrams());
        var tries = 0;
        box.innerHTML = '';
        if (!list.length) {
            say('nie ma diagramów do wylosowania (diagram/sd.js)');
            return { stop: function () {} };
        }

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

        // the status text first, the search after it is shown
        function attempt() {
            if (stopped) {
                return;
            }
            if (tries >= Math.min(TRIES, list.length)) {
                say('nie udało się ułożyć krzyżówki ze słów z opisami – spróbuj jeszcze raz');
                return;
            }
            var item = list[tries++];
            say('losuję diagram i szukam słów z opisami... (próba ' + tries + ')');
            afterPaint(function () {
                search(item);
            });
        }

        function search(item) {
            if (stopped) {
                return;
            }
            var found = S.create(db, item.grid, Object.assign({
                // a description that is just the word itself makes no clue
                accept: function (i) { return clueOptions(db.word[i], db.description[i]).length > 0; }
            }, OPTIONS));
            if (!found.ok) {
                return later(attempt);
            }
            var t0 = Date.now();
            (function slice() {
                if (stopped) {
                    return;
                }
                var state = found.next(30);
                if (state === 'solution') {
                    play(box, db, item, found, say, again, jolka);
                } else if (state === 'done' || Date.now() - t0 > TRY_MS) {
                    later(attempt);
                } else {
                    later(slice);
                }
            })();
        }

        // at once: the old text goes together with the old diagram
        attempt();
        return {
            stop: function () {
                stopped = true;
                clearTimeout(timer);
                cancelAnimationFrame(frame);
            }
        };
    }

    // the game:
    // an empty grid, the clues and letters typed by the user
    function play(box, db, item, search, say, again, jolka) {
        var name = jolka ? 'jolka' : 'krzyżówka';
        var grid = item.grid;
        var cols = grid.cols;
        var n = grid.cells.length;
        var slots = search.slots;
        var words = search.words();
        var answer = new Array(n).fill('');       // folded letter per cell
        var typed = new Array(n).fill('');        // the user's letters
        var mark = new Array(n).fill('');         // '' | 'wrong' | 'shown'
        // per cell: {a: the slot across, d: the slot down}
        var cellSlots = [];
        slots.forEach(function (s, k) {
            var chars = Array.from(db.folded(words[k]));
            s.cells.forEach(function (c, p) {
                answer[c] = chars[p];
                (cellSlots[c] = cellSlots[c] || {})[s.across ? 'a' : 'd'] = k;
            });
        });
        var order = slots.map(function (s, k) { return k; }).sort(function (a, b) {
            return (slots[b].across - slots[a].across) || slots[a].number - slots[b].number;
        });
        var clues = words.map(function (i) { return clueText(db.word[i], db.description[i]); });
        var cursor = -1;
        var across = true;
        var solved = false;

        // jolka: every occurrence of one letter is shown at the start
        // ("ujawniono wszystkie litery ...")
        // the letter: its cells come nearest to 5% of the white cells
        // (one of such letters at random)
        var given = new Uint8Array(n);
        var revealed = '';
        if (jolka) {
            var count = {};
            var whites = 0;
            for (var w = 0; w < n; w++) {
                if (grid.cells[w] === S.WHITE) {
                    whites++;
                    count[answer[w]] = (count[answer[w]] || 0) + 1;
                }
            }
            var target = whites * 0.05;
            var distance = function (ch) { return Math.abs(count[ch] - target); };
            var nearest = Math.min.apply(null, Object.keys(count).map(distance));
            var choice = Object.keys(count).filter(function (ch) { return distance(ch) === nearest; });
            revealed = choice[Math.floor(Math.random() * choice.length)];
            for (w = 0; w < n; w++) {
                if (grid.cells[w] === S.WHITE && answer[w] === revealed) {
                    given[w] = 1;
                    typed[w] = revealed.toUpperCase();
                }
            }
        }
        var revealedText = 'ujawniono wszystkie litery ' + revealed.toUpperCase();

        function clueList(flag) {
            return '<div><h3>' + (flag ? 'poziomo' : 'pionowo') + '</h3><ol>' + order.filter(function (k) {
                return slots[k].across === flag;
            }).map(function (k) {
                return '<li value="' + slots[k].number + '" data-k="' + k + '">' + escapeHtml(clues[k])
                    + ' <span class="cw_len">(' + slots[k].length + ')</span><span class="cw_answer"></span></li>';
            }).join('') + '</ol></div>';
        }

        // jolka: every clue, in random order, without positions
        function mixedList() {
            var keys = shuffle(slots.map(function (s, k) { return k; }));
            return '<div><h3>' + escapeHtml(revealedText) + '<br>określenia (w kolejności przypadkowej)</h3><ul class="cw_mixed">'
                + keys.map(function (k) {
                    return '<li data-k="' + k + '">' + escapeHtml(clues[k]) + '<span class="cw_answer"></span></li>';
                }).join('') + '</ul></div>';
        }

        // the buttons first: right under the status text
        var html = '<div class="cw"><p class="cw_buttons">'
            + '<input type="button" class="main_color" data-do="check" value="sprawdź">'
            + '<input type="button" data-do="letter" value="pokaż literę">'
            + '<input type="button" data-do="solution" value="pokaż rozwiązanie">'
            + '<input type="button" data-do="clear" value="wyczyść">'
            + '<input type="button" class="main_color" data-do="new" value="' + (jolka ? 'nowa jolka' : 'nowa krzyżówka') + '">'
            + '</p><p class="cw_clue"></p><div class="cw_main"><div class="cw_board">'
            + '<div class="cw_grid" style="--cols: ' + cols + '">';
        for (var c = 0; c < n; c++) {
            html += grid.cells[c] === S.WHITE
                ? '<div class="cw_cell" data-c="' + c + '"><span class="cw_num">' + (jolka ? '' : search.numbers[c] || '')
                    + '</span><span class="cw_ch"></span></div>'
                : '<div class="cw_cell cw_black"></div>';
        }
        html += '</div><input type="text" class="cw_input" autocomplete="off" autocapitalize="characters" spellcheck="false"'
            + ' aria-label="litera"></div><div class="cw_lists">' + (jolka ? mixedList() : clueList(true) + clueList(false)) + '</div></div>'
            + '</div>';
        box.innerHTML = html;

        var gridEl = box.querySelector('.cw_grid');
        var cellEls = Array.from(gridEl.children);
        var input = box.querySelector('.cw_input');
        var clueEl = box.querySelector('.cw_clue');
        var items = {};
        box.querySelectorAll('.cw_lists li').forEach(function (li) {
            items[li.dataset.k] = li;
        });

        function slotAt(c, flag) {
            var o = cellSlots[c];
            return o ? o[flag ? 'a' : 'd'] : undefined;
        }

        function currentSlot() {
            if (cursor < 0) {
                return undefined;
            }
            var k = slotAt(cursor, across);
            return k === undefined ? slotAt(cursor, !across) : k;
        }

        function select(c, flag) {
            cursor = c;
            across = slotAt(c, flag) !== undefined ? flag : !flag;
            paint();
            input.style.left = cellEls[c].offsetLeft + 'px';
            input.style.top = cellEls[c].offsetTop + 'px';
            input.focus({ preventScroll: true });
        }

        function right(c) {
            return typed[c] && DB.foldChar(typed[c]) === answer[c];
        }

        function paint() {
            var k = currentSlot();
            var inWord = new Set(k === undefined ? [] : slots[k].cells);
            for (var c = 0; c < n; c++) {
                if (grid.cells[c] !== S.WHITE) {
                    continue;
                }
                cellEls[c].className = 'cw_cell' + (inWord.has(c) ? ' cw_word' : '') + (c === cursor ? ' cw_cursor' : '')
                    + (given[c] ? ' cw_given' : '') + (mark[c] ? ' cw_' + mark[c] : '');
                cellEls[c].lastChild.textContent = typed[c];
            }
            if (!jolka) {
                Object.keys(items).forEach(function (key) {
                    items[key].classList.toggle('cw_on', Number(key) === k);
                });
            }
            if (k === undefined) {
                // nothing selected: the status text says what to do
                clueEl.textContent = '';
            } else if (jolka) {   // the clue itself would give the place away
                clueEl.textContent = (slots[k].across ? 'poziomo' : 'pionowo') + ', ' + letters(slots[k].length);
            } else {
                var s = slots[k];
                clueEl.textContent = s.number + ' ' + (s.across ? 'poziomo' : 'pionowo') + ': '
                    + clues[k] + ' (' + letters(s.length) + ')';
            }
        }

        function complete() {
            for (var c = 0; c < n; c++) {
                if (grid.cells[c] === S.WHITE && !right(c)) {
                    return false;
                }
            }
            return true;
        }

        function finished() {
            if (!solved && complete()) {
                solved = true;
                say('brawo! ' + name + ' rozwiązana' + (mark.some(function (m) { return m === 'shown'; }) ? ' (z podpowiedziami)' : ''));
            }
        }

        function type(ch) {
            if (cursor < 0 || !/^\p{L}$/u.test(ch)) {
                return;
            }
            var up = ch.toUpperCase();
            // the letters shown at the start of a jolka stay as they are
            if (!given[cursor]) {
                typed[cursor] = Array.from(up).length === 1 ? up : ch;
                mark[cursor] = '';
            }
            var s = slots[currentSlot()];
            var p = s.cells.indexOf(cursor);
            if (p < s.cells.length - 1) {
                cursor = s.cells[p + 1];
            }
            select(cursor, s.across);
            finished();
        }

        // the next white cell from c in direction (dx, dy), over black cells
        // -1 at the edge
        function step(c, dx, dy) {
            var x = c % cols, y = Math.floor(c / cols);
            for (;;) {
                x += dx;
                y += dy;
                if (x < 0 || y < 0 || x >= cols || y >= grid.rows) {
                    return -1;
                }
                if (grid.cells[y * cols + x] === S.WHITE) {
                    return y * cols + x;
                }
            }
        }

        input.addEventListener('input', function () {
            var chars = Array.from(input.value);
            input.value = '';
            chars.forEach(type);
        });

        input.addEventListener('keydown', function (event) {
            if (cursor < 0) {
                return;
            }
            var k = event.key;
            var s = slots[currentSlot()];
            var p = s.cells.indexOf(cursor);
            if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') {
                var flag = k === 'ArrowLeft' || k === 'ArrowRight';
                var d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k];
                var to = flag === across || slotAt(cursor, flag) === undefined ? step(cursor, d[0], d[1]) : cursor;
                select(to < 0 ? cursor : to, flag);
            } else if (k === 'Backspace') {
                if ((!typed[cursor] || given[cursor]) && p > 0) {
                    cursor = s.cells[p - 1];
                }
                if (!given[cursor]) {
                    typed[cursor] = '';
                    mark[cursor] = '';
                }
                select(cursor, s.across);
            } else if (k === 'Delete') {
                if (!given[cursor]) {
                    typed[cursor] = '';
                    mark[cursor] = '';
                }
                paint();
            } else if (k === ' ') {
                select(cursor, !across);
            } else if (k === 'Tab') {
                var at = order.indexOf(currentSlot());
                var next = slots[order[(at + (event.shiftKey ? order.length - 1 : 1)) % order.length]];
                select(next.cells.filter(function (x) { return !typed[x]; })[0] || next.cells[0], next.across);
            } else {
                return;
            }
            event.preventDefault();
        });

        gridEl.addEventListener('pointerdown', function (event) {
            var el = event.target.closest('.cw_cell');
            if (!el || el.dataset.c === undefined) {
                return;
            }
            event.preventDefault();   // the focus stays in the letter field
            var c = Number(el.dataset.c);
            select(c, c === cursor ? !across : across);
        });

        box.querySelector('.cw_lists').addEventListener('click', function (event) {
            var li = event.target.closest('li');
            if (!li) {
                return;
            }
            if (jolka) {   // crossed out when used (or back)
                li.classList.toggle('cw_done');
                return;
            }
            var s = slots[Number(li.dataset.k)];
            select(s.cells.filter(function (x) { return !typed[x]; })[0] || s.cells[0], s.across);
        });

        box.querySelector('.cw_buttons').addEventListener('click', function (event) {
            var what = event.target.dataset && event.target.dataset.do;
            var c;
            if (what === 'new') {
                again();
                return;
            }
            if (what === 'check') {
                var wrong = 0, empty = 0;
                for (c = 0; c < n; c++) {
                    if (grid.cells[c] !== S.WHITE) {
                        continue;
                    }
                    if (!typed[c]) {
                        empty++;
                    } else if (!right(c)) {
                        mark[c] = 'wrong';
                        wrong++;
                    }
                }
                say(wrong || empty ? 'błędnych liter: ' + wrong + ' (zaznaczone na czerwono), pustych pól: ' + empty
                    : 'brawo! ' + name + ' rozwiązana');
                solved = !wrong && !empty;
            } else if (what === 'letter') {
                if (cursor < 0) {
                    say('najpierw kliknij pole, którego literę pokazać');
                    return;
                }
                if (!given[cursor]) {
                    typed[cursor] = answer[cursor].toUpperCase();
                    mark[cursor] = 'shown';
                }
                finished();
            } else if (what === 'solution') {
                for (c = 0; c < n; c++) {
                    if (grid.cells[c] === S.WHITE && !right(c)) {
                        typed[c] = answer[c].toUpperCase();
                        mark[c] = 'shown';
                    }
                }
                Object.keys(items).forEach(function (key) {
                    var w = db.word[words[Number(key)]];
                    items[key].lastChild.textContent = jolka ? ' (' + w + ')' : ' – ' + w;
                });
                solved = true;
                say('rozwiązanie: litery dopisane przez program są szare');
            } else if (what === 'clear') {
                for (c = 0; c < n; c++) {
                    typed[c] = given[c] ? typed[c] : '';
                }
                mark.fill('');
                solved = false;
                Object.keys(items).forEach(function (key) {
                    items[key].lastChild.textContent = '';
                    items[key].classList.remove('cw_done');
                });
                say(name + ' wyczyszczona');
            } else {
                return;
            }
            paint();
            if (cursor >= 0) {
                input.focus({ preventScroll: true });
            }
        });

        paint();
        var white = grid.cells.filter(function (v) { return v === S.WHITE; }).length;
        // one thing per line (the page shows the line breaks)
        var size = name + ' ' + grid.rows + ' × ' + cols + ' (' + plural(slots.length, 'hasło', 'hasła', 'haseł') + ', '
            + plural(white, 'pole', 'pola', 'pól') + ')';
        say((jolka
            ? [size, 'określenia są w kolejności przypadkowej (kliknięcie skreśla określenie)',
                'kliknij pole i wpisuj litery, spacja albo ponowne kliknięcie zmienia kierunek']
            : [size, 'kliknij pole albo określenie i wpisuj litery',
                'spacja albo ponowne kliknięcie zmienia kierunek, tabulator przechodzi do następnego hasła']).join('\n'));
    }

    global.EDiagramCrossword = {
        start: start,
        clueText: clueText,
        clueOptions: clueOptions,
        diagrams: diagrams
    };
})(window);
