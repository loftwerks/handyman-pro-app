/**
 * Phase 8 — legal copy (Privacy Policy + Terms of Service).
 *
 * HONEST DEV TEXT: HandyPro is pre-launch software run by the business
 * that signs up for it. This copy describes what the app actually does
 * today — it is not legal advice and it is not a law firm's policy.
 * Before charging real customers or handling real customer data at
 * scale, have a lawyer review it.
 *
 * Owned by the Phase 8 billing worker per the design note; created
 * here by the App worker so the signup/settings links have something
 * real to render (the billing worker had not landed this file yet).
 * If the billing worker ships its own copy, this file is the one to
 * replace — screens import only PRIVACY_POLICY / TERMS_OF_SERVICE.
 */

export interface LegalSection {
  heading: string;
  body: string;
}

export const LEGAL_UPDATED = "November 30, 2026";

export const PRIVACY_POLICY: LegalSection[] = [
  {
    heading: "What we collect",
    body: "When a business signs up we collect the business name, the owner's name and email, and the password (stored only as a one-way hash). When a business uses HandyPro we store the business data it enters: clients and their contact details, jobs, estimates, invoices, payments, photos, signatures and messages. We do not sell any of this data.",
  },
  {
    heading: "How we use it",
    body: "Your data runs your business: scheduling, estimates, invoices, payments, reminders and reports. We use it to operate the service, to keep your account secure, and to fix bugs. We never use one business's data to serve another business — every business sees only its own data.",
  },
  {
    heading: "Payments",
    body: "Card payments are processed by Stripe. Card numbers never touch our servers and are never stored by us; Stripe's own privacy policy governs what Stripe collects. We store only the payment result (amount, status, receipt reference).",
  },
  {
    heading: "Notifications",
    body: "If you enable push notifications, your device token is stored so we can send job and payment alerts. You can turn notifications off in the app at any time.",
  },
  {
    heading: "Integrations",
    body: "Optional integrations (QuickBooks, Google Calendar, Twilio SMS, SendGrid email, Google Maps) only run when you connect them, and only with the credentials you provide. Connecting an integration shares the minimum data that integration needs to do its job — for example, job details with your calendar.",
  },
  {
    heading: "Data retention and deletion",
    body: "Your data is kept while your account is active. The business owner can export all of the business's data from Settings, and can delete the whole business account, which removes its data. Backups may retain deleted data for a short period before they roll over.",
  },
  {
    heading: "Security",
    body: "Accounts are protected by passwords and per-business access controls: staff see only their own business's data, and deactivated staff lose access immediately. No system is perfect — if you believe your account is compromised, change your password and contact us right away.",
  },
  {
    heading: "Changes",
    body: "If this policy changes in a way that affects you, we will tell you in the app before the change takes effect.",
  },
];

export const TERMS_OF_SERVICE: LegalSection[] = [
  {
    heading: "The service",
    body: "HandyPro is software for home-services businesses: scheduling, estimates, invoices, payments, field operations and customer communication. We provide it as-is while it is in development and we may change or remove features with notice in the app.",
  },
  {
    heading: "Accounts",
    body: "The business owner is responsible for their account, for who on their team gets access, and for keeping passwords secret. One account belongs to one business; sharing an account across businesses is not allowed.",
  },
  {
    heading: "Trial and billing",
    body: "New businesses get a 14-day free trial with Starter limits (3 technicians, 100 clients). After the trial, continued use requires a paid plan: Starter at $49 per month or Pro at $99 per month, billed through Stripe. If a payment fails, access continues for a 7-day grace period and then pauses until payment succeeds. Cancelling a subscription stops renewal at the end of the current billing period; access continues until then.",
  },
  {
    heading: "Fair use and limits",
    body: "Each plan has limits on technicians and clients. The app will tell you when you hit a limit; upgrade to Pro for unlimited technicians and clients. You may not resell the service, probe other businesses' data, or use the service to break the law.",
  },
  {
    heading: "Your data",
    body: "You own your business data. You may export it at any time. We will not share it with anyone except the service providers needed to run HandyPro (for example Stripe for payments), or when the law requires it.",
  },
  {
    heading: "Liability",
    body: "HandyPro helps you run your business; it does not do your jobs for you. We are not liable for lost profits, lost data beyond our backup practices, or for work done by your team or your customers. Our total liability is limited to what you paid us in the last 12 months.",
  },
  {
    heading: "Ending the service",
    body: "You can cancel at any time from Billing, and the business owner can delete the business account. We may suspend an account that breaks these terms, fails to pay after the grace period, or misuses the service.",
  },
  {
    heading: "Changes",
    body: "We may update these terms. If a change affects you, we will tell you in the app before it takes effect. Continued use after that means you accept the new terms.",
  },
];
