// Header scroll effect
window.addEventListener('scroll', () => {
    const header = document.querySelector('header');
    if (header) {
        if (window.scrollY > 50) {
            header.classList.add('scrolled');
        } else {
            header.classList.remove('scrolled');
        }
    }
}, { passive: true });

// Scroll Reveal Animation
const revealElements = document.querySelectorAll('.reveal');

const revealOnScroll = new IntersectionObserver((entries, observer) => {
    entries.forEach(entry => {
        if (entry.isIntersecting) {
            entry.target.classList.add('active');
            observer.unobserve(entry.target);
        }
    });
}, {
    threshold: 0.15
});

revealElements.forEach(el => {
    revealOnScroll.observe(el);
});

// UTMパラメータの保存・引き継ぎ & GA4 CTAクリック計測
(function initTrackingAndUtm() {
    const STORAGE_KEY_UTM = 'furatto_nakame_utm_v1';
    const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];

    const urlParams = new URLSearchParams(window.location.search);
    const fromUrl = {};
    let hasUrlUtm = false;
    UTM_KEYS.forEach((key) => {
        const val = urlParams.get(key);
        if (val) {
            fromUrl[key] = val;
            hasUrlUtm = true;
        }
    });

    let stored = {};
    try {
        const raw = localStorage.getItem(STORAGE_KEY_UTM);
        if (raw) stored = JSON.parse(raw) || {};
    } catch (_) {
        stored = {};
    }

    const activeUtm = hasUrlUtm
        ? Object.assign({}, stored, fromUrl)
        : stored;

    if (hasUrlUtm) {
        try {
            localStorage.setItem(STORAGE_KEY_UTM, JSON.stringify(activeUtm));
        } catch (_) {
            // localStorage不可環境ではスキップ
        }
    }

    function decorateApplyLinks() {
        const applyLinks = document.querySelectorAll('a[href*="/lp/apply"]');
        applyLinks.forEach((link) => {
            try {
                const targetUrl = new URL(link.getAttribute('href'), window.location.origin);
                UTM_KEYS.forEach((key) => {
                    if (activeUtm[key] && !targetUrl.searchParams.has(key)) {
                        targetUrl.searchParams.set(key, activeUtm[key]);
                    }
                });
                link.setAttribute('href', targetUrl.toString());
            } catch (_) {
                // 無効なURLはスキップ
            }
        });
    }

    function bindCtaClickEvents() {
        const ctaLinks = document.querySelectorAll('a[data-cta-location]');
        ctaLinks.forEach((link) => {
            link.addEventListener('click', () => {
                const location = link.getAttribute('data-cta-location') || '';
                const href = link.getAttribute('href') || '';
                if (typeof window.gtag === 'function') {
                    window.gtag('event', 'lp_cta_click', {
                        cta_location: location,
                        link_url: href,
                        utm_source: activeUtm.utm_source || '',
                        utm_medium: activeUtm.utm_medium || '',
                        utm_content: activeUtm.utm_content || '',
                    });
                }
            });
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            decorateApplyLinks();
            bindCtaClickEvents();
        });
    } else {
        decorateApplyLinks();
        bindCtaClickEvents();
    }
})();

// Floating Line Popup B-2 Scroll Trigger (Exact 50%+ scroll) & Dismiss
document.addEventListener('DOMContentLoaded', () => {
    const popup = document.getElementById('linePopup');
    const closeBtn = document.getElementById('closePopupBtn');
    let isClosed = false;

    if (closeBtn && popup) {
        closeBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            isClosed = true;
            popup.classList.remove('visible');
            popup.classList.add('closed');
            popup.style.display = 'none';
        });
    }

    const checkScroll = () => {
        if (isClosed || !popup) return;

        const scrollTop = window.pageYOffset || document.documentElement.scrollTop || document.body.scrollTop || 0;
        const windowHeight = window.innerHeight || document.documentElement.clientHeight || document.body.clientHeight || 0;
        const docHeight = Math.max(
            document.body.scrollHeight, document.documentElement.scrollHeight,
            document.body.offsetHeight, document.documentElement.offsetHeight
        );

        const scrollableDistance = docHeight - windowHeight;
        if (scrollableDistance <= 0) return;

        // ページの35%以上スクロールされたら表示（情報だけ見たいスマホユーザーにも届きやすく）
        const scrollPercentage = (scrollTop / scrollableDistance) * 100;

        if (scrollPercentage >= 35) {
            popup.classList.add('visible');
        } else {
            popup.classList.remove('visible');
        }
    };

    window.addEventListener('scroll', checkScroll, { passive: true });
    window.addEventListener('resize', checkScroll, { passive: true });
    checkScroll();
});
