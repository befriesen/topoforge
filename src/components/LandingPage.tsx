import {
  ArrowRight,
  Box,
  Compass,
  Layers,
  Mountain,
  Route,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Type,
} from 'lucide-react';
import { BRAND_NAME, IS_DIRECT_SITE, IS_ETSY_SITE } from '../core/siteMode';
import type { StoreConfig } from '../core/types';

interface LandingPageProps {
  storeConfig: StoreConfig | null;
  onStartGuided: () => void;
  onStartStudio: () => void;
}

const STEPS = [
  {
    num: '01',
    icon: Route,
    title: 'Upload a GPX route',
    desc: 'Drop in a hike, run, ski tour, or ride—or skip straight to any peak on Earth.',
  },
  {
    num: '02',
    icon: Compass,
    title: 'Frame terrain & relief',
    desc: 'Position your region on the 3D map, dial in vertical exaggeration, and add optional pins.',
  },
  {
    num: '03',
    icon: Type,
    title: 'Add a bottom label',
    desc: 'Engrave a summit name, date, or coordinates into a clean bottom plaque—or leave it pure terrain.',
  },
  {
    num: '04',
    icon: Layers,
    title: 'Choose wood & frame',
    desc: 'Pick Black Walnut, Hard Maple, Cherry, or White Oak with optional black shadowbox framing.',
  },
  {
    num: '05',
    icon: Box,
    title: 'Inspect detailed model',
    desc: 'Preview high-resolution 1 m LiDAR detail, apply any touchups, and finalize your carving.',
  },
];

const WOOD_SAMPLES = [
  { name: 'Black Walnut', swatch: '#5b3c28', note: 'Deep chocolate grain' },
  { name: 'Hard Maple', swatch: '#d9be98', note: 'Bright crisp ridges' },
  { name: 'American Cherry', swatch: '#9c5c3b', note: 'Warm amber patina' },
  { name: 'White Oak', swatch: '#b7966b', note: 'Classic architectural' },
];

export function LandingPage({
  storeConfig,
  onStartGuided,
  onStartStudio,
}: LandingPageProps) {
  const formattedPrice =
    IS_DIRECT_SITE && storeConfig
      ? `$${Math.round(storeConfig.fixedPriceCents / 100)} ${storeConfig.currency}`
      : '$100 USD';

  return (
    <div className="landing-page">
      <header className="landing-nav">
        <div className="landing-nav-inner">
          <div className="brand-group">
            <div className="brand-mark" aria-hidden="true">
              <Mountain size={18} strokeWidth={2.2} />
            </div>
            <div>
              <div className="brand-title">{BRAND_NAME}</div>
              <span className="brand-subtitle">Carved wood terrain maps</span>
            </div>
          </div>

          <div className="landing-nav-actions">
            <button
              type="button"
              id="landing-nav-studio-btn"
              className="secondary-btn"
              onClick={onStartStudio}
            >
              <SlidersHorizontal size={14} strokeWidth={1.7} />
              <span>Full studio</span>
            </button>
            <button
              type="button"
              id="landing-nav-guided-btn"
              className="primary-btn"
              onClick={onStartGuided}
            >
              <span>Start designing</span>
              <ArrowRight size={15} strokeWidth={1.8} />
            </button>
          </div>
        </div>
      </header>

      <main className="landing-main">
        {/* Hero */}
        <section className="landing-hero">
          <div className="landing-hero-copy">
            <p className="landing-eyebrow">
              {IS_ETSY_SITE
                ? 'Custom Etsy Design Companion · Interactive 3D Preview'
                : 'CNC-Milled Solid Hardwood · Made to Order'}
            </p>
            <h1 className="landing-headline">
              Turn your favorite peak or GPX trail into carved hardwood.
            </h1>
            <p className="landing-lead">
              {IS_ETSY_SITE
                ? 'Frame any mountain, valley, or GPX adventure in real-time 3D, customize the wood and relief, and save a short TF-XXXX code to paste into your Etsy order.'
                : 'Pick any mountain, valley, or GPX route on Earth. We mill your exact terrain from solid North American hardwood using fine 0.3 mm detail tooling and float-mount it ready to hang.'}
            </p>

            <div className="landing-cta-row">
              <button
                type="button"
                id="landing-start-guided-btn"
                className="primary-btn landing-cta-primary"
                onClick={onStartGuided}
              >
                <Sparkles size={16} strokeWidth={1.8} />
                <span>Start guided builder</span>
                <ArrowRight size={16} strokeWidth={1.8} />
              </button>
              <button
                type="button"
                id="landing-start-studio-btn"
                className="secondary-btn landing-cta-secondary"
                onClick={onStartStudio}
              >
                <SlidersHorizontal size={15} strokeWidth={1.7} />
                <span>Open full studio</span>
              </button>
            </div>

            <div className="landing-specs-strip">
              {IS_DIRECT_SITE ? (
                <>
                  <div className="landing-spec-item">
                    <strong>{formattedPrice}</strong>
                    <span>Free USA &amp; Canada shipping</span>
                  </div>
                  <div className="landing-spec-divider" aria-hidden="true" />
                </>
              ) : IS_ETSY_SITE ? (
                <>
                  <div className="landing-spec-item">
                    <strong>
                      <Tag size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
                      TF-XXXX Code
                    </strong>
                    <span>Paste into Etsy Personalization</span>
                  </div>
                  <div className="landing-spec-divider" aria-hidden="true" />
                </>
              ) : null}
              <div className="landing-spec-item">
                <strong>1 m LiDAR</strong>
                <span>High-res terrain across CA &amp; US</span>
              </div>
              <div className="landing-spec-divider" aria-hidden="true" />
              <div className="landing-spec-item">
                <strong>Up to 15.5 mm</strong>
                <span>Deep carved 3D relief</span>
              </div>
              <div className="landing-spec-divider" aria-hidden="true" />
              <div className="landing-spec-item">
                <strong>4 Hardwoods</strong>
                <span>Walnut, Maple, Cherry &amp; Oak</span>
              </div>
            </div>
          </div>

          <div className="landing-hero-media">
            <figure className="landing-photo-frame">
              <img
                src="./example-carving.jpg"
                alt="Finished CNC-carved solid hardwood 3D topographic map mounted in a black shadowbox frame"
                className="landing-hero-img"
              />
              <figcaption className="landing-photo-caption">
                <span>Solid hardwood relief carving · Black shadowbox frame</span>
                <span className="landing-photo-tag">0.3 mm 30° V-bit finish</span>
              </figcaption>
            </figure>
          </div>
        </section>

        {/* 5-Step Creation Journey */}
        <section className="landing-section" aria-labelledby="landing-steps-heading">
          <div className="landing-section-head">
            <h2 id="landing-steps-heading" className="landing-section-title">
              Five quick steps from trail to carving
            </h2>
            <p className="landing-section-sub">
              Every step is optional—skip anything you don&apos;t need or jump into the full studio anytime.
            </p>
          </div>

          <div className="landing-steps-grid">
            {STEPS.map((step) => {
              const Icon = step.icon;
              return (
                <article key={step.num} className="landing-step-card">
                  <div className="landing-step-top">
                    <span className="landing-step-num">{step.num}</span>
                    <Icon size={16} strokeWidth={1.7} className="landing-step-icon" />
                  </div>
                  <h3 className="landing-step-title">{step.title}</h3>
                  <p className="landing-step-desc">{step.desc}</p>
                </article>
              );
            })}
          </div>
        </section>

        {/* Wood species & finishing strip */}
        <section className="landing-section landing-wood-band" aria-labelledby="landing-wood-heading">
          <div className="landing-wood-copy">
            <h2 id="landing-wood-heading" className="landing-section-title">
              Real solid hardwood, never printed plastic
            </h2>
            <p className="landing-section-sub">
              Choose from four kiln-dried domestic hardwoods, optionally paired with a raised GPX trail ridge (or paint-pen channel), brass ball / peg markers, and a float-mounted black shadowbox frame.
            </p>
          </div>
          <div className="landing-wood-grid">
            {WOOD_SAMPLES.map((w) => (
              <div key={w.name} className="landing-wood-card">
                <span className="landing-wood-swatch" style={{ background: w.swatch }} />
                <div>
                  <div className="landing-wood-name">{w.name}</div>
                  <div className="landing-wood-note">{w.note}</div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Bottom CTA */}
        <section className="landing-footer-cta">
          <div>
            <h2 className="landing-footer-title">Ready to preview your mountain in 3D?</h2>
            <p className="landing-footer-sub">
              {IS_ETSY_SITE
                ? 'Build your custom piece in minutes and copy your Etsy design code.'
                : 'Preview your exact relief live in the browser before ordering.'}
            </p>
          </div>
          <div className="landing-cta-row" style={{ marginTop: 0 }}>
            <button
              type="button"
              className="primary-btn landing-cta-primary"
              onClick={onStartGuided}
            >
              <span>Start guided builder</span>
              <ArrowRight size={16} strokeWidth={1.8} />
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
