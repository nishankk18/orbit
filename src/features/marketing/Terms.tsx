import { Link } from 'react-router-dom';

import { DocPage, usePageMeta } from './Layout';

export const LEGAL_NOTICE = (
  <>
    <strong>Template pending legal review.</strong> Text in [square brackets] must be completed, and the whole document checked by a lawyer, before launch.
  </>
);

export default function Terms() {
  usePageMeta('Terms of service · Orbit', 'The terms that govern your use of Orbit.');
  return (
    <DocPage eyebrow="Legal" title="Terms of service" intro={<p>Last updated: [Effective date]</p>} notice={LEGAL_NOTICE}>
      <p>
        These terms are an agreement between you (or the organisation you represent) and [Company legal name] (“Orbit”, “we”, “us”), a company registered in [Jurisdiction] at [Registered address]. By creating an account or using Orbit, you agree to them.
      </p>

      <h2>1. The service</h2>
      <p>Orbit is an online work-management service for planning and tracking tasks and projects. We may improve or change features over time. If we remove a feature you pay for in a way that materially reduces the service, we will tell you in advance.</p>

      <h2>2. Accounts and workspaces</h2>
      <ul>
        <li>You must give accurate information and keep your sign-in details secure. You are responsible for activity under your account.</li>
        <li>A workspace owner controls the workspace, who joins it, and what guests can see. If you join a workspace created by an organisation, that organisation may manage or remove your access.</li>
        <li>You must be at least [16] years old to use Orbit.</li>
      </ul>

      <h2>3. Your content</h2>
      <p>You keep all rights to the tasks, comments, files and other content you put into Orbit (“Customer Content”). You give us permission to store, process and display it only as needed to run and improve the service for you, and as described in our <Link to="/privacy">privacy policy</Link>.</p>
      <p>You can export your content at any time. After you close a workspace we delete its content within [30] days, except where the law requires us to keep it.</p>

      <h2>4. Acceptable use</h2>
      <p>Do not use Orbit to break the law, infringe others’ rights, send spam, distribute malware, attempt to access data you are not allowed to see, or interfere with the service. We may suspend accounts that do, and will tell you why unless the law prevents us.</p>

      <h2>5. Plans, billing and cancellation</h2>
      <ul>
        <li>Paid plans are billed per member (seat) per [month or year], in advance. Guests are free.</li>
        <li>When you add a member we charge for the rest of the current billing period on a prorated basis. When you remove one, the change applies from the next period.</li>
        <li>Prices exclude taxes unless stated. We will give you at least [30] days’ notice before a price increase takes effect.</li>
        <li>You can cancel or downgrade at any time. Paid features stay active until the end of the period you have paid for. [Refund policy.]</li>
      </ul>

      <h2>6. Availability and support</h2>
      <p>We work to keep Orbit available and fast, but we do not promise it will be uninterrupted or error-free. [Service level commitments for Business plans, if any.]</p>

      <h2>7. Third-party services</h2>
      <p>Orbit relies on hosting and infrastructure providers, and you may connect other services. Your use of those services is governed by their own terms.</p>

      <h2>8. Disclaimers and liability</h2>
      <p>To the extent the law allows, Orbit is provided “as is”, and our total liability for any claim is limited to the amount you paid us in the [12] months before the claim. We are not liable for indirect or consequential losses. Nothing in these terms limits liability that cannot be limited by law.</p>

      <h2>9. Ending this agreement</h2>
      <p>You can stop using Orbit and close your workspace at any time. We may end these terms if you materially breach them and do not fix the breach within [30] days of notice.</p>

      <h2>10. Changes to these terms</h2>
      <p>We will notify workspace owners of material changes at least [30] days before they take effect. Continuing to use Orbit after that means you accept the new terms.</p>

      <h2>11. Governing law</h2>
      <p>These terms are governed by the laws of [Jurisdiction], and disputes go to the courts of [Venue].</p>

      <h2>12. Contact</h2>
      <p>Questions about these terms: [legal@your-domain].</p>
    </DocPage>
  );
}
