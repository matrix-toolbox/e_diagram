/*
 * e-diagram: diagram constructor with a solver (successor of e_diagram_constructor.php and e_diagram_constructor_automatic.php)
 *
 * mode "kształt": a click cycles a cell outside --> white --> black, dragging paints
 * mode "litery": click a cell and type; letters are fixed for the solver (e_diagram_solver.js),
 *                which fills the remaining white cells with words from the database
 * mode "kropki": a click puts or removes a dot (similarly for "krokiewki" and "kolorowe pole")
 *
 * nothing is kept between visits: reloading the page starts a new diagram
 *
 */
(function () {
    'use strict';

    var DB = window.EDiagramDB;
    var S = window.EDiagramSolver;
    var OLD_STORE = 'e_diagram_constructor'; // used by earlier versions to keep the diagram
    var MIN = 2;
    var MAX = 30;
    // rozrywka 12 (1714), diagram nr 61 (Ryszarda Sawa-Sumera): the 2023 solver's test diagram
    var EXAMPLE = ['---e-#-#-', 'u#a#---y-', '----o#ą#-', '-#-#----a'];

    var $ = function (id) { return document.getElementById(id); };
    var gridEl = $('grid');
    var input = $('grid_input');
    var prompter = $('prompter');
    var status = $('solver_status');
    var clues = $('clues');
    var colsEl = $('cols');
    var rowsEl = $('rows');
    var numberingEl = $('numbering');
    var solveButton = $('solve');
    var nextButton = $('next');
    var stopButton = $('stop');
    var clearButton = $('clear_solution');
    var revealedLabelEl = $('revealed_label');
    var revealedText = $('revealed_text');

    var d = blank(13, 9);      // the diagram: cells 0 outside, 1 white, 2 black; fixed letters; dots, coloured fields, krokiewki; bars
    var solution = [];         // letters filled in by the solver
    var solvedWords = null;    // database index of the word of each slot (last solution)
    var cellEls = [];
    var mode = 'shape';
    var cursor = -1;
    var across = true;
    var painting = null;
    var db = null;
    var search = null;
    var running = false;
    var found = 0;
    var spent = 0;

    function blank(cols, rows) {
        var n = cols * rows;
        return {
            cols: cols, rows: rows,
            cells: new Array(n).fill(S.OUTSIDE),
            letters: new Array(n).fill(''),
            dots: new Array(n).fill(0),
            shades: new Array(n).fill(0),   // coloured field
            corners: new Array(n).fill(0),  // krokiewka: top and left side of a small square in the top-left corner
            bars: new Array(n).fill(0)      // bar between fields: 1 on the right side, 2 on the bottom side (see e_diagram_solver.js)
        };
    }

    // marks of white fields, one per mode
    var MARKS = { dots: 'dots', shade: 'shades', corner: 'corners' };

    function isEmpty() {
        return d.cells.every(function (c) { return c === S.OUTSIDE; });
    }

    function resize(cols, rows) {
        var n = blank(cols, rows);
        for (var y = 0; y < Math.min(rows, d.rows); y++) {
            for (var x = 0; x < Math.min(cols, d.cols); x++) {
                n.cells[y * cols + x] = d.cells[y * d.cols + x];
                n.letters[y * cols + x] = d.letters[y * d.cols + x];
                n.dots[y * cols + x] = d.dots[y * d.cols + x];
                n.shades[y * cols + x] = d.shades[y * d.cols + x];
                n.corners[y * cols + x] = d.corners[y * d.cols + x];
                n.bars[y * cols + x] = d.bars[y * d.cols + x];
            }
        }
        d = n;
        cleanBars();
    }

    // a bar stays only between two white fields
    function cleanBars() {
        for (var i = 0; i < d.cells.length; i++) {
            var x = i % d.cols;
            var white = d.cells[i] === S.WHITE;
            if (!white || x + 1 >= d.cols || d.cells[i + 1] !== S.WHITE) {
                d.bars[i] &= ~1;
            }
            if (!white || i + d.cols >= d.cells.length || d.cells[i + d.cols] !== S.WHITE) {
                d.bars[i] &= ~2;
            }
        }
    }

    function fromRows(rows) {
        var n = blank(Array.from(rows[0]).length, rows.length);
        rows.forEach(function (row, y) {
            Array.from(row).forEach(function (ch, x) {
                var i = y * n.cols + x;
                n.cells[i] = ch === '.' ? S.OUTSIDE : ch === '#' ? S.BLACK : S.WHITE;
                n.letters[i] = '.#-'.indexOf(ch) >= 0 ? '' : ch.toUpperCase();
            });
        });
        return n;
    }

    // drawing

    function build() {
        gridEl.style.setProperty('--cols', d.cols);
        var html = '';
        for (var i = 0; i < d.cells.length; i++) {
            html += '<div class="cell" data-i="' + i + '"><span class="num"></span><span class="corner"></span><span class="ch"></span></div>';
        }
        gridEl.innerHTML = html;
        cellEls = Array.from(gridEl.children);
        colsEl.value = d.cols;
        rowsEl.value = d.rows;
    }

    function cursorWord(slots) {
        if (cursor < 0) {
            return null;
        }
        var inSlots = slots.filter(function (s) { return s.cells.indexOf(cursor) >= 0; });
        return inSlots.filter(function (s) { return s.across === across; })[0] || inSlots[0] || null;
    }

    function paint() {
        var lay = S.layout(d);
        var word = cursorWord(lay.slots);
        var inWord = new Set(word ? word.cells : []);
        var numbers = numberingEl.checked;
        for (var i = 0; i < cellEls.length; i++) {
            var c = d.cells[i];
            var el = cellEls[i];
            var letter = d.letters[i] || solution[i] || '';
            el.className = 'cell' + (c === S.WHITE ? ' white' : c === S.BLACK ? ' black' : '')
                + (c === S.WHITE && d.dots[i] ? ' dot' : '')
                + (c === S.WHITE && d.shades[i] ? ' shade' : '')
                + (c === S.WHITE && d.corners[i] ? ' corner' : '')
                + (d.bars[i] & 1 ? ' bar_r' : '')
                + (d.bars[i] & 2 ? ' bar_b' : '')
                + (i % d.cols > 0 && d.bars[i - 1] & 1 ? ' bar_l' : '')
                + (i >= d.cols && d.bars[i - d.cols] & 2 ? ' bar_t' : '')
                + (inWord.has(i) && mode === 'letters' ? ' word' : '')
                + (i === cursor && mode === 'letters' ? ' cursor' : '')
                + (d.letters[i] ? ' fixed' : '');
            el.firstChild.textContent = numbers && lay.numbers[i] ? lay.numbers[i] : '';
            el.lastChild.textContent = c === S.WHITE ? letter : '';
        }
        if (cursor >= 0) {
            input.style.left = cellEls[cursor].offsetLeft + 'px';
            input.style.top = cellEls[cursor].offsetTop + 'px';
        }
        help(lay);
        revealedLabel();
    }

    // "ujawniono wszystkie litery ...": the option's label names the letters typed in the diagram
    // (case and foreign accents aside, as the solver compares them)
    function revealedLabel() {
        var seen = new Set();
        for (var i = 0; i < d.letters.length; i++) {
            if (d.cells[i] === S.WHITE && d.letters[i]) {
                seen.add(DB.foldChar(d.letters[i]).toUpperCase());
            }
        }
        var letters = Array.from(seen).sort(function (a, b) { return a.localeCompare(b, 'pl'); });
        revealedText.textContent = letters.length ? 'ujawniono wszystkie litery: ' + letters.join(', ')
            : 'ujawniono wszystkie wpisane litery (w diagramie nie ma teraz żadnej)';
        revealedLabelEl.classList.toggle('dim', !letters.length);
    }

    function help(lay) {
        var count = lay.slots.length;
        var words = count ? 'słów w diagramie: ' + count : 'brak słów (słowo to co najmniej dwa białe pola obok siebie)';
        prompter.textContent = ({
            shape: 'kliknij pole: puste → białe → czarne, lub przeciągnij, aby utworzyć ciąg danych pól | ',
            letters: 'kliknij pole i pisz (kierunek ' + (across ? '→' : '↓') + ') | ',
            dots: 'kliknij białe pole, aby postawić albo usunąć kropkę | ',
            shade: 'kliknij białe pole, aby je pokolorować albo usunąć kolor | ',
            corner: 'kliknij białe pole, aby postawić albo usunąć krokiewkę | ',
            bars: 'kliknij przy krawędzi między dwoma białymi polami, aby postawić albo usunąć kreskę podziału | '
        })[mode] + words;
    }

    // editing

    function changed() {
        forgetSolution();
        paint();
    }

    function setCell(i, state) {
        d.cells[i] = state;
        if (state !== S.WHITE) {
            d.letters[i] = '';
            d.dots[i] = 0;
            d.shades[i] = 0;
            d.corners[i] = 0;
            cleanBars();
        }
    }

    // podział: a click near an edge between two white fields puts a bar there or takes it away
    function toggleBar(i, event) {
        var r = cellEls[i].getBoundingClientRect();
        var fx = (event.clientX - r.left) / r.width;
        var fy = (event.clientY - r.top) / r.height;
        var edge = [[fx, -1, 0], [1 - fx, 1, 0], [fy, 0, -1], [1 - fy, 0, 1]].sort(function (a, b) { return a[0] - b[0]; })[0];
        var x = i % d.cols + edge[1];
        var y = Math.floor(i / d.cols) + edge[2];
        var j = y * d.cols + x;
        if (d.cells[i] !== S.WHITE || x < 0 || y < 0 || x >= d.cols || y >= d.rows || d.cells[j] !== S.WHITE) {
            return;
        }
        d.bars[Math.min(i, j)] ^= edge[1] ? 1 : 2;
        changed();
    }

    function cellAt(event) {
        var el = document.elementFromPoint(event.clientX, event.clientY);
        el = el && el.closest ? el.closest('.cell') : null;
        return el && gridEl.contains(el) ? Number(el.dataset.i) : -1;
    }

    gridEl.addEventListener('pointerdown', function (event) {
        if (event.button === 2) {   // right click: the cell becomes black (in every mode)
            var b = cellAt(event);
            if (b >= 0) {
                event.preventDefault();
                if (d.cells[b] !== S.BLACK) {
                    setCell(b, S.BLACK);
                    changed();
                }
            }
            return;
        }
        if (event.button > 0) {
            return;
        }
        var i = cellAt(event);
        if (i < 0) {
            return;
        }
        event.preventDefault();
        if (mode === 'shape') {
            painting = (d.cells[i] + 1) % 3;
            setCell(i, painting);
            changed();
        } else if (MARKS[mode]) {
            if (d.cells[i] === S.WHITE) {
                var marks = d[MARKS[mode]];
                marks[i] = marks[i] ? 0 : 1;
                paint();
            }
        } else if (mode === 'bars') {
            toggleBar(i, event);
        } else {
            if (i === cursor) {
                across = !across;
            }
            cursor = i;
            paint();
            input.focus({ preventScroll: true });
        }
    });

    // no context menu over the grid: the right button makes black cells
    gridEl.addEventListener('contextmenu', function (event) {
        event.preventDefault();
    });

    gridEl.addEventListener('pointermove', function (event) {
        if (painting === null) {
            return;
        }
        var i = cellAt(event);
        if (i >= 0 && d.cells[i] !== painting) {
            setCell(i, painting);
            changed();
        }
    });

    ['pointerup', 'pointercancel'].forEach(function (type) {
        window.addEventListener(type, function () {
            painting = null;
        });
    });

    function move(dx, dy) {
        var x = cursor % d.cols + dx;
        var y = Math.floor(cursor / d.cols) + dy;
        if (x >= 0 && y >= 0 && x < d.cols && y < d.rows) {
            cursor = y * d.cols + x;
        }
    }

    function forward(sign) {
        move(across ? sign : 0, across ? 0 : sign);
    }

    function type(ch) {
        if (cursor < 0) {
            return;
        }
        if (ch === ' ') {
            across = !across;
            paint();
            return;
        }
        if (!/^[\p{L}\p{N}]$/u.test(ch)) {
            return;
        }
        var up = ch.toUpperCase();
        d.cells[cursor] = S.WHITE;
        d.letters[cursor] = Array.from(up).length === 1 ? up : ch;
        forward(1);
        changed();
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
        var handled = true;
        switch (event.key) {
        case 'ArrowLeft': across = true; move(-1, 0); paint(); break;
        case 'ArrowRight': across = true; move(1, 0); paint(); break;
        case 'ArrowUp': across = false; move(0, -1); paint(); break;
        case 'ArrowDown': across = false; move(0, 1); paint(); break;
        case 'Enter': across = !across; paint(); break;
        case 'Backspace':
            if (!d.letters[cursor]) {
                forward(-1);
            }
            d.letters[cursor] = '';
            changed();
            break;
        case 'Delete': d.letters[cursor] = ''; changed(); break;
        case 'Escape': cursor = -1; input.blur(); paint(); break;
        default: handled = false;
        }
        if (handled) {
            event.preventDefault();
        }
    });

    input.addEventListener('focus', function () {
        if (cursor < 0) {
            setMode('letters');
            cursor = 0;
            paint();
        }
    });

    function setMode(m) {
        mode = m;
        document.querySelector('input[name="mode"][value="' + m + '"]').checked = true;
        gridEl.classList.toggle('shape', m === 'shape');
        if (m !== 'letters') {
            cursor = -1;
            input.blur();
        }
        paint();
    }

    document.querySelectorAll('input[name="mode"]').forEach(function (radio) {
        radio.addEventListener('change', function () {
            setMode(radio.value);
        });
    });

    function setSize() {
        var cols = Math.min(MAX, Math.max(MIN, parseInt(colsEl.value, 10) || d.cols));
        var rows = Math.min(MAX, Math.max(MIN, parseInt(rowsEl.value, 10) || d.rows));
        if (cols !== d.cols || rows !== d.rows) {
            resize(cols, rows);
            cursor = -1;
            build();
            changed();
        }
        colsEl.value = d.cols;
        rowsEl.value = d.rows;
    }

    colsEl.addEventListener('change', setSize);
    rowsEl.addEventListener('change', setSize);
    $('layout_form').addEventListener('submit', function (event) {
        event.preventDefault();
        setSize();
    });
    numberingEl.addEventListener('change', paint);

    function replace(next, question) {
        if (!isEmpty() && !window.confirm(question)) {
            return;
        }
        d = next;
        cursor = -1;
        build();
        changed();
    }

    $('new_diagram').addEventListener('click', function () {
        replace(blank(d.cols, d.rows), 'Wyczyścić diagram?');
    });

    $('example').addEventListener('click', function () {
        replace(fromRows(EXAMPLE), 'Zastąpić diagram przykładem?');
    });

    // solver

    function setStatus(text, problem) {
        status.textContent = text;
        status.classList.toggle('problem', !!problem);
    }

    function buttons() {
        solveButton.disabled = !db || running;
        stopButton.disabled = !running;
        nextButton.disabled = running || !search || !found || search.done;
        clearButton.disabled = running || !solution.some(Boolean);
    }

    function stats() {
        return 'sprawdzonych słów: ' + search.steps + ', ' + (spent / 1000).toFixed(1) + ' s' + given()
            + (search.revealed.length ? '; bez liter ' + search.revealed.join(', ') + ' w pustych polach' : '');
    }

    // slots typed in whole whose words are not in the database: the solver takes them as they are
    function given() {
        return search.given.length ? '; spoza bazy: ' + search.given.map(function (k) {
            var s = search.slots[k];
            return s.cells.map(function (c) { return d.letters[c]; }).join('') + ' (' + s.number + ' ' + (s.across ? 'poziomo' : 'pionowo') + ')';
        }).join(', ') : '';
    }

    function forgetSolution() {
        running = false;
        search = null;
        found = 0;
        solvedWords = null;
        if (solution.some(Boolean) || clues.innerHTML) {
            solution = [];
            clues.innerHTML = '';
        }
        setStatus('');
        buttons();
    }

    function options() {
        return {
            categories: Array.from(document.querySelectorAll('input[name="category"]:checked'), function (c) {
                return Number(c.value);
            }),
            described: $('described').checked,
            random: $('random').checked,
            revealedAll: $('revealed_all').checked
        };
    }

    function escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function showSolution() {
        var words = search.words();
        solution = new Array(d.cells.length).fill('');
        solvedWords = new Map();
        var lists = { true: [], false: [] };
        search.slots.forEach(function (s, k) {
            var i = words[k];
            if (i < 0) {
                // typed in whole, not in the database: the letters are already in the grid
                lists[s.across].push({ n: s.number, word: s.cells.map(function (c) { return d.letters[c]; }).join('').toLowerCase(),
                                       description: '', given: true });
                return;
            }
            var chars = Array.from(db.word[i]);
            s.cells.forEach(function (cell, p) {
                var up = chars[p].toUpperCase();
                solution[cell] = Array.from(up).length === 1 ? up : chars[p];
            });
            solvedWords.set(s.cells.join(','), i);
            lists[s.across].push({ n: s.number, word: db.word[i], description: db.description[i] });
        });
        clues.innerHTML = [['poziomo', lists.true], ['pionowo', lists.false]].map(function (part) {
            if (!part[1].length) {
                return '';
            }
            part[1].sort(function (a, b) { return a.n - b.n; });
            return '<section><h3>' + part[0] + '</h3><ol>' + part[1].map(function (c) {
                return '<li><span class="n">' + c.n + '.</span> <span class="w' + (c.given ? ' given' : '') + '">' + escapeHtml(c.word) + '</span> &ndash; '
                    + (c.description ? escapeHtml(c.description)
                        : '<span class="dim">' + (c.given ? 'spoza bazy' : 'brak opisu') + '</span>') + '</li>';
            }).join('') + '</ol></section>';
        }).join('');
        paint();
    }

    function tick() {
        if (!running || !search) {
            return;
        }
        var t0 = performance.now();
        var state = search.next(40);
        spent += performance.now() - t0;
        if (state === 'solution') {
            running = false;
            found++;
            showSolution();
            setStatus('rozwiązanie nr ' + found + ' (' + stats() + ')');
        } else if (state === 'done') {
            running = false;
            setStatus(found ? 'nie ma więcej rozwiązań (' + stats() + ')'
                : 'diagramu nie da się wypełnić wybranymi słowami (' + stats() + ')', !found);
        } else {
            setStatus('szukam... (' + stats() + ')');
            setTimeout(tick, 0);
        }
        buttons();
    }

    $('solver_form').addEventListener('submit', function (event) {
        event.preventDefault();
        if (!db) {
            return;
        }
        var opts = options();
        forgetSolution();
        paint();
        if (!opts.categories.length) {
            setStatus('zaznacz co najmniej jedną grupę słów', true);
            return;
        }
        search = S.create(db, d, opts);
        if (!search.ok) {
            setStatus(search.message, true);
            search = null;
            buttons();
            return;
        }
        spent = 0;
        running = true;
        tick();
    });

    nextButton.addEventListener('click', function () {
        if (search && !search.done) {
            running = true;
            tick();
        }
    });

    stopButton.addEventListener('click', function () {
        running = false;
        setStatus('zatrzymano (' + stats() + ')');
        buttons();
    });

    clearButton.addEventListener('click', function () {
        forgetSolution();
        paint();
    });

    // saving as a file

    function pad(n) {
        return (n < 10 ? '0' : '') + n;
    }

    // local time as YYYYMMDDTHHmmss
    function stamp(t) {
        return t.getFullYear() + pad(t.getMonth() + 1) + pad(t.getDate()) + 'T'
            + pad(t.getHours()) + pad(t.getMinutes()) + pad(t.getSeconds());
    }

    // local date as YYYY-MM-DD (under the title)
    function day(t) {
        return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate());
    }

    // rows with anything but spaces
    function used(rows) {
        return rows.some(function (r) { return r.trim(); });
    }

    // "...", one string per row, as in e_diagram_NNNN.html
    function rowsLiteral(rows) {
        return '"' + rows.join('" +\n"') + '";';
    }

    function sentence(description) {
        var s = description.trim();
        return s ? s + (/[.!?…]$/.test(s) ? '' : '.') : '&hellip;';
    }

    // words of the diagram with their descriptions (complete words only)
    function clueList(lay) {
        var list = [];
        lay.slots.forEach(function (s) {
            var letters = s.cells.map(function (c) { return d.letters[c] || solution[c] || ''; });
            if (letters.some(function (l) { return !l; })) {
                return;
            }
            var text = letters.join('');
            var index = solvedWords && solvedWords.has(s.cells.join(',')) ? solvedWords.get(s.cells.join(',')) : -1;
            if (index < 0 && db) {
                var entries = db.byWord(text);
                index = entries.filter(function (i) { return db.description[i]; })[0];
                if (index === undefined) {
                    index = entries.length ? entries[0] : -1;
                }
            }
            list.push({
                number: s.number,
                across: s.across,
                word: index >= 0 ? db.word[index] : text.toLowerCase(),
                description: index >= 0 ? db.description[index] : ''
            });
        });
        return list;
    }

    function clueHtml(item, numbered) {
        return '<li' + (numbered ? ' value="' + item.number + '"' : '') + '>'
            + (item.description ? escapeHtml(sentence(item.description)) : sentence('')) + ' ('
            + escapeHtml(item.word) + ')</li>';
    }

    function paragraphs(text) {
        return text.trim().split(/\n\s*\n/).map(function (p) {
            return '<p>' + p.trim() + '</p>';
        }).join('\n');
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

    // the diagram as a page in black and white
    // the page's main colour (not the contrast theme's) as #rrggbb
    // and a light tint of it for the coloured fields
    function pageColours() {
        var root = document.documentElement;
        var contrast = root.classList.contains('contrast');
        root.classList.remove('contrast');
        var main = getComputedStyle(root).getPropertyValue('--main').trim();
        if (contrast) {
            root.classList.add('contrast');
        }
        // a canvas turns any CSS colour (e.g. oklch) into red, green and blue
        var ctx = document.createElement('canvas').getContext('2d');
        ctx.fillStyle = '#000000';
        ctx.fillStyle = main;
        ctx.fillRect(0, 0, 1, 1);
        var px = ctx.getImageData(0, 0, 1, 1).data;
        var hex = function (mix) {
            return '#' + [0, 1, 2].map(function (k) {
                return ('0' + Math.round(px[k] * mix + 255 * (1 - mix)).toString(16)).slice(-2);
            }).join('');
        };
        return { ink: hex(1), tint: hex(0.35) };
    }

    // colours: null --> black and grey (as always)
    // or {ink, tint} from pageColours()
    function exportPage(now, colours) {
        var lay = S.layout(d);
        var numbered = numberingEl.checked;
        var x0 = d.cols, y0 = d.rows, x1 = -1, y1 = -1;
        for (var i = 0; i < d.cells.length; i++) {
            if (d.cells[i] !== S.OUTSIDE) {
                var x = i % d.cols;
                var y = Math.floor(i / d.cols);
                x0 = Math.min(x0, x); y0 = Math.min(y0, y);
                x1 = Math.max(x1, x); y1 = Math.max(y1, y);
            }
        }
        if (x1 < 0) {
            return null;
        }
        var xm = x1 - x0 + 1;
        var ym = y1 - y0 + 1;
        var diagram = [];
        var dots = [];
        var numbers = [];
        var shades = [];
        var corners = [];
        var bars = [];
        for (var yy = y0; yy <= y1; yy++) {
            var a = '';
            var b = '';
            var c = '';
            var e = '';
            var f = '';
            var g = '';
            for (var xx = x0; xx <= x1; xx++) {
                var k = yy * d.cols + xx;
                var state = d.cells[k];
                a += state === S.OUTSIDE ? '.' : state === S.BLACK ? ' ' : (d.letters[k] || solution[k] || '-');
                b += state === S.WHITE && d.dots[k] ? '*' : ' ';
                c += numbered && lay.numbers[k] ? '*' : ' ';
                e += state === S.WHITE && d.shades[k] ? '*' : ' ';
                f += state === S.WHITE && d.corners[k] ? '*' : ' ';
                g += ' |_+'.charAt(d.bars[k] & 3);
            }
            diagram.push(a);
            dots.push(b);
            numbers.push(c);
            shades.push(e);
            corners.push(f);
            bars.push(g);
        }

        var t = $('text_title').value.trim() || 'krzyżówka';
        var intro = $('text_intro').value;
        var answer = $('text_answer').value.trim();
        var notes = $('text_notes').value;
        var items = clueList(lay);
        var clueSection;
        if (numbered) {
            clueSection = [true, false].map(function (dir) {
                var part = items.filter(function (it) { return it.across === dir; })
                    .sort(function (p, q) { return p.number - q.number; });
                if (!part.length) {
                    return '';
                }
                return '<p><strong>' + (dir ? 'poziomo:' : 'pionowo:') + '</strong>'
                    + (dir ? ' (w nawiasach podano rozwiązanie)' : '') + '</p>\n<ol>\n'
                    + part.map(function (it) { return clueHtml(it, true); }).join('\n') + '\n</ol>\n';
            }).join('');
        } else {
            clueSection = items.length ? '<p><strong>W kolejności przypadkowej:</strong> (w nawiasach podano rozwiązanie)</p>\n<ul>\n'
                + shuffle(items).map(function (it) { return clueHtml(it, false); }).join('\n') + '\n</ul>\n' : '';
        }

        var html = '<!DOCTYPE html>\n<meta charset="UTF-8">\n<title>diagram</title>\n\n'
            + '<h1>' + escapeHtml(t) + '</h1>\n'
            + '<p>' + day(now) + '</p>\n\n'
            + (intro.trim() ? paragraphs(intro) + '\n\n' : '')
            + '<canvas id="diagram" width="' + (xm * 33 + 4) + '" height="' + (ym * 33 + 4)
            + '" style="border:1px solid ' + (colours ? colours.ink : '#000000')
            + ';">your browser does not support the HTML5 canvas tag!</canvas>\n\n'
            + '<script>\n'
            + 'var timestamp = "' + stamp(now) + '";\n'
            + 'var xm = ' + xm + ';\n'
            + 'var ym = ' + ym + ';\n'
            + 'var diagram = // " " black field, "." outside the diagram, "-" empty field\n' + rowsLiteral(diagram) + '\n\n'
            + 'var diagram_dots =\n' + rowsLiteral(dots) + '\n\n'
            + 'var diagram_numbers = // OF COURSE it could be done automatically, but sometimes one needs only a part of numbering!\n'
            + rowsLiteral(numbers) + '\n\n'
            + (used(shades) ? 'var diagram_shades = // coloured fields (grey)\n' + rowsLiteral(shades) + '\n\n' : '')
            + (used(corners) ? 'var diagram_corners = // krokiewki (top and left side of a small square)\n' + rowsLiteral(corners) + '\n\n' : '')
            + (used(bars) ? 'var diagram_bars = // bars between fields: "|" right side, "_" bottom side, "+" both\n' + rowsLiteral(bars) + '\n\n' : '')
            + (colours ? DRAWING.split('#000000').join(colours.ink).split('#d0d0d0').join(colours.tint) : DRAWING)
            + '</script>\n\n'
            + clueSection
            + (answer ? '\n<hr>\n\n<p>Rozwiązanie: ' + answer + '</p>\n' : '')
            + (notes.trim() ? '\n<hr>\n<p><strong>Uwaga.</strong></p>\n' + paragraphs(notes) + '\n' : '');
        return { name: 'e_diagram_' + stamp(now) + '.html', html: html };
    }

    // drawing code of the saved page
    var DRAWING = [
        'var p = 3;',
        'var c = document.getElementById("diagram");',
        'var context = c.getContext("2d");',
        '',
        'context.lineWidth = "2";',
        'context.strokeStyle = "#000000";',
        'context.fillStyle = "#000000";',
        '',
        'next_number = 1;',
        '',
        'for (var t = 1; t <= ym; t++) {',
        '    for (var i = 0; i < xm; i++) {',
        '        var offset = i + (t - 1) * xm;',
        '        var c = diagram[offset];',
        '        if (c == ".") { // outside the diagram',
        '            continue;',
        '        }',
        '        context.strokeRect(2+i*30+p*i, 2+(t-1)*30+p*(t-1), 30+p, 30+p); // grid',
        '        if (typeof diagram_shades != "undefined" && diagram_shades[offset] == "*") { // coloured fields',
        '            context.fillStyle = "#d0d0d0";',
        '            context.fillRect(p+i*30+p*i+2, p+(t-1)*30+p*(t-1)+2,  27,  27);',
        '            context.fillStyle = "#000000";',
        '        }',
        '        var corner = typeof diagram_corners != "undefined" && diagram_corners[offset] == "*";',
        '        if (corner) { // krokiewka: top and left side of a small square',
        '            context.beginPath();',
        '            context.moveTo(6+i*30+p*i, 17+(t-1)*30+p*(t-1));',
        '            context.lineTo(6+i*30+p*i, 6+(t-1)*30+p*(t-1));',
        '            context.lineTo(17+i*30+p*i, 6+(t-1)*30+p*(t-1));',
        '            context.stroke();',
        '        }',
        '        var n = diagram_numbers[offset];',
        '        if (n == "*") { // numbers (inside a krokiewka if there is one)',
        '           context.font = "10px Arial";',
        '           context.fillText(next_number++, (corner ? 9 : 4)+i*30+p*i, (corner ? -16 : -20)+t*30+p*t);',
        '        }',
        '        if (c == " ") { // black fields',
        '            context.fillRect(p+i*30+p*i+2, p+(t-1)*30+p*(t-1)+2,  27,  27);',
        '        } else if (c != "-") { // characters',
        '            context.font = "13px Monospace";',
        '            context.fillText(c, 15+i*30+p*i, -9+t*30+p*t);',
        '        }',
        '        var dot = diagram_dots[offset];',
        '        if (dot == "*") { // dots',
        '            context.beginPath();',
        '            context.arc(29+i*30+p*i, -4+t*30+p*t, 2, 0, 2*Math.PI);',
        '            context.fill();',
        '            context.stroke();',
        '        }',
        '    }',
        '}',
        '',
        'if (typeof diagram_bars != "undefined") { // bars between fields',
        '    context.lineWidth = "4";',
        '    for (var t = 1; t <= ym; t++) {',
        '        for (var i = 0; i < xm; i++) {',
        '            var bar = diagram_bars[i + (t - 1) * xm];',
        '            if (bar == "|" || bar == "+") {',
        '                context.beginPath();',
        '                context.moveTo(2+(i+1)*30+p*(i+1), 2+(t-1)*30+p*(t-1));',
        '                context.lineTo(2+(i+1)*30+p*(i+1), 2+t*30+p*t);',
        '                context.stroke();',
        '            }',
        '            if (bar == "_" || bar == "+") {',
        '                context.beginPath();',
        '                context.moveTo(2+i*30+p*i, 2+t*30+p*t);',
        '                context.lineTo(2+(i+1)*30+p*(i+1), 2+t*30+p*t);',
        '                context.stroke();',
        '            }',
        '        }',
        '    }',
        '}',
        ''
    ].join('\n') + '\n';

    $('save_file').addEventListener('click', function () {
        var page = exportPage(new Date(), $('save_colour').checked ? pageColours() : null);
        if (!page) {
            $('save_status').textContent = 'diagram jest pusty';
            return;
        }
        var url = URL.createObjectURL(new Blob([page.html], { type: 'text/html' }));
        var link = document.createElement('a');
        link.href = url;
        link.download = page.name;
        document.body.appendChild(link);
        link.click();
        setTimeout(function () {
            URL.revokeObjectURL(url);
            link.remove();
        }, 1000);
        $('save_status').textContent = 'zapisano: ' + page.name;
    });

    // start

    // a reload starts afresh: default settings, empty fields (browsers would otherwise restore form values)
    // nothing is left from earlier versions
    try {
        localStorage.removeItem(OLD_STORE);
    } catch (e) {
        // storage is disabled
    }
    $('layout_form').reset();
    $('solver_form').reset();
    document.querySelectorAll('.save input[type="text"], .save textarea').forEach(function (field) {
        field.value = '';
    });
    $('save_colour').checked = false;
    if (/^#przyklad\b/.test(location.hash)) {
        d = fromRows(EXAMPLE);
        history.replaceState(null, '', location.pathname + location.search);
    }
    build();
    setMode('shape');
    buttons();
    setStatus('wczytywanie bazy słów...');
    DB.load().then(function (loaded) {
        db = loaded;
        setStatus('');
        buttons();
    }, function (error) {
        setStatus('nie udało się wczytać bazy danych: ' + error.message, true);
    });
})();
