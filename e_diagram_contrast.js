/*
 * e-diagram: high-contrast switch and a random main colour
 *
 * the contrast switch is kept on this device and shared by the pages
 * a random main colour comes only on request (a click) and is not kept
 * --> every page opens in the default colour
 * the colour: any hue, the same lightness and chroma (oklch)
 * so that it reads as well as the default on light and dark pages
 * the contrast theme keeps its own colours (see index.css)
 *
 */
(function () {
    'use strict';

    var KEY = 'e_diagram_contrast';
    var root = document.documentElement;
    var system = window.matchMedia ? window.matchMedia('(prefers-contrast: more)') : null;

    function load(key) {
        try {
            return localStorage.getItem(key);
        } catch (e) {
            return null;                        // storage is disabled
        }
    }

    function store(key, value) {
        try {
            localStorage.setItem(key, value);
        } catch (e) {
        }
    }

    function apply(on) {
        root.classList.toggle('contrast', on);
        var button = document.getElementById('contrast_switch');
        if (button) {
            button.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        // the contrast theme has its own colours: no random one there
        var colour = document.getElementById('colour_switch');
        if (colour) {
            colour.disabled = on;
        }
    }

    function preferred() {
        var s = load(KEY);                      // "1", "0" or null
        return s === null ? !!(system && system.matches) : s === '1';
    }

    // the main colour: a random one or the default (null)
    function applyColour(colour) {
        if (colour) {
            root.style.setProperty('--random-main', colour);
            root.classList.add('random_main');
        } else {
            root.style.removeProperty('--random-main');
            root.classList.remove('random_main');
        }
    }

    function randomColour() {
        return 'oklch(0.62 0.16 ' + Math.floor(Math.random() * 360) + ')';
    }

    apply(preferred());

    document.addEventListener('DOMContentLoaded', function () {
        var button = document.getElementById('contrast_switch');
        if (button) {
            button.addEventListener('click', function () {
                var on = !root.classList.contains('contrast');
                apply(on);
                store(KEY, on ? '1' : '0');
            });
        }
        // the disc: a click draws a colour
        // a right click brings back the default
        var colour = document.getElementById('colour_switch');
        if (colour) {
            colour.addEventListener('click', function () {
                applyColour(randomColour());
            });
            colour.addEventListener('contextmenu', function (event) {
                event.preventDefault();
                applyColour(null);
            });
        }
        apply(root.classList.contains('contrast'));
    });

    window.addEventListener('storage', function (event) {
        if (event.key === KEY) {
            apply(preferred());
        }
    });
    if (system && system.addEventListener) {
        system.addEventListener('change', function () {
            apply(preferred());
        });
    }
})();
