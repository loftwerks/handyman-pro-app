/**
 * Public instant quote by slug — route `/quote/<business-slug>`.
 *
 * Thin wrapper: the form lives in `app/quote.tsx` and reads the slug
 * from the route params, so both `/quote?slug=<slug>` and
 * `/quote/<slug>` render the same screen.
 */
export { default } from "../quote";
