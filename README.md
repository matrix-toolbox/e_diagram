# e-diagram

A word database designed to help solve and create crosswords: searching for words by pattern (optionally with a given number of syllables), finding anagrams and synonyms, and constructing rectangular crossword grids.

There is also something to play: word games based on the database (crosswords, "25 letters", word search, ...) and logic puzzles (mosaic sudoku, stars, cryptarithms, ...). Every puzzle has exactly one solution and its own number in the address, so it can be shared with a link.

The service was originally hosted at [chaos](https://chaos.if.uj.edu.pl/~wojtek/e_diagram) (2007 - ...), and at one point it even had its own domain...

Before the AI era, the project had been developed continuously since 1994 as a "one-man vision". More about its history can be found in the [instrukcja](https://matrix-toolbox.github.io/e_diagram/#info) section of the application.

Special thanks to Ania, Goga and R. (in alphabetical order).

<div align="center">

| [e-diagram](https://matrix-toolbox.github.io/e_diagram/index.html) - have fun! |
|:---:|

</div>

<p align="center"><img src="e_diagram.png" alt="e_diagram"></p>

Due to the nature of the project, both the interface and the database itself are in Polish. Only the code comments and this description are in English.

The current version runs entirely in a web browser (HTML, JavaScript, CSS), either from a web server or locally.

## Database

The whole word database is public: [e_diagram_DB.js](e_diagram_DB.js) is a JavaScript file containing a plain JSON document with one word per line, in alphabetical order. Every entry has six fields, as in the former SQL database:

| field | meaning |
|---|---|
| `d_word` | the word |
| `d_category` | 0 = vulgar, 1 = common, 2 = specialist or rare (the choice is subjective) |
| `d_class` | synonym group: words with the same number are synonyms (0 = none) |
| `d_syllable_pattern` | the number of letters in each syllable, e.g. telewizor &rarr; `2223`; `0` = not divided (mostly words of foreign origin) |
| `d_description` | a short description in Polish (often empty) |
| `d_author` | the author of the entry: 1 = me, 2 = Ania and R., 3 = Goga, 4 = me and Claude |

<sub>Ania and R. worked on plain-text files that I later merged into the database myself, so their entries are counted under 1. Goga apparently edited only 99 entries, but her contribution was also obscured by technical issues.</sub>

The database was built by hand over many years. The first main source was my own memory (Polish is the language I know best). Next, I used the "INFORMATOR"s from Rozrywka (countless of them...), the Popularna Encyklopedia Powszechna (Fogra, 1994 - 1998), Wikipedia and the Internet. The first 40000 words were divided into syllables by hand (by me and R. around 2013). The next 30000 words, which had been waiting patiently since 2023 to be reformatted, were finally divided into syllables with the help of Claude.

## License

- The code (HTML, JavaScript, CSS and scripts, apart from the data below) is licensed under the GNU General Public License v3.0, see [LICENSE](LICENSE).
- The word database [e_diagram_DB.js](e_diagram_DB.js) and the crosswords in [diagram](diagram) (images, grids and puzzle pages) are licensed under the Creative Commons Attribution-ShareAlike 4.0 International License (CC BY-SA 4.0), see [LICENSE-DATA](LICENSE-DATA).

When you use the database, please credit it as: *e-diagram, Wojciech Bruzda, https://github.com/matrix-toolbox/e_diagram, CC BY-SA 4.0*. Changed versions of the data must be shared under the same license.

---

![e-diagram: words by first letter and category](histogram.png)
