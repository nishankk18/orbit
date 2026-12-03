import { DocPage, usePageMeta } from './Layout';
import { LEGAL_NOTICE } from './Terms';

export default function Privacy() {
  usePageMeta('Privacy policy · Orbit', 'What personal data Orbit collects, why, and the choices you have.');
  return (
    <DocPage eyebrow="Legal" title="Privacy policy" intro={<p>Last updated: [Effective date]</p>} notice={LEGAL_NOTICE}>
      <p>
        This policy explains how [Company legal name] (“Orbit”, “we”) handles personal data when you visit our website or use Orbit. For content inside a workspace, the organisation that owns the workspace is the data controller and we process it on their behalf as a processor.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Account details:</strong> your name, email address, profile photo and time zone.
        </li>
        <li>
          <strong>Workspace content:</strong> the tasks, comments, files and other content you and your team add.
        </li>
        <li>
          <strong>Usage and device data:</strong> IP address, browser type, pages visited and error reports, used to keep the service secure and working.
        </li>
        <li>
          <strong>Billing details:</strong> handled by our payment provider, [Payment provider]. We do not store full card numbers.
        </li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To provide the service: signing you in, showing your work, sending the notifications and emails you choose.</li>
        <li>To keep Orbit secure, prevent abuse and fix problems.</li>
        <li>To improve the product, using aggregated usage data.</li>
        <li>To bill paid plans and meet legal obligations.</li>
      </ul>
      <p>
        Our legal bases are performing our contract with you, our legitimate interests in running a secure and useful service, and your consent where we ask for it. We do not sell personal data, and we do not use your workspace content to train AI models. [Describe any AI provider that processes content to deliver AI features, and the terms that apply.]
      </p>

      <h2>Who we share it with</h2>
      <p>We share data only with providers who help us run Orbit, under contracts that require them to protect it:</p>
      <ul>
        <li>[Database and authentication provider, e.g. Supabase] for storage, sign-in and file hosting.</li>
        <li>[Hosting and network provider, e.g. Cloudflare] for serving the app and email delivery.</li>
        <li>[Payment provider] for billing.</li>
      </ul>
      <p>We may disclose data when the law requires it. [List of sub-processors and their locations.]</p>

      <h2>Where it is stored</h2>
      <p>Data is stored in [Region]. When it is transferred outside your country, we use safeguards such as standard contractual clauses.</p>

      <h2>How long we keep it</h2>
      <p>We keep account data while your account is active. Deleted tasks stay in the workspace trash for 30 days. When a workspace is closed we delete its content within [30] days, and backups expire within [Backup retention period].</p>

      <h2>Your rights</h2>
      <p>Depending on where you live, you can ask to access, correct, export or delete your personal data, or object to how we use it. Email [privacy@your-domain] and we will respond within [30] days. You can also complain to your local data protection authority.</p>

      <h2>Cookies</h2>
      <p>Orbit uses browser storage only to keep you signed in and remember preferences such as your theme. We do not use advertising cookies. [Update if analytics are added.]</p>

      <h2>Children</h2>
      <p>Orbit is not intended for children under [16], and we do not knowingly collect their data.</p>

      <h2>Changes and contact</h2>
      <p>We will post changes here and notify workspace owners of significant ones. Contact: [privacy@your-domain], [Company legal name], [Registered address]. [Data protection officer or EU/UK representative, if required.]</p>
    </DocPage>
  );
}
