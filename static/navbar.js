(function () {
    'use strict';

    const nav = document.getElementById('main-nav');
    const navSwitch = document.getElementById('nav-switch');
    const glider = document.getElementById('nav-glider');

    if (!nav || !navSwitch || !glider) return;

    function positionGlider() {
        const active = navSwitch.querySelector('.nav-item.active');
        if (!active) {
            navSwitch.classList.remove('glider-ready');
            return;
        }

        const switchRect = navSwitch.getBoundingClientRect();
        const activeRect = active.getBoundingClientRect();

        glider.style.width = activeRect.width + 'px';
        glider.style.transform = 'translateX(' + (activeRect.left - switchRect.left) + 'px)';
        navSwitch.classList.add('glider-ready');
    }

    function updateScrollState() {
        nav.classList.toggle('scrolled', window.scrollY > 6);
    }

    function refresh() {
        window.requestAnimationFrame(function () {
            positionGlider();
            updateScrollState();
        });
    }

    window.addEventListener('load', refresh);
    window.addEventListener('pageshow', refresh);
    window.addEventListener('resize', refresh, { passive: true });
    window.addEventListener('scroll', updateScrollState, { passive: true });

    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(refresh).catch(function () {});
    }

    // Alt+1 / Alt+2 quick page switching.
    document.addEventListener('keydown', function (event) {
        if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key === '1') {
            event.preventDefault();
            window.location.href = '/';
        } else if (event.key === '2') {
            event.preventDefault();
            window.location.href = '/chat';
        }
    });

    refresh();
    // Re-measure once web fonts (Geist / Sora / Material Symbols) settle.
    window.setTimeout(refresh, 250);
    window.setTimeout(refresh, 900);
})();
