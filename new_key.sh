#!/usr/bin/env bash
# e-diagram: replaces the key of the full database
#
#   ./new_key.sh             asks for the current key (not shown, not kept in the shell history)
#   ./new_key.sh OLD_KEY     the same with the key given directly (it then stays in the shell history)
#
# the current key must open e_diagram_words_locked.js
#
# the script makes a new random key, encrypts the same database with it (e_diagram_words_locked.js in this folder is replaced),
# saves the key in ../e_diagram_private/e_diagram_key.js (the previous file is kept as e_diagram_key.js.old)
# and prints the new link
#
# old links stop working once the new e_diagram_words_locked.js is published

set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
private="$here/../e_diagram_private"
locked="$here/e_diagram_words_locked.js"

if [ ! -f "$locked" ]; then
    echo "brak pliku $locked" >&2
    exit 1
fi

old_key="${1:-}"
if [ -z "$old_key" ]; then
    read -r -s -p "obecny klucz: " old_key
    echo >&2
fi

mkdir -p "$private"

# the key goes to python through the environment, not through the command line
OLD_KEY="$old_key" python3 - "$locked" "$private/e_diagram_key.js" <<'PY'
import base64, gzip, json, os, sys

try:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
except ImportError:
    sys.exit('brak pakietu python3 "cryptography" (Ubuntu/Debian: sudo apt install python3-cryptography)')

locked_path, key_path = sys.argv[1], sys.argv[2]

def from_b64(s):
    s = s.strip().replace('-', '+').replace('_', '/')
    return base64.b64decode(s + '=' * (-len(s) % 4))

def to_b64(b):
    return base64.b64encode(b).decode()

try:
    old = from_b64(os.environ['OLD_KEY'])
except Exception:
    old = b''
if len(old) != 32:
    sys.exit('nieprawidłowy klucz')

head, body = open(locked_path, encoding='utf-8').read().split('\n', 1)
box = json.loads(body)
try:
    plain = gzip.decompress(AESGCM(old).decrypt(base64.b64decode(box['iv']), base64.b64decode(box['data']), None))
except Exception:
    sys.exit('nieprawidłowy klucz: nie otwiera e_diagram_words_locked.js')
json.loads(plain)   # the full database, as published

new = os.urandom(32)
iv = os.urandom(12)
data = AESGCM(new).encrypt(iv, gzip.compress(plain), None)
assert gzip.decompress(AESGCM(new).decrypt(iv, data, None)) == plain

new_key = base64.urlsafe_b64encode(new).rstrip(b'=').decode()
key_text = 'window.E_DIAGRAM_KEY = ' + json.dumps(new_key) + ';\n'
locked_text = head + '\n' + json.dumps({'format': box.get('format', 'JSON, gzip, AES-256-GCM'), 'iv': to_b64(iv), 'data': to_b64(data)},
                                       separators=(',', ':')) + '\n'

# the new key file first (private, 0600), then the new locked file
tmp_key = key_path + '.new'
fd = os.open(tmp_key, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, 'w', encoding='utf-8') as f:
    f.write(key_text)
tmp_locked = locked_path + '.new'
with open(tmp_locked, 'w', encoding='utf-8') as f:
    f.write(locked_text)
if os.path.exists(key_path):
    os.replace(key_path, key_path + '.old')
os.replace(tmp_key, key_path)
os.replace(tmp_locked, locked_path)

print('nowy klucz zapisany w e_diagram_private/e_diagram_key.js; e_diagram_words_locked.js zaszyfrowany nowym kluczem')
print('nowy link: index.html#key=' + new_key)
print('opublikuj nowy e_diagram_words_locked.js (commit + push) | stare linki przestaną wtedy działać!')
PY
