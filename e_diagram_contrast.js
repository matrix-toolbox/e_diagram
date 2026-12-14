/*
 * e-diagram: high-contrast switch
 *
 */
(function () {
    'use strict';

    var KEY = 'e_diagram_contrast';
    var root = document.documentElement;
    var system = window.matchMedia ? window.matchMedia('(prefers-contrast: more)') : null;

    function saved() {
        try {
            return localStorage.getItem(KEY);   // "1", "0" or null
        } catch (e) {
            return null;                        // storage is disabled
        }
    }

    function apply(on) {
        root.classList.toggle('contrast', on);
        var button = document.getElementById('contrast_switch');
        if (button) {
            button.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
    }

    function preferred() {
        var s = saved();
        return s === null ? !!(system && system.matches) : s === '1';
    }

    apply(preferred());

    document.addEventListener('DOMContentLoaded', function () {
        var button = document.getElementById('contrast_switch');
        if (!button) {
            return;
        }
        apply(root.classList.contains('contrast'));
        button.addEventListener('click', function () {
            var on = !root.classList.contains('contrast');
            apply(on);
            try {
                localStorage.setItem(KEY, on ? '1' : '0');
            } catch (e) {
            }
        });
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
