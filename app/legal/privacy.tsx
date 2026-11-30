/** Public Privacy Policy — route `/legal/privacy`. Copy: lib/legal-content.ts. */
import { LegalDocument } from "@/components/legal-document";
import { PRIVACY_POLICY } from "@/lib/legal-content";

export default function PrivacyScreen() {
  return <LegalDocument title="Privacy Policy" sections={PRIVACY_POLICY} />;
}
