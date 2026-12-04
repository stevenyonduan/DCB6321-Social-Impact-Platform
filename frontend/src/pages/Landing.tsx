import {
  ArrowRight,
  ArrowDown,
  MapPin,
  Compass,
  Users,
  Heart,
} from 'lucide-react';
import { PageLink } from '../components/PageLink';
import wordmark from '../assets/sowcial/wordmark.svg';
import hero from '../assets/sowcial/hero.webp';
import seniorSupport from '../assets/sowcial/senior-support.webp';
import hungerRelief from '../assets/sowcial/hunger-relief.webp';
import youthEducation from '../assets/sowcial/youth-education.webp';
import environment from '../assets/sowcial/environment.webp';
import housing from '../assets/sowcial/housing.webp';
import animalWelfare from '../assets/sowcial/animal-welfare.webp';

const causes = [
  {
    name: 'Senior Support',
    photo: seniorSupport,
    alt: 'Volunteers offering supplies to an older man using a wheelchair',
  },
  {
    name: 'Hunger Relief',
    photo: hungerRelief,
    alt: 'Food bank volunteers carrying boxes of food',
  },
  {
    name: 'Youth & Education',
    photo: youthEducation,
    alt: 'An adult reading with children',
  },
  {
    name: 'Environment',
    photo: environment,
    alt: 'Volunteers picking up litter in a grassy field',
  },
  {
    name: 'Housing',
    photo: housing,
    alt: 'A volunteer crew assembling a wooden house frame',
  },
  {
    name: 'Animal Welfare',
    photo: animalWelfare,
    alt: 'A shelter volunteer feeding dogs',
  },
];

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
              <PageLink page="signup" className="button primary">
                Join SOWCIAL <ArrowRight aria-hidden="true" />
              </PageLink>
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
      <section id="how-it-works" className="how-section content-width">
        <div className="section-heading">
          <h2>Connect. Serve. Impact.</h2>
        </div>
        <div className="steps">
          <article>
            <Compass aria-hidden="true" />
            <h3>Connect with a cause.</h3>
            <p>Get to know people who care about the same things you do.</p>
          </article>
          <article>
            <Users aria-hidden="true" />
            <h3>Serve with others.</h3>
            <p>
              Bring your time and skills to the work your community cares about.
            </p>
          </article>
          <article>
            <Heart aria-hidden="true" />
            <h3>Make an impact.</h3>
            <p>Small acts of service add up when people work together.</p>
          </article>
        </div>
      </section>
      <section id="find-your-cause" className="cause-section">
        <div className="content-width cause-inner">
          <div>
            <h2>Find your cause.</h2>
            <p>
              However you choose to give back, start with something you care
              about.
            </p>
          </div>
          <ul className="cause-list">
            {causes.map(({ name, photo, alt }) => (
              <li key={name}>
                <img
                  src={photo}
                  alt={alt}
                  width="800"
                  height="533"
                  loading="lazy"
                  decoding="async"
                />
                <span>{name}</span>
              </li>
            ))}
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
