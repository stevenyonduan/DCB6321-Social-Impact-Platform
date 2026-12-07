import {
  ArrowRight,
  ArrowDown,
  MapPin,
  HandHeart,
  Sprout,
  Users,
} from 'lucide-react';
import { PageLink } from '../components/PageLink';
import wordmark from '../assets/sowcial/wordmark.svg';
import hero from '../assets/sowcial/hero.webp';
import collaborators from '../assets/sowcial/community-collaborators.webp';

export function Landing() {
  return (
    <>
      <section className="landing-hero">
        <img
          className="hero-photo"
          src={hero}
          alt="Volunteers working together to sort donations at a community center"
          width="1600"
          height="1067"
          fetchPriority="high"
        />
        <div className="hero-inner">
          <div className="hero-copy">
            <img
              className="hero-wordmark"
              src={wordmark}
              alt="SOWCIAL"
              width="1938"
              height="600"
            />
            <h1>
              A Social Platform. <em>A Catalyst for Community Impact</em>
            </h1>
            <p>
              Everyone has something to give. Meet people who care about the
              same causes and serve together to make a difference close to home.
            </p>
            <div className="hero-actions">
              <a href="#how-it-works" className="text-link">
                See how it works <ArrowDown aria-hidden="true" />
              </a>
            </div>
            <div className="hero-note">
              <MapPin aria-hidden="true" /> Starting in Atlanta.
            </div>
          </div>
        </div>
      </section>
      <section
        id="how-it-works"
        className="collaboration-section"
        aria-labelledby="collaboration-title"
      >
        <div className="content-width collaboration-inner">
          <img
            className="collaboration-wordmark"
            src={wordmark}
            alt="SOWCIAL"
            width="1938"
            height="600"
          />
          <p className="collaboration-subtitle">
            The Social Platform for Community Collaboration &amp; Impact
          </p>
          <h2 id="collaboration-title">
            Together, We <span className="wordmark-brown">SOW</span>{' '}
            <em className="wordmark-purple">More.</em>
          </h2>
          <img
            className="collaboration-photo"
            src={collaborators}
            alt="Illustration of volunteers from several generations gathered around boxes of donated food"
            width="1755"
            height="896"
            loading="lazy"
            decoding="async"
          />
          <ul className="collaboration-pillars" role="list">
            <li className="wordmark-green">
              <Users aria-hidden="true" />
              <span>Connecting People.</span>
            </li>
            <li className="wordmark-purple">
              <HandHeart aria-hidden="true" />
              <span>Championing Causes.</span>
            </li>
            <li className="wordmark-brown">
              <Sprout aria-hidden="true" />
              <span>Cultivating Impact.</span>
            </li>
          </ul>
        </div>
      </section>
      <section className="invite-section content-width">
        <h2>Become a Community Collaborator.</h2>
        <PageLink page="signup" className="button primary">
          Join the community <ArrowRight aria-hidden="true" />
        </PageLink>
      </section>
    </>
  );
}
