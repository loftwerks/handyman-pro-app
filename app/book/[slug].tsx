/**
 * Public booking by slug — route `/book/<business-slug>`.
 *
 * Thin wrapper: the form lives in `app/book.tsx` and reads the slug
 * from the route params, so both `/book?slug=<slug>` and
 * `/book/<slug>` render the same screen.
 */
export { default } from "../book";
