#!/usr/bin/env bash
# e-diagram: builds the public files of the word database from the private one
#
#   ./build.sh          public sample: 11% of the words of each length
#   ./build.sh 15       another percentage (1 -- 100)
#
# reads (private, never in the repository):
#   ../e_diagram_private/e_diagram_words_full.js   the full database (edit it there)
#   ../e_diagram_private/e_diagram_key.js          the key
# writes into this folder:
#   e_diagram_words.js                             public sample (same share of every length, at least one word each)
#   e_diagram_words_locked.js                      the full database, gzip + AES-256-GCM (rewritten only when it changed)
#
# within each length the words come in a fixed pseudo-random order (a hash of the word)
# so every build publishes the same words
# and a larger share only adds words to a smaller one
#
# the key must open the published locked file and building never changes the key

set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
private="$here/../e_diagram_private"
percent="${1:-11}"

python3 - "$here" "$private" "$percent" <<'PY'
import base64, gzip, json, math, os, re, sys

try:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
except ImportError:
    sys.exit('brak pakietu python3 "cryptography" (Ubuntu/Debian: sudo apt install python3-cryptography)')

here, private, percent = sys.argv[1], sys.argv[2], sys.argv[3]
try:
    percent = int(percent)
    assert 1 <= percent <= 100
except Exception:
    sys.exit('procent: liczba od 1 do 100')

def from_b64(s):
    s = s.strip().replace('-', '+').replace('_', '/')
    return base64.b64decode(s + '=' * (-len(s) % 4))

def read(path):
    try:
        return open(path, encoding='utf-8').read()
    except FileNotFoundError:
        sys.exit('brak pliku ' + path)

m = re.search(r'"([A-Za-z0-9_-]{43})"', read(os.path.join(private, 'e_diagram_key.js')))
if not m:
    sys.exit('nieprawidłowy plik e_diagram_key.js')
key = from_b64(m.group(1))

full_text = read(os.path.join(private, 'e_diagram_words_full.js'))
try:
    master = json.loads(full_text.split('\n', 1)[1])
except json.JSONDecodeError as e:
    sys.exit('błąd w e_diagram_words_full.js, wiersz %d: %s' % (e.lineno + 1, e.msg))
f = master['fields']
W, C, K, S, D = (f.index(n) for n in ('d_word', 'd_category', 'd_class', 'd_syllable_pattern', 'd_description'))
for i, r in enumerate(master['words']):
    if not (isinstance(r, list) and isinstance(r[W], str) and r[W] and isinstance(r[C], int) and isinstance(r[K], int)
            and isinstance(r[S], str) and isinstance(r[D], str)):
        sys.exit('niepoprawny wpis nr %d (około wiersza %d) w e_diagram_words_full.js' % (i + 1, i + 6))

# the same choice as before in the browser: FNV-1a over UTF-16 units of "e-diagram:" + word
def fnv1a(s):
    b = s.encode('utf-16-le')
    h = 0x811c9dc5
    for k in range(0, len(b), 2):
        h ^= b[k] | (b[k + 1] << 8)
        h = (h * 0x01000193) & 0xffffffff
    return h

groups = {}
for r in master['words']:
    w = r[W].lower()
    groups.setdefault(len(w), set()).add(w)
chosen = set()
for words in groups.values():
    order = sorted(words, key=lambda w: (fnv1a('e-diagram:' + w), w.encode('utf-16-be')))
    take = max(1, math.floor(len(order) * percent / 100 + 0.5))
    chosen.update(order[:take])
rows = [r for r in master['words'] if r[W].lower() in chosen]
count = {}
for r in rows:
    if r[K]:
        count[r[K]] = count.get(r[K], 0) + 1
dump = lambda x: json.dumps(x, ensure_ascii=False, separators=(',', ':'))
sample = ('window.E_DIAGRAM_WORDS = // e-diagram: public sample of the word list (made by build.sh); every line after this one is plain JSON\n'
          '{\n"about": ' + dump('e-diagram: publiczna próbka bazy (%d%% wyrazów każdej długości); pełna baza jest w e_diagram_words_locked.js' % percent) + ',\n'
          '"total": %d,\n' % len(master['words']) +
          '"fields": ["d_word", "d_category", "d_class", "d_syllables", "d_description"],\n'
          '"words": [\n' + ',\n'.join(dump([r[W], r[C], r[K] if count.get(r[K], 0) > 1 else 0, len(re.sub('[^1-9]', '', r[S])), r[D]]) for r in rows)
          + '\n]\n}\n')

# the locked file: the key must open the published one; rewritten only when the database changed
locked_path = os.path.join(here, 'e_diagram_words_locked.js')
plain = dump(master).encode('utf-8')
head = 'window.E_DIAGRAM_LOCKED = // e-diagram: the full word list (gzip + AES-256-GCM); the key comes with the link: index.html#key=...'
published = None
if os.path.exists(locked_path):
    head, body = read(locked_path).split('\n', 1)
    box = json.loads(body)
    try:
        published = gzip.decompress(AESGCM(key).decrypt(base64.b64decode(box['iv']), base64.b64decode(box['data']), None))
    except Exception:
        sys.exit('klucz z e_diagram_key.js nie otwiera e_diagram_words_locked.js -- nic nie zbudowano')

with open(os.path.join(here, 'e_diagram_words.js'), 'w', encoding='utf-8') as out:
    out.write(sample)
print('e_diagram_words.js: jawna próbka %d z %d słów (%d%% każdej długości)' % (len(rows), len(master['words']), percent))
if published == plain:
    print('e_diagram_words_locked.js: bez zmian (pełna baza się nie zmieniła)')
else:
    iv = os.urandom(12)
    data = AESGCM(key).encrypt(iv, gzip.compress(plain), None)
    assert gzip.decompress(AESGCM(key).decrypt(iv, data, None)) == plain
    with open(locked_path + '.new', 'w', encoding='utf-8') as out:
        out.write(head + '\n' + json.dumps({'format': 'JSON, gzip, AES-256-GCM', 'iv': base64.b64encode(iv).decode(),
                                            'data': base64.b64encode(data).decode()}, separators=(',', ':')) + '\n')
    os.replace(locked_path + '.new', locked_path)
    print('e_diagram_words_locked.js: zaszyfrowana nowa wersja pełnej bazy (%d KB)' % (os.path.getsize(locked_path) // 1024))
PY
