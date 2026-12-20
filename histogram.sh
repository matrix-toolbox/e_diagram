#!/usr/bin/env bash
#
# 2026-12-20
#
# e-diagram: histogram of the word list by first letter
#
# one bar per letter (a ą b c ć ... x y z ź ż), split by category:
#     red = 0 (wulgarne)
#     the main colour of the site = 1 (powszechne)
#     grey = 2 (specjalistyczne);
#
# usage: ./histogram.sh PATH/e_diagram_DB.js
# it writes histogram.png into the current directory
# it needs gnuplot (with the pngcairo terminal) and GNU sed

set -euo pipefail
export LC_ALL=C.UTF-8

js=${1:-}
out=histogram.png
if [ -z "$js" ] || [ ! -r "$js" ]; then
    echo "użycie: $0 ŚCIEŻKA/e_diagram_DB.js (zapisuje $out w bieżącym katalogu)" >&2
    exit 1
fi
command -v gnuplot >/dev/null || { echo "brak programu gnuplot!" >&2; exit 1; }

ALPHABET="a b c ć d e f g h i j k l ł m n o ó p q r s ś t u v w x y z ź ż"

# the main colour of the site: --main in index.css (#49f -> #4499ff)
css="$(dirname "$js")/index.css"
[ -r "$css" ] || css="$(dirname "$0")/index.css"
main=$(sed -n 's/^[[:space:]]*--main:[[:space:]]*\(#[0-9a-fA-F]\{3,6\}\).*/\1/p' "$css" 2>/dev/null | head -1 || true)
main=${main:-#4499ff}
if [ ${#main} -eq 4 ]; then
    main="#${main:1:1}${main:1:1}${main:2:1}${main:2:1}${main:3:1}${main:3:1}"
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# one line per word (one word per line in the file: ["word",category,...]):
# its first letter in lower case, foreign accents dropped (é -> e, but ó stays)
# and its category
sed -n 's/^\["\(.\)[^"]*",\([0-2]\),.*/\L\1 \2/p' "$js" \
    | sed 'y/àáâãäåăçčďèéêëěìíîïñňòôõöøőřšșťțùúûüůűýÿž/aaaaaaaccdeeeeeiiiinnoooooorssttuuuuuuyyz/' > "$tmp/words"
if [ ! -s "$tmp/words" ]; then
    echo "$js: nie znaleziono słów (oczekiwany jeden wpis w wierszu: [\"słowo\",kategoria,...])" >&2
    exit 1
fi

# per letter: words of category 0, 1, 2
awk -v alphabet="$ALPHABET" '
    { n[$1 " " $2]++; seen[$1]++ }
    END {
        k = split(alphabet, a, " ")
        for (i = 1; i <= k; i++) {
            known[a[i]] = 1
            print a[i], n[a[i] " 0"] + 0, n[a[i] " 1"] + 0, n[a[i] " 2"] + 0
        }
        for (l in seen) {
            if (!(l in known)) {
                printf "pominięte (pierwsza litera spoza alfabetu) %s: %d\n", l, seen[l] > "/dev/stderr"
            }
        }
    }' "$tmp/words" > "$tmp/data"

read -r n c0 c1 c2 top < <(awk '{ a += $2; b += $3; c += $4; t = $2 + $3 + $4; if (t > m) m = t } END { print NR, a, b, c, m }' "$tmp/data")
total=$((c0 + c1 + c2))
day=$(date -r "$js" +%F) # the state of the list: the day the file was last changed

# ticks of the vertical axis: 0 2k 4k ... 10k
# ytop = the highest tick, where "liczba słów" is written
read -r ytop ytics < <(awk -v ymax="$top" 'BEGIN {
    ymax *= 1.22
    for (p = 1; !step; p *= 10) {
        if (ymax / p <= 6) step = p; else if (ymax / (2 * p) <= 6) step = 2 * p; else if (ymax / (5 * p) <= 6) step = 5 * p
    }
    for (v = 0; v <= ymax; v += step) {
        list = list (v ? ", " : "") sprintf("\"%s\" %d", v >= 1000 ? sprintf("%gk", v / 1000) : v, v)
        last = v
    }
    print last, "(" list ")"
}')

red=#dd0000
grey=#999999

# for colour-blind readers the red part of a bar (category 0) has white vertical stripes
# and the grey part (category 2) white horizontal ones, about every 5 pixels
#
# gnuplot has no such fill patterns, so the stripes are drawn as lines over the bars ($tmp/stripes)
#
# the key is drawn the same way: a small bar per category at the top right, with its title ($tmp/key)
awk -v n="$n" -v top="$top" -v stripes="$tmp/stripes" -v key="$tmp/key" \
    -v red=$((16#${red#\#})) -v main=$((16#${main#\#})) -v grey=$((16#${grey#\#})) \
    -v t0="wulgarne: $c0" -v t1="powszechne: $c1" -v t2="specjalistyczne: $c2" '
    # stripes over the rectangle x1..x2, y1..y2 (in the units of the axes)
    # the horizontal ones lie on the same heights in every bar and none touches an edge
    function vertical(x1, x2, y1, y2,   x) {
        for (x = x1 + XS; x < x2 - XS / 2; x += XS) print x, y1, 0, y2 - y1 > stripes
    }
    function horizontal(x1, x2, y1, y2,   y) {
        for (y = (int(y1 / YS) + 1) * YS; y < y2; y += YS) {
            if (y - y1 > YS * 0.45 && y2 - y > YS * 0.45) print x1, y, x2 - x1, 0 > stripes
        }
    }
    BEGIN { YMAX = top * 1.22; XS = 0.8 / 7; YS = YMAX / 140 }
    {   # a bar: x = 0, 1, 2, ..., 0.8 wide; category 0 at the bottom --> then 1 --> then 2
        x = NR - 1
        if ($2) vertical(x - 0.4, x + 0.4, 0, $2)
        if ($4) horizontal(x - 0.4, x + 0.4, $2 + $3, $2 + $3 + $4)
    }
    END { # the key, over the last bar, from the top: 2, 1, 0 (the order of the bar)
        x = n - 1
        split(grey " " main " " red, colour, " ")
        title[1] = t2; title[2] = t1; title[3] = t0
        for (r = 1; r <= 3; r++) {
            y1 = YMAX - (7 * r - 1.5) * YS # rows 7 stripes apart, stripes half a step from the edges
            y2 = y1 + 3 * YS
            printf "%.4f %.4f %.4f %.4f %.4f %.4f %d \"%s\"\n", x, (y1 + y2) / 2, x - 0.4, x + 0.4, y1, y2, colour[r], title[r] > key
            if (r == 1) horizontal(x - 0.4, x + 0.4, y1, y2)
            if (r == 3) vertical(x - 0.4, x + 0.4, y1, y2)
        }
    }' "$tmp/data"

gnuplot <<EOF
set terminal pngcairo size 1600,800 font "DejaVu Sans,11" butt
set output "$out"
set title "e-diagram - histogram (stan na dzień $day wynosi $total słów)"
set style data histograms
set style histogram rowstacked
set style fill solid 1.0 border rgb "#ffffff"
set boxwidth 0.8
unset key
# the title of the vertical axis:
# level with its highest tick, just right of the axis, horizontal, on a white box so that the grid line does not cross it
set style textbox opaque noborder margins 2,1
set label "liczba słów" at graph 0, first $ytop offset char 1,0 left boxed front
set xrange [-0.6:$n - 0.4]
set yrange [0:$top * 1.22]
set grid ytics lc rgb "#dddddd"
set border 3
set xtics nomirror scale 0
set ytics nomirror $ytics
# per letter (a row of the data): total, and a column as text (nothing for a letter without words)
total(dummy) = column(2) + column(3) + column(4)
number(c) = total(0) > 0 ? sprintf("%d", column(c)) : ""
plot "$tmp/data" using 2:xtic(1) lc rgb "$red", \
     "" using 3 lc rgb "$main", \
     "" using 4 lc rgb "$grey", \
     "$tmp/key" using 1:2:3:4:5:6:7 with boxxyerror fs solid 1.0 noborder lc rgb variable, \
     "$tmp/stripes" using 1:2:3:4 with vectors nohead lc rgb "#ffffff" lw 1.5, \
     "$tmp/key" using 3:2:8 with labels right offset -1,0, \
     "$tmp/data" using 0:(total(0)):(number(4)) with labels offset 0,4.1 font "DejaVu Sans Bold,8" tc rgb "$grey", \
     "" using 0:(total(0)):(number(3)) with labels offset 0,3.3 font "DejaVu Sans Bold,8" tc rgb "$main", \
     "" using 0:(total(0)):(number(2)) with labels offset 0,2.5 font "DejaVu Sans Bold,8" tc rgb "$red", \
     "" using 0:(total(0)):(total(0) > 0 ? "────" : "") with labels offset 0,1.8 font ",8" tc rgb "#000000", \
     "" using 0:(total(0)):(total(0) > 0 ? sprintf("%d", total(0)) : "") with labels offset 0,1.0 font "DejaVu Sans Bold,8" tc rgb "#000000"
EOF
echo "zapisano: $out ($total słów)"
