const motion = matchMedia('(prefers-reduced-motion: no-preference)');
const hero = document.querySelector('.salon-hero');
const target = document.querySelector(':target') ?? document.getElementById(location.hash.slice(1));
const startsAtHero = !target || location.hash === '#demo' || hero.contains(target);

if (startsAtHero && motion.matches) {
  const stop = () => hero.classList.remove('terracota-hero-in');
  hero.classList.add('terracota-hero-in');
  hero.querySelector('.salon-hero__cover').addEventListener('animationend', stop, { once: true });
  motion.addEventListener('change', stop, { once: true });
}

if (CSS.supports('animation-timeline: view()') && CSS.supports('animation-range: entry 0% entry 40%')) {
  // A deep link can be resolved before the browser has finished scrolling to it.
  const anchor = target?.closest('.agenda-window') ? document.querySelector('#tpl-booking') : target;
  const viewportBottom = innerHeight + Math.max(0, startsAtHero ? 0 : anchor.getBoundingClientRect().top);
  const blocks = [...document.querySelectorAll('.salon-section > h2, .salon-service:not([hidden]), .salon-visit h3')];
  const belowFold = blocks.filter((block) => block.getBoundingClientRect().top >= viewportBottom);
  for (const block of belowFold) block.classList.add('terracota-scroll-in');
}
