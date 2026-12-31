/**
 * ReadWell Landing Page — Interactive behaviors & Dynamic App URL Wiring
 */

const APP_URL = (import.meta.env.VITE_APP_URL || 'http://localhost:8081').replace(/\/+$/, '');
let activeBillingCycle = 'monthly';

function hydrateAppLinks() {
  document.querySelectorAll('a[data-app-path]').forEach((anchor) => {
    const path = anchor.getAttribute('data-app-path') || '';
    anchor.setAttribute('href', `${APP_URL}${path}`);
  });
}

function updateProLinks(cycle) {
  activeBillingCycle = cycle === 'annual' ? 'annual' : 'monthly';
  document.querySelectorAll('a[data-app-billing="pro"]').forEach((anchor) => {
    anchor.setAttribute('href', `${APP_URL}/billing?plan=pro&cycle=${activeBillingCycle}`);
  });
}

hydrateAppLinks();
updateProLinks(activeBillingCycle);

// ─── Navigation scroll effect ───
const nav = document.getElementById('main-nav');

function handleNavScroll() {
  if (!nav) return;
  if (window.scrollY > 10) {
    nav.classList.add('scrolled');
  } else {
    nav.classList.remove('scrolled');
  }
}

window.addEventListener('scroll', handleNavScroll, { passive: true });

// ─── Mobile nav toggle ───
const mobileToggle = document.getElementById('nav-mobile-toggle');
const mobileOverlay = document.getElementById('mobile-nav-overlay');

function setMobileNavOpen(isOpen) {
  if (!mobileToggle || !mobileOverlay) return;
  mobileOverlay.classList.toggle('active', isOpen);
  mobileToggle.classList.toggle('active', isOpen);
  mobileToggle.setAttribute('aria-expanded', String(isOpen));
  mobileOverlay.setAttribute('aria-hidden', String(!isOpen));
  document.body.style.overflow = isOpen ? 'hidden' : '';
}

if (mobileToggle && mobileOverlay) {
  mobileToggle.addEventListener('click', () => {
    const nextOpen = !mobileOverlay.classList.contains('active');
    setMobileNavOpen(nextOpen);
  });

  mobileOverlay.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => setMobileNavOpen(false));
  });

  mobileOverlay.addEventListener('click', (e) => {
    if (e.target === mobileOverlay) {
      setMobileNavOpen(false);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && mobileOverlay.classList.contains('active')) {
      setMobileNavOpen(false);
      mobileToggle.focus();
    }
  });

  window.addEventListener('resize', () => {
    if (window.innerWidth > 768 && mobileOverlay.classList.contains('active')) {
      setMobileNavOpen(false);
    }
  });
}

// ─── Smooth scroll for section anchor links (skip modal triggers) ───
document.querySelectorAll('a[href^="#"]:not([data-info-modal])').forEach((anchor) => {
  anchor.addEventListener('click', (e) => {
    const targetId = anchor.getAttribute('href');
    if (!targetId || targetId === '#') return;

    const target = document.querySelector(targetId);
    if (target) {
      e.preventDefault();
      const navHeight = nav ? nav.offsetHeight : 64;
      const targetPosition = target.getBoundingClientRect().top + window.scrollY - navHeight - 20;

      window.scrollTo({
        top: targetPosition,
        behavior: 'smooth',
      });
    }
  });
});

// ─── Scroll reveal with IntersectionObserver ───
const revealElements = document.querySelectorAll(
  '.feature-card, .role-card, .family-sim-shell, .world-stage, .step, .testimonial-card, .pricing-card, .pricing-token-band, .section-header, .illustration-img, .showcase-interactive, .cta-card, .ext-download-card, .ext-browser-window, .ext-install-card'
);

revealElements.forEach((el) => el.classList.add('reveal'));

const revealObserver = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('visible');
        revealObserver.unobserve(entry.target);
      }
    });
  },
  {
    threshold: 0.08,
    rootMargin: '0px 0px -24px 0px',
  }
);

revealElements.forEach((el) => revealObserver.observe(el));

function revealPassedElements() {
  const thresholdY = window.innerHeight + 60;
  document.querySelectorAll('.reveal:not(.visible)').forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.top <= thresholdY) {
      if (rect.top < 0) {
        el.style.transitionDelay = '0ms';
      }
      el.classList.add('visible');
      revealObserver.unobserve(el);
    }
  });
}

revealPassedElements();
window.addEventListener('scroll', revealPassedElements, { passive: true });
window.addEventListener('resize', revealPassedElements, { passive: true });

// ─── Stagger reveal for grid items ───
const staggerContainers = document.querySelectorAll('.features-grid, .testimonials-grid, .pricing-grid, .steps');
staggerContainers.forEach((container) => {
  Array.from(container.children).forEach((item, index) => {
    item.style.transitionDelay = `${(index % 3) * 60}ms`;
  });
});

// ─── Count up animation for social proof number ───
function animateCountUp(element, target, duration = 1500) {
  const startTime = performance.now();

  function update(currentTime) {
    const elapsed = currentTime - startTime;
    const progress = Math.min(elapsed / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    const current = Math.floor(eased * target);
    element.textContent = current.toLocaleString() + '+';
    if (progress < 1) {
      requestAnimationFrame(update);
    }
  }

  requestAnimationFrame(update);
}

const socialProofText = document.querySelector('.social-proof-text strong');
if (socialProofText) {
  const countObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          animateCountUp(socialProofText, 2400);
          countObserver.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.5 }
  );

  countObserver.observe(socialProofText);
}

// ─── 1. Hairline Scroll Progress Bar ───
const scrollProgressBar = document.getElementById('scroll-progress');
if (scrollProgressBar) {
  window.addEventListener(
    'scroll',
    () => {
      const scrollTop = window.scrollY;
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      const progress = docHeight > 0 ? (scrollTop / docHeight) * 100 : 0;
      scrollProgressBar.style.width = `${progress}%`;
    },
    { passive: true }
  );
}

// ─── 2. Hero Phone 3D Spatial Stage with Spring Lerp, Glare & Floating Badge Depth ───
const heroPhoneWrapper = document.getElementById('hero-phone-card');
const phoneDevice = document.getElementById('phone-device');
const heroPhoneGlare = document.getElementById('hero-phone-glare');
const badgeStreak = document.getElementById('badge-streak');
const badgeQuiz = document.getElementById('badge-quiz');
const desktopHoverQuery = window.matchMedia('(min-width: 1025px) and (hover: hover)');
const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

function canUse3D() {
  return desktopHoverQuery.matches && !reducedMotionQuery.matches;
}

if (heroPhoneWrapper && phoneDevice) {
  let targetRotX = 2;
  let targetRotY = -4;
  let targetScale = 1;
  let curRotX = 2;
  let curRotY = -4;
  let curScale = 1;
  let rafId = null;

  const renderHero3D = () => {
    curRotX += (targetRotX - curRotX) * 0.12;
    curRotY += (targetRotY - curRotY) * 0.12;
    curScale += (targetScale - curScale) * 0.12;

    phoneDevice.style.transform = `translateZ(0px) rotateX(${curRotX.toFixed(2)}deg) rotateY(${curRotY.toFixed(2)}deg) scale3d(${curScale.toFixed(3)}, ${curScale.toFixed(3)}, ${curScale.toFixed(3)})`;
    phoneDevice.style.setProperty('--phone-shadow-x', `${(-curRotY * 2.2).toFixed(1)}px`);
    phoneDevice.style.setProperty('--phone-shadow-y', `${(26 + curRotX * 1.8).toFixed(1)}px`);
    phoneDevice.style.setProperty('--phone-edge-x', `${(-curRotY * 0.85).toFixed(1)}px`);

    if (badgeStreak) {
      badgeStreak.style.translate = `${(curRotY * 2.0).toFixed(1)}px ${(-curRotX * 1.5).toFixed(1)}px 95px`;
    }
    if (badgeQuiz) {
      badgeQuiz.style.translate = `${(curRotY * 2.4).toFixed(1)}px ${(-curRotX * 1.8).toFixed(1)}px 110px`;
    }

    const settled =
      Math.abs(targetRotX - curRotX) < 0.03 &&
      Math.abs(targetRotY - curRotY) < 0.03 &&
      Math.abs(targetScale - curScale) < 0.002;

    if (!settled) {
      rafId = requestAnimationFrame(renderHero3D);
    } else {
      rafId = null;
    }
  };

  const kickHero3D = () => {
    if (!rafId && canUse3D()) {
      rafId = requestAnimationFrame(renderHero3D);
    }
  };

  heroPhoneWrapper.addEventListener('mousemove', (e) => {
    if (!canUse3D()) return;
    const rect = heroPhoneWrapper.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const normX = (x / rect.width - 0.5) * 2;
    const normY = (y / rect.height - 0.5) * 2;

    targetRotX = -normY * 7.5;
    targetRotY = normX * 8;
    targetScale = 1.02;
    kickHero3D();

    if (heroPhoneGlare) {
      const glareX = (x / rect.width) * 100;
      const glareY = (y / rect.height) * 100;
      heroPhoneGlare.style.background = `radial-gradient(circle at ${glareX}% ${glareY}%, rgba(255, 253, 248, 0.38), transparent 58%)`;
    }
  });

  heroPhoneWrapper.addEventListener('mouseleave', () => {
    if (!canUse3D()) {
      phoneDevice.style.transform = '';
      if (badgeStreak) badgeStreak.style.translate = '';
      if (badgeQuiz) badgeQuiz.style.translate = '';
      return;
    }
    targetRotX = 2;
    targetRotY = -4;
    targetScale = 1;
    kickHero3D();
  });

  window.addEventListener('resize', () => {
    if (!canUse3D()) {
      phoneDevice.style.transform = '';
      if (badgeStreak) badgeStreak.style.translate = '';
      if (badgeQuiz) badgeQuiz.style.translate = '';
    }
  });
}

// ─── 2.05 Reusable Tactile 3D Card & Diorama Tilt Engine ───
function attach3DTilt(selector, { maxTilt = 7, scale = 1.02, perspective = 1000, pauseWhen = null } = {}) {
  const elements = document.querySelectorAll(selector);
  elements.forEach((el) => {
    let raf = null;
    let nextTransform = '';

    el.addEventListener('mousemove', (e) => {
      if (!canUse3D()) return;
      if (pauseWhen && pauseWhen(el)) return;
      const rect = el.getBoundingClientRect();
      const normX = (e.clientX - rect.left) / rect.width - 0.5;
      const normY = (e.clientY - rect.top) / rect.height - 0.5;
      const rotX = (-normY * 2 * maxTilt).toFixed(2);
      const rotY = (normX * 2 * maxTilt).toFixed(2);

      el.classList.add('is-tilting');
      nextTransform = `perspective(${perspective}px) rotateX(${rotX}deg) rotateY(${rotY}deg) scale3d(${scale}, ${scale}, ${scale})`;

      if (!raf) {
        raf = requestAnimationFrame(() => {
          el.style.transform = nextTransform;
          raf = null;
        });
      }
    });

    el.addEventListener('mouseleave', () => {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = null;
      }
      el.classList.remove('is-tilting');
      el.style.transform = '';
    });
  });
}

attach3DTilt('.feature-card', { maxTilt: 7, scale: 1.02, perspective: 950 });
attach3DTilt('.pricing-card', { maxTilt: 5.5, scale: 1.016, perspective: 1100 });
attach3DTilt('.testimonial-card', { maxTilt: 5, scale: 1.015, perspective: 1000 });
attach3DTilt('.step-visual', { maxTilt: 5.5, scale: 1.015, perspective: 1050 });
attach3DTilt('.illustration-wrapper', {
  maxTilt: 4,
  scale: 1.008,
  perspective: 1400,
  pauseWhen: (el) => Boolean(el.querySelector('.overlay-card.is-dragging')),
});

// ─── 2.1 Live App Screen Navigation Simulation ───
const phoneQuizSheet = document.getElementById('phone-quiz-sheet');
const phoneStreakOverlay = document.getElementById('phone-streak-overlay');
const phoneProgressPct = document.getElementById('phone-progress-pct');
const phoneProgressFill = document.getElementById('phone-progress-fill');
const phoneOpt1 = document.getElementById('phone-opt-1');
const phoneOpt2 = document.getElementById('phone-opt-2');
const phoneQuizEvidence = document.getElementById('phone-quiz-evidence');
const phoneTapIndicator = document.getElementById('phone-tap-indicator');
const phoneBtnContinue = document.getElementById('phone-btn-continue');
const readerHighlightP = document.getElementById('reader-highlight-p');

function runSimulationLoop() {
  if (phoneStreakOverlay) phoneStreakOverlay.classList.remove('active');
  if (phoneQuizSheet) phoneQuizSheet.classList.add('sheet-hidden');
  if (phoneOpt1) phoneOpt1.classList.remove('opt-selected');
  if (phoneQuizEvidence) phoneQuizEvidence.classList.remove('visible');
  if (phoneTapIndicator) phoneTapIndicator.classList.remove('tapping');
  if (phoneProgressPct) phoneProgressPct.textContent = '85%';
  if (phoneProgressFill) phoneProgressFill.style.width = '85%';
  if (readerHighlightP) readerHighlightP.classList.add('active-reading');

  setTimeout(() => {
    if (phoneProgressPct) phoneProgressPct.textContent = '92%';
    if (phoneProgressFill) phoneProgressFill.style.width = '92%';
  }, 1200);

  setTimeout(() => {
    if (phoneProgressPct) phoneProgressPct.textContent = '100%';
    if (phoneProgressFill) phoneProgressFill.style.width = '100%';
  }, 2400);

  setTimeout(() => {
    if (phoneQuizSheet) phoneQuizSheet.classList.remove('sheet-hidden');

    setTimeout(() => {
      if (phoneTapIndicator) {
        phoneTapIndicator.style.top = '68%';
        phoneTapIndicator.style.left = '48%';
        phoneTapIndicator.classList.add('tapping');
      }

      setTimeout(() => {
        if (phoneOpt1) phoneOpt1.classList.add('opt-selected');
        if (phoneQuizEvidence) phoneQuizEvidence.classList.add('visible');
        if (phoneTapIndicator) phoneTapIndicator.classList.remove('tapping');
      }, 350);
    }, 1200);
  }, 3600);

  setTimeout(() => {
    if (phoneStreakOverlay) phoneStreakOverlay.classList.add('active');

    setTimeout(() => {
      if (phoneTapIndicator) {
        phoneTapIndicator.style.top = '66%';
        phoneTapIndicator.style.left = '50%';
        phoneTapIndicator.classList.add('tapping');
      }

      setTimeout(() => {
        if (phoneTapIndicator) phoneTapIndicator.classList.remove('tapping');
        setTimeout(runSimulationLoop, 600);
      }, 400);
    }, 2200);
  }, 7600);
}

runSimulationLoop();

if (phoneOpt1) {
  phoneOpt1.addEventListener('click', (e) => {
    e.stopPropagation();
    phoneOpt1.classList.add('opt-selected');
    if (phoneOpt2) phoneOpt2.classList.remove('opt-selected');
    if (phoneQuizEvidence) phoneQuizEvidence.classList.add('visible');
  });
}
if (phoneOpt2) {
  phoneOpt2.addEventListener('click', (e) => {
    e.stopPropagation();
    phoneOpt2.classList.add('opt-selected');
    if (phoneOpt1) phoneOpt1.classList.remove('opt-selected');
    if (phoneQuizEvidence) phoneQuizEvidence.classList.remove('visible');
  });
}
if (phoneBtnContinue) {
  phoneBtnContinue.addEventListener('click', (e) => {
    e.stopPropagation();
    runSimulationLoop();
  });
}

// ─── 3. Interactive How It Works Simulations ───

// Step 1: Import simulation (PDF / URL / Vision OCR)
const uploadCard = document.getElementById('mock-upload-card');
const uploadProgress = document.getElementById('mock-upload-progress');
const progressFill = document.getElementById('mock-progress-fill');
const progressText = document.getElementById('mock-progress-text');
const uploadStatus = document.getElementById('mock-upload-status');
const sourcePills = document.querySelectorAll('.mock-source-pill');
let isUploading = false;
let currentSource = 'pdf';

const sourceSamples = {
  pdf: {
    idle: 'Click to simulate PDF import',
    hint: 'Atomic_Habits_Ch1.pdf',
    working: 'Extracting PDF segments...',
    done: 'Chunked into 14 daily reads! ✅',
  },
  url: {
    idle: 'Click to simulate URL import',
    hint: 'https://fs.blog/mental-models/',
    working: 'Fetching & cleaning web article...',
    done: 'Article ready in 3 segments! ✅',
  },
  ocr: {
    idle: 'Click to simulate Vision OCR',
    hint: 'Scanned_Textbook_p14.jpg',
    working: 'Running Gemini Vision OCR...',
    done: 'Scanned text extracted & synced! ✅',
  },
};

function renderSourcePrompt(source) {
  if (!uploadStatus || isUploading) return;
  const sample = sourceSamples[source] || sourceSamples.pdf;
  uploadStatus.innerHTML = `
    <span class="mock-upload-text">${sample.idle}</span>
    <span class="mock-upload-hint">${sample.hint}</span>
  `;
}

sourcePills.forEach((pill) => {
  pill.addEventListener('click', (e) => {
    e.stopPropagation();
    sourcePills.forEach((p) => p.classList.remove('active'));
    pill.classList.add('active');
    currentSource = pill.getAttribute('data-source') || 'pdf';
    renderSourcePrompt(currentSource);
  });
});

if (uploadCard && uploadProgress && progressFill && uploadStatus) {
  uploadCard.addEventListener('click', () => {
    if (isUploading) return;
    isUploading = true;
    const sample = sourceSamples[currentSource] || sourceSamples.pdf;
    uploadProgress.style.display = 'block';
    progressFill.style.width = '0%';
    if (progressText) progressText.textContent = sample.working;
    const textEl = uploadStatus.querySelector('.mock-upload-text');
    if (textEl) textEl.textContent = `Importing ${sample.hint}...`;

    let p = 0;
    const interval = setInterval(() => {
      p += 25;
      progressFill.style.width = `${p}%`;
      if (p >= 100) {
        clearInterval(interval);
        setTimeout(() => {
          uploadProgress.style.display = 'none';
          uploadStatus.innerHTML = `
            <span class="mock-upload-text" style="color: #456E3E;">${sample.done}</span>
            <span class="mock-upload-hint">Click to test again</span>
          `;
          isUploading = false;
        }, 300);
      }
    }, 100);
  });

  uploadCard.addEventListener('keydown', (e) => {
    if (e.target !== uploadCard) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      uploadCard.click();
    }
  });
}

// Step 2: Simplify & TTS Audio Listen Mode interactive demo
const readerPassage = document.getElementById('mock-reader-passage');
const btnSimplify = document.getElementById('btn-demo-simplify');
const btnTts = document.getElementById('btn-demo-tts');
const ttsStatus = document.getElementById('mock-tts-status');
let isSimplified = false;
let isListening = false;

if (readerPassage && btnSimplify && btnTts && ttsStatus) {
  const originalText = '"Compounding behavioral loops rely on low-friction environmental cues paired with immediate neurochemical feedback."';
  const simplifiedText = 'Plain-language view: Habits stick faster when your surroundings make the first step obvious and your brain feels a quick win.';

  btnSimplify.addEventListener('click', (e) => {
    e.stopPropagation();
    isSimplified = !isSimplified;
    btnSimplify.classList.toggle('active', isSimplified);
    readerPassage.textContent = isSimplified ? simplifiedText : originalText;
    ttsStatus.textContent = isSimplified
      ? '✨ Simplified section active (Paper theme)'
      : 'Original passage • Tap Simplify or Listen';
  });

  btnTts.addEventListener('click', (e) => {
    e.stopPropagation();
    isListening = !isListening;
    btnTts.classList.toggle('active', isListening);
    btnTts.textContent = isListening ? '⏸ Pause Audio' : '🔊 Listen (TTS)';
    ttsStatus.textContent = isListening
      ? '🎧 Audio Listen Mode playing • 1.0x speed'
      : (isSimplified ? '✨ Simplified section active (Paper theme)' : 'Original passage • Tap Simplify or Listen');
  });
}

// Step 3: Quiz interactive demo
const quizOpts = document.querySelectorAll('.mock-quiz-opt');
const quizFeedback = document.getElementById('feedback-badge');

quizOpts.forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isCorrect = btn.getAttribute('data-correct') === 'true';

    quizOpts.forEach((b) => b.classList.remove('opt-correct', 'opt-incorrect'));

    if (isCorrect) {
      btn.classList.add('opt-correct');
      if (quizFeedback) {
        quizFeedback.innerHTML = '✨ <strong>Correct! +10 XP</strong> • Evidence: "cues paired with immediate feedback"';
        quizFeedback.style.color = '#2D4D28';
        quizFeedback.style.borderColor = '#6A9862';
        quizFeedback.style.background = '#EDF4EA';
      }
    } else {
      btn.classList.add('opt-incorrect');
      if (quizFeedback) {
        quizFeedback.innerHTML = '❌ <em>Not quite</em> — Habits thrive on cues &amp; instant feedback';
        quizFeedback.style.color = '#991B1B';
        quizFeedback.style.borderColor = '#DC2626';
        quizFeedback.style.background = '#FEF2F2';
      }
    }
  });

  btn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      btn.click();
    }
  });
});

// Step 4: Streak claim demo
const streakBtn = document.getElementById('btn-demo-streak');
const streakFlame = document.getElementById('interactive-streak-flame');
const streakCount = document.getElementById('interactive-streak-count');
const streakFill = document.getElementById('interactive-streak-fill');
const streakBadge = document.getElementById('interactive-streak-label');
let streakCompleted = false;

if (streakBtn && streakFlame && streakCount) {
  streakBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!streakCompleted) {
      streakCompleted = true;
      streakFlame.classList.add('flame-burst');
      streakCount.innerHTML = '15 day streak! 🔥';
      streakCount.style.color = '#B85839';
      if (streakFill) streakFill.style.width = '100%';
      if (streakBadge) {
        streakBadge.textContent = '🎉 Streak preserved + 4 SM-2 cards queued • +25 XP';
        streakBadge.style.color = '#3E6637';
        streakBadge.style.fontWeight = '700';
      }
      streakBtn.innerHTML = '<span>Session Completed!</span><span class="streak-xp-pill">Done</span>';
      streakBtn.style.background = '#6A9862';

      setTimeout(() => {
        streakFlame.classList.remove('flame-burst');
      }, 700);
    } else {
      streakCompleted = false;
      streakCount.innerHTML = '14 day streak!';
      streakCount.style.color = '';
      if (streakFill) streakFill.style.width = '70%';
      if (streakBadge) {
        streakBadge.textContent = '❄️ 1 Streak Freeze active • 4 SM-2 cards due';
        streakBadge.style.color = '';
        streakBadge.style.fontWeight = '';
      }
      streakBtn.innerHTML = '<span>Complete today\'s read</span><span class="streak-xp-pill">+25 XP</span>';
      streakBtn.style.background = '';
    }
  });

  streakBtn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      streakBtn.click();
    }
  });
}

// ─── 4. Pricing Billing Cycle Toggle ───
const btnMonthly = document.getElementById('btn-billing-monthly');
const btnAnnual = document.getElementById('btn-billing-annual');
const priceVal = document.getElementById('price-pro-val');
const pricePeriod = document.getElementById('price-pro-period');
const priceDesc = document.getElementById('pricing-desc-pro');

if (btnMonthly && btnAnnual && priceVal) {
  btnAnnual.addEventListener('click', () => {
    btnAnnual.classList.add('active');
    btnMonthly.classList.remove('active');
    btnAnnual.setAttribute('aria-selected', 'true');
    btnMonthly.setAttribute('aria-selected', 'false');

    priceVal.textContent = '3.99';
    if (pricePeriod) pricePeriod.textContent = '/month';
    if (priceDesc) priceDesc.textContent = 'Billed annually ($47.88/yr via PayPal Business) • Save 20%';
    updateProLinks('annual');
  });

  btnMonthly.addEventListener('click', () => {
    btnMonthly.classList.add('active');
    btnAnnual.classList.remove('active');
    btnMonthly.setAttribute('aria-selected', 'true');
    btnAnnual.setAttribute('aria-selected', 'false');

    priceVal.textContent = '4.99';
    if (pricePeriod) pricePeriod.textContent = '/month';
    if (priceDesc) priceDesc.textContent = 'Billed monthly via PayPal Business • Cancel anytime';
    updateProLinks('monthly');
  });
}

// ─── 5. Dynamic Card Spotlights ───
const spotlightCards = document.querySelectorAll('.feature-card, .testimonial-card');
spotlightCards.forEach((card) => {
  card.addEventListener('mousemove', (e) => {
    const rect = card.getBoundingClientRect();
    card.style.setProperty('--mouse-x', `${e.clientX - rect.left}px`);
    card.style.setProperty('--mouse-y', `${e.clientY - rect.top}px`);
  });
});

// ─── 6. 3-Phone Showcase Interactivity & Mobile Tabs ───
const showcaseInteractive = document.querySelector('.showcase-interactive');
const showcasePhones = document.querySelectorAll('.showcase-phone');
const showcaseTabs = document.querySelectorAll('.showcase-tab-btn');
const desktopShowcaseQuery = window.matchMedia('(min-width: 1025px)');

if (showcaseTabs.length > 0 && showcasePhones.length > 0) {
  showcaseTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.getAttribute('data-phone-target');
      showcaseTabs.forEach((t) => {
        const isActive = t === tab;
        t.classList.toggle('active', isActive);
        t.setAttribute('aria-selected', String(isActive));
      });
      showcasePhones.forEach((phone) => {
        phone.classList.toggle('mobile-active', phone.getAttribute('data-phone') === target);
      });
    });
  });
}

if (showcaseInteractive && showcasePhones.length > 0) {
  showcaseInteractive.addEventListener('mousemove', (e) => {
    if (!desktopShowcaseQuery.matches) return;
    const rect = showcaseInteractive.getBoundingClientRect();
    const normX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    const normY = ((e.clientY - rect.top) / rect.height - 0.5) * 2;

    showcasePhones.forEach((phone, index) => {
      let baseRotateZ = 0;
      let baseTranslateX = 0;
      let baseScale = 1;

      if (phone.classList.contains('phone-left')) {
        baseTranslateX = -240;
        baseRotateZ = -14;
        baseScale = 0.9;
      } else if (phone.classList.contains('phone-center')) {
        baseTranslateX = 0;
        baseRotateZ = 0;
        baseScale = 1.04;
      } else if (phone.classList.contains('phone-right')) {
        baseTranslateX = 240;
        baseRotateZ = 14;
        baseScale = 0.9;
      }

      const factor = (index + 1) * 2.5;
      const rotX = -normY * factor;
      const rotY = normX * factor;
      const tX = baseTranslateX + normX * (factor * 2.5);
      const tY = normY * (factor * 2.5);

      phone.style.transform = `translateX(${tX}px) translateY(${tY}px) scale(${baseScale}) rotateZ(${baseRotateZ}deg) rotateX(${rotX}deg) rotateY(${rotY}deg)`;
    });
  });

  showcaseInteractive.addEventListener('mouseleave', () => {
    showcasePhones.forEach((phone) => {
      phone.style.transform = '';
    });
  });

  window.addEventListener('resize', () => {
    if (!desktopShowcaseQuery.matches) {
      showcasePhones.forEach((phone) => {
        phone.style.transform = '';
      });
    }
  });
}

// ─── 7. Draggable Illustration Cards (Desktop/Tablet absolute mode only) ───
const illustrationWrapper = document.querySelector('.illustration-wrapper');
const overlayCards = document.querySelectorAll('.overlay-card');

if (illustrationWrapper && overlayCards.length > 0) {
  let activeCard = null;
  let startX = 0;
  let startY = 0;

  const dragStart = (e, card) => {
    if (window.getComputedStyle(card).position !== 'absolute') return;
    e.preventDefault();
    illustrationWrapper.classList.remove('is-tilting');
    illustrationWrapper.style.transform = '';
    activeCard = card;
    activeCard.classList.add('is-dragging');

    const clientX = e.type.includes('mouse') ? e.clientX : e.touches[0].clientX;
    const clientY = e.type.includes('mouse') ? e.clientY : e.touches[0].clientY;
    const rect = activeCard.getBoundingClientRect();

    startX = clientX - rect.left;
    startY = clientY - rect.top;

    overlayCards.forEach((c) => {
      c.style.zIndex = '10';
    });
    activeCard.style.zIndex = '30';
  };

  const dragMove = (e) => {
    if (!activeCard) return;
    const clientX = e.type.includes('mouse') ? e.clientX : e.touches[0].clientX;
    const clientY = e.type.includes('mouse') ? e.clientY : e.touches[0].clientY;
    const wrapperRect = illustrationWrapper.getBoundingClientRect();

    let x = clientX - wrapperRect.left - startX;
    let y = clientY - wrapperRect.top - startY;

    const maxX = wrapperRect.width - activeCard.offsetWidth;
    const maxY = wrapperRect.height - activeCard.offsetHeight;

    x = Math.max(0, Math.min(x, maxX));
    y = Math.max(0, Math.min(y, maxY));

    activeCard.style.left = `${(x / wrapperRect.width) * 100}%`;
    activeCard.style.top = `${(y / wrapperRect.height) * 100}%`;
  };

  const dragEnd = () => {
    if (!activeCard) return;
    activeCard.classList.remove('is-dragging');
    activeCard = null;
  };

  overlayCards.forEach((card) => {
    card.addEventListener('mousedown', (e) => dragStart(e, card));
    card.addEventListener('touchstart', (e) => dragStart(e, card), { passive: false });
  });

  document.addEventListener('mousemove', dragMove);
  document.addEventListener('mouseup', dragEnd);
  document.addEventListener('touchmove', dragMove, { passive: false });
  document.addEventListener('touchend', dragEnd);
}

// ─── 8. Accessible Footer Info Modal ───
const infoModal = document.getElementById('info-modal');
const infoModalTitle = document.getElementById('info-modal-title');
const infoModalBody = document.getElementById('info-modal-body');
const infoModalClose = document.getElementById('info-modal-close');
let lastFocusedElement = null;

const infoContent = {
  extension: {
    title: 'ReadWell Browser Extension',
    html: `
      <p>Read any web article, PDF, right-clicked link, or highlighted passage directly through ReadWell without breaking your reading flow.</p>
      <ul>
        <li><strong>Read in ReadWell:</strong> Extracts clean article text or PDFs (including arXiv and login-gated PDFs) and hands the full text straight into ReadWell in one click.</li>
        <li><strong>Inline Quiz Me Drawer:</strong> Highlight 50+ characters or press <code>Alt+Shift+Q</code> for a 5-question evidence-quoted quiz right inside the webpage.</li>
        <li><strong>Automatic Account Sync:</strong> Shares your ReadWell account, daily streaks, XP, and Pro quota automatically.</li>
      </ul>
      <p style="margin-top: 14px;"><a href="/downloads/readwell-extension.zip" download="readwell-extension.zip" style="color: #B85839; font-weight: 700; text-decoration: underline;">Download ReadWell Extension (.zip) &rarr;</a></p>
    `,
  },
  faq: {
    title: 'Help & Frequently Asked Questions',
    html: `
      <p><strong>How do Parent, Kid, and Individual accounts differ?</strong></p>
      <p>Parents manage a <em>Family Salon</em> with a Token Vault, shared books, live green reading checkmarks, automatic quiz updates, and 1-tap star rewards. Kids join with a 6-character invite code (no email needed) into an <em>Adventure Quest</em> with original-format illustrated PDFs. Solo readers use the minimalist <em>Reading Atelier</em>.</p>
      <p><strong>How does ReadWell Free vs. Pro work?</strong></p>
      <p>ReadWell Free includes up to 3 active books, 25 PDF pages/book, 5 quizzes/day, 5 Socratic Coach messages/day, 2 Simplify/day, 3 OCR or URL extracts/day, and 5 Browser Extension saves/month. ReadWell Pro ($4.99/mo or $47.88/yr via PayPal Business) unlocks unlimited books, 150 PDF pages/book with OCR, unlimited AI tools, SM-2 Flashcards, TTS Audio Mode, 1 Streak Freeze/week, and notes export.</p>
    `,
  },
  changelog: {
    title: 'What\'s New in ReadWell · Lire',
    html: `
      <ul>
        <li><strong>Parent Family Salon &amp; Kid Adventure Quest:</strong> Token Vault, 6-character kid invite codes, live emerald reading checkmarks, real-time 2-way Family Chat, auto AI Quiz cards, and 1-tap +10 ⭐ star rewards.</li>
        <li><strong>10 Cultural Language Worlds &amp; Archival Bookplate Art:</strong> Historical museum plates, slow translucent Ken Burns backdrops, mineral palettes, and bi-directional language ↔ theme sync (including Arabic RTL).</li>
        <li><strong>Original-Format PDF Preservation &amp; Browser Extension v1.2.0:</strong> Keep PDF images intact in their original layout, or clip web essays &amp; arXiv PDFs straight into Lire from Chrome, Edge, Brave, or Arc.</li>
        <li><strong>PayPal Business Pro Billing:</strong> Monthly ($4.99/mo) and Annual ($47.88/yr, Save 20%) plans with instant server-side entitlement syncing.</li>
      </ul>
    `,
  },
  privacy: {
    title: 'Privacy Policy Summary',
    html: `
      <p>ReadWell keeps your reading library, highlights, quiz answers, and Socratic Coach memory strictly scoped to your account.</p>
      <ul>
        <li><strong>Kid Safety (No Child Email Required):</strong> Kids join a parent's Family Salon using a 6-character invite code—no personal email, payment card, or public social feed is required.</li>
        <li><strong>AI Processing:</strong> Gemini API calls are executed strictly server-side; your API keys and reading tokens are never exposed in client bundles.</li>
        <li><strong>Billing Security:</strong> Payments and subscriptions are processed directly through PayPal Business checkout and verified via signed server-side webhooks.</li>
        <li><strong>Export &amp; Control:</strong> Export your highlights and SM-2 flashcards anytime or manage your subscription from Profile &amp; Billing.</li>
      </ul>
    `,
  },
  terms: {
    title: 'Terms of Service Summary',
    html: `
      <p>By using ReadWell, you retain full ownership of your uploaded PDFs, saved web articles, highlights, and study notes.</p>
      <ul>
        <li><strong>Subscriptions:</strong> ReadWell Pro renews monthly or annually via PayPal Business until cancelled. You can cancel anytime and keep access through the end of your billing period.</li>
        <li><strong>Family Token Vault:</strong> One-time token packs are purchased exclusively by parent accounts and allocated to linked children inside the Family Salon.</li>
        <li><strong>Fair Use:</strong> Free-tier daily quotas reset daily; Pro accounts receive priority AI processing and expanded PDF page limits (150 pages/book).</li>
      </ul>
    `,
  },
  contact: {
    title: 'Contact ReadWell',
    html: () => `
      <p>Need help with PDF imports, PayPal Business billing, or the Chrome Extension?</p>
      <ul>
        <li><strong>In-App Support:</strong> Open <em>Profile &rarr; Billing &amp; Support</em> inside the ReadWell web or mobile app.</li>
        <li><strong>Account &amp; Billing Link:</strong> Sign in at <a href="${APP_URL}/login" style="color: #B85839; text-decoration: underline;">ReadWell App</a> or manage your plan on the <a href="${APP_URL}/billing?plan=pro&amp;cycle=${activeBillingCycle}" style="color: #B85839; text-decoration: underline;">Billing page</a>.</li>
      </ul>
    `,
  },
};

function openInfoModal(key, triggerEl) {
  if (!infoModal || !infoModalTitle || !infoModalBody) return;
  const entry = infoContent[key];
  if (!entry) return;
  lastFocusedElement = triggerEl || document.activeElement;
  infoModalTitle.textContent = entry.title;
  infoModalBody.innerHTML = typeof entry.html === 'function' ? entry.html() : entry.html;
  infoModal.hidden = false;
  document.body.style.overflow = 'hidden';
  if (infoModalClose) infoModalClose.focus();
}

function closeInfoModal() {
  if (!infoModal || infoModal.hidden) return;
  infoModal.hidden = true;
  if (!mobileOverlay || !mobileOverlay.classList.contains('active')) {
    document.body.style.overflow = '';
  }
  if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
    lastFocusedElement.focus();
  }
}

document.querySelectorAll('[data-info-modal]').forEach((trigger) => {
  trigger.addEventListener('click', (e) => {
    e.preventDefault();
    const key = trigger.getAttribute('data-info-modal');
    if (key) openInfoModal(key, trigger);
  });
});

if (infoModalClose) {
  infoModalClose.addEventListener('click', closeInfoModal);
}

if (infoModal) {
  infoModal.addEventListener('click', (e) => {
    if (e.target === infoModal) closeInfoModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !infoModal.hidden) {
      closeInfoModal();
    }
  });
}

// ─── 9. Browser Extension Download Hub & Interactive Preview ───
(function initExtensionSection() {
  const section = document.getElementById('extension');
  if (!section) return;

  // 1) Detect Chromium flavor to tailor the extensions URL and highlight badge
  const ua = navigator.userAgent || '';
  let detectedKey = 'chrome';
  let detectedLabel = 'Chrome';
  let extensionsUrl = 'chrome://extensions';

  if (/Edg\//i.test(ua)) {
    detectedKey = 'edge';
    detectedLabel = 'Microsoft Edge';
    extensionsUrl = 'edge://extensions';
  } else if (/OPR\//i.test(ua)) {
    detectedKey = 'opera';
    detectedLabel = 'Opera';
    extensionsUrl = 'opera://extensions';
  } else if (typeof navigator.brave === 'object') {
    detectedKey = 'brave';
    detectedLabel = 'Brave';
    extensionsUrl = 'brave://extensions';
  } else if (/Arc\//i.test(ua)) {
    detectedKey = 'arc';
    detectedLabel = 'Arc';
    extensionsUrl = 'arc://extensions';
  }

  const chip = section.querySelector(`.ext-browser-chip[data-browser="${detectedKey}"]`);
  if (chip) chip.classList.add('is-detected');

  const urlCodeEl = document.getElementById('ext-browser-url');
  if (urlCodeEl) urlCodeEl.textContent = extensionsUrl;
  section.querySelectorAll('.ext-inline-browser-url').forEach((el) => {
    el.textContent = extensionsUrl;
  });

  const detectedNote = document.getElementById('ext-browser-detected-note');
  if (detectedNote && /Chrome|Edg|OPR|Arc/i.test(ua)) {
    detectedNote.textContent = `Detected ${detectedLabel} — copy ${extensionsUrl}, enable Developer mode, and load the unzipped folder.`;
  }

  // 2) Copy-to-clipboard helper with clean visual feedback
  async function copyWithFeedback(button, text) {
    if (!button || !text) return;
    const original = button.textContent;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        area.remove();
      }
      button.textContent = 'Copied!';
      setTimeout(() => {
        button.textContent = original;
      }, 1800);
    } catch {
      button.textContent = 'Select & Copy';
      setTimeout(() => {
        button.textContent = original;
      }, 1800);
    }
  }

  const copyUrlBtn = document.getElementById('ext-copy-url');
  if (copyUrlBtn) {
    copyUrlBtn.addEventListener('click', () => {
      void copyWithFeedback(copyUrlBtn, extensionsUrl);
    });
  }

  // 3) Hydrate live package version, size & SHA-256 from /downloads/latest.json
  const versionEl = document.getElementById('ext-meta-version');
  const sizeEl = document.getElementById('ext-meta-size');
  const filesEl = document.getElementById('ext-meta-files');
  const shaEl = document.getElementById('ext-meta-sha256');
  const downloadBtn = document.getElementById('btn-download-extension');
  let latestSha256 = '';

  fetch('/downloads/latest.json', { cache: 'no-cache' })
    .then((res) => (res.ok ? res.json() : null))
    .then((meta) => {
      if (!meta || typeof meta !== 'object') return;
      if (versionEl && meta.version) versionEl.textContent = `v${meta.version}`;
      if (sizeEl && typeof meta.bytes === 'number') {
        sizeEl.textContent = `${Math.max(1, Math.round(meta.bytes / 1024))} KB`;
      }
      if (filesEl && typeof meta.files === 'number') {
        filesEl.textContent = `${meta.files} files`;
      }
      if (shaEl && typeof meta.sha256 === 'string') {
        latestSha256 = meta.sha256;
        shaEl.textContent = meta.sha256;
      }
      if (downloadBtn && typeof meta.file === 'string') {
        downloadBtn.setAttribute('href', `/downloads/${meta.file}`);
        if (meta.versionedFile) {
          downloadBtn.setAttribute('download', meta.versionedFile);
        }
      }
    })
    .catch(() => {
      if (shaEl) shaEl.textContent = 'Available after build (pnpm run extension:package)';
    });

  const checksumToggle = document.getElementById('ext-checksum-toggle');
  const checksumDrawer = document.getElementById('ext-checksum-drawer');
  if (checksumToggle && checksumDrawer) {
    checksumToggle.addEventListener('click', () => {
      const opening = checksumDrawer.hidden;
      checksumDrawer.hidden = !opening;
      checksumToggle.setAttribute('aria-expanded', String(opening));
    });
  }

  const copyShaBtn = document.getElementById('ext-copy-sha256');
  if (copyShaBtn) {
    copyShaBtn.addEventListener('click', () => {
      void copyWithFeedback(copyShaBtn, latestSha256 || shaEl?.textContent || '');
    });
  }

  // 4) Interactive 3-tab preview (Web Article / PDF Paper / Highlight Quiz)
  const previewUrls = {
    article: 'https://paulgraham.com/read.html',
    pdf: 'https://arxiv.org/pdf/1706.03762',
    quiz: 'https://readwell.app/essays/retrieval-practice',
  };
  const previewUrlEl = document.getElementById('ext-preview-url');
  const tabBtns = section.querySelectorAll('.ext-tab-btn');
  const panes = section.querySelectorAll('[data-ext-pane]');

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-ext-tab');
      tabBtns.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
      panes.forEach((pane) => {
        const match = pane.getAttribute('data-ext-pane') === target;
        pane.classList.toggle('active', match);
        pane.hidden = !match;
      });
      if (previewUrlEl && target && previewUrls[target]) {
        previewUrlEl.textContent = previewUrls[target];
      }
    });
  });

  // 5) Interactive sample quiz option inside Preview Tab 3
  const quizOpts = section.querySelectorAll('.ext-quiz-opt');
  const quizFeedback = document.getElementById('ext-quiz-feedback');
  quizOpts.forEach((opt) => {
    opt.addEventListener('click', () => {
      const isCorrect = opt.getAttribute('data-ext-answer') === 'correct';
      quizOpts.forEach((o) => o.classList.remove('is-correct', 'is-wrong'));
      opt.classList.add(isCorrect ? 'is-correct' : 'is-wrong');
      if (quizFeedback) {
        quizFeedback.textContent = isCorrect
          ? '✓ Spot on! Evidence: "paused after every section to answer short comprehension questions" (+10 XP)'
          : 'Not quite — the passage contrasts rereading with pausing to answer comprehension questions.';
      }
    });
  });
})();

// ─── 10. Interactive Real-Time Parent <-> Kid Reading Loop Simulator ───
(function initFamilySimulator() {
  const shell = document.getElementById('family-live-demo');
  if (!shell) return;

  const stepBtns = shell.querySelectorAll('.sim-step-btn');
  const quizCard = document.getElementById('sim-quiz-update');
  const parentNote = document.getElementById('sim-parent-note');
  const rewardBanner = document.getElementById('sim-reward-banner');
  const liveStatus = document.getElementById('sim-live-status');
  const vaultText = document.getElementById('sim-vault-text');
  const starsText = document.getElementById('sim-stars-text');
  const parentHint = document.getElementById('sim-parent-hint');
  const kidStatus = document.getElementById('sim-kid-status');
  const inlineRewardBtn = document.getElementById('sim-inline-reward-btn');

  function applySimStep(step) {
    shell.setAttribute('data-sim-step', step);
    stepBtns.forEach((btn) => {
      const active = btn.getAttribute('data-sim-target') === step;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    if (step === 'read') {
      if (quizCard) quizCard.hidden = true;
      if (parentNote) parentNote.hidden = true;
      if (rewardBanner) rewardBanner.hidden = true;
      if (liveStatus) liveStatus.textContent = 'Zayd is online · Reading The Lantern of Baghdad · p. 1';
      if (vaultText) vaultText.textContent = '140 tokens';
      if (starsText) starsText.textContent = '25 ⭐';
      if (parentHint) parentHint.textContent = 'Real-time presence active — waiting for quiz update';
      if (kidStatus) kidStatus.textContent = 'Currently reading Page 1 · Your parent sees the green reading check in real time.';
      if (inlineRewardBtn) {
        inlineRewardBtn.textContent = 'Award +10 ⭐';
        inlineRewardBtn.classList.remove('is-sent');
      }
    } else if (step === 'quiz') {
      if (quizCard) quizCard.hidden = false;
      if (parentNote) parentNote.hidden = true;
      if (rewardBanner) rewardBanner.hidden = true;
      if (liveStatus) liveStatus.textContent = 'Zayd finished Chapter 1 Quiz · 5/5 (100%)';
      if (vaultText) vaultText.textContent = '140 tokens';
      if (starsText) starsText.textContent = '25 ⭐';
      if (parentHint) parentHint.textContent = 'Quiz verified — tap Award +10 ⭐ to celebrate!';
      if (kidStatus) kidStatus.textContent = 'Chapter 1 Quiz passed (5/5)! Waiting for parent encouragement.';
      if (inlineRewardBtn) {
        inlineRewardBtn.textContent = 'Award +10 ⭐';
        inlineRewardBtn.classList.remove('is-sent');
      }
    } else if (step === 'reward') {
      if (quizCard) quizCard.hidden = false;
      if (parentNote) parentNote.hidden = false;
      if (rewardBanner) rewardBanner.hidden = false;
      if (liveStatus) liveStatus.textContent = 'Reward delivered · Zayd received +10 ⭐ in real time';
      if (vaultText) vaultText.textContent = '130 tokens';
      if (starsText) starsText.textContent = '35 ⭐';
      if (parentHint) parentHint.textContent = '10 tokens gifted from Family Vault · Note delivered';
      if (kidStatus) kidStatus.textContent = 'Reward Unlocked! +10 ⭐ added to Zayd’s adventure log.';
      if (inlineRewardBtn) {
        inlineRewardBtn.textContent = 'Sent +10 ⭐ ✓';
        inlineRewardBtn.classList.add('is-sent');
      }
    }
  }

  stepBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-sim-target');
      if (target) applySimStep(target);
    });
  });

  if (inlineRewardBtn) {
    inlineRewardBtn.addEventListener('click', () => applySimStep('reward'));
  }

  applySimStep('read');
})();

// ─── 11. 10 Historical Cultural Worlds Interactive Gallery ───
(function initCulturalWorlds() {
  const stage = document.getElementById('world-stage');
  const pillContainer = document.getElementById('world-pills');
  if (!stage || !pillContainer) return;

  const WORLDS = {
    arabian: {
      title: 'Arabian Tales',
      nativeLabel: 'العربية',
      rtl: true,
      syncLabel: 'Auto-syncs app language & RTL',
      heroTitle: 'Young Faris · Knight-Scholar',
      tradition: 'After al-Wasiti’s Maqamat, Baghdad 1237',
      mottoNative: 'خير جليس في الزمان كتاب',
      mottoEn: '“The best companion in all times is a book.”',
      attr: '— al-Mutanabbi',
      parentGreeting: '“Ahlan”',
      kidGreeting: '“Salam”',
      plate: '/themes/theme-arabian-warrior.jpg',
      ambient: '/themes/theme-arabian-palace.jpg',
      swatches: ['#0E7C7B', '#B8333A', '#D4A13E'],
    },
    chinese: {
      title: 'Jade Dynasty',
      nativeLabel: '中文',
      rtl: false,
      syncLabel: 'Auto-syncs app language & theme',
      heroTitle: 'Young Scholar & Pine Scroll',
      tradition: 'Southern Song gongbi ink on silk (after Ma Lin)',
      mottoNative: '读书破万卷，下笔如有神',
      mottoEn: '“Read ten thousand books, and your brush will move as if inspired.”',
      attr: '— Du Fu',
      parentGreeting: '“Huānyíng”',
      kidGreeting: '“Nǐ hǎo”',
      plate: '/themes/theme-chinese-scholar.jpg',
      ambient: '/themes/theme-chinese-salon.jpg',
      swatches: ['#C0322B', '#2C7A5B', '#D9A441'],
    },
    italian: {
      title: 'Italian Renaissance',
      nativeLabel: 'Italiano',
      rtl: false,
      syncLabel: 'Auto-syncs app language & theme',
      heroTitle: 'Young Apprentice · Atelier Codex',
      tradition: 'Quattrocento ink & tempera · Antonello study',
      mottoNative: 'Imparare è l’unica cosa di cui la mente non si stanca mai',
      mottoEn: '“Learning never exhausts the mind.”',
      attr: '— Leonardo da Vinci',
      parentGreeting: '“Benvenuti”',
      kidGreeting: '“Ciao”',
      plate: '/themes/theme-italian-inventor.jpg',
      ambient: '/themes/theme-italian-salon.jpg',
      swatches: ['#C85D3B', '#28669A', '#5E7F43'],
    },
    japanese: {
      title: 'Sakura Quest',
      nativeLabel: '日本語',
      rtl: false,
      syncLabel: 'Auto-syncs app language & theme',
      heroTitle: 'Samurai-Scholar · Washi Folio',
      tradition: 'Edo mokuhanga woodblock on washi',
      mottoNative: '塵も積もれば山となる',
      mottoEn: '“Even dust, piled up, becomes a mountain.”',
      attr: '— Japanese proverb',
      parentGreeting: '“Yōkoso”',
      kidGreeting: '“Konnichiwa”',
      plate: '/themes/theme-japanese-samurai.jpg',
      ambient: '/themes/theme-japanese-salon.jpg',
      swatches: ['#2E4A7D', '#C95A75', '#C84B31'],
    },
    spanish: {
      title: 'Sol de España',
      nativeLabel: 'Español',
      rtl: false,
      syncLabel: 'Auto-syncs app language & theme',
      heroTitle: 'Young Astrolabe Chronicler',
      tradition: 'Alfonsine scriptorium miniature on vellum',
      mottoNative: 'El que lee mucho y anda mucho, ve mucho y sabe mucho',
      mottoEn: '“He who reads much and walks much, sees much and knows much.”',
      attr: '— Cervantes, Don Quixote',
      parentGreeting: '“Bienvenidos”',
      kidGreeting: '“¡Hola”',
      plate: '/themes/theme-spanish-explorer.jpg',
      ambient: '/themes/theme-spanish-salon.jpg',
      swatches: ['#C85527', '#D99418', '#225D94'],
    },
    french: {
      title: 'Lumière Paris',
      nativeLabel: 'Français',
      rtl: false,
      syncLabel: 'Auto-syncs app language & theme',
      heroTitle: 'Young Mousquetaire · Garden Octavo',
      tradition: 'Hand-tinted French eau-forte & Toile de Jouy',
      mottoNative: 'On ne voit bien qu’avec le cœur',
      mottoEn: '“One sees clearly only with the heart.”',
      attr: '— Saint-Exupéry',
      parentGreeting: '“Bienvenue”',
      kidGreeting: '“Bonjour”',
      plate: '/themes/theme-french-musketeer.jpg',
      ambient: '/themes/theme-french-salon.jpg',
      swatches: ['#2C4B8E', '#B88B30', '#A84E68'],
    },
    german: {
      title: 'Märchen Forest',
      nativeLabel: 'Deutsch',
      rtl: false,
      syncLabel: 'Auto-syncs app language & theme',
      heroTitle: 'Woodland Knight-Scholar',
      tradition: 'Hand-colored Nuremberg Holzschnitt & Dürer plate',
      mottoNative: 'Lesen ist ein großes Wunder',
      mottoEn: '“Reading is a great wonder.”',
      attr: '— Marie von Ebner-Eschenbach',
      parentGreeting: '“Willkommen”',
      kidGreeting: '“Hallo”',
      plate: '/themes/theme-german-knight.jpg',
      ambient: '/themes/theme-german-salon.jpg',
      swatches: ['#2E6F4E', '#B88424', '#8C5A3C'],
    },
    portuguese: {
      title: 'Azulejo Voyages',
      nativeLabel: 'Português',
      rtl: false,
      syncLabel: 'Auto-syncs app language & theme',
      heroTitle: 'Young Navigator · Sea Atlas Tile',
      tradition: '18th-century Lisbon cobalt azulejo panel',
      mottoNative: 'Ler é sonhar pela mão de outrem',
      mottoEn: '“To read is to dream guided by another’s hand.”',
      attr: '— Fernando Pessoa',
      parentGreeting: '“Bem-vindos”',
      kidGreeting: '“Olá”',
      plate: '/themes/theme-portuguese-navigator.jpg',
      ambient: '/themes/theme-portuguese-salon.jpg',
      swatches: ['#1F5E94', '#D19929', '#3B8A84'],
    },
    russian: {
      title: 'Winter Firebird',
      nativeLabel: 'Русский',
      rtl: false,
      syncLabel: 'Auto-syncs app language & theme',
      heroTitle: 'Young Reader & the Firebird',
      tradition: 'Golden-Age skazki chromolithograph (Bilibin manner)',
      mottoNative: 'Чтение — вот лучшее учение',
      mottoEn: '“Reading is the best learning.”',
      attr: '— Alexander Pushkin',
      parentGreeting: '“Dobro pozhalovat”',
      kidGreeting: '“Privet”',
      plate: '/themes/theme-russian-firebird.jpg',
      ambient: '/themes/theme-russian-salon.jpg',
      swatches: ['#A82C42', '#31588A', '#D9A33A'],
    },
    english: {
      title: 'Classic Storybook',
      nativeLabel: 'English',
      rtl: false,
      syncLabel: 'Auto-syncs app language & theme',
      heroTitle: 'Window-Seat Quarto Reader',
      tradition: 'Arts & Crafts wood-engraved bookplate & Morris print',
      mottoNative: 'Reading is to the mind what exercise is to the body',
      mottoEn: '“Reading is to the mind what exercise is to the body.”',
      attr: '— Joseph Addison',
      parentGreeting: '“Welcome”',
      kidGreeting: '“Hello”',
      plate: '/themes/theme-english-storybook.jpg',
      ambient: '/themes/theme-english-salon.jpg',
      swatches: ['#CF6D4D', '#6A9862', '#B98F2F'],
    },
  };

  const heroAmbientImg = document.getElementById('hero-ambient-img');
  const worldAmbientImg = document.getElementById('world-ambient-img');
  const worldPlateImg = document.getElementById('world-plate-img');
  const worldPlateTitle = document.getElementById('world-plate-title');
  const worldPlateTradition = document.getElementById('world-plate-tradition');
  const worldNativeLabel = document.getElementById('world-native-label');
  const worldSyncLabel = document.getElementById('world-sync-label');
  const worldTitle = document.getElementById('world-title');
  const worldTradition = document.getElementById('world-tradition');
  const worldMottoNative = document.getElementById('world-motto-native');
  const worldMottoEn = document.getElementById('world-motto-en');
  const worldMottoAttr = document.getElementById('world-motto-attr');
  const worldSwatches = document.getElementById('world-swatches');
  const worldParentGreeting = document.getElementById('world-parent-greeting');
  const worldKidGreeting = document.getElementById('world-kid-greeting');
  const pills = pillContainer.querySelectorAll('.world-pill');

  function selectWorld(id) {
    const data = WORLDS[id];
    if (!data) return;

    pills.forEach((pill) => {
      const isActive = pill.getAttribute('data-world') === id;
      pill.classList.toggle('active', isActive);
      pill.setAttribute('aria-selected', String(isActive));
    });

    stage.style.setProperty('--world-accent', data.swatches[0]);
    stage.style.setProperty('--world-accent-2', data.swatches[1]);
    stage.style.setProperty('--world-accent-3', data.swatches[2]);

    if (worldPlateImg) {
      worldPlateImg.setAttribute('src', data.plate);
      worldPlateImg.setAttribute('alt', `${data.title} — ${data.heroTitle}, ${data.tradition}`);
    }
    if (worldAmbientImg) worldAmbientImg.setAttribute('src', data.ambient);
    if (heroAmbientImg) heroAmbientImg.setAttribute('src', data.ambient);
    if (worldPlateTitle) worldPlateTitle.textContent = data.heroTitle;
    if (worldPlateTradition) worldPlateTradition.textContent = data.tradition;
    if (worldNativeLabel) {
      worldNativeLabel.textContent = data.nativeLabel;
      worldNativeLabel.setAttribute('dir', data.rtl ? 'rtl' : 'ltr');
    }
    if (worldSyncLabel) worldSyncLabel.textContent = data.syncLabel;
    if (worldTitle) worldTitle.textContent = data.title;
    if (worldTradition) worldTradition.textContent = data.tradition;
    if (worldMottoNative) {
      worldMottoNative.textContent = data.mottoNative;
      worldMottoNative.setAttribute('dir', data.rtl ? 'rtl' : 'ltr');
    }
    if (worldMottoEn) worldMottoEn.textContent = data.mottoEn;
    if (worldMottoAttr) worldMottoAttr.textContent = data.attr;
    if (worldParentGreeting) worldParentGreeting.textContent = data.parentGreeting;
    if (worldKidGreeting) worldKidGreeting.textContent = data.kidGreeting;
    if (worldSwatches) {
      worldSwatches.innerHTML = data.swatches
        .map((hex) => `<span class="world-swatch" style="background:${hex}" title="${hex}"></span>`)
        .join('');
    }
  }

  pills.forEach((pill) => {
    pill.addEventListener('click', () => {
      const id = pill.getAttribute('data-world');
      if (id) selectWorld(id);
    });
  });
})();

// ─── 12. Inline 6-Char Kid Invite Code Jump ───
(function initLandingKidCodeForm() {
  const form = document.getElementById('landing-kid-code-form');
  const input = document.getElementById('landing-kid-code-input');
  if (!form || !input) return;

  input.addEventListener('input', () => {
    input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const cleanCode = input.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const targetUrl = cleanCode
      ? `${APP_URL}/login?role=kid&invite=${encodeURIComponent(cleanCode)}`
      : `${APP_URL}/login?role=kid`;
    window.location.href = targetUrl;
  });
})();

// ─── 13. Sanctuary Diorama Scene Switcher (Restored Armchair Reader) ───
(function initDioramaSwitcher() {
  const img = document.getElementById('diorama-main-img');
  const caption = document.getElementById('diorama-caption');
  const pills = document.querySelectorAll('.diorama-pill');
  if (!img || pills.length === 0) return;

  const SCENES = {
    solo: {
      src: '/reading-illustration.jpg',
      alt: 'Woman sitting in a warm armchair under a brass floor lamp reading a hardcover book with floating reading habit cards',
      caption: 'Quiet Armchair Sanctuary · Drag any card or switch scenes above',
    },
    family: {
      src: '/family-reading-illustration.jpg',
      alt: 'Parent and young child sitting together on a cream linen loveseat under a brass floor lamp reading an illustrated storybook',
      caption: 'Parent & Child Storytime · Live reading checks, rewards & family chat synced',
    },
    atelier: {
      src: '/themes/banner-individual-atelier.jpg',
      alt: 'Warm sunlit Individual Reading Atelier study desk with open illustrated book, fountain pen, and wooden shelves',
      caption: 'Atelier Study Desk · Calm solo focus for PDFs, highlights & SM-2 flashcards',
    },
  };

  pills.forEach((pill) => {
    pill.addEventListener('click', () => {
      const key = pill.getAttribute('data-diorama');
      const scene = key ? SCENES[key] : null;
      if (!scene) return;
      pills.forEach((p) => {
        const active = p === pill;
        p.classList.toggle('active', active);
        p.setAttribute('aria-selected', String(active));
      });
      img.setAttribute('src', scene.src);
      img.setAttribute('alt', scene.alt);
      if (caption) caption.textContent = scene.caption;
    });
  });
})();
