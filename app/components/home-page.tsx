import ScrollReveal from './scroll-reveal';
import LeadSection from './lead-section';
import SiteHeader from './site-header';
import StickyCta from './sticky-cta';
import { Benefits, Cases, Closing, FAQ, Hero, Process, Products, Services } from './home-sections';
import { whatsappUrl, type Angle } from '../../lib/campaign';
import { getDictionary, siteUrl, type Locale } from '../i18n';

const organization = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'Devtecia',
  url: siteUrl,
  logo: `${siteUrl}/brand/devtecia-logo-grafito.svg`,
  email: 'info@devtecia.com',
};

export default function HomePage({ locale = 'es', angle }: { locale?: Locale; angle?: Angle }) {
  const { hero, lead, newTab, skipLink } = getDictionary(locale);
  const whatsapp = whatsappUrl(process.env.NEXT_PUBLIC_WHATSAPP_NUMBER, lead.whatsappMessage);
  return (
    <>
      <a className="skip-link" href="#contenido">{skipLink}</a>
      <SiteHeader locale={locale} />
      <main id="contenido">
        <Hero locale={locale} angle={angle} />
        <Benefits locale={locale} />
        <LeadSection locale={locale} />
        {/* Proof first: what was already built comes before the list of services and our own products. */}
        <Cases locale={locale} />
        <Services locale={locale} />
        <Products locale={locale} />
        <Process locale={locale} />
        <FAQ locale={locale} />
      </main>
      <Closing locale={locale} />
      <StickyCta label={hero.cta} whatsapp={whatsapp ? { href: whatsapp, label: hero.whatsapp, newTab } : undefined} />
      <ScrollReveal />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(organization) }} />
    </>
  );
}
