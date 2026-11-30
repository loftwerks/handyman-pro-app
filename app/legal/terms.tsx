/** Public Terms of Service — route `/legal/terms`. Copy: lib/legal-content.ts. */
import { LegalDocument } from "@/components/legal-document";
import { TERMS_OF_SERVICE } from "@/lib/legal-content";

export default function TermsScreen() {
  return <LegalDocument title="Terms of Service" sections={TERMS_OF_SERVICE} />;
}
