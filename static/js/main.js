// Mobile Navigation Toggle
document.addEventListener('DOMContentLoaded', function() {
    const navToggle = document.querySelector('.nav-toggle');
    const navMenu = document.querySelector('.nav-menu');
    const siteHeader = document.querySelector('header');
    const isStaffPage = document.querySelector('.staff-app') || document.body.classList.contains('staff-shell');
    if (siteHeader && !isStaffPage) {
        const navbarStyle = document.createElement('style');
        navbarStyle.textContent = 'header { position: sticky; top: 0; z-index: 100; transition: transform .22s ease; } header.navbar-hidden { transform: translateY(-100%); } @media (prefers-reduced-motion: reduce) { header { transition: none; } }';
        document.head.appendChild(navbarStyle);
    }

    if (navToggle && navMenu) {
        navToggle.addEventListener('click', function() {
            const isOpen = navMenu.classList.toggle('is-open');
            navToggle.setAttribute('aria-expanded', String(isOpen));
        });
        navMenu.querySelectorAll('a').forEach(link => {
            link.addEventListener('click', function() {
                navMenu.classList.remove('is-open');
                navToggle.setAttribute('aria-expanded', 'false');
            });
        });
    }

    // Hide on downward scrolling and reveal after a small upward movement.
    if (siteHeader && !isStaffPage) {
        let lastScrollY = window.scrollY;
        let upwardDistance = 0;
        let downwardDistance = 0;
        window.addEventListener('scroll', function() {
            const currentY = window.scrollY;
            const delta = currentY - lastScrollY;
            lastScrollY = currentY;
            if (currentY <= 24) {
                siteHeader.classList.remove('navbar-hidden');
                upwardDistance = downwardDistance = 0;
                return;
            }
            if (delta > 0) {
                downwardDistance += delta;
                upwardDistance = 0;
                if (downwardDistance >= 24 && !navMenu?.classList.contains('is-open')) siteHeader.classList.add('navbar-hidden');
            } else if (delta < 0) {
                upwardDistance += Math.abs(delta);
                downwardDistance = 0;
                if (upwardDistance >= 12) siteHeader.classList.remove('navbar-hidden');
            }
        }, { passive: true });
    }

    document.querySelectorAll('a[href^="#"]').forEach(anchor => {
        anchor.addEventListener('click', function (e) {
            if (this.classList.contains('nf-skip-link')) return;
            const hash = this.getAttribute('href');
            if (!hash || hash === '#') return;
            let target;
            try { target = document.getElementById(decodeURIComponent(hash.slice(1))); }
            catch (error) { return; }
            if (!target) return;
            e.preventDefault();
            target.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        });
    });

    const errorTooltip = document.createElement('div');
    errorTooltip.className = 'form-error-tooltip';
    errorTooltip.id = 'form-error-tooltip';
    errorTooltip.setAttribute('role', 'alert');
    document.body.appendChild(errorTooltip);

    function showFieldError(field, message) {
        const inlineError = field.form?.id === 'lesson-inquiry' &&
            document.getElementById(field.id + '-error');
        if (inlineError) {
            errorTooltip.classList.remove('is-visible');
            field.setAttribute('aria-invalid', 'true');
            inlineError.textContent = message;
            field.focus();
            return;
        }
        const fieldBounds = field.getBoundingClientRect();
        errorTooltip.textContent = message;
        errorTooltip.style.left = `${Math.max(12, fieldBounds.left + window.scrollX)}px`;
        errorTooltip.style.top = `${fieldBounds.bottom + window.scrollY + 8}px`;
        errorTooltip.classList.add('is-visible');
        field.setAttribute('aria-invalid', 'true');
        const descriptions = (field.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
        descriptions.push(errorTooltip.id);
        field.setAttribute('aria-describedby', [...new Set(descriptions)].join(' '));
        field.scrollIntoView({ behavior: 'smooth', block: 'center' });
        window.setTimeout(() => field.focus({ preventScroll: true }), 350);
    }

    const inquiry = document.getElementById('lesson-inquiry');
    if (inquiry) {
        const phone = inquiry.elements.namedItem('phone');
        const email = inquiry.elements.namedItem('email');
        const phoneGroup = document.getElementById('phone-contact');
        const emailOption = document.getElementById('email-contact');

        function syncContactMethod() {
            const useEmail = emailOption.open;
            phoneGroup.hidden = useEmail;
            phone.disabled = useEmail;
            phone.required = !useEmail;
            email.disabled = !useEmail;
            email.required = useEmail;

            const inactiveField = useEmail ? phone : email;
            inactiveField.removeAttribute('aria-invalid');
            document.getElementById(inactiveField.id + '-error').textContent = '';
        }

        function validateContactMethod() {
            syncContactMethod();
            const field = emailOption.open ? email : phone;
            field.setCustomValidity('');
            if (field.validity.valueMissing || !field.value.trim()) {
                field.setCustomValidity(field === phone ? 'Enter your mobile number.' : 'Enter your email address.');
            } else if (field === phone && (!/^\+?[\d\s().-]+$/.test(phone.value.trim()) ||
                       !/^\d{7,15}$/.test(phone.value.replace(/\D/g, '')))) {
                phone.setCustomValidity('Enter a valid mobile number, including the area code.');
            } else if (field.validity.typeMismatch) {
                email.setCustomValidity('Enter an email address like name@example.com.');
            }
        }

        emailOption.addEventListener('toggle', syncContactMethod);
        for (const field of [phone, email]) {
            field.addEventListener('input', () => {
                validateContactMethod();
                if (field.hasAttribute('aria-invalid')) {
                    document.getElementById(field.id + '-error').textContent = field.validationMessage;
                }
            });
        }
        inquiry.addEventListener('submit', validateContactMethod);
        syncContactMethod();
        inquiry.querySelector('button[type="submit"]').disabled = false;
    }

    document.querySelectorAll('form').forEach(form => {
        form.noValidate = true;
        form.addEventListener('submit', event => {
            if (form.checkValidity()) return;
            event.preventDefault();
            const firstInvalidField = form.querySelector(':invalid');
            if (firstInvalidField) showFieldError(firstInvalidField, firstInvalidField.validationMessage);
        });
        form.querySelectorAll('input, select, textarea').forEach(field => {
            field.addEventListener('input', () => {
                if (field.checkValidity()) {
                    field.removeAttribute('aria-invalid');
                    errorTooltip.classList.remove('is-visible');
                }
            });
        });
    });

    // Load YouTube's IFrame API only after a visitor chooses to play a video.
    let youtubeIframeApiPromise;
    let youtubePlayerId = 0;
    function loadYouTubeIframeApi() {
        if (window.YT && typeof window.YT.Player === 'function') {
            return Promise.resolve(window.YT);
        }
        if (youtubeIframeApiPromise) return youtubeIframeApiPromise;

        youtubeIframeApiPromise = new Promise((resolve, reject) => {
            const previousReady = window.onYouTubeIframeAPIReady;
            window.onYouTubeIframeAPIReady = function() {
                if (typeof previousReady === 'function') previousReady();
                resolve(window.YT);
            };

            let script = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
            if (!script) {
                script = document.createElement('script');
                script.src = 'https://www.youtube.com/iframe_api';
                script.async = true;
                script.addEventListener('error', () => reject(new Error('YouTube player API failed to load.')), { once: true });
                document.head.appendChild(script);
            } else {
                script.addEventListener('error', () => reject(new Error('YouTube player API failed to load.')), { once: true });
            }
        });
        return youtubeIframeApiPromise;
    }

    function hideUnavailableVideo(preview) {
        // Remove the heading/caption too, but keep any separate image gallery.
        const videoSection = preview.closest('.homepage-video');
        if (!videoSection) {
            preview.remove();
            return;
        }
        const mediaSection = videoSection.closest('.homepage-media');
        videoSection.remove();
        if (mediaSection && !mediaSection.querySelector('.homepage-video, .homepage-gallery')) {
            mediaSection.remove();
        }
    }

    document.querySelectorAll('.video-lite').forEach(preview => {
        preview.querySelector('.video-play')?.addEventListener('click', async () => {
            if (preview.dataset.videoLoading === 'true') return;
            preview.dataset.videoLoading = 'true';

            const videoUrl = preview.dataset.videoUrl;
            const title = preview.dataset.videoTitle || 'Video';
            const createIframe = () => {
                const parsedUrl = new URL(videoUrl, window.location.origin);
                parsedUrl.searchParams.set('autoplay', '1');
                parsedUrl.searchParams.set('enablejsapi', '1');
                parsedUrl.searchParams.set('origin', window.location.origin);

                const iframe = document.createElement('iframe');
                iframe.id = `noteforge-youtube-player-${++youtubePlayerId}`;
                iframe.src = parsedUrl.toString();
                iframe.title = title;
                iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
                iframe.allowFullscreen = true;
                iframe.referrerPolicy = 'strict-origin-when-cross-origin';
                iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share');
                return iframe;
            };

            try {
                const YT = await loadYouTubeIframeApi();
                if (!videoUrl) {
                    hideUnavailableVideo(preview);
                    return;
                }

                const iframe = createIframe();
                preview.replaceChildren(iframe);
                new YT.Player(iframe.id, {
                    events: {
                        onError: event => {
                            // 100 = private/removed; 101 and 150 = embedding not allowed.
                            if ([100, 101, 150].includes(event.data)) {
                                hideUnavailableVideo(preview);
                            }
                        }
                    }
                });
            } catch (error) {
                // Keep playback usable if the API itself is blocked; this fallback cannot inspect player errors.
                if (!videoUrl) {
                    hideUnavailableVideo(preview);
                    return;
                }
                try {
                    const iframe = createIframe();
                    iframe.removeAttribute('id');
                    preview.replaceChildren(iframe);
                } catch (urlError) {
                    hideUnavailableVideo(preview);
                }
            } finally {
                delete preview.dataset.videoLoading;
            }
        });
    });
});

// Copyright dates follow the visitor's current calendar year.
(() => {
    const refresh = () => document.querySelectorAll('[data-copyright-year]').forEach(el => { el.textContent = String(new Date().getFullYear()); });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', refresh); else refresh();
    window.addEventListener('focus', refresh);
    setInterval(refresh, 60000);
})();
