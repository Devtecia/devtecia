// Mobile sticky CTA: a bar fixed at the bottom of phones that jumps to the inline contact form. It only shows when
// the visitor can see neither the hero call to action, nor the form itself, nor the closing button (same wording, so
// two of them would stack). The consent banner is folded on phones and sits on top of the bar; only when the visitor
// unfolds its whole text does the bar step aside, so the two never fill a small screen together.
export type StickyCtaState = { heroInView: boolean; formInView: boolean; closingInView: boolean; consentExpanded: boolean };

/** The contact form section on the home page. */
export const STICKY_CTA_TARGET = '#hablemos';
/** The hero buttons: once they scroll away, the bar takes over. */
export const STICKY_CTA_HERO = '.hero .hero-actions';
/** The closing button at the end of the page repeats the bar's call to action. */
export const STICKY_CTA_CLOSING = '.closing-section .button';
/** Height the bar reserves at the bottom of the page while it is on screen; 0 or unset otherwise. */
export const STICKY_OFFSET_VAR = '--sticky-offset';

export const showStickyCta = ({ heroInView, formInView, closingInView, consentExpanded }: StickyCtaState) =>
  !heroInView && !formInView && !closingInView && !consentExpanded;
