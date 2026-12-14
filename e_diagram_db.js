/*
 * e-diagram: word database (replaces the MySQL table d_words)
 *
 * the word list (e_diagram_words.js: a JSON document behind a one-line assignment) is loaded once per page
 * opening the page only reads it
 * indexes are built per word length the first time that length is needed:
 * - the words of the length sorted like MySQL's "ORDER BY d_word" under the utf8mb3_polish_ci collation
 * - a letter-position index: for every position and letter a bitmap of the words having that letter there
 *   so that a mask such as "--a-k" is answered with a few bitwise ANDs (also used by the diagram solver)
 *
 * utf8mb3_polish_ci compares letters at the primary level only:
 * case and non-Polish accents are ignored (é = e, đ = d)
 * while ą ć ę ł ń ó ś ź ż are letters of their own, each sorted right after its base letter
 */
(function (global) {
    'use strict';

    var ALPHABET = 'aąbcćdeęfghijklłmnńoópqrsśtuvwxyzźż';
    var POLISH = 'ąćęłńóśźż';
    var STROKED = { 'đ': 'd', 'ø': 'o', 'ħ': 'h', 'ŧ': 't' }; // no canonical decomposition
    var LETTER = /\p{L}/u;
    var SURROGATE = /[\uD800-\uDFFF]/;

    var foldCache = new Map();

    // one character --> its collation class (one character)
    function foldChar(ch) {
        var f = foldCache.get(ch);
        if (f === undefined) {
            f = ch.toLowerCase();
            if (Array.from(f).length !== 1) {
                f = ch;
            }
            if (POLISH.indexOf(f) < 0) {
                f = f.normalize('NFD').charAt(0);
                f = STROKED[f] || f;
            }
            foldCache.set(ch, f);
        }
        return f;
    }

    function fold(s) {
        var r = '';
        for (var ch of s) {
            r += foldChar(ch);
        }
        return r;
    }

    var keyCache = new Map();

    // one character --> one character whose plain code-unit order is the Polish order
    function keyChar(ch) {
        var c = keyCache.get(ch);
        if (c === undefined) {
            var f = foldChar(ch);
            var r = ALPHABET.indexOf(f);
            var cp = f.codePointAt(0);
            c = String.fromCharCode(
                r >= 0 ? 0x3000 + r                        // Polish alphabet
                : LETTER.test(f) ? 0x3100 + (cp & 0x7fff)  // other letters: after ż
                : Math.min(cp, 0x2fff));                   // digits, punctuation: before a
            keyCache.set(ch, c);
        }
        return c;
    }

    // length in characters (code points), like MySQL's char_length()
    function length(s) {
        return SURROGATE.test(s) ? Array.from(s).length : s.length;
    }

    // letters of a word, lowercased and sorted (PHP: convert_input())
    function anagramKey(s) {
        return Array.from(s.toLowerCase()).sort().join('');
    }

    // bitmaps
    function popcount(x) {
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
    }

    function countBits(bits) {
        var n = 0;
        for (var k = 0; k < bits.length; k++) {
            if (bits[k]) {
                n += popcount(bits[k]);
            }
        }
        return n;
    }

    // positions of the set bits in increasing order
    function listBits(bits) {
        var out = [];
        for (var k = 0; k < bits.length; k++) {
            var x = bits[k];
            while (x) {
                var t = x & -x;
                out.push((k << 5) + 31 - Math.clz32(t));
                x ^= t;
            }
        }
        return out;
    }

    // letter-position index over strings of one length (already folded)
    // match(pattern) takes an array with a letter or null (any letter) per position and returns a bitmap of the matching strings
    function PatternIndex(strings, len) {
        var n = strings.length;
        this.size = n;
        this.length = len;
        this.words = (n + 31) >>> 5;
        this.positions = [];
        for (var p = 0; p < len; p++) {
            this.positions.push(new Map());
        }
        for (var i = 0; i < n; i++) {
            var chars = Array.from(strings[i]);
            for (var q = 0; q < len; q++) {
                var map = this.positions[q];
                var b = map.get(chars[q]);
                if (!b) {
                    b = new Uint32Array(this.words);
                    map.set(chars[q], b);
                }
                b[i >>> 5] |= 1 << (i & 31);
            }
        }
        this.all = new Uint32Array(this.words).fill(0xffffffff);
        if (n & 31) {
            this.all[this.words - 1] = (1 << (n & 31)) - 1;
        }
    }

    // bitmap of the strings with letter 'ch' at position 'p' (null when none)
    PatternIndex.prototype.at = function (p, ch) {
        return this.positions[p].get(ch) || null;
    };

    PatternIndex.prototype.match = function (pattern) {
        var out = this.all.slice();
        for (var p = 0; p < this.length; p++) {
            if (pattern[p] != null) {
                var b = this.at(p, pattern[p]);
                if (!b) {
                    return new Uint32Array(this.words);
                }
                for (var k = 0; k < out.length; k++) {
                    out[k] &= b[k];
                }
            }
        }
        return out;
    };

    // database
    function build(json) {
        var fields = json.fields;
        var rows = json.words;
        var col = function (name) {
            var i = fields.indexOf(name);
            if (i < 0) {
                throw new Error('missing field ' + name);
            }
            return i;
        };
        var iWord = col('d_word');
        var iCategory = col('d_category');
        var iClass = col('d_class');
        // the public sample carries only the number of syllables
        // the full list the splits
        var counts = fields.indexOf('d_syllables') >= 0;
        var iSyllables = counts ? col('d_syllables') : col('d_syllable_pattern');
        var iDescription = col('d_description');

        var n = rows.length;
        var db = {
            size: n,
            total: typeof json.total === 'number' ? json.total : n, // words in the full database
            full: typeof json.total !== 'number',
            described: 0,
            minLength: Infinity,
            maxLength: 0,
            word: new Array(n),
            category: new Int32Array(n),
            cls: new Int32Array(n),
            pattern: new Array(n),
            syllables: new Int32Array(n), // number of syllables (0 = not divided)
            description: new Array(n)
        };
        var lengths = new Map();          // length --> indices in file order
        var classes = new Map();
        var push = function (map, key, i) {
            var list = map.get(key);
            if (list) {
                list.push(i);
            } else {
                map.set(key, [i]);
            }
        };

        var LINE = 6; // line of the first entry in e_diagram_words.js as generated
        for (var i = 0; i < n; i++) {
            var r = rows[i];
            // a hand-edited file may be valid JavaScript but not the intended JSON
            // (",," leaves a hole, a missing "," between rows indexes the previous one)
            if (!Array.isArray(r) || typeof r[iWord] !== 'string' || r[iWord] === ''
                    || !Number.isInteger(r[iCategory]) || !Number.isInteger(r[iClass])
                    || typeof r[iSyllables] !== (counts ? 'number' : 'string') || typeof r[iDescription] !== 'string') {
                throw new Error('niepoprawny wpis numer ' + (i + 1) + ' na liście "words" (około wiersza '
                    + (LINE + i) + '), po wpisie ' + JSON.stringify(i > 0 ? rows[i - 1] : null));
            }
            var w = r[iWord];
            var p = r[iSyllables];
            var d = r[iDescription];
            var len = length(w);
            db.word[i] = w;
            db.category[i] = r[iCategory];
            db.cls[i] = r[iClass];
            db.pattern[i] = counts ? '' : p;
            db.syllables[i] = counts ? p : p.replace(/[^1-9]/g, '').length;
            db.description[i] = d;
            if (d !== '') {
                db.described++;
            }
            if (len < db.minLength) {
                db.minLength = len;
            }
            if (len > db.maxLength) {
                db.maxLength = len;
            }
            push(lengths, len, i);
            if (db.cls[i] > 0) {
                push(classes, db.cls[i], i);
            }
        }

        // per-length data --> built on first use
        var groups = new Map();
        var EMPTY = [];

        function group(len) {
            var g = groups.get(len);
            if (g === undefined) {
                var list = lengths.get(len) || EMPTY;
                var keys = new Map();
                var folded = new Map();
                for (var k = 0; k < list.length; k++) {
                    var word = db.word[list[k]];
                    var f = '';
                    var key = '';
                    for (var ch of word) {
                        f += foldChar(ch);
                        key += keyChar(ch);
                    }
                    folded.set(list[k], f);
                    keys.set(list[k], key);
                }
                var sorted = list.slice().sort(function (a, b) {
                    var ka = keys.get(a);
                    var kb = keys.get(b);
                    return ka < kb ? -1 : ka > kb ? 1 : a - b;
                });
                g = {
                    sorted: sorted,
                    folded: sorted.map(function (i) { return folded.get(i); }),
                    index: null,
                    anagrams: null
                };
                groups.set(len, g);
            }
            return g;
        }

        function patternIndex(len) {
            var g = group(len);
            if (!g.index) {
                g.index = new PatternIndex(g.folded, len);
            }
            return g;
        }

        // words of the given length
        // in "ORDER BY d_word" order
        db.byLength = function (len) {
            return group(len).sorted;
        };

        // words matching a pattern (array: folded letter or null per position)
        // in "ORDER BY d_word" order
        db.match = function (pattern) {
            var g = patternIndex(pattern.length);
            return listBits(g.index.match(pattern)).map(function (k) {
                return g.sorted[k];
            });
        };

        // words of a synonym class
        // in d_pk order
        db.byClass = function (c) {
            return classes.get(c) || EMPTY;
        };

        // words equal to 'w' under the collation ("d_word LIKE 'w'")
        // in d_pk order
        db.byWord = function (w) {
            return db.match(Array.from(w, foldChar)).sort(function (a, b) {
                return a - b;
            });
        };

        // lowercased sorted letters of word 'i' (for anagrams)
        db.anagramKey = function (i) {
            var g = group(length(db.word[i]));
            if (!g.anagrams) {
                g.anagrams = new Map();
            }
            var key = g.anagrams.get(i);
            if (key === undefined) {
                key = anagramKey(db.word[i]);
                g.anagrams.set(i, key);
            }
            return key;
        };

        // folded form of word 'i' (for the solver)
        db.folded = function (i) {
            return fold(db.word[i]);
        };

        return db;
    }

    // files are loaded with <script> elements rather than fetch()
    // so that the pages also work when opened straight from disk (file://)
    // where browsers refuse to read .json files
    // e_diagram_words.js is one line "window.E_DIAGRAM_WORDS =" followed by a plain JSON document
    function loadScript(src, name) {
        return new Promise(function (resolve, reject) {
            if (global[name]) {
                resolve(global[name]);
                return;
            }
            var syntaxError = null;
            var onError = function (event) { // e.g., a typo made while editing the JSON
                if (event.filename && event.filename.indexOf(src) >= 0) {
                    syntaxError = event.message + ' (' + src + ', wiersz ' + event.lineno + ')';
                }
            };
            var script = document.createElement('script');
            global.addEventListener('error', onError);
            script.onload = function () {
                global.removeEventListener('error', onError);
                if (global[name]) {
                    resolve(global[name]);
                } else {
                    // opened from disk
                    // browsers hide the details of the error
                    reject(new Error(syntaxError || 'błąd składni w pliku ' + src
                        + ' (sprawdź cudzysłowy, przecinki i nawiasy w ostatnio zmienianych wierszach)'));
                }
            };
            script.onerror = function () {
                global.removeEventListener('error', onError);
                reject(new Error('nie można wczytać pliku ' + src + ' (musi leżeć w tym samym katalogu co strona)'));
            };
            script.src = src;
            document.head.appendChild(script);
        });
    }

    function fromBase64(s) {
        var bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i);
        }
        return bytes;
    }

    // e_diagram_words_locked.js: the full database (JSON, gzip), AES-256-GCM
    // the key is not in any file --> it comes with the link (#key=...)
    function unlock(key) {
        if (!global.crypto || !global.crypto.subtle || typeof DecompressionStream !== 'function') {
            return Promise.reject(new Error('ta przeglądarka nie potrafi odszyfrować bazy'));
        }
        return loadScript('e_diagram_words_locked.js', 'E_DIAGRAM_LOCKED').then(function (box) {
            var raw;
            try {
                raw = fromBase64(key);
            } catch (e) {
                raw = new Uint8Array(0);
            }
            if (raw.length !== 32) {
                throw new Error('nieprawidłowy klucz');
            }
            return global.crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt'])
                .then(function (k) {
                    return global.crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(box.iv) }, k, fromBase64(box.data));
                })
                .catch(function () {
                    throw new Error('nieprawidłowy klucz');
                });
        }).then(function (packed) {
            var stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'));
            return new Response(stream).text();
        }).then(function (text) {
            global.E_DIAGRAM_LOCKED = null;
            return JSON.parse(text);
        });
    }

    var loading = null;

    // the database:
    // with a key the full one, otherwise (or when the key does not fit) the public sample
    function load(key) {
        if (!loading) {
            var publicPart = function () {
                return loadScript('e_diagram_words.js', 'E_DIAGRAM_WORDS');
            };
            loading = (key
                ? unlock(key).catch(function (error) {
                    return publicPart().then(function (json) {
                        json.unlockError = error.message;
                        return json;
                    });
                })
                : publicPart()
            ).then(function (json) {
                var db = build(json);
                db.unlockError = json.unlockError || null;
                global.E_DIAGRAM_WORDS = null; // keep only the indexed copy
                return db;
            });
        }
        return loading;
    }

    // the key from the address (#...&key=...)
    // or null
    function keyFromAddress() {
        return new URLSearchParams(location.hash.replace(/^#/, '')).get('key') || null;
    }

    global.EDiagramDB = {
        load: load,
        loadScript: loadScript,
        keyFromAddress: keyFromAddress,
        build: build,
        fold: fold,
        foldChar: foldChar,
        length: length,
        anagramKey: anagramKey,
        PatternIndex: PatternIndex,
        countBits: countBits,
        listBits: listBits
    };
})(window);
