// Handroll's mark: a folded paper ribbon forming an "h" (two-tone: paper + fold creases).
// Coloured by style.css to match light/dark mode and the surface (page background vs vermilion bar).
export const Mark = ({ big }: { big?: boolean }) => (
  <svg class={big ? 'mark big' : 'mark'} viewBox="16 10 32 44" aria-hidden="true">
    <polygon class="crease" points="16,47 26,32.6 16,54" />
    <polygon class="crease" points="36.3,34 41,24 38,34" />
    <polygon class="crease" points="38,34 48,34 38,39" />
    <polygon class="paper" points="16,10 26,10 26,32.6 16,47" />
    <polygon class="paper" points="16,54 27,54 41,24 30,24" />
    <polygon class="paper" points="41,24 48,34 38,34" />
    <polygon class="paper" points="38,39 48,34 48,54 38,54" />
  </svg>
);
