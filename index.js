/*
 * e-diagram: crossword helper (client-side rewrite of the former index.php)
 *
 * every search runs in the browser on the word list from e_diagram_words.js (see e_diagram_db.js)
 * so the page works both from a web server and opened straight from disk
 *
 * the current search is kept in the address (#maska=--a--&sylaby=2, #anagramy=..., #synonimy=..., #info)
 * so results can be bookmarked and the back button works
 *
 */
(function () {
    'use strict';

    var DB = window.EDiagramDB;

    var LATIN_NOTE = ' znaków, np. <code>--a--</code> &rarr; maska musi mieć minimum jedną literę!';
    var CHUNK = 100;                      // long result lists are split into blocks the browser may skip until scrolled to
    var LATIN = /^\p{Script=Latin}+$/u;   // PHP: /^[\p{Latin}]+$/u
    var CATEGORY_CLASS = ['d_category_0', 'd_category_1', 'd_category_2'];
    var ACTIONS = ['maska', 'anagramy', 'synonimy', 'info'];

    function escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    // the start message, with the word lengths actually present in the data
    var KEY = DB.keyFromAddress(); // the key of the full database, when the link carries one

    function withKey(hash) {
        return KEY ? hash + (hash.length > 1 ? '&' : '') + 'key=' + encodeURIComponent(KEY) : hash;
    }

    // "public version: X of Y words" or why the key did not open the full database
    function edition(db) {
        if (!db || db.full) {
            return '';
        }
        var size = db.size + ' z ' + db.total + ' słów';
        return db.unlockError
            ? ' (nie udało się otworzyć pełnej bazy: ' + escapeHtml(db.unlockError) + '; wersja publiczna: ' + size + ')'
            : ' (wersja publiczna: ' + size + ')';
    }

    function promptDefault(db) {
        return 'wpisz słowo lub maskę o długości od ' + (db ? db.minLength : 2) + ' do '
            + (db ? db.maxLength : 25) + LATIN_NOTE + edition(db);
    }

    // one result line (PHP: print_row):
    // word, "a" (anagrams), "s" (synonyms, only for words that belong to a synonym class), description (plain text)
    function row(db, i) {
        var word = escapeHtml(db.word[i]);
        var description = escapeHtml(db.description[i]);
        return '<div><span class="display ' + (CATEGORY_CLASS[db.category[i]] || '') + '">' + word + '</span>'
            + '<input type="button" value="a" class="display cursor main_color" data-action="anagramy" data-word="' + word + '">'
            + (db.cls[i] === 0
                ? '<input type="button" value=" " class="display main_color invisible" disabled>'
                : '<input type="button" value="s" class="display cursor main_color" data-action="synonimy" data-word="' + word + '">')
            + '<span class="' + (description ? 'display' : 'display dim') + '">'
            + (description || 'brak opisu') + '</span></div>';
    }

    function block(rows) {
        if (rows.length <= CHUNK) {
            return rows.join('');
        }
        var html = '';
        for (var k = 0; k < rows.length; k += CHUNK) {
            html += '<div class="rows">' + rows.slice(k, k + CHUNK).join('') + '</div>';
        }
        return html;
    }

    // mask search: "-" stands for any letter, the mask needs at least one letter
    function searchMask(db, input, syllables) {
        var chars = Array.from(input);
        if (!(LATIN.test(input.replace(/-/g, '')) && chars.length > 1)) {
            return { prompter: promptDefault(db), content: '' };
        }
        var wanted = syllables ? parseInt(syllables, 10) : 0;
        var matches = db.match(chars.map(function (c) {
            return c === '-' ? null : DB.foldChar(c);
        }));
        var rows = [];
        for (var k = 0; k < matches.length; k++) {
            if (!wanted || db.syllables[matches[k]] === wanted) {
                rows.push(row(db, matches[k]));
            }
        }
        var found = rows.length;
        var html = block(rows);
        var candidates = db.byLength(chars.length);

        var prompter;
        var hasWildcard = input.indexOf('-') >= 0;
        if (found && !wanted) {
            prompter = 'maska pasuje do ' + found + ' spośród wszystkich ' + candidates.length
                + ' słów o długości ' + chars.length + ' liter';
        } else if (found && wanted) {
            prompter = 'maska pasuje do ' + found + ' spośród wszystkich słów o długości '
                + chars.length + ' liter i ilości sylab: ' + wanted;
        } else if (!hasWildcard && wanted) {
            prompter = 'podana kombinacja maski i ilości sylab nic nie znajduje';
        } else if (!hasWildcard && !wanted) {
            prompter = 'słowa <span class=\'mask main_color monospace\'>' + escapeHtml(input) + '</span> nie ma w bazie!';
        } else {
            prompter = 'maska nie pasuje do żadnego słowa';
        }
        return { prompter: prompter, content: html };
    }

    // anagrams
    function searchAnagrams(db, input) {
        if (!LATIN.test(input)) {
            return {
                prompter: 'wpisz słowo (albo ciąg liter) i szukaj anagramów, maski oraz sylaby są ignorowane',
                content: ''
            };
        }
        var key = DB.anagramKey(input);
        var lower = input.toLowerCase();
        var candidates = db.byLength(DB.length(key));
        var rows = [];
        for (var k = 0; k < candidates.length; k++) {
            var i = candidates[k];
            if (db.anagramKey(i) === key && db.word[i].toLowerCase() !== lower) {
                rows.push(row(db, i));
            }
        }
        return {
            prompter: rows.length ? 'znaleziono następujące anagramy słowa ' + escapeHtml(input) + ':'
                : 'nie znaleziono żadnego anagramu...',
            content: block(rows)
        };
    }

    // synonyms
    function searchSynonyms(db, input) {
        if (!LATIN.test(input)) {
            return {
                prompter: 'wpisz słowo i szukaj synonimów, maski oraz sylaby są ignorowane',
                content: ''
            };
        }
        var entries = db.byWord(input);
        var html = '';
        var classes = 0;
        for (var k = 0; k < entries.length; k++) {
            var c = db.cls[entries[k]];
            if (c > 0) {
                html += '<p class="display">klasa ' + (++classes) + '</p>';
                var members = db.byClass(c);
                for (var m = 0; m < members.length; m++) {
                    html += row(db, members[m]);
                }
            }
        }
        return {
            prompter: classes ? 'znaleziono następujące klasy synonimów:' : 'nie znaleziono żadnego synonimu...',
            content: html
        };
    }

    function information(db, infoHtml) {
        var t = document.createElement('template');
        t.innerHTML = infoHtml;
        var words = t.content.getElementById('d_count_words');
        var described = t.content.getElementById('d_count_described');
        if (words) {
            words.textContent = db.full ? db.size : db.size + ' (wersja publiczna vs. pełna baza: ' + db.total + ')';
        }
        if (described) {
            described.textContent = db.described;
        }
        var min = t.content.getElementById('d_length_min');
        var max = t.content.getElementById('d_length_max');
        if (min && max) {
            min.textContent = db.minLength;
            max.textContent = db.maxLength;
        }
        if (KEY) {   // links to the constructor keep the key
            t.content.querySelectorAll('a[href^="e_diagram_constructor.html"]').forEach(function (a) {
                var parts = a.getAttribute('href').split('#');
                a.setAttribute('href', parts[0] + withKey('#' + (parts[1] || '')));
            });
        }
        return { prompter: 'instrukcja', content: t.innerHTML };
    }

    // route: {action, word, syllables} -> {prompter, content} (both HTML)
    function compute(db, route, infoHtml) {
        if (!route) {
            return { prompter: promptDefault(db), content: '' };
        }
        var word = route.word.normalize('NFC');
        switch (route.action) {
        case 'maska':
            return searchMask(db, word, route.syllables);
        case 'anagramy':
            return searchAnagrams(db, word);
        case 'synonimy':
            return searchSynonyms(db, word);
        case 'info':
            return information(db, infoHtml || '');
        }
        return { prompter: promptDefault(db), content: '' };
    }

    function parseHash(hash) {
        var params = new URLSearchParams(String(hash).replace(/^#/, ''));
        for (var k = 0; k < ACTIONS.length; k++) {
            if (params.has(ACTIONS[k])) {
                var syllables = params.get('sylaby') || '';
                return {
                    action: ACTIONS[k],
                    word: params.get(ACTIONS[k]),
                    syllables: /^[1-9]$/.test(syllables) ? syllables : ''
                };
            }
        }
        return null;
    }

    function toHash(route) {
        if (route.action === 'info') {
            return withKey('#info');
        }
        return withKey('#' + route.action + '=' + encodeURIComponent(route.word)
            + (route.action === 'maska' && route.syllables ? '&sylaby=' + route.syllables : ''));
    }

    window.EDiagram = {
        compute: compute,
        parseHash: parseHash,
        toHash: toHash
    };

    // page

    var form = document.getElementById('search_form');
    if (!form) {
        return;
    }
    var input = form.elements.d_input;
    var select = form.elements.ddl_s;
    var prompter = document.getElementById('prompter');
    var content = document.getElementById('content');
    var BUTTONS = { search_m: 'maska', search_a: 'anagramy', search_s: 'synonimy', i: 'info' };
    var pointerFine = window.matchMedia && window.matchMedia('(pointer: fine)').matches;

    var infoPage = document.getElementById('information').innerHTML;
    var constructorButton = document.getElementById('constructor_button');
    var database = DB.load(KEY);
    if (KEY) {   // the title link and the constructor keep the key
        document.querySelector('h1 a').setAttribute('href', 'index.html' + withKey('#'));
        constructorButton.dataset.href = 'e_diagram_constructor.html' + withKey('#');
    }
    var loaded = null;
    var current = null;
    database.then(function (db) {
        loaded = db;
        input.maxLength = db.maxLength;   // the longest word in the data
        if (!current) {
            prompter.innerHTML = promptDefault(db);
        }
    }, function () {});
    var shown = 0;

    function show(route, focus) {
        var ticket = ++shown;
        current = route;
        if (route) {
            input.value = route.action === 'info' ? input.value : route.word;
            select.value = route.action === 'maska' ? route.syllables : select.value;
        }
        if (!route) {
            prompter.innerHTML = promptDefault(loaded);
            content.innerHTML = '';
            return;
        }
        if (!loaded) {
            prompter.textContent = 'wczytywanie bazy słów...';
        }
        database
            .then(function (db) {
                if (ticket !== shown) {
                    return;
                }
                var result = compute(db, route, infoPage);
                prompter.innerHTML = result.prompter;
                content.innerHTML = result.content;
                window.scrollTo(0, 0);
                if (focus && pointerFine) {
                    input.focus({ preventScroll: true });
                    input.select();
                }
            })
            .catch(function (error) {
                if (ticket !== shown) {
                    return;
                }
                prompter.innerHTML = 'nie udało się wczytać bazy słów: ' + escapeHtml(error.message);
                content.innerHTML = '';
            });
    }

    function navigate(route) {
        var hash = toHash(route);
        if (location.hash === hash) {
            show(route, true);
        } else {
            location.hash = hash;
        }
    }

    form.addEventListener('submit', function (event) {
        event.preventDefault();
        var button = event.submitter && event.submitter.name;
        navigate({ action: BUTTONS[button] || 'maska', word: input.value, syllables: select.value });
    });

    // "konstruktor"
    function openConstructor(event, newTab) {
        var url = constructorButton.dataset.href;
        if (newTab || event.ctrlKey || event.metaKey || event.shiftKey) {
            window.open(url, '_blank');
        } else {
            location.href = url;
        }
    }
    constructorButton.addEventListener('click', function (event) {
        openConstructor(event, false);
    });
    constructorButton.addEventListener('auxclick', function (event) {
        if (event.button === 1) {
            openConstructor(event, true);
        }
    });

    // "pełna wersja" --> whether the full database is open (it opens with the link index.html#key=...)
    document.getElementById('full_button').addEventListener('click', function () {
        var ticket = ++shown;
        current = null;
        content.innerHTML = '';
        database.then(function (db) {
            if (ticket !== shown) {
                return;
            }
            var size = db.total + ' słów';
            prompter.innerHTML = db.full
                ? 'pełna wersja: baza została pomyślnie odszyfrowana (' + size + ')'
                : (KEY ? 'pełna wersja: nieprawidłowy klucz! proszę podać poprawny klucz'
                    : 'pełna wersja: proszę podać klucz')
                    + ' &ndash; adres strony z dopiskiem <code>#key=...</code>'
                    + ' (teraz działa wersja publiczna: ' + db.size + ' z ' + size + ')';
        });
    });

    content.addEventListener('click', function (event) {
        var button = event.target.closest('input[data-action]');
        if (button) {
            navigate({ action: button.dataset.action, word: button.dataset.word, syllables: '' });
        }
    });

    window.addEventListener('hashchange', function () {
        show(parseHash(location.hash), true);
    });

    show(parseHash(location.hash), false);
})();
